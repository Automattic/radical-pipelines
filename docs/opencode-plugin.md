# The opencode plugin

What the opencode plugin does once installed, and why each piece is still plugin code. Installation lives in the README's [opencode plugin install](../README.md#opencode-plugin-install) section.

Verified against opencode v2.4.1; the wait of a council's seats, against v2.6.0.

## What opencode covers natively

The orchestrator drives roles with opencode's own primitives, as [`tools/opencode.md`](../skills/radical-pipelines/tools/opencode.md) states. [Native primitives](./research/native-primitives.md) lists what each tool provides. These were checked against the installed binary and are exercised by the integration suite's native-roles checks:

- **Spawn and seat.** The `subagent` tool always creates its child at the parent's location. The orchestrator instead creates the child session itself through the API, with `parentID` set to its own session (`$OPENCODE_SESSION_ID` in the shell), and moves that session to the worktree. It then starts it with `subagent` and that `sessionID`. A moved idle session switches location without a model call, and the location holds across wakes.
- **Wake.** `subagent` with `sessionID` reaches a running or finished child. opencode accepts only children of the calling session.
- **Turn end and failure.** A background run posts the parent a message tagged with the child's `sessionID` and a `state` of `completed`, `error`, or `cancelled`, carrying the final reply.
- **Stop.** `POST /api/session/<id>/interrupt` stops a running session and keeps it, so the role's transcript survives; it returns `interrupted: false` for an idle one. `GET /api/session?parentID=<id>` lists a role's subagents to interrupt them too. Deleting a session would destroy the transcript, so nothing deletes one.
- **Health ticks.** The `automation.create` Code Mode tool, given a `prompt` action with no `to`, wakes the calling session with that prompt on an interval of at least one minute. Automations are on by default; `"automations": false` turns them off. Session state is read through `opencode api`.
- **Delegation by roles.** A role can spawn subagents when `experimental.subagent_depth` is at least 2, which the setup actions require. That is the default from opencode v2.6.0; before it, the default is 1. A council of several members needs 3: its secretary starts the members, and each member its own subagents.

### Gaps accepted

- **Permission requests.** A child's permission request reaches the owner in opencode's interface, never the parent agent. The binary notifies the parent only when a run ends. The orchestrator sees pending requests on its health ticks through `GET /api/session/<id>/permission` and treats such a role as blocked. It does not answer them.
- **Tool scoping.** The plugin registers no tools. A role's `subagent` follow-ups reach only its own children. Its shell could still call `opencode api`, which only a secretary's assignment directs it to do, to start and find its council's members.
- **Messages from roles.** opencode has no tool for a child to message its parent or a sibling mid-run. Roles report only through their final reply. The members of a council talk through files, and wait for each other inside their turns (§ The wait of a council's seats).

## Skill registration and re-supply

The plugin registers the packaged skills with their source paths and content, so the `radical-pipelines` skill can be invoked.

opencode's compaction summarizes the transcript and drops an activated skill with it, and it re-injects nothing ([compaction](https://opencode.ai/v2/docs/compaction/)). The plugin fills that gap. Every model request shows it the session's active context, and it records each activation it sees there: a successful `skill` tool call, or the skill attached to a prompt. If a request no longer carries a recorded activation, the session is continuing from a checkpoint. The plugin then re-supplies the skill's body as system text, as Claude Code does for invoked skills, and the skill's opening instruction makes the session recompute its state. Once the session activates the skill again, the re-supply stops.

A checkpoint seals history away from every request, so the plugin reads a session's stored history once. Requests that arrive during the read share it. If the read fails or the server is unreachable, the plugin reads again on the next request and meanwhile serves what the requests have shown. A malformed history counts as a failed read, never as an empty one. The plugin keeps records for at most 4,096 sessions. Roles never activate the skill, so it is never re-supplied to them.

## The wait of a council's seats

A seat of a council that has nothing to do runs `rp council wait`, which prints a line ending in a mark. The plugin's `execute.after` hook runs after each tool call. When a shell command's result holds the mark, the hook holds that result until the council's folder has something for the seat, and then puts it in place of the line. The model sees one long command.

opencode does not tell a hook that its turn was interrupted, so the plugin follows the server's `session.execution` events and ends the waits of a session that is interrupted; the seat's next command gives it what came meanwhile. It ends every wait when the location is disposed. A mark is held once, within a minute, so a result shown again waits for nothing.

A secretary that waits does not see opencode's notice that a member's turn ended, because its own command is still running. From the same events, and from the message that started each session, which names its assignment, the plugin records that a council's member began or ended a turn. A member that only waits for a subagent it started has not ended its own, for the subagent's result continues it. The secretary's wait then ends with the members' state, and the secretary wakes the member.

The rules are in [`council.mjs`](../skills/radical-pipelines/scripts/council.mjs) § WAITING, which the Claude Code plugin shares: its hooks, in [`hooks/`](../hooks/), do the same.

## Agent profiles

opencode's agent editor can't add agents from code, so the plugin writes files. On every setup it regenerates its profiles in opencode's global `agents/radical-pipelines/` folder, where they register as `radical-pipelines/<profile>`.

opencode registers an agent file without `mode` as a primary agent, and its `subagent` tool refuses to launch one. Each profile is therefore written with only its `description` and `mode: subagent` in the frontmatter. The other fields are dropped: the path sets the id, and the orchestrator passes the model on each call. The body is copied unchanged.

## Version

The plugin's id is `radical-pipelines@<version>`, read from `package.json`. `opencode api GET /api/plugin` reports it.
