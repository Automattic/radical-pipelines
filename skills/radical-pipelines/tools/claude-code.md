# Claude Code

The plugin ships each profile as an agent type. After compaction, Claude Code re-attaches the first 5,000 tokens of this skill.

## Spawn

Call `Agent` with `subagent_type` set to the plugin's `<profile>` agent, `description` the role's instance name, `model`, the message that starts the turn, and `run_in_background: true`. The returned agent ID is the role's address.

## Seating

A role starts in your current shell directory. Before every spawn or message, `cd` into the role's worktree; send; then `cd` back. Seat your roles only this way: `EnterWorktree` and `ExitWorktree` move your whole session, and `isolation: worktree` creates a new worktree. The **Worktree folder root** must be inside the repository; `.worktrees/` qualifies.

## Resume

Call `SendMessage` with the role's agent ID and the message. A finished role resumes in the background with its history; a running role receives it mid-task.

## Find a role after a compaction

Each of your subagents has its transcript at `~/.claude/projects/<project>/<session>/subagents/agent-<agent ID>.jsonl`. Take those whose first message, the one that started the role, holds the path of the role's assignment: the newest names the role's agent ID. For a secretary, require the same transcript to hold `You write for the council` followed by that council's profile.

## Turn end

When a role finishes, you receive its completion notification carrying its final reply, which is its report. A notification that names an error is a failure.

Without that notification, look at the last line of its transcript whose `type` is `user` or `assistant`. The role has ended its turn when that line is an `assistant` one whose `stop_reason` is neither `tool_use` nor empty, or holds `[Request interrupted by user`; otherwise it is at work.

## Stop

Stop a running role with `TaskStop` and its agent ID; its transcript stays. A finished role has nothing to stop. Find a council's member, which its secretary started, by the path of its assignment, as after a compaction.

## Health ticks

- Start them with `/loop <interval> <tick prompt>`. List them with `CronList`; cancel one with `CronDelete` and its task ID. A task expires after seven days: recreate it when a run outlives it.
- A role's permission prompt reaches the owner in your session. A role with one pending is blocked, not stalled.

## Models

Pass as `model` the alias (`opus`, `sonnet`, `haiku`, `fable`) the model name the plan names resolves to: the alias `.rp.md` maps the name to for Claude Code, else the name itself. A role passes its subagents an alias too: a subagent model whose name resolves to none cannot be given.
