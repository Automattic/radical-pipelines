/**
 * The hook that keeps a council's seat inside its turn while it waits.
 *
 * `rp council wait`, `confirm`, and `redraft` print a mark when there is
 * nothing for the seat yet (council.mjs § WAITING). After every shell command,
 * this finds the mark and holds the command's result until there is.
 *
 * It also follows the turns of the council's members, so that a waiting
 * secretary learns at once that one ended.
 */

import { hold, memberTurn } from "../skills/radical-pipelines/scripts/council.mjs";
import { requestServer } from "./client.mjs";

/** The events that begin a session's turn and end it. */
export const TURN_EVENTS = ["started", "succeeded", "failed", "interrupted"].map((end) => `session.execution.${end}`);

/**
 * The waits of one location.
 *
 * @param {ReturnType<typeof sessionsOf>} sessions
 * @returns {{
 *   onResult: (event: object) => Promise<void>,
 *   onTurn: (event: { type: string, data: { sessionID: string } }) => Promise<void>,
 *   end: () => void,
 * }} `onResult` is the `execute.after` hook; `onTurn` takes each of
 *   `TURN_EVENTS`, records a member's turn, and ends the waits of a session
 *   whose turn was interrupted; and `end` ends every wait.
 */
export function councilWaits(sessions) {
  const waits = new Map();
  const stop = (wait) => {
    wait.gone = true;
  };
  return {
    async onResult(event) {
      const content = event.result?.content;
      if (event.tool !== "shell" || event.status !== "completed" || !Array.isArray(content)) {
        return;
      }
      const wait = { gone: false };
      const held = waits.get(event.sessionID) ?? new Set();
      waits.set(event.sessionID, held.add(wait));
      try {
        for (const [i, part] of content.entries()) {
          const text = part.type === "text" ? await hold(part.text, { gone: () => wait.gone }) : null;
          if (text !== null) {
            event.result = { ...event.result, content: content.with(i, { ...part, text }) };
            return;
          }
        }
      } finally {
        held.delete(wait);
        if (!held.size) {
          waits.delete(event.sessionID);
        }
      }
    },
    async onTurn({ type, data: { sessionID } }) {
      if (type === "session.execution.interrupted") {
        waits.get(sessionID)?.forEach(stop);
      }
      const message = await sessions.firstMessage(sessionID);
      // The result of a subagent it left running continues its turn.
      if (message && !(type === "session.execution.succeeded" && (await sessions.runsBelow(sessionID)))) {
        memberTurn(message, type !== "session.execution.started");
      }
    },
    end() {
      waits.forEach((held) => held.forEach(stop));
    },
  };
}

/**
 * Read what `councilWaits` asks of the sessions of one location.
 *
 * The plugin runs once per location and each run sees the events of every
 * session, so each takes only its own sessions': two that recorded the same
 * turns could do it out of order.
 *
 * @param {() => { baseURL: string, password: string } | null} server Gives
 *   the server, as `resolveServer` does.
 * @param {string} directory The location's directory.
 * @param {(url: URL, init: object) => Promise<{status: number, body: *}>} [requestFn]
 *   Injectable request function, forwarded to `requestServer`.
 * @returns {{
 *   firstMessage: (sessionID: string) => Promise<string>,
 *   runsBelow: (sessionID: string) => Promise<boolean>,
 * }} `firstMessage` gives the text of the message that started a session, or
 *   an empty one when the session is of another location; `runsBelow`, whether
 *   a session it started is running. Both throw when the server does not tell.
 */
export function sessionsOf(server, directory, requestFn) {
  const read = async (path) => {
    const at = server(), { status, body } = at ? await requestServer(at, "GET", `/api/session${path}`, undefined, requestFn) : {};
    if (status !== 200 || !body?.data) {
      throw new Error(`cannot read /api/session${path}`);
    }
    return body.data;
  };
  return {
    async firstMessage(sessionID) {
      if ((await read(`/${sessionID}`)).location?.directory !== directory) {
        return "";
      }
      const text = (await read(`/${sessionID}/message?order=asc&limit=20`)).find(({ type }) => type === "user")?.text;
      return typeof text === "string" ? text : "";
    },
    async runsBelow(sessionID) {
      const active = await read("/active");
      return (await read(`?parentID=${sessionID}&limit=100`)).some(({ id }) => id in active);
    },
  };
}
