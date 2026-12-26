# The loop

You enter from triage with a pipeline folder, branch, and worktree; `config.json` holds the pipeline configuration. Start health monitoring (`../conventions/health-monitoring.md`), then repeat § One step until the frontier is `complete` or `escalate`, or a council is `stalled`. Lifecycle hooks fire at their moments (`../conventions/lifecycle-hooks.md`). `state.md` defines every term and frontier line used here, and `../../scripts/README.md` § `next` every line of a plan.

Throughout the run:

- Address worktree files by absolute path.
- Pass every `rp` command the pipeline worktree's absolute pipeline folder; it derives the repository from that argument and needs no `cd`.
- Run every Git operation through `git -C <worktree>`.
- Follow every entry of `orchestrator-directions` (`state.md` § Pipeline configuration): read them from `config.json` when the run starts and when your context was compacted. Add each such direction the owner gives during the run, and commit it.

## One step

To plan, apply, wake, and land, you run no Git command, open no thread or assignment, and pass only the pipeline folder and the paths the plan prints.

1. **Plan.** Run `rp next <pipeline folder>`. When the plan names turns to land, land each (step 5), then plan again.
2. **Apply.** Apply the plan (`../conventions/lifecycle-hooks.md` § Applying a plan), passing `--tool <tool>`, the name of your tool's file in `tools/`, then fire each `phase-started`.
3. **Stop or fix.** On `escalate`, the step ends at § Owner escalation; on `complete` or `stalled`, at close-out (`close-out.md`). A `fix` line names a malformed phase-0 file: fix it as you record phase 0, outside the step, and plan again.
4. **Wake.** Wake each role a `wake` line names (§ Waking a role). A `member` line names one that its council's secretary starts: you never start or message it.
5. **Land.** While roles work, end your turn with health monitoring active; their reports and health ticks resume the run. A role has ended its turn when its report ends with "Completion declared: no work remains." or reports a blocker (§ Waking a role). After any other report the role is still working: wait for it. Land one role at a time. When a role ends its turn:
   - A role that reported a blocker is not landed: repair what it names, and the next step wakes it again for the same work.
   - Otherwise run `rp land <pipeline folder> --role <role>`, the role `reviewer` between `before-landing-review` and `after-landing-review`. Fire `phase-completed` for each phase it prints, then give the owner a one-line report naming the role, what changed, and anything worth surfacing. The turn of a council's secretary gets no report; its council's landing does, adding the number of dissents and the map's path from the secretary's report. When a compaction lost that report, take both from the map in the council's last council folder (`state.md` § Names).
   - When `rp land` prints a `superseded` line, the council's draft was not published: fire no `after-landing-review`, tell the owner which path changed and that the council takes the turn again, and go on.
   - When `rp land` stops, nothing landed and `after-landing-review` does not fire. A stop on malformed files is repaired by the next step, which wakes their author; on any other stop, tell the owner its message; the run stops through close-out.
6. **Repeat.** Once every role the step woke has ended its turn, and you ran `rp land` for each that reported no blocker, go to 1.

A blocking `before-` hook that fails keeps its action from happening — the plan is not applied, or the turn not landed — and the run stops through close-out.

## Waking a role

- Spawn, seat, resume, and stop roles per `tools/<tool>.md`. Seat each role in the worktree its plan names, under its instance name (`state.md` § Names), on the model name the plan names resolved per `tools/<tool>.md` § Models, or on your own model when the plan names none.
- The message that starts a turn, spawn and resume alike, is exactly `Read your assignment: <the assignment path the plan names>.`. When the plan names a secretary's members, add to its message, for each `model` its `member` lines name, `` Pass `<the name>` as `<what it resolves to>`. ``, when one names none, `` The orchestrator's model is `<yours>`. ``, and for each `subagent-model` they name that `.rp.md` maps for your tool, `` The subagent model `<the name>` is `<what .rp.md maps it to>`. ``
- Wake a role by resuming its instance when `tools/<tool>.md` can resume it with a message. Spawn a new instance when the role has none or it is gone, when the tool cannot resume the role, and, for a role that works alone, when your context was compacted. After your context was compacted, find a council's secretary as `tools/<tool>.md` says and resume it; when you do not find it, establish that it is gone or stopped before you spawn a new instance. Fire `before-spawning-agent` and `after-spawning-agent` around each spawn; those the plan names for a secretary's members go around waking the secretary, whether it spawns them or resumes them.
- When you message a running role, say only what is yours to say — the repairs you made, the permissions you granted, the results of checks you ran — and what it does next. Your view of the work never goes in a message: roles reach each other only through threads.
- A **blocker** names something the role was given that failed it — its materials, its seat, or the seat's environment. When you cannot repair it, the run stops through close-out, with what the role reported. A role that reports the wrong seat is stopped and replaced by a new instance in the right one; when your tool cannot seat it there, the run stops through close-out.

## Owner escalation

A thread with `status: escalated` asks the owner what the intent means or demands. Fire `escalation-raised`; the run stops through close-out with the dossier: the thread and what its `cites` names, verbatim, and the intent items and artifact clauses they cite. Explain the choice and its consequences in the owner's terms.

Record an answer that rules on what the intent means or demands through `../entries/intent-format.md` § Later input, as `state.md` § Owner territory defines it, and commit it. Then append to the thread a message headed `## owner — <that commit>` naming the input's path, set its `status` to `answered`, and commit. For an answer that decides nothing about the intent, the message holds the owner's answer and its heading names the tip.
