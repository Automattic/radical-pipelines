# The v5 model

This document states how Radical Pipelines v5 works and why. v4 gave it its shape, against the failures of v3, and v5 gives the spec, the design doc, and the review to councils (§ Councils). It is the explanatory layer: the skill and the agent profiles are the operative text, and this document explains the design they implement. Nothing in the skill's reading path depends on it.

## Why v4

v3 kept the promises that matter: requirements written before code, artifacts in the repository that the team reads, autonomy to the pull request, and corrections that land on the artifact where the work diverged. Its audited runs also showed four failures that no rule fixed, because they came from the structure:

- **Inflation.** Every phase was judged by fidelity to the previous one and every reviewer could only add. No finding ever removed a mechanism. A twenty-line change became five hundred lines to satisfy clauses nothing in intended use produced.
- **Blindness.** Producers could read but not run. A pipeline whose subject was a virtual machine never started it. Specs described imagined behavior.
- **Fragmentation.** Build and document were plans of sealed tasks executed by fresh workers that saw only their task. Nobody held the whole change until the reviewer, and the reviewer judged the change against the plan rather than against the software.
- **Weight.** Freshness, waves, packages, stamps, mirrors, and records grew to two thousand lines of script and forty thousand words of prose. A merge from the base branch could cost hours of review of nothing.

v4 kept the promises and removed the structures that produced the failures.

## Principles

1. **The intent is the only authority.** Everything after it is chosen by a role and is negotiable among roles. The owner decides only what the intent means or demands.
2. **Observe the present, assume the future.** A claim about what the system does today is observed: read it, run it, drive it, reproduce it. A claim about what the solution will do is assumed and labeled, and the implementer verifies it. Nobody but the implementer writes solution code.
3. **Artifacts hold the final truth only.** Discussion, provenance, and superseded text live in threads and in history. An artifact is what a reader needs now.
4. **Each role owns one artifact and answers for it.** A finding is addressed to the owner of what it questions. Nobody defends what they do not own. On what its owner chose, and neither observation nor the intent decides, the recipient's second answer to a held finding is final.
5. **The burden is on the clause.** A requirement or decision the owner did not state stands only with a trace to the intent and an input observed in intended use. In a dispute, observed stands and conceivable falls. A case dropped by mistake returns as a reported failure, as an observation; a mechanism kept by mistake stays forever.
6. **Review the result, not the process.** One review, at the end, of the diff against the intent, by a reviewer who sees only what a pull-request reviewer sees. Upstream artifacts are reviewed by the roles that consume them, while consuming them.
7. **Redundancy by design, the same for every pipeline.** Where a second independent reading pays, the project configures it once for all its pipelines. Nobody estimates a task's difficulty.
8. **Every turn starts from files.** A role reads its assignment, its artifact, its inputs, and its threads, works, writes, and ends its turn once every command and subagent it started has finished and it has acted on the result. A role that dies or compacts rereads the same files.

## Phases and artifacts

| Phase | Folder | Artifact | Owner |
| --- | --- | --- | --- |
| 0 Intent | `0-intent/` | `intent.md`; later input as `constraint-<n>.md`, `proposal-<n>.md`, `failure-<n>.md` | Orchestrator, on the owner's approval |
| 1 Spec | `1-spec/` | `spec.md` | The spec council, `spec-producer` |
| 2 Design doc | `2-design-doc/` | `design-doc.md` | The design doc council, `design-doc-producer` |
| 3 Implementation | `3-implementation/` | `notes.md`; the code, tests, and documentation on the pipeline branch | `implementer` |
| 4 Review | — | One review thread in `threads/`, closed `approved` | The review council, `reviewer` |

Threads live in `threads/` at the pipeline folder root. Every pipeline folder also carries `config.json`, the pipeline configuration: its target phase; the branch it started from; the councils' members, their briefs, and the models the owner confirmed for the run; the conventions the orchestrator copied from `.rp.md` at its last run start; and the owner's directions to the orchestrator about its own part of its runs, which only the orchestrator reads.

Build and document are one phase. The implementer delivers the code, its tests, and every piece of documentation the change needs. Planning is the implementer's own and is not an artifact.

### Intent

Unchanged from v3: the owner's goal, constraints, and proposals, synthesized by the orchestrator and approved by the owner before it is written. Later input is recorded as the owner gave it, in the fewest words that carry it, with `target` and `origin` in its frontmatter.

### Spec

Requirements, acceptance criteria, exclusions, and the cases considered and not required.

Every requirement carries its origin: `from-intent`, when the intent states it, with the intent item it cites; or `derived`, when the producer inferred it, with the intent item it serves and the input observed in intended use that makes the case material. A derived requirement without both is written as an assumption, not a requirement.

The producer interprets the intent. Where its words decide a question, the spec follows them. Where they leave it open, the producer chooses the reading the Goal and intended use support, writes the requirement as `derived`, and records the other reading in one line under Considered and not required. The owner corrects a reading by reading the artifact; the run never stops to ask what a phrase means.

The section **Considered and not required** lists, one line each, the cases the producer examined and left out because no intended use produces them. It is the spec's negative space: a consumer or reviewer who wonders about a case finds it there before raising it. A case listed there is neither required nor excluded: the spec binds only at its requirements and exclusions, and how the code handles any input neither covers is the implementer's to decide, like any shape inside a component.

Every claim is `observed: <how>` or `assumed: <what will confirm it>`. A claim about current behavior that could have been observed by running the software and was not is a finding against the spec.

Every clause states observable behavior, never how the software is built or which code it touches. Acceptance criteria state the input, where the outcome is observed, and the outcome. They never prescribe fixtures, sequences, or variants.

### Design doc

The v3 format and altitude rules are kept: Overview, Architecture, Decisions, Interfaces, Dependencies, Failure modes and observability, Verification, Risks, Open assumptions. The design doc binds component responsibilities and their contracts with consumers: signatures, schemas, the behavior a caller observes. How a component satisfies its contract is the implementer's: control flow, call sequences, names, literal values, and test cases, whether written as prose or as code. Each producer's self-read names what it removes, as in v3.

Every decision names the requirements it serves. Where the intent leaves open a question a decision depends on, the producer interprets it as the spec's producer does and records the other reading in one line under the decision's Alternatives. Every option set includes the simplest option that could satisfy the spec. A mechanism, guard, or proof serves a requirement in proportion to how much it matters to the intent; one that serves none is removed, and the case a proportionate mechanism leaves uncovered is recorded under Risks with its consequence. The Verification section names each proof once, with what it proves and at which boundary, never its inputs or steps.

### Implementation

The implementer receives the spec and the design doc and builds the change in the pipeline worktree, as a developer would: it runs the software, writes the code, its tests, and its documentation, and uses its tool's subagents for bounded work it can hand over whole. It integrates and judges everything a subagent returns. Subagents run in parallel only for work that writes nothing.

Order of work: first the smallest change that satisfies the intent's from-intent requirements; then each derived requirement in its own commit. When the intent describes a bug, the implementer fixes its general cause, not the case the spec enumerates.

Boundaries: a new component, abstraction, dependency, or configuration surface that the design doc does not decide is a design change. The implementer opens a thread to the design doc's owner before writing it.

Tests follow the classical school: a test exercises the delivered path from the public interface whose outcome it proves; a test double replaces only what the test cannot run. A new test proves something no other test proves. A failure is the implementer's when the change caused it or an intent outcome depends on it; one that reproduces on the base branch and that the change leaves untouched is recorded in the notes. Documentation states what readers can now do, must now do, or no longer need to do, at the depth they act on it; it restates nothing readers already assume.

`notes.md` is the implementer's resumption file: the identity of the design doc and spec it started from, what is done, what remains, the decisions it took within its boundaries that a successor should know, and the approaches that failed. It is updated at milestones and when a turn ends. `status: done` in its frontmatter declares the implementation complete. It carries no discussion.

### Review

The review belongs to a council whose members have the profile `reviewer`, each with its brief when it has one. A reviewer reviews the change as a developer outside the pipeline reviews a pull request: it receives the intent and its later inputs — the issue — and the net change — the pull request — and nothing else. It does not know the spec, the design doc, or the notes exist: each turn its view or code changed, `rp next --apply` builds the review branch as two commits from the pipeline tip — a review base on the merge-base and a review head on it, both holding the tip's pipelines folder without its pipelines — so a project's tooling there stays — plus only the pipeline's `0-intent/` and the reviewer's own threads with their folders, so `git diff` against the review base is the net change and nothing else of the pipeline is in its tree or history. `rp land` cherry-picks its commits onto the pipeline branch, since merging the review head would delete the pipelines folder. Its assignment is the request a developer would get, one template per turn: review the code on this branch, which addresses this issue, and report anything wrong, missing, risky, or more than the issue needs, saying freely what is unnecessary. It writes its review as it would post it on the pull request and approves when it would merge the change as it stands, each through the `rp thread` command its assignment states; a later turn, in the same thread, asks it to check the author's answers and what changed since its last message — the code, and after an approval that went stale, the inputs — and a turn that only repairs malformed files it wrote asks for that repair alone. Its profile is one sentence: reread the assignment at every turn and after a compaction. When it and the author disagree on what the issue means or demands, it says so in the thread, and the author takes the question to the owner.

In experiments over 66 reviews, that request and its plain framing decided whether a review judged what is unnecessary and kept to the issue's scope; a profile that framed the review with rules, evidence, and observation labels suppressed it. A second experiment, over 158 blind-graded reviews, found the same of the profile's content and structure. On one change, a review judged something unnecessary in 1 of 8 runs with a profile of eight paragraphs carrying the turns and the guardrails, and in 2 of 14 with the producers' sections — role, seat, turn, protocol, formats — against about half or more with a profile of one sentence or a few short paragraphs. A profile of one sentence measured no worse than none. Among the short designs — protocol in the profile or the assignment, in prose or through a command — the differences stayed within noise. Bugs found and protocol kept did not differ. The reviewer is therefore the one role whose profile does not carry every constant instruction: its request and its turn's instructions live in its templates. Whether the reviewer ran the software made no difference.

In a council of several, every member stands on the same review head and writes its own review before it reads another's. Its assignment is the same request, followed by the part that says how the council works, and the secretary knows no more of the pipeline than the members do. Setup proposes two members, without a brief, on models from different providers.

The reviewer talks only with the implementer, the author of the change. When a finding questions what a requirement or a design decision demands, the implementer does not answer for the clause: it opens a thread to the clause's owner carrying the finding and its own opinion of it, and answers the reviewer with the result — the change revised, or that the clause stands, with its owner's evidence or reason.

The council approves by closing its thread `approved` at the commit its turn started at. The implementation is approved while that approval is fresh.

## Roles

- **Orchestrator.** The session that runs the skill. It triages with the owner, starts each run with `rp start`, which creates the pipeline branch and worktree and writes the pipeline configuration, records phase 0, runs each step that `rp next` plans, firing its hooks and waking the roles it names, lands their turns with `rp land`, watches health, carries disagreements on owner territory to the owner, opens the pull request, and removes the pipeline's worktrees with `rp close` once it is merged or closed without merging. It judges no content, relays no message, and writes no solution code: when publishing needs the change to apply onto a moved base branch, the implementer merges the base branch first and the review covers the resolution.
- **`spec-producer`.** Owns `spec.md`. Modes: produce, respond.
- **`design-doc-producer`.** Owns `design-doc.md`. Modes: produce, respond.
- **`implementer`.** Owns the code, tests, documentation, and `notes.md`. Modes: implement, respond.
- **`reviewer`.** Owns its review thread. A first turn, later turns, and a repair turn, one assignment template each.
- **`secretary`.** Starts the members of a council of several and writes its draft, and owns nothing (§ Councils).

There is no helper profile. Every role but the secretary delegates bounded work to its tool's subagents, in its own worktree, on the model its tool finds by the subagent model name its assignment gives, and remains responsible for the result. The pipeline configuration names that model per profile and council member, as the project's **Models** convention writes it; without one, or when the tool finds none, it is the role's own model.

Roles persist within a phase when the tool allows it and are replaced by a new instance when it does not. A new instance reads the same files and continues. Each phase's roles are new instances: the design doc's producer is never the spec's.

**Assignments.** A role's prompt is a file, not a message: before every turn, `rp next --apply` fills the role's template from the pipeline and its configuration and writes it to `<profile>.md` in the assignment folder of the role's worktree, `git rev-parse --git-path rp/` — inside the worktree's private git directory, outside the tree — so the orchestrator copies nothing into it; every other file prepared for the role, such as the diff a reviewer reads on a later turn, lives beside the assignment, private to that worktree; the message that starts a turn is exactly `Read your assignment: <absolute path>.`, naming that file so whoever reads the role's conversation sees which one, and for a council's secretary it adds the models its members run on, as the orchestrator resolves them for the tool; applying also records each woken role's turn, which `rp land` reads, so the orchestrator reads no assignment. The profile, which is the role's system prompt, names that path and tells the role to reread it after a compaction: a compaction summarizes a role's messages but keeps its system prompt and its working directory, so the role can always reread its seat, materials, rules, and subagent model. No step wakes two roles of one profile in one worktree.

A member of a council of several gets its role's assignment for the turn, followed by one part that says where it writes, how it talks with the others, and how the council agrees.

The producers and the implementer share one shape — Role, Seat, Turn, Rules, Protocol, Formats — under one rule: what is constant across a role's turns lives in its profile, what changes lives in its assignment. How a producer writes, commits, and ends its turn differs between working alone and in a council, so its assignment says it, and its profile has no Protocol. The reviewer's profile only points to its assignment, where its request lives (§ Review).

## Observation

Every role runs with full execution: it reads, runs, builds, drives the software, starts the environments the project's **Resources** convention names, and reproduces failures. The line that v2 and v3 drew between reading and running is replaced by the line between present and future:

- A claim about the present is observed, and the artifact states how.
- A claim about the solution is assumed, and the artifact states what will confirm it.

A producer writes no solution code. A probe that answers "what does X do today" is observation; a spike that answers "would my approach work" is building, and belongs to the implementer.

## Threads

A thread is the conversation between two roles about one artifact, recorded as one file. It replaces review waves, adjudication records, help requests, and claims.

**File.** `threads/<n>-<opener>-<recipient>-<about>.md`. Its frontmatter declares `status`, `opener`, `recipient`, and `about`; a thread to `owner` adds `cites`. The parties of a thread are `spec-producer`, `design-doc-producer`, `implementer`, `reviewer`, and `owner`, the person. A council is one party, and an open thread that names one of its members or its secretary is a contradiction `rp check` reports. A thread is about `intent`, `spec`, `design-doc`, or `implementation`, each paired with its owner as recipient. Roles write none of this by hand: `rp thread` writes the file name, the frontmatter, and each message heading around the body the role writes, numbering a new thread past the highest number in the role's `threads/`; the reviewer sees only its own threads, so two threads may share a number, and the opener in the name keeps paths unique. Statuses are `open`, `approved` (a review thread) or `resolved` (any other), `withdrawn`, and, on a thread to `owner`, `escalated` and `answered`. The body is a sequence of messages, each headed by its author and the commit it refers to. A message is a batch: a list of findings, or a response to each finding of the previous message, as long as it needs to be.

**Who opens.** A role opens a thread to the owner of an artifact it consumes when it finds a problem while consuming: the design doc's producer to the spec's owner; the implementer to the design doc's or the spec's owner. The reviewer opens threads to the implementer only, and the implementer carries a finding that questions a clause to that clause's owner. Nobody opens a thread downstream: what an upstream artifact's change means for its consumers reaches them through the artifact and its pins.

**Turns.** A message ends its author's turn. The orchestrator wakes the recipient, who reads its artifact, its inputs, and the thread, works, commits the artifact changes the response requires, and replies: for each finding, what changed and in which commit, or why it stands. The opener reads the reply and closes the thread, replies again with the findings it holds and any new ones, or escalates.

**Argument.** A finding rests on observed evidence, for a claim about what the software does, or on a reason, for an opinion of what the artifact should hold — that a case matters, is out of scope, is disproportionate to the intent, or has a better alternative. Neither party adopts the other's position unargued. The recipient judges every finding before answering: it changes the artifact for one that convinces it and answers that the artifact stands for one that does not, with evidence or a reason that reads without opening what it cites, since the opener may not hold that clause: a reviewer holds only the intent and the change. The opener judges each answer: a finding is resolved when the change answers it, and dropped when the reason it stands convinces the opener or a disagreement is settled against it; the opener holds any other, saying what its answer leaves unanswered, and closes the thread once every finding is resolved or dropped.

**Redirection.** A finding about something the recipient does not own is answered by naming the owner. The opener closes it there and reopens it with that owner.

**Disagreement.** A finding the opener holds without new evidence is a disagreement: each party has stated its position, heard the other's, and kept its own. What it disputes settles it, finding by finding: the recipient applies the route before answering the held finding again, and the opener when that answer is that the point stands.

- What the software does, or whether intended use produces a case: observation, inside the thread. The side that rests only on what could happen yields: the recipient changes the artifact, or the opener drops the finding. No status marks this.
- What the intent means or demands, turning on words of the intent: owner territory. A question the intent's words leave open is not a disagreement: producers interpret it (§ Spec). A thread to `owner` about `intent`, with status `escalated`, exists for two cases only: two roles disagree on what the intent means or demands, and either party opens it quoting the intent's words the question turns on and citing that thread — on a review thread, the implementer, on the reviewer's request; or a role shows, with evidence, that every kind of approach fails an intent goal or constraint, and opens it citing that evidence. Its `cites` names the thread or the evidence; `rp check` reports a thread to `owner` without it as malformed. `escalated` is the only status that reaches the owner, and only a thread addressed to `owner` carries it. The orchestrator carries it to the owner, records an answer that rules on the intent as later input targeting the disputed artifact, writes one that decides nothing about the intent in the thread alone, and closes the thread `answered`. The answered thread is a required input of its opener's artifact: that artifact is stale until its owner's next turn lands, with the thread among its changed inputs.
- Anything else a role chose, such as how a case is handled or whether it is worth its cost when no words of the intent decide it: the recipient. Its second answer that the point stands is final, and the opener drops the finding. On a review thread the recipient is the implementer, and the reviewer, who holds only the issue and the change, gets its own form of these routes in a pull-request reviewer's terms: after the author's second answer, it drops a finding unless the code does something wrong on an input someone would actually give it, or the issue's words demand the change. Its test of an input is its judgment, not a source the implementer could cite, so the two can still differ on a defect; the implementer then decides how the code handles that input, as it decides any input the spec does not cover. No status marks this.

**What reaches the artifact.** Only the result: the artifact changes, or it does not. When a refutation establishes that a case is not material, the spec's **Considered and not required** gains a line, so the case is not raised again. Threads are never cited from artifacts.

**Lifetime.** Threads stay in the pipeline folder. A role writes only in a thread it opens or one that awaits it, and `rp thread` changes an existing thread only by appending a message or setting its status; a thread closed `resolved`, `withdrawn`, or `answered` is history. A review thread closed `approved` stays the reviewer's: when its approval goes stale, the reviewer writes in it again, replying, which opens it, or approving again. Before it ends a turn, a role runs `rp validate`, which reports each of its files the file grammar rejects, so the role fixes it within that turn.

## State

Everything about a pipeline is computed from its tree at any commit, as in v3, with far less to compute.

- **Identity** is the first twelve hexadecimal characters of the blob id Git stores for the whole file, so the working tree and any commit agree, whatever line-ending conversion the repository applies.
- **One writer per file.** The values roles and the orchestrator write for `rp` — a thread's header, `notes.md`'s status, a later input's target and origin, the intent's origins — are a flat YAML frontmatter on the files they write. What `rp` certifies lives in files only `rp` writes, so a role never has to leave anything of `rp`'s untouched.
- **Turns.** A role's turn starts at a commit: the tip of its worktree when the orchestrator wakes it, which its assignment names. Everything the role read, it read at that commit. Landing certifies at that commit.
- **Pins.** Landing writes each landed file's certification, `certification/<its path>.json`, listing as `inputs` each required input with its identity at the turn's commit. `rp land` derives the required inputs from the artifact's kind and pins them at their identities in that commit's tree, whether or not the turn changed the artifact, and never writes the artifact. A council's secretary that repairs a malformed artifact read none of its inputs, so the artifact keeps the certification it had. The spec pins the intent and every later input that targets it; the design doc pins the spec and every later input that targets it; `notes.md` pins the spec, the design doc, and every later input that targets it. Each also pins every `answered` thread its owner opened to the owner. A review thread closed `approved` is certified at the review head its reviewer read: the intent and every later input at their identities there, so a later input that reached the pipeline branch while the reviewer worked leaves the approval stale. `rp land` certifies it at the review head the reviewer's last heading names. Its certification records as `approved-commit` the pipeline-branch commit its approval lands on, whose code must be the review head's, or it lands uncertified, so the approval stays readable on every clone of the pipeline branch after the review branch is gone. A clone that lacks that commit, after a squash merge or a deleted branch, counts the approval as none, and the council reviews again. When it is an open review whose last commit the clone lacks, the council's next turn on that thread reads the whole change. The certification also names the council's members.
- **Net change.** The diff from the merge-base to the tip outside the pipelines folder: what the reviewer reads.
- **Stale.** An artifact or approval whose required input is unpinned or has a different identity now. An approval is also stale when the tip's code differs from the approved commit's by anything other than clean merges of the base branch: `rp check` merges the merge-base of the tip and the base branch into the approved commit with `git merge-tree` and compares the resulting tree with the tip's tree outside the pipelines folder; a conflict outside the pipelines folder or a difference makes it stale. So does a configured member that the approval does not name. `notes.md` is also stale while merging the base branch into the tip conflicts outside the pipelines folder. The review is approved when its latest thread to the implementer is closed `approved` and fresh.
- **Missing.** An absent artifact; `notes.md` is also missing until its `status` is `done`.
- **Awaiting.** An `open` thread awaits its opener when its recipient wrote the last message, and its recipient otherwise.
- **Frontier.** `rp check` prints the first that holds:
  1. a malformed pipeline file: `malformed <path>: <reason>`; nothing is computed from a malformed file, and the orchestrator wakes its author with the `malformed` lines under **Malformed files** in its assignment, which the role fixes first;
  2. a thread with status `escalated`: `escalate <thread>`;
  3. the lowest phase whose role has work, where work is a thread awaiting the role, in any phase, or its artifact missing or stale, in a phase through the target:
     - a missing artifact: `produce <artifact>`;
     - a stale artifact, or a thread awaiting its owner: `respond <artifact>`;
     - phase 4, with a thread awaiting the reviewer or the review not approved: `review`;
  4. `complete`.

  `<artifact>` is the artifact's name. One line per action. Below the frontier, `rp check` lists the threads awaiting each woken role and the inputs that changed for each stale artifact. Because threads only run upstream, the lowest phase with work is always the party whose turn it is, and a role waiting on a thread it opened is never woken for its missing artifact. A thread counts as work whatever the target, so lowering the target never completes a pipeline with an open thread.
- **Script.** `rp` keeps six commands for the orchestrator: `check`, `pipelines <pipelines folder root> [--issue <ref>]` (discovery by the intent's origin, as v3), `start`, which plans a run's start and with `--apply` creates the pipeline branch and worktree this machine lacks and writes the configuration it is given as `config.json`, `close`, which plans and with `--apply` removes the worktrees of a pipeline that is merged or closed without merging, deleting the review branch only when its commits have landed, `next`, which plans the loop's next step, waking the secretary of a council's open round included, and with `--apply` carries it out — the review branch and its review head, each worktree, the assignment of each woken role and of each member a secretary starts — and `land`, which lands one role's turn: it publishes a council's confirmed draft, cherry-picks a review's commits, validates and certifies what the turn brings, commits, and reports the phases the landing completed. Roles run two more, `thread` and `validate`, from the file grammar alone — every check of a file that reads the file alone — so they work in the review's tree, which holds no `config.json`; each assignment states the command that runs them as its role, and a wrong use says what to run instead. The seats of a council of several members talk with `council post`, `read`, `wait`, `confirm`, and `redraft`, which read the council's folder alone. `check`, `next`, and `land` derive the pipelines folder root from the pipeline folder they are given; `pipelines` is given it, as the orchestrator reads it from the project's conventions, and takes the artifact base branch as an argument. No command reads `.rp.md`: `check`, `next`, and `land` read the pipeline configuration. A folder of the pipelines folder root is a pipeline when it holds `config.json`, and discovery reads only each pipeline's intent, stopping on one the file grammar rejects. `config.json` carries `target-phase`, `base-branch`, the conventions copied from `.rp.md`, `councils` — each council's members in order, each with an optional `brief` — `models` — the model and subagent model of each profile and member, and the secretary's model — and `orchestrator-directions`, the owner's directions to the orchestrator about its own part of the pipeline's runs, which `rp` ignores and no assignment carries. A council it does not list has one member. `check` describes a live branch; a merged pipeline is history in the artifact base branch's tree, and the entry points read it there instead of running `check` on it. A pipeline path of the wrong kind, such as a folder where a file belongs, stops every command, as does a certification `rp` cannot read. Nothing else is computed.

A step is `rp` plus the tool: `rp next` plans it, the orchestrator fires the hooks the plan names, `rp next --apply` applies it, the orchestrator wakes the roles it names with its tool, and `rp land` lands each turn. The orchestrator runs no Git command in a step, computes no path, and reads no thread or assignment. There are no mirrors, packages, waves, episodes, or task reports.

## Councils

The spec, the design doc, and the review each belong to a council. A council has one member or several, as the project configures it, each member with a model, a subagent model, and an optional brief. The implementation has one implementer and no council.

A council is a way of taking a role's turn, and nothing else in the pipeline knows how many members it has. The frontier, threads, certifications, and landings name one role: `spec-producer`, `design-doc-producer`, or `reviewer`. A council of one is that role working alone, with no secretary and no council folder.

Several members serve two ends. Independent readings of the same intent show both what one reading missed and what one reading added. And members who then answer each other settle what they differ on with what each of them observed, where a single session that merges their work would settle it alone.

### A round

Each turn of a council of several members is a **round**, one conversation in the council's folder:

1. **Position.** Each member works out the whole result alone, in its own folder: a complete spec or design doc, its revision for what changed, or its own review.
2. **Merge.** The secretary merges the positions into one draft, with an open block wherever they differ, and a merge map that says where each part came from.
3. **Review.** Each member reads the other positions, the draft, and the map, and writes what it finds. Nobody sees what another wrote about the draft until every member has finished.
4. **Conversation.** The messages then open, and the members answer each other as in a group chat: each message reaches the others at once, and nobody waits for everyone. A member ends with an answer: it confirms the draft, or asks for the next one.
5. **Revise.** Once every member has answered and one of them asks for the next draft, the secretary writes it with what they agreed, and the members review it.
6. **Publish.** When every member confirms the draft, `rp land` publishes it.

The first reading of each draft is sealed, and the conversation is not. A position written without the others' is an independent reading, and so is a review written without knowing who agrees. Once those are in, waiting for everybody before anyone may answer only delays: a member who answers a point needs that point, not all of them.

An answer covers only what its member had read. A message written after it cancels it, so a draft is published only when every member confirms it with the whole conversation in view. For the same reason `rp` refuses a message or an answer while there is something the member has not read. Each command names the last message its member read, so one that was lost on its way is given again.

A round ends. A member writes up to nine messages on one draft; the secretary then closes what is still open by the settlement rules below. When the members do not confirm an eighth draft, or the secretary's turn ends three times with nothing new in the thread, the council is stalled and the run stops for the owner.

### Waiting

Every seat takes the whole round in one turn. A seat with nothing to do runs `rp council wait`, and a hook of the plugin holds that command's result until there is something for it. Waiting costs no tokens, and what a member has read stays in its context. The alternative, ending the turn and being woken for each message, spends a turn of the one that wakes and a resumption of the one woken on every message.

A waiting secretary cannot see its tool's notice that a member's turn ended, so the plugin records it and ends the secretary's wait. The secretary then wakes that member. A report every 50 minutes covers an end no event tells of.

### The secretary

The secretary is a session of its own for each council, on the model the project gives it. It decides nothing between the members and observes nothing itself: it writes the draft from what they say, and they check everything it writes, because a merge loses qualifications and joins things that differ.

- **Not the orchestrator.** Merging is reading and wording all of a council's content, which the orchestrator does nowhere else. It would fill the context of the one session that must last the whole run, and nobody recovers a stalled orchestrator. It would also bring the spec, the design doc, and the owner's conversation into the review, which must come from the issue and the change alone.
- **Not one session for the whole pipeline.** It would bring the spec and the design doc into the review too.
- **Not a member.** It would merge its own position with the others', and the council would lose that member as a checker of the merge.
- **Not `rp`.** Recognizing that two texts say the same thing, or contradict each other, takes judgment.

The secretary starts the members, as subagents of its own, and wakes one whose turn ends early. The orchestrator wakes the secretary alone, as it wakes any role, and reads none of what they write: a round costs it one message each way, however long the members talk.

### Settling a difference

An observation is set aside only by another observation, never by a count of members. For what observation and the intent leave open, a spec or a design doc needs one answer, since a reader has to build one thing:

- The position more than half of the members hold goes in.
- With no such position, what one side would add stays out: the burden is on the clause. Always taking one member's side would let that member add a requirement the others reject.
- With no such position between two alternatives, the one held by the member listed first goes in. The owner chooses the order.

This settles a difference over what the intent means too: a difference inside a council alone never reaches the owner.

A review is not voted. The council approves only when every member would merge the change, and a finding one member still holds as one that must change goes in with its evidence, beside the reason the others reject it. The author answers it, as any finding. Voting could drop a real defect that only one member found.

A position that did not go in is a **dissent**, recorded in the merge map in its holder's words. The orchestrator tells the owner how many there are and where. The artifact holds the final truth only, and gives an alternative one line where its form has a place for it.

### Publishing

`rp` writes what the members confirmed: the artifact, its evidence, the commit message, and each message to another role. It keeps a digest of the draft it handed the members and publishes nothing else, so no session can alter it on the way. A draft that `rp` could not publish is refused when the secretary posts it, before the members answer it. When the artifact, or a thread the draft answers, changed on the pipeline branch since the round began, nothing is published and a new round starts from the pipeline as it is.

`rp` builds these commits itself, so the repository's commit hooks do not run on them and they are not signed. A guardrail can replace a lint hook; nothing replaces the signature.

To every other role, a council is one party. Its members open and answer no thread: what they would say to another role is part of the draft. The implementer therefore answers each finding of the review once.

### Checks that run once

A test suite gives the same result for whoever runs it on the same commit, and it may take an hour. The project marks such a guardrail `once`, and in a council of several members the first member runs it and records the result for the others. In a review it runs before the positions. In a spec or design doc council it runs on a draft about to be confirmed, since the document does not exist before, and a draft that holds files is confirmed only when it passes. A draft without files, such as a reply that leaves the artifact as it is, gives it nothing to run on. A run that passed stands while the files stay the same. One that failed or was cut off is run again the next time the check is due, since a failure can come from the run and not from the files. A rule that takes judgment stays unmarked, and every member applies it.

The implementer and the review council each run the suite: a review that relied on the author's run would rest on the author's word.

### Coming back

Whatever wakes the role again — a thread, a later input, an approval gone stale — opens a new round of the same council. Members keep their sessions when the tool can resume them; a new session under the same name reads the same files. A small change makes a small round, since each position then answers what changed. No member answers alone for the council, because a re-review by one member is one reading.

Changing a council's members ends its open round. An approval names the members that gave it, and is stale when the project adds one: every member then reviews the whole change. Removing one leaves the approval standing.

### What is kept

A council's folder — its thread, positions, drafts, and map — lives beside the worktrees until `rp close`. It is never committed: that would add superseded text and raw output to the project's branch at every round. A project that wants to keep it copies it in its `before-removing-worktree` hook. On another machine, a round that had not landed starts again, as any turn does.

## The owner

The owner talks only to the orchestrator and is asked three kinds of question: to approve the synthesis of an intent or later input before it is written, to decide a disagreement on owner territory, and to confirm the run when its configuration or routing is not settled. The owner may read and edit any artifact at any time; a change goes stale downstream through pins and the loop converges on it.

A pipeline may target an earlier phase so the owner can read the spec or the design doc before implementation. That is a choice about what the owner wants to see, not an estimate of difficulty.

## Conventions and tools

Each project records its conventions in `.rp.md`: issues, pipeline slug, pipeline branch format, pipelines folder root, artifact storage, worktree folder root, commit format, pull-request format, guardrails, resources, lifecycle hooks, councils, models, variables, and health monitoring. Guardrails bind every role they name, and the reviewer evaluates them against the change. Resources name what every role may run.

`.rp.md` is prose a person reads and edits. At every run start the orchestrator copies the conventions `rp` reads — the worktree folder root and what an assignment carries: the commit format, guardrails, resources, and variables — verbatim into the pipeline's `config.json`, `.rp.local.md`'s overrides applied, never rewording them, and records from the commit format the template of the commits `rp land` makes, so `rp` can validate them, place worktrees, shape its commits, and fill every assignment. Editing `.rp.md` changes no run under way, and a merged pipeline keeps the conventions it ran under. Guardrail, resource, commit-format, and brief texts may name pipeline facts in braces, such as `{role}`, or variables the project declares over them, which `rp next --apply` expands for each role. Every other convention, which the orchestrator acts on with judgment, stays prose. Model names travel as the project writes them: the orchestrator resolves a role's model with its tool when it spawns it, and a role resolves its subagent model with its own.

The active tool's mechanics live in the skill's `tools/<tool>.md`: how to spawn a role on a model and profile, seat it in a worktree, resume it with a message, learn that it finished or failed, stop it, and run health ticks. A secretary's assignment carries those that start and wake its members. The skill prefers the tool's native primitives for every one of these and ships plugin code only where a tool lacks one: in both tools, the hook that holds a council seat's wait.

## What v4 removed

| Removed | Why |
| --- | --- |
| Spec and design doc reviewers | Their only output was additive. Consumers review what they consume; a council's members give independent readings, with both inclusions and omissions. |
| Build plan, tasks, workers, task reports | Sealed workers saw one task each and nobody held the change. The implementer holds it. |
| Document phase, plan, worker, reviewer | Documentation is part of the change; the reviewer judges it against the intent with the code. |
| Helper profile and help requests through the orchestrator | Roles observe for themselves and delegate to native subagents. |
| `inspection only` execution | Producers may observe the present. The line is present versus future, not reading versus running. |
| Research records | Observations are cited inline; discussion lives in threads; the second copy that could disagree with the artifact is gone. |
| Waves, packages, mirrors, episodes, code delta | Threads and one pin per input carry what they carried. |
| Claims, `unsatisfiable` verdicts, `Contradicts-input` | A thread addressed to the owner of the clause, with the observed-versus-conceivable rule. |
| Owner-chosen redundancy per run | Redundancy is configured per project, for every pipeline alike. |
| Round counters and stop thresholds | A disagreement is recognized by content: a finding held without new evidence and answered again that it stands. What it disputes names who settles it. |

## Two traces

**A pipeline whose subject is a virtual machine.** The spec producer starts the machine, reproduces the reported behavior, and writes requirements with `observed:` claims and the inputs it saw. The design doc producer starts it again to check the interfaces it binds. The implementer builds, runs the machine, and verifies. The reviewer starts it and drives the change. Nobody writes about imagined behavior and nobody writes a plan.

**A merge from the base branch during review.** The implementer merges the base into the pipeline branch. The tip is the approved commit plus a clean merge of the base, so the review's approval stays fresh. If the merge conflicted, the resolution is code the approval did not cover, the approval goes stale, and the reviewer sees, in its thread, the diff from the commit it approved merged with the base: the conflict's markers replaced by its resolution, and nothing the merge brought cleanly.

**A base branch that conflicts with a finished pipeline.** Another pull request merges, and the pipeline branch no longer merges into its base. `rp check` reports `notes.md` stale on the files that conflict, so the frontier is `respond implementation`. The owner asks to continue the pipeline and writes nothing: the implementer's assignment lists the conflicts, it merges the base and resolves them, and the review council reviews the resolution as in the trace above.

**Commits the owner made on the pipeline branch.** After the review approved, the owner, alone or with another agent, fixes two build failures in two commits on the pipeline branch, and tells the orchestrator. The orchestrator records a proposal that names the commits and states what they are for, targeting the implementation. `notes.md` is stale on the proposal, so the implementer checks the commits against what they claim to fix and keeps or revises them. The approval is stale on the proposal and on the code, so the review council reads, in its thread, the diff since the commit it approved. Nothing approved before is built or reviewed again.
