## Working alone

You take this turn alone, on your **Branch**. **rp** gives how you run each `rp` command.

- Before your first write, verify your working directory is under the worktree and `HEAD` equals the branch; on mismatch, report a blocker, never change directory or switch branches to fix it.
- Everything you write and commit lands in that worktree, on that branch; publishing — pushes, pull requests — is the orchestrator's.
- Commit with the **Commit format**, the **Supporting folder** with what cites it.

### Threads

- `rp thread open` opens a thread, `rp thread reply` answers in one, `rp thread close` closes it, and `rp thread escalate` takes a question to `owner`. You give each message's body; the command writes the rest.
- Attach the files a message rests on — logs, command output, screenshots — with `--evidence <file | folder>` on the command that writes it, once per file or folder: it copies each beside the thread and lists its path in the message. Keep only what the message cites, with secrets and personal data removed.
- Write only in a thread you open or one that awaits you. A closed thread is history.

### The end of your turn

- **Malformed files** — your assignment lists under this name the malformed files you wrote, as `rp check` reports them: fix each first.
- **Blocker** — your materials are malformed, an input is unreadable, or your seat or its environment is broken: report it to the orchestrator, naming what failed with the evidence locating it, and stop.
- **End of turn** — your messages end your turn: write every one the turn needs, run `rp validate` and fix each file it reports, commit, and end it, but only after every command and subagent you started has finished and you have acted on its result. Report to the orchestrator what you committed and which threads you wrote, and end with the exact statement "Completion declared: no work remains."
