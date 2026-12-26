# State

Everything about a pipeline is computed from its tree at any commit. `rp` — `node <this skill's folder>/scripts/rp.mjs` — computes what this file defines, with these commands:

- `rp check <pipeline folder> [--ref <ref>] [--json]` reports each phase through the target, and with `--json` which are complete, and prints the frontier (§ The frontier). `--ref` reads the pipeline at that commit instead of the working tree.
- `rp pipelines <pipelines folder root> --base <artifact base branch> [--issue <canonical issue reference>]` lists the repository's pipelines, or only the issue's (§ Discovery). Pass the absolute path of the **Pipelines folder root** convention in the main checkout; the artifact base branch comes from the **Artifact storage** convention.
- `rp start <pipeline folder> --branch <pipeline branch> --config <file>` prints the plan that starts a run and changes nothing: the pipeline branch and worktree to create, the `config.json` to write from `<file>`, the lifecycle hooks around them, and the pipeline folder in the pipeline worktree. With `--apply`, it carries the plan out.
- `rp next <pipeline folder>` prints the plan of the loop's next step and changes nothing: the frontier, the turns to land first, the worktrees and branches to create, move, or remove, each role to wake with its seat, model, phase, resources, and **Assignment**, the members a council's secretary starts, and the lifecycle hooks the step fires. While the round of a council of several members is open, the step is the round's (§ Councils). With `--apply`, and `--tool <tool>` for such a council, it carries the plan out and records each woken role's turn; applying again repeats nothing done. The review branch holds a **review base**, the merge-base's tree, on the merge-base, and a **review head** on it, the tip's tree; in both, the pipelines folder root is the tip's without its pipeline folders, plus the pipeline's `0-intent/` and the reviewer's own threads with their folders, so the diff between them is the net change and the review council sees nothing else of any pipeline.
- `rp land <pipeline folder> --role <role>` lands a role's turn (§ Certification) and prints the phases its landing made complete. For the secretary of a council of several, it records that the turn ended.
- `rp close <pipeline folder> --branch <pipeline branch>` prints what a pipeline that is merged or closed without merging leaves to remove, and changes nothing: the worktrees of the review and of the councils' members, the review branch when its commits have landed, the councils' folders, last the pipeline worktree, and the lifecycle hooks around them. With `--apply`, it removes them. It keeps the pipeline branch.
- `rp thread open`, `reply`, `close`, and `escalate`, and `rp validate`, are the roles': a role writes its threads with the first four (§ Threads) and checks its own files with `rp validate` before it ends a turn, each run as its **Assignment** states.
- `rp council post`, `read`, `wait`, `confirm`, and `redraft` are how the members and the secretary of a council of several talk, as their **Assignments** state.

Every command derives the repository from the path it is given; `check`, `next`, and `land` take the pipelines folder root to be the parent of the pipeline folder, which `next` and `land` take in the pipeline worktree; `start` and `close` take its path in any worktree, such as the main checkout, with the pipeline branch.

`rp check` is the only source of the frontier, which `rp next` prints as `rp check` computes it. When what you see in the tree disagrees with what `rp check` reports, or the frontier names something this skill gives you no way to dispatch, stop and tell the owner the skill has a defect; never work around it.

## Files

Paths are relative to the pipeline folder.

| Path | Contents | Written by |
| --- | --- | --- |
| `config.json` | The pipeline configuration (§ Pipeline configuration) | You |
| `0-intent/intent.md` | The intent (`../entries/intent-format.md`) | You, on the owner's approval |
| `0-intent/constraint-<n>.md`, `0-intent/proposal-<n>.md`, `0-intent/failure-<n>.md` | Later input (`../entries/intent-format.md` § Later input) | You, on the owner's approval |
| `1-spec/spec.md` | The spec | `spec-producer` |
| `2-design-doc/design-doc.md` | The design doc | `design-doc-producer` |
| `3-implementation/notes.md` | The implementer's resumption file; the code, tests, and documentation live outside the pipelines folder | `implementer` |
| `threads/<n>-<opener>-<recipient>-<about>.md` | A thread (§ Threads) | Its parties |
| `certification/<path>.json` | The certification of the file at `<path>` (§ Certification) | `rp land` |

The **artifacts** are `spec.md`, `design-doc.md`, and `notes.md`. Later inputs, threads, and the frontier name them `spec`, `design-doc`, and `implementation`, and the intent `intent`. The files in this table are the pipeline state; `rp` ignores every other file in the pipeline folder.

## Terms

- **Identity** — the first 12 hexadecimal characters of the git blob id of the whole file: the id Git stores for it, so the working tree and a commit agree.
- **Pin** — `<path>@<identity>`.
- **Later input** — a constraint, proposal, or failure file. Its `target` names the artifacts it targets, each by name with an optional `#<id>`.
- **Required inputs** — what an artifact or an approval consumes:

  | File | Required inputs |
  | --- | --- |
  | `1-spec/spec.md` | `0-intent/intent.md`; every later input targeting it; every `answered` thread its owner opened |
  | `2-design-doc/design-doc.md` | `1-spec/spec.md`; every later input targeting it; every `answered` thread its owner opened |
  | `3-implementation/notes.md` | `1-spec/spec.md`; `2-design-doc/design-doc.md`; every later input targeting it; every `answered` thread its owner opened |
  | A review thread closed `approved` | `0-intent/intent.md`; every later input |

- **Turn commit** — the tip of a role's worktree when `rp next --apply` writes its assignment, before you wake it. The assignment names it, and the role reads its materials at it.
- **Stale** — an artifact or an approved review thread with a required input that its certification leaves unpinned, or pins at an identity that differs from the current one. An approved review thread is also stale when the tip's code differs from its approved commit's by anything other than clean merges of the base branch: `rp check` merges the merge-base into the approved commit with `git merge-tree` and compares the resulting tree with the tip's tree outside the pipelines folder; a conflict outside the pipelines folder or a difference makes it stale. So does a configured member of the review council that its certification does not name. An approval whose approved commit the clone lacks, as after a squash merge, is no approval. `notes.md` is also stale while merging the base branch into the tip conflicts outside the pipelines folder.
- **Missing** — an artifact whose file is absent; `notes.md` is also missing until its `status` is `done`.
- **Base branch** — `config.json`'s `base-branch`: the branch the pipeline started from, which it takes updates from. **Merge-base** — the merge-base of the inspected tip with the base branch.
- **Net change** — `git diff <merge-base> <tip>` outside the pipelines folder: what the reviewer reads.
- **Owner territory** — what the intent means or demands: its Goal, its constraints, and `0-intent/constraint-<n>.md`. Proposals and reported failures are investigated and adopted or refuted with evidence. Everything after the intent is chosen by a role and settled between roles. An owner's answer that rules on what the intent means or demands is a constraint or a proposal, as the owner rules, whose `origin` names the thread it answers and whose `target` names the disputed artifact or clause. An answer that states a fact and decides nothing about the intent, such as that the obstacle the thread reports is gone, is written in the thread alone. Either way the answered thread is a required input of its opener's artifact, so the opener reads the answer on its next turn.

## Frontmatter

The values `rp` reads from a file you or a role writes are its frontmatter: YAML between `---` lines at the top of the file, one `<key>: <value>` per line, each value text on one line. Quote a value that starts with `#` or another YAML indicator, or holds ` #` or `: `, as in `issue: "#368"`; `rp check` reports any other YAML as malformed.

- The intent: its origins (`../entries/intent-format.md` § Origins).
- A later input: `target` and `origin` (`../entries/intent-format.md` § Later input).
- `notes.md`: `status`.
- A thread: its header (§ Threads).

The pipeline configuration, the spec, and the design doc carry no frontmatter.

## Certification

`rp land` alone writes `certification/<path>.json`, `rp`'s certification of the artifact or approved review thread at `<path>`: each required input pinned at its identity in the turn commit's tree, and on an approval its approved commit and the members of the council that gave it, left out when they are the one member `default`. **Landing** a role's turn is one command, `rp land <pipeline folder> --role <role>`. It verifies the turn's commits are on the role's branch, and validates the pipeline files they change as `rp check` will read them on the pipeline branch. It brings the review branch's commits after its review head onto the pipeline branch by cherry-pick. It certifies the role's artifact, when it exists, at its turn commit, whether or not the turn changed it, and every review thread the turn closed `approved` at the commit its reviewer's last heading names, the review head on a review turn. A secretary's Repair leaves the artifact's certification as it was. It commits everything. The approved commit is the pipeline commit that holds the approval; an approval whose code there is not the review head's lands uncertified, so the council reviews again. A malformed file, a conflict, or a branch that lacks the turn commit stops it, and nothing lands.

The role of a council of several members has written nothing when its turn lands: `rp land` first publishes the draft the members confirmed, committing its artifact and its messages to other roles exactly as confirmed. When the artifact, its supporting folder, or a thread the draft writes in, with its folder, has changed on the pipeline branch since the round opened, it prints `superseded <role> <path>` for each, publishes nothing, and ends the round.

## Threads

A thread is the conversation between two roles about one artifact, in one file: `threads/<n>-<opener>-<recipient>-<about>.md`. Roles write threads with `rp thread`, which numbers a new one past the highest number in the role's `threads/`; the reviewer sees only its own threads, so two threads may share a number. The file name matches the header.

Its header is its frontmatter; only a thread to `owner` has `cites`:

```yaml
---
status: open | approved | resolved | withdrawn | escalated | answered
opener: <role>
recipient: <role>
about: intent | spec | design-doc | implementation
cites: <thread path | evidence path>
---
```

- **Roles** — the parties of a thread are `spec-producer`, `design-doc-producer`, `implementer`, `reviewer`, and `owner`, the person. A council is one party, whatever its members: an `open` thread whose opener or recipient is a member or a secretary is malformed. The reviewer opens review threads and escalations alone: a thread it opens about `spec` or `design-doc` is malformed. `about` and `recipient` pair as `intent`–`owner`, `spec`–`spec-producer`, `design-doc`–`design-doc-producer`, `implementation`–`implementer`. The opener is any role but `owner`.
- **Messages** — in the body, each headed `## <role> — <commit>`, written by the opener, the recipient, or, for an owner's answer, by you as `owner`.
- **Thread folder** — `threads/<n>-<opener>-<recipient>-<about>/`, beside the thread: the files its messages attach, each message's in `<m>/`, `<m>` its number in the thread. `rp thread` copies them there and lists their paths in the message.
- **Awaits** — an `open` thread awaits its opener when its recipient wrote the last message, and its recipient otherwise.
- **Status** — the opener closes a review thread `approved` and any other `resolved`, or either `withdrawn`. A reviewer writes again in its approved review thread: a reply opens it, and a close approves it again. `escalated` is only the status of a thread to `owner` about `intent`, which a role opens for a disagreement on what the intent means or demands, citing the thread it comes from, or for evidence that every kind of approach fails an intent goal or constraint, citing that evidence; you close it `answered` once the owner's answer lands (`loop.md` § Owner escalation). Any other disagreement has no status: it resolves inside its thread.
- **Review thread** — a thread the reviewer opens to `implementer` about `implementation`. The review is **approved** when its highest-numbered review thread is `approved` and fresh.

## Councils

A **council** takes the turns of one role and owns its result: the spec council is `spec-producer`, the design doc council `design-doc-producer`, and the review council `reviewer`. The frontier, threads, certifications, and landings name that role, the **council's role**, whatever its members.

- **Member** — a session of the council's profile, with an id, a model, a subagent model, and an optional brief. A council's one member works alone, under the council's role.
- **Secretary** — in a council of several members, the session of the profile `secretary` that starts the members and writes the council's draft from what they say. It is not a member. You wake and land the secretary; it wakes the members and sees to them until the round ends.
- **Seats** — the members and the secretary of a council of several, each with a role name of its own: `<profile>-<member id>` and `<profile>-secretary`.
- **Round** — one turn of the council's role taken by several members: one conversation, in one turn of each seat.

A round goes like this:

1. **Position** — each member works out the whole result alone.
2. **Merge** — the secretary merges the positions into a draft, with an open block wherever they differ.
3. **Review** — each member reviews the draft alone. Once every member has finished, their messages open to all.
4. **Conversation** — the members answer each other freely, each message reaching the others at once, up to nine messages of a member on one draft. Each member ends with an answer: it confirms the draft, or asks for the next one. A message written after an answer cancels it, whoever wrote it. A draft with open blocks cannot be confirmed.
5. **Revise** — once every member has answered and one of them asks for the next draft, the secretary writes it with what they agreed, and the members review it. It **settles** instead, closing also what is still open by the rules of its profile, once a member has written nine messages, or on open blocks nobody wrote about.

The draft is **confirmed** when every member's answer confirms it. The secretary's turn then ends, and the next plan names the council's role to land.

While a round is open, `rp next` plans it whatever the frontier says, but for a `malformed` one: it wakes the secretary, who goes on from where the thread stands. The secretary alone repairs its council's malformed files, in a turn that belongs to no round. Each later turn of the role is a new round of the same council.

A round is **stalled** when its secretary has ended three turns in a row with nothing new in the thread, or when the members do not confirm an eighth draft: `rp next` prints `stalled <council's role> <council folder>: <reason>` and wakes nobody. The next `rp start --apply` continues it: the secretary is woken again, or, after eight drafts, the round ends, so that the next plan opens a new one that reads the pipeline as it is then.

## Pipeline configuration

The pipeline configuration is `config.json` at the pipeline folder root, one JSON object in the schema of `../../scripts/README.md` § `config.json`: the configuration the tree is produced under, and everything `rp` reads about the pipeline.

Record it at every run start, through `rp start`, and at no other moment from the conventions:

- `worktree-folder-root`, `commit-format`, `guardrails`, `resources`, and `variables`: what the conventions state as they stand then, `.rp.local.md`'s overrides applied, replacing what an earlier run start recorded. A convention they do not set is absent.
- `landing-commit-format`: the template of the commits `rp land` makes, holding `{subject}` where each commit's subject goes, as the Commit format convention has your commits read; absent when it says nothing of them.
- `target-phase`: the phase the run continues through, 1 to 4.
- `base-branch`: the branch the pipeline branch starts from: the unmerged pipeline's branch it starts from, else the artifact base branch, as for a merged pipeline's new branch. Fetch and fast-forward it to its upstream before triage runs `rp check`, before branching from it, and before merging it into the pipeline branch.
- `councils` and `models`: each council's members, in the order the owner listed them, with their briefs, and the models and subagent models the owner confirmed, from the Councils and Models conventions.
- Keep `target-phase`, `base-branch`, `councils`, and `models` as they are unless the owner asks to change them, while confirming the run or during it.
- `orchestrator-directions`: what the owner tells you about how to do your own part of the pipeline's runs that no other key and no convention records, such as to keep the pipeline branch local. One entry per direction, in the owner's words; keep every entry the owner has not withdrawn. No role reads it: route whatever a role must act on through triage (`../entries/triage.md`).

Copy each text and value character for character as the conventions write it, its placeholders unexpanded: a guardrail's rule, a resource's text, the commit format, a member's brief, the worktree folder root, and each variable's template. Record every guardrail and resource under its name, with the profiles it binds, and a guardrail's `once` mark. Never summarize or reword.

Member ids are unique in their council, start with a lowercase letter or digit, and continue with those or hyphens; `secretary` names no member. A council the configuration does not list has one member without an id or a brief; the review's counts as `default`.

`config.json` remains with a merged pipeline, holding the conventions of its last run start. It does not say whether a run is in progress; to know that, check which roles are running through your tool's mechanics. Write and commit every configuration change before acting on it. Changing the ids or the order of a council's members ends its open round: stop its members and its secretary first.

## Names

- **Pipeline slug** — the pipeline's identifier, derived from its issue per the **Pipeline slug** convention: one path segment, a valid git ref, without `_`. A new pipeline's slug names no other pipeline of the issue and no folder in the pipelines folder root of the commit its branch starts from, and its pipeline branch exists neither locally nor remotely: while either fails, it appends `-2`, `-3`.
- **Pipeline folder** — `<pipelines folder root>/<pipeline slug>/`. A folder of the pipelines folder root is a pipeline folder when it holds `config.json`; anything else in the root, such as a project's pipeline tooling, is not a pipeline.
- **Pipeline branch** — where the pipeline's commits land: the **Pipeline branch format** convention applied to the slug; work on a merged pipeline appends `_<n>`. Its worktree, the **pipeline worktree**, is at `<worktree folder root>/<pipeline branch>` when `rp start` creates it. Every role without a worktree of its own sits there.
- **Review branch** — `<pipeline branch>-review`, at the review head built from the pipeline tip, with its worktree at `<worktree folder root>/<pipeline branch>-review`. The reviewer sits there, or the secretary of a review council of several. That name is `rp`'s: `rp next` resets any branch that has it to the review head, and `rp close` removes the branch and the worktree that has it checked out.
- **Member worktrees** — in a council of several, each member's, at the round's commit and on no branch: `<worktree folder root>/<pipeline branch>-<spec | design-doc | review>-<member id>`. When a round opens, `rp next --apply` creates it, or returns it to a clean tree at that commit, discarding what the member left there.
- **Council folder** — `<worktree folder root>/.council/<pipeline branch>/<profile>/<round>/`, one per round, never committed, until `rp close`. It holds what the round's seats write: among it the thread, one file per entry in `thread/`; the secretary's draft, `draft/`; and its merge map, `map.md`, which records where each part of the draft came from and each **dissent**, a position that did not go in.
- **Assignment folder** — the folder `git rev-parse --git-path rp/` resolves to in a worktree: inside its private git directory, outside the tree. It holds what is prepared for the roles seated there: their assignments, the diff `rp next --apply` writes for a reviewer's later turn, and your scratch about them.
- **Assignment** — `<profile>.md` in the assignment folder of the role's worktree: the role's template, filled by `rp next --apply`. No step wakes two roles of one profile in one worktree.
- **Turn record** — `rp`'s own record of each woken role's turn and of the step's phases, which `rp next --apply` writes and `rp land` reads: `rp-turns/<pipeline branch>.json` in the repository's common git directory, naming the pipeline folder and the council folder of the open round. `rp start` creates it, and `rp close` removes it unless it keeps a branch with commits that never landed. `rp` moves and removes only the branches and worktrees the record holds.
- **Instance names** — `<pipeline slug> <profile>[ <member id>]`, the member's id for a seat of a council of several; `<pipeline slug> <council's profile> secretary` for a secretary.
- **Supporting folders** — a role's evidence folder: `1-spec/spec/`, `2-design-doc/design-doc/`, and `3-implementation/notes/` beside their artifacts.
- **Ids** — `<prefix>-<word>-<n>`: the prefix names the artifact — `intent`, `spec`, `design-doc` — and the word the concept. An item is declared by the line `<id>: <text>`; its content follows until the next declaration or heading. The intent originates `constraint`, `context`, and `proposal`, plus `intent-goal` for its Goal section; the spec `requirement`, `acceptance-criterion`, `exclusion`, and `assumption`; the design doc `decision` and `assumption`. An id is never renumbered or reused.

## The frontier

`rp check <pipeline folder>` reads `config.json` and prints the frontier: the first of these that holds, one line per action.

1. A malformed pipeline file → `malformed <path>: <reason>`. Nothing is computed from a malformed file.
2. A thread with `status: escalated` → `escalate <thread>`.
3. The lowest phase whose role has work — a thread awaiting the role, in any phase, or its artifact missing or stale, in a phase through the target. `<artifact>` is the artifact's name:
   - the artifact missing → `produce <artifact>`;
   - the artifact stale, or a thread awaiting its owner → `respond <artifact>`;
   - phase 4: a thread awaiting the reviewer, or the review not approved → `review`.
4. Otherwise → `complete`.

Below the frontier, `rp check` lists the threads awaiting each woken role and the changed inputs of each stale artifact. A missing or malformed configuration, a certification it cannot read, a base branch that does not resolve, or no merge-base stops the command.

## Discovery

Every live pipeline is a pipeline folder at some branch tip; every merged one is in the artifact base branch's tree. After `git fetch`, `rp pipelines --issue` finds the pipelines for an issue, reading only each pipeline's intent:

1. Collect the tree id of every pipeline folder at each branch tip, but at the review branches that turn records hold.
2. Keep the pipelines whose tree id differs from every id that folder ever had in the artifact base branch's history: those are the live ones.
3. Read their `0-intent/intent.md` and the artifact base branch's. An intent that is missing, or that `rp check` would report malformed, stops the command, naming the intent and the reason.
4. Keep those whose intent's `issue` names the issue.

Branch and folder names are not used to find pipelines; only the intent's origins are. `rp check --ref` then reads each live pipeline at its tip.
