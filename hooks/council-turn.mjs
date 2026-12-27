// Records that a council's member began or ended its turn (council.mjs § WAITING). Reads the event Claude Code gives a hook:
// SubagentStart; SubagentStop, a turn that finished; StopFailure, one that an API error ended, which names no agent in the
// main session; and PostToolUse of TaskStop, for no other event tells of an agent that was stopped.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { memberTurn } from "../skills/radical-pipelines/scripts/council.mjs";

const event = JSON.parse(readFileSync(0, "utf8")), id = event.hook_event_name === "PostToolUse" ? event.tool_input?.task_id : event.agent_id;
const transcript = join(event.transcript_path.replace(/\.jsonl$/, ""), "subagents", `agent-${id}.jsonl`);
if (id && existsSync(transcript)) {
  const first = readFileSync(transcript, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)).find(({ type }) => type === "user")?.message.content;
  memberTurn(typeof first === "string" ? first : first?.find(({ type }) => type === "text")?.text ?? "", event.hook_event_name !== "SubagentStart");
}
