// Holds the result of a council seat's wait until there is something for it (council.mjs § WAITING). Reads the event Claude
// Code gives a PostToolUse hook, and prints the result that replaces the command's, or nothing to leave it as it is.
import { readFileSync } from "node:fs";

import { hold } from "../skills/radical-pipelines/scripts/council.mjs";

const { tool_response: response } = JSON.parse(readFileSync(0, "utf8")), parent = process.ppid;
// Claude Code ends the hook's shell when the turn is interrupted, and this process then has another parent.
const stdout = typeof response?.stdout === "string" ? await hold(response.stdout, { gone: () => process.ppid !== parent }) : null;
if (stdout !== null) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", updatedToolOutput: { ...response, stdout } } }));
