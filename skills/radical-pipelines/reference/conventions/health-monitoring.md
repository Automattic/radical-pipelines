# Health monitoring

A recurring health loop watches an autonomous run: roles stall or die, a provider login expires, a tool call hits a network blip. Launch it after the pipeline worktree exists and cancel it at close-out, using `tools/<tool>.md`. Cancel a leftover loop for the same pipeline before launching. Defaults: 50-minute interval and 30-minute stall threshold; the project's **Health monitoring** section overrides either, and the owner may change both for a run.

## Tick prompt

```
Health tick for pipeline <pipeline slug> on branch <pipeline branch>, worktree <path>: run `<this skill's folder>/reference/conventions/health-monitoring.md` § Each tick.
```

## Each tick

Inspect the run's worktrees and councils' folders, and the state of its roles, through `tools/<tool>.md`. A council's secretary wakes its members when their turns end: of a member, look only for items 1 and 2.

1. **Pending permission requests** — find them per `tools/<tool>.md` and tell the owner, who answers them.
2. **Stalled roles** — a role that has not ended its turn, has no pending permission request, and has produced no commit, file write, or tool output for the threshold. One whose long check still shows activity is at work; so is a member of a council while `waits/<member id>.json` in the council folder has changed within the last minute, and a secretary while a member of its round is at work or the council folder changes.
3. **Dead roles** — a role that has not ended its turn and whose session is gone or whose turn failed.
4. **Login or API-key errors** — a role or the orchestrator hit a provider authentication failure.
5. **Network failures** — a tool call failed with a transient network error.
6. **Steps that never land** — compare the roles the current step woke with their reports and live sessions. Land each that has ended its turn and is not landed (`../run/loop.md` § One step, step 5); treat a role that has not ended its turn and has no live session as a dead role.

## Recovery

Each issue occurrence gets two recovery attempts before escalation; a success resets that occurrence's budget. The budget is per occurrence, not per session.

| Issue                 | First                                                                 | Second                                   |
| --------------------- | --------------------------------------------------------------------- | ---------------------------------------- |
| Stalled role          | Ask once for status                                                   | Spawn a new instance                     |
| Dead role             | Wake it again                                                         | Spawn a new instance                     |
| Login or API-key error| Swap to an authenticated model the project's **Models** convention names | Spawn a new instance on the new model    |
| Network failure       | Retry the call                                                        | Wait one interval and retry              |

The table is for the roles you wake. Of a council's members, you only stop a stalled one: its secretary wakes it again.

Wake or spawn a role per `../run/loop.md` § Waking a role; its assignment is already written. Stop a role before spawning its new instance. A replaced role's work waits for the new instance.

## Escalation

When recovery is exhausted, stop recovering that issue — the loop keeps watching the others — and report to the owner: the role affected (or `orchestrator`), the error verbatim, its last known progress, and the smallest owner action that would resolve it. An unavailable environment stops the run through close-out. So does a council's secretary that is not recovered, or one that reports a member it could not recover: a council goes on without a member only when the owner changes its members.
