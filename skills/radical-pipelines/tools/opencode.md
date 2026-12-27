# opencode

Run `opencode api` commands with your shell tool. The plugin registers each profile as the subagent `radical-pipelines/<profile>` and gives you this skill back after compaction.

## Setup actions

Verify that `opencode api GET /api/plugin` lists `radical-pipelines@<version>`, that the Code Mode tool `automation.list` runs, and that `experimental.subagent_depth` in the opencode configuration is at least `2`, or is absent on opencode 2.6.0 or newer. For a council of several members, it must be set to at least `3`. Otherwise stop setup and point the owner to the README's opencode installation section.

## Spawn

A role is a child session of yours; its session ID is its address.

1. Create it: `opencode api POST /api/session -d '{"parentID":"'"$OPENCODE_SESSION_ID"'","title":"<instance name>","agent":"radical-pipelines/<profile>"}'`. The response's `data.id` is its session ID.
2. Seat it: `opencode api POST /api/session/<session ID>/move -d '{"directory":"<worktree absolute path>"}'`. It stays seated across turns.
3. Start it: call `subagent` with `agent` `radical-pipelines/<profile>`, `sessionID`, `model`, a short `description`, the message that starts the turn as `prompt`, and `background: true`.

## Resume

Call `subagent` with the role's `sessionID`, `agent`, `model`, a short `description`, the message as `prompt`, and `background: true`. A running role receives it at its next step; a finished role continues with its context.

## Find a role after a compaction

`opencode api GET "/api/session?parentID=$OPENCODE_SESSION_ID"` lists your roles' sessions, each with its instance name as title and its ID.

## Turn end

When a role's run ends, you receive a message tagged with its `sessionID` and a `state`, carrying its final reply, which is its report. `completed` is a finished turn; `error` and `cancelled` are failures.

Without that message, look at its session. `opencode api GET /api/session/active` lists the running sessions, and a role whose session is there is at work. One whose session is not has ended its turn, unless its `outcome` in `opencode api GET /api/session/<session ID>` is `succeeded` and one of its own sessions, which `opencode api GET "/api/session?parentID=<session ID>"` lists, is running: that subagent's result continues its turn.

## Stop

Stop a role with `opencode api POST /api/session/<session ID>/interrupt`, then each session below it: `opencode api GET "/api/session?parentID=<session ID>"` lists a session's own, and each of those may have more. Interrupting an idle session does nothing. Keep every role's session: it is the role's transcript.

## Health ticks

- Start them with the Code Mode tool `automation.create`, passing `name`, `trigger: { type: "every", every: "<interval>" }`, and `action: { type: "prompt", prompt: "<tick prompt>" }`; each tick wakes your session with the tick prompt. List them with `automation.list`; cancel one with `automation.delete` and its `id`.
- On a tick, `opencode api GET /api/session/<session ID>` gives a role's `time.busy` and `time.idle`.
- `opencode api GET /api/session/<session ID>/permission` lists a session's pending permission requests: look at each role's and at those of the sessions below it. The owner answers them in opencode's interface; a role with one pending is blocked, not stalled.

## Models

Pass as `model` the `provider/model[#variant]` string the model name the plan names resolves to: the string `.rp.md` maps the name to for opencode; else the name itself when it is such a string; else the model the Code Mode tool `opencode.models` finds by the name, your own provider's first. A role can give its subagents any of them.
