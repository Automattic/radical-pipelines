/**
 * The hook that keeps a council's seat inside its turn while it waits.
 *
 * `rp council wait`, `confirm`, and `redraft` print a mark when there is
 * nothing for the seat yet (council.mjs § WAITING). After every shell command,
 * this finds the mark and holds the command's result until there is.
 */

import { hold } from "../skills/radical-pipelines/scripts/council.mjs";

/**
 * The waits of one location.
 *
 * @returns {{
 *   onResult: (event: object) => Promise<void>,
 *   interrupt: (sessionID: string) => void,
 *   end: () => void,
 * }} `onResult` is the `execute.after` hook; `interrupt` ends the waits of
 *   a session whose turn was interrupted; and
 *   `end` ends every wait.
 */
export function councilWaits() {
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
    interrupt(sessionID) {
      waits.get(sessionID)?.forEach(stop);
    },
    end() {
      waits.forEach((held) => held.forEach(stop));
    },
  };
}
