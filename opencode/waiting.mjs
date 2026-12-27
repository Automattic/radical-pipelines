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
 * @param {(sessionID: string) => Promise<string>} firstMessage The text of
 *   the message that started a session.
 * @returns {{
 *   onResult: (event: object) => Promise<void>,
 *   onTurn: (event: { type: string, data: { sessionID: string } }) => Promise<void>,
 *   end: () => void,
 * }} `onResult` is the `execute.after` hook; `onTurn` takes each of
 *   `TURN_EVENTS`, records a member's turn, and ends the waits of a session
 *   whose turn was interrupted; and `end` ends every wait.
 */
export function councilWaits(firstMessage) {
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
      memberTurn(await firstMessage(sessionID), type !== "session.execution.started");
    },
    end() {
      waits.forEach((held) => held.forEach(stop));
    },
  };
}

/**
 * Read the text of the message that started a session of one location.
 *
 * The plugin runs once per location and each run sees the events of every
 * session, so each takes only its own sessions': two that recorded the same
 * turns could do it out of order.
 *
 * @param {{ baseURL: string, password: string } | null} server A server
 *   resolved by `resolveServer`.
 * @param {string} directory The location's directory.
 * @param {string} sessionID The session to read.
 * @param {(url: URL, init: object) => Promise<{status: number, body: *}>} [requestFn]
 *   Injectable request function, forwarded to `requestServer`.
 * @returns {Promise<string>} The text, or an empty one when the session is
 *   of another location or cannot be read.
 */
export async function readFirstMessage(server, directory, sessionID, requestFn) {
  const read = async (path) => (server ? (await requestServer(server, "GET", `/api/session/${sessionID}${path}`, undefined, requestFn)).body?.data : undefined);
  if ((await read(""))?.location?.directory !== directory) {
    return "";
  }
  const text = (await read("/message?order=asc&limit=20"))?.find?.(({ type }) => type === "user")?.text;
  return typeof text === "string" ? text : "";
}
