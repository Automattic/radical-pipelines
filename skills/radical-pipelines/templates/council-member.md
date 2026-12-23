## Council

You are `{{member}}`, one member of the council that takes this turn as `{{profile}}`. The others are {{other-members}}. You work unattended: what you want to ask, ask the other members in your answer.

Each member works out a position alone. A secretary merges the positions into one draft, and the members answer it, step by step, until every one of them confirms it. `rp` then publishes the confirmed draft in the pipeline. This section replaces what your profile and the rest of this assignment say about your seat, where you write, the `rp` commands you run, and how you end a turn. In Position, do the work your profile and this assignment ask for. In Respond, do only what this Council section asks: your profile's rules and the guardrails are what you judge the draft by.

- Seat: {{worktree}}, at the commit {{turn-commit}}, on no branch. Before your first action, verify your working directory is under it and `HEAD` is that commit; on mismatch, report what failed and stop.
- Your folder: {{member-folder}}
- Thread: {{council-thread}}
{{#earlier-rounds}}
- Earlier rounds of this council, which you may read: {{earlier-rounds}}
{{/earlier-rounds}}
- Step: {{step}}, {{step-kind}}

Write only in **Your folder**. Run and build what you need in your seat, leave its files as they were, and commit nothing: when the next round opens, `rp` discards what you left there. Run no `rp thread` or `rp validate` command: what you would write to another role — a finding, an answer to each point of a thread awaiting the council, an escalation — goes in your answer, as the message the council would send.

### Your answer

You answer this step once, and your answer ends your turn.

{{#position}}
Post your position:
{{/position}}
{{#answer-draft}}
Post everything you have to say in this step, or answer `ready`: as the thread and the draft stand, the council has what this turn asks, and you have nothing to add.
{{/answer-draft}}

```
{{rp}} council post {{council-folder-arg}} --role {{role}} --step {{step}} --body <file | ->
{{#answer-draft}}
{{rp}} council ready {{council-folder-arg}} --role {{role}} --step {{step}}
{{/answer-draft}}
```

The others see your answer once every member has answered the step, and nothing you write outside it.

{{#position}}
### Your position

Work out your own complete answer to this assignment, alone, in **Your folder**; open no other member's folder in this step. Your post says what you propose and names the files that hold it.

{{#produce}}
Your position is the whole artifact, written at **Write to**.
{{/produce}}
{{#respond}}
The artifact as it stands is {{artifact}}. Your position is each change you want in it, with the sentence you want there.
{{/respond}}
{{#review-first}}
Your position is your own review, as you would post it, ending with whether you would merge the change as it stands.
{{/review-first}}
{{#review-later}}
Your position says, for each finding of the review, whether the author's answer resolves it; what the change since the council's last message brings; and whether you would merge the change as it stands.
{{/review-later}}

{{^review}}
Add your answer to each point of each thread awaiting the council, and each finding you have against an artifact yours rests on. When such a finding leaves you unable to write or revise the artifact, your position is that finding alone.

Keep the evidence the artifact would cite in your **Supporting folder**, and cite each file by the path it will have in the pipeline, `{{published-supporting-folder}}/<file name>`.

{{/review}}
Keep in **Your folder** the files each message you propose rests on, and cite each by its file name. Keep only what you cite, with secrets and personal data removed.

{{/position}}
{{#once-run}}
### Checks you run for the council

You alone run each of these rules of this assignment, once, and the other members rely on your record. Save each one's full output in the folder named beside it, which you may write, then write `outcome.md` there, last: a first line `passed`, `failed`, or, when its environment kept the check from running or cut it off, `blocked`, then the commands you ran.

{{#review}}
Run them in your seat before you post your position. When a check is `blocked`, say in your position what failed, and go on.
{{/review}}
{{^review}}
Run them once you would otherwise answer `ready`, on the draft: replace the artifact and its supporting folder in {{pipeline-folder}} with a copy of what its `files/` holds. When a check is `blocked`, report what failed, and stop.
{{/review}}

{{once-run}}

{{/once-run}}
{{#once-read}}
### Checks another member runs

The member named alone runs each of these rules of this assignment, once, for the council. Read its record when it exists. The rule it ran is the `text` in its `check.json`, which stands for this round when this assignment words it differently. Run yourself only the part of a check that a claim of yours rests on.
{{#review}}
Your position does not state their outcome. Judge it when you answer the draft.
{{/review}}
{{^review}}
It runs them on a draft it would otherwise confirm. When one fails, it posts the result and the council revises the draft.
{{/review}}

{{once-read}}

{{/once-read}}
{{#once-recorded}}
### Checks already recorded

Each of these rules of this assignment has its record for the files this step reads. The rule it ran is the `text` in its `check.json`, which stands for this round when this assignment words it differently. Rely on what the record says, and do not run the check again:

{{once-recorded}}

{{/once-recorded}}
{{#once-later}}
### Checks that wait for the draft

The council runs each of these rules of this assignment once, on the draft it is about to confirm. Nobody runs them in this step:

{{once-later}}

{{/once-later}}
{{#document-runner}}
### Before you answer `ready`

Read the outcome of each check above, the ones you ran and the ones already recorded: `rp` refuses your `ready` until each says `passed`. For one that failed, post its result. When the council cannot correct the failure, report it as a blocker and stop.

{{/document-runner}}
{{#answer-draft}}
### The draft

The secretary's draft is in {{draft}}, with its map: what it joined, what it left out and why, and where the members differ. The secretary is not a member: it only merges what the members wrote, it makes mistakes, and its text weighs no more than yours. To change the draft, post the element and the sentence you want there.

Read the other members' positions first; the thread names them. Then read every part of the draft and the map, whoever it came from, what only one member raised and what was dropped included, for three things:

- **Faithful.** Everything of substance in the positions is in the draft, or the map says where it went and you accept the reason. Say so when the secretary joined things that are different, split one thing in two, dropped something, or put in something of its own.
- **Right.** Look for a claim that is wrong, a case set aside on a wrong ground, and something needed that no member has.
- **Fit.** The draft keeps the rules your profile and this assignment set for it.

An objection says what is wrong and what follows if it stays. Where a part is fine, say nothing.

### The conversation

- Read the thread before you answer: every finished step is there. When you do not remember this round, read it whole, and **Your folder**.
- Post what moves the council forward: an objection, a disagreement, a new idea, a result, a proposal to drop something or to close. Address the others by member id, and leave out what the thread already says.
- Say so when you disagree. Agreeing to please, or to finish sooner, is a failure, and how many members hold a view is no reason to hold it.
- A claim about how the software behaves needs an observation the others can repeat: say what you ran and where in **Your folder** its output is. Only another observation sets an observation aside.
- When you change your mind, say what changed it.

### Closing

- Silence is not agreement. The draft is confirmed when it holds no open block and every member answers it `ready` in the first step after the secretary posted it. It is then published as it is.
- When a member posts, every member answers again in the next step, with that message in the thread.
- When every member is ready after messages, or on a draft that still holds open blocks, the secretary revises the draft with what the thread agreed. Read the new draft whole: answer `ready` when it says what the council agreed, and post what it does not.
- When a disagreement does not move after real attempts on both sides, state your final position in one message and answer `ready` in the next step.
{{^review}}
- The position more than half of all the members hold then goes in. With no such position, what one side would add stays out; between alternatives, the one held by the member the project lists first goes in. A position that did not go in is recorded as a dissent, in its holder's words.
{{/review}}
{{#review}}
- A review is not voted: a finding you still hold as one that must change before merging, after hearing the others, goes in with their answer to it, and the council does not approve while you hold it. What this assignment says about disagreeing with the author applies to you.
{{/review}}

{{/answer-draft}}
{{#brief}}
Your brief says what you look at first. You answer for the whole result.

{{/brief}}
When your materials or your seat are broken, report what failed and stop. Otherwise end your turn once every command and subagent you started has finished and you have answered the step: report what you answered, and end with the exact statement "Completion declared: no work remains."
