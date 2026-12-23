## Council

### This step

{{#position}}
- Step: {{step}}, {{step-kind}}, which opens a round: read this whole assignment, and post your position.
{{/position}}
{{#confirming}}
- Step: {{step}}, {{step-kind}} to a new draft: when you want no change in it, run `council confirm`, and it is published as it is once every member has. Otherwise post every change you want in it. A post never confirms it, even one that says it does.
{{/confirming}}
{{#open-blocks}}
- Step: {{step}}, {{step-kind}}. This new draft has open blocks: post your version of each and every other change you want. It cannot be confirmed.
{{/open-blocks}}
{{#later-respond}}
- Step: {{step}}, {{step-kind}}. This draft cannot be confirmed. Run `council redraft` as soon as the thread holds every change you want, including your version of each open block, even though this draft lacks them. This asks for the next draft without confirming this one. When every member runs it in the same step, the secretary writes the thread's changes into the next draft. Post only what the thread still lacks: even a post that agrees asks for discussion.
- Draft: {{draft}}
{{/later-respond}}
{{^later-respond}}
{{^position}}
- Draft: {{draft}}. Read it whole, as **The draft** says.
{{/position}}
{{/later-respond}}
{{#all-apply}}
- Guardrails every member applies in this step: {{all-apply}}
{{/all-apply}}
{{#once-run}}
- Guardrails you run in this step: {{once-run}}
{{/once-run}}
{{#once-read}}
- Guardrails you do not run in this step: {{once-read}}
{{/once-read}}
{{#once-later}}
- Guardrails nobody runs in this step: {{once-later}}
{{/once-later}}

{{#once-run}}
You alone run them, once, for the whole council, and you alone write each one's record, in the folder named beside it: its full output, then `outcome.md`, last, with a first line `passed`, `failed`, or, when its environment kept the check from running or cut it off, `blocked`, then the commands you ran.
{{#review}}
Run them in your seat before you post: `rp` refuses your position until each has an outcome. When one is `blocked`, say in your position what failed.
{{/review}}
{{^review}}
Run them once you would otherwise confirm the draft. First replace the artifact and its supporting folder in {{pipeline-folder}} with a copy of what the draft's `files/` holds. `rp` refuses `council confirm` until each says `passed`. Post the result of one that failed. When one is `blocked`, or the council cannot correct a failure, report it as a blocker and stop.
{{/review}}

{{/once-run}}
{{#once-read}}
Rely on each one's record once it exists: its `outcome.md` holds the outcome. Run yourself only the part of one that a claim of yours rests on.
{{#position}}
{{#runner}}
Your position states the outcome each record holds.
{{/runner}}
{{^runner}}
Your position does not state their outcome. Judge it when you answer the draft.
{{/runner}}
{{/position}}

{{/once-read}}
{{#position}}
Answer once, which ends your turn:
{{/position}}
{{#open-blocks}}
Run `council redraft` only when the thread already holds all you want.
{{/open-blocks}}
{{^position}}
The step takes one of these two commands, not both, and it ends your turn:
{{/position}}

```
{{rp}} council post {{council-folder-arg}} --role {{role}} --step {{step}} --body <file | ->
{{#confirming}}
{{rp}} council confirm {{council-folder-arg}} --role {{role}} --step {{step}}
{{/confirming}}
{{#open-blocks}}
{{rp}} council redraft {{council-folder-arg}} --role {{role}} --step {{step}}
{{/open-blocks}}
{{#later-respond}}
{{rp}} council redraft {{council-folder-arg}} --role {{role}} --step {{step}}
{{/later-respond}}
```

### Your council

You are `{{member}}`, one member of the council that takes this turn as `{{profile}}`. The others are {{other-members}}. You work unattended: put any question to the other members in your answer. They see it once every member has answered the step, and nothing you write outside it.

Each member works out a position alone. A secretary merges them into one draft, and the members answer it, step by step, until every one of them confirms it. `rp` then publishes it in the pipeline. The Council section replaces what your profile and the rest of this assignment say about your seat, where you write, the `rp` commands you run, and how you end a turn.
{{^position}}
In Respond, do only what the Council section asks.
{{/position}}

- Seat: {{worktree}}, at the commit {{turn-commit}}, on no branch. Before your first action, verify your working directory is under it and `HEAD` is that commit.
- Your folder: {{member-folder}}
- Thread: {{council-thread}}
{{#earlier-rounds}}
- Earlier rounds of this council, which you may read: {{earlier-rounds}}
{{/earlier-rounds}}
{{#subagent-model}}
- Subagents: in every subagent call, pass as the model the one your tool finds by the name `{{subagent-model}}`, because the owner asks for it.
{{/subagent-model}}
{{#brief}}
- Your brief says what you look at first. You answer for the whole result.
{{/brief}}

Keep what you write in **Your folder** or the records of the guardrails you run. Run and build what you need in your seat, leave its files as they were, and commit nothing: when the next round opens, `rp` discards what you left there. Run no `rp thread` or `rp validate` command: what you would write to another role — a finding, an answer to each point of a thread awaiting the council, an escalation — goes in your answer, as the message the council would send.

{{#position}}
### Your position

Do the work your profile and this assignment ask for, in **Your folder**; open no other member's folder yet. Your post says what you propose and names the files that hold it.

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
{{^position}}
### The draft

The draft holds what `rp` will publish: in `files/`, the artifact and its evidence; in `messages/`, each message to another role. The first line of a message is its command, not its text, and `rp` replaces `<this-commit>` with the commit's hash. `map.md` is a history nobody publishes: what the secretary joined, what it left out and why, and where the members differ. The secretary is not a member: it makes mistakes, and its text weighs no more than yours.

Read the other members' positions first; the thread names them. Then read every part of the draft and the map, what only one member raised and what was dropped included, for:

- **Faithful.** Everything of substance in the positions is in the draft, or the map says where it went and you accept the reason. Say so when the secretary joined things that are different, split one thing in two, dropped something, or put in something of its own.
- **Right.** Look for a claim that is wrong, a case set aside on a wrong ground, and something needed that no member has.
- **Fit.** The draft keeps the rules your profile and this assignment set for it, guardrails included.

To change the draft, post the element and the sentence you want there. For an open block, `OPEN-<n>`, post your version. An objection says what is wrong and what follows if it stays. Where a part is fine, say nothing.
{{^review}}
Once a posted draft gives an id, it is never renumbered or reused, also when its element is dropped.
{{/review}}

### The conversation

- Read the thread before you answer: every finished step is there. When you do not remember this round, read it whole, and **Your folder**.
- Post what moves the council forward: an objection, a disagreement, a new idea, a result, a proposal to drop something. Address the others by member id, and leave out what the thread already says.
- Say so when you disagree: an answer without a message accepts what you could read and did not answer. Agreeing to please, or to finish sooner, is a failure, and how many members hold a view is no reason to hold it.
- A claim about how the software behaves needs an observation the others can repeat: say what you ran and where in **Your folder** its output is. Only another observation sets an observation aside.
- When you change your mind, say what changed it.
- When a disagreement does not move after real attempts on both sides, state your final position in one message and run `council redraft` in the next step.
{{^review}}
- The position more than half of all the members hold then goes in. With no such position, what one side would add stays out; between alternatives, the one held by the member the project lists first goes in. A position that did not go in is recorded as a dissent, in its holder's words.
- This settles a difference over what the intent means too: only a disagreement over it with another role, or evidence that every kind of approach fails the intent, is escalated.
{{/review}}
{{#review}}
- A review is not voted: a finding you still hold as one that must change before merging, after hearing the others, goes in with their answer to it, and the council does not approve while you hold it. What this assignment says about disagreeing with the author applies to you.
{{/review}}

{{/position}}
When your materials or your seat are broken, or not what this assignment says, report what failed and stop. Otherwise, once every command and subagent you started has finished and you have answered the step, report what you answered, and end with the exact statement "Completion declared: no work remains."
