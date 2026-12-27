# `rp`

`rp` computes a pipeline's state from its files and names the frontier, discovers pipelines, starts each run — the pipeline branch, its worktree, and the pipeline configuration — plans and applies each step of the loop — its branches and worktrees, a council's round, and the assignment of each woken role and of each member a secretary starts — lands each turn, certifying what it landed, and removes the worktrees of a closed pipeline. A role writes its threads and checks its own files with it, and the seats of a council of several members talk with it. It needs Node and Git 2.38 or later (for `git merge-tree --write-tree`), nothing else. The path argument selects the repository and worktree, whatever the process directory, against which every relative path resolves. [State](../reference/run/state.md) is the specification; this file is the exact grammar, but for the council folder, whose files and rules are in the header of `council.mjs`.

```text
node rp.mjs check <pipeline folder> [--ref <commit>] [--json]
node rp.mjs pipelines <pipelines folder root> --base <artifact base branch> [--issue <ref>] [--json]
node rp.mjs start <pipeline folder> --branch <pipeline branch> --config <file | -> [--apply]
node rp.mjs next <pipeline folder> [--apply] [--tool <tool>]
node rp.mjs land <pipeline folder> --role <role>
node rp.mjs close <pipeline folder> --branch <pipeline branch> [--apply]
node rp.mjs council post <council folder> --role <seat> --body <file | -> [--read <n>] [--open]
node rp.mjs council read <council folder> --role <seat>
node rp.mjs council wait <council folder> --role <seat> [--read <n>]
node rp.mjs council confirm <council folder> --role <seat> [--read <n>]
node rp.mjs council redraft <council folder> --role <seat> [--read <n>]
node rp.mjs thread open <pipeline folder> --role <role> --about <spec | design-doc | implementation> --body <file | -> [--evidence <file | folder>]...
node rp.mjs thread reply <pipeline folder> --role <role> --thread <thread file> --body <file | -> [--evidence <file | folder>]...
node rp.mjs thread close <pipeline folder> --role <role> --thread <thread file> --status <approved | resolved | withdrawn> [--body <file | ->] [--evidence <file | folder>]...
node rp.mjs thread escalate <pipeline folder> --role <role> --cites <thread path | evidence path> --body <file | -> [--evidence <file | folder>]...
node rp.mjs validate <pipeline folder> --role <role> [--file <path>]
```

Each command accepts only its options and one positional argument. A command that cannot read what it needs, or is used wrongly, prints `rp: <reason>` to stderr and exits 1. A command line the command does not take, such as an unknown option or a missing argument, is followed by the command's form; every other wrong use of `thread` and `validate` is followed by what to run instead. Otherwise it exits 0, whatever the frontier.

## Pipeline files

A pipeline folder is `<pipelines folder root>/<pipeline slug>`, a folder of the root that holds `config.json` at its top level; any other content of the root, such as tooling, is not a pipeline. `check`, `next`, and `land` take the pipelines folder root to be the parent of the pipeline folder they are given; `pipelines` is given it.

`rp` reads these files of a pipeline folder and ignores every other file:

| Path | What it is | Frontmatter keys |
| --- | --- | --- |
| `config.json` | Pipeline configuration (§ `config.json`) | none: the file is JSON |
| `0-intent/intent.md` | Intent | `issue`, `starts-from`, `re-attempts`, each optional |
| `0-intent/constraint-<n>.md`, `proposal-<n>.md`, `failure-<n>.md` | Later input | `target`, required; `origin`, optional and not interpreted |
| `1-spec/spec.md` | Spec | no frontmatter |
| `2-design-doc/design-doc.md` | Design doc | no frontmatter |
| `3-implementation/notes.md` | Implementation notes | `status` |
| `threads/<name>.md` | Thread | `status`, `opener`, `recipient`, `about`; `cites` on a thread to `owner` (§ Threads) |
| `certification/<path>.json` | The certification of the file at `<path>` (§ Certification) | none: the file is JSON |

A key outside the table, or frontmatter on a file that carries none, makes the file malformed. `rp` reads these values from the frontmatter alone; the body is free text.

### Frontmatter

A frontmatter is the lines between a first line `---` and the next line `---`; either may end in CRLF, and the closing one may end the file. It holds this YAML subset, a flat map of single-line text values:

- Each line is blank or `<key>: <value>`, starting at column 0. `<key>` starts with a letter or digit.
- A plain value is the text written, without surrounding spaces and tabs. A value in single or double quotes is the text between them. Every value is text, including one YAML would read as a number, a boolean, or null, such as `368` or `true`; an empty value is empty text.
- A file whose frontmatter has no closing line, an indented line (a nested map or a multi-line value), a list item, a comment line, a line that is no `<key>: <value>`, or a key given twice is malformed. So is a value YAML would read as other text or as structure: one holding a comment (` #`, or `#` first, as in an unquoted issue reference `#368`), a flow collection (`[`, `{`), an anchor (`&`), an alias (`*`), a tag (`!`), a block scalar (`|`, `>`), a quoted value holding an escape (`\` in double quotes, `''` in single quotes) or followed by text, or a plain value YAML rejects: one starting with `%`, `@`, `` ` ``, `,`, `]`, or `}`, starting with `-`, `?`, or `:` followed by a space or alone, or holding `: ` or ending with `:`. The reason names the key and the construct, or the line.

Quote a value that starts with one of those characters, such as `issue: "#368"`.

### Identity

A file's identity is the first 12 hexadecimal characters of the git blob id of the whole file, frontmatter included: at a commit, the id its tree records; in the working tree, the id `git add` would store for the file at its path, after the clean filters and line-ending conversion its attributes, configuration, and index entry select, so a file committed with CRLF keeps it under `core.autocrlf`. Git computes it on a copy of the worktree's index, writing no object and leaving the index untouched. An unmodified working tree has the identities of `HEAD`'s tree.

### `config.json`

The pipeline configuration (`../reference/run/state.md` § Pipeline configuration), one JSON object:

```json
{
  "target-phase": 4,
  "base-branch": "main",
  "worktree-folder-root": ".worktrees",
  "landing-commit-format": "{subject} (orchestrator)",
  "commit-format": "Use imperative mood.\n\n- `Add spec (spec-producer)`",
  "guardrails": { "tests": { "text": "Run `npm test` and confirm it passes.", "profiles": ["implementer", "reviewer"], "once": true } },
  "resources": { "staging": { "text": "The staging site `{agent}.example.com`.", "profiles": ["implementer", "reviewer"] } },
  "variables": { "agent": "{pipeline-slug}-{role}" },
  "councils": {
    "spec-producer": [{ "id": "demands", "brief": "Read the intent for what it demands." }, { "id": "omits", "brief": "…" }],
    "reviewer": [{ "id": "general" }, { "id": "security", "brief": "…" }]
  },
  "models": {
    "spec-producer": { "model": "large", "subagent-model": "small" },
    "spec-producer-demands": { "model": "other-large" },
    "implementer": { "model": "large" },
    "reviewer-security": { "model": "other-large", "subagent-model": "other-small" },
    "secretary": { "model": "large" }
  },
  "orchestrator-directions": ["Keep the pipeline branch local."]
}
```

- `target-phase`, required: an integer from 1 to 4. Phase 4 is review.
- `base-branch`, required: a revision that resolves to a commit.
- `worktree-folder-root`, required: the folder holding the worktrees, a branch's at `<folder>/<branch>` and a council member's as § Plan says, and the council folders, in `.council/` (§ Rounds); a non-empty string; a relative one resolves against the main checkout's root, the first worktree `git worktree list` records.
- `landing-commit-format`: the template of each commit `rp land` makes, a non-empty string holding `{subject}` and no other placeholder (§ Placeholders); `{subject}` is replaced by the commit's subject. Without it, the commit's message is its subject alone.
- A **text** is a string holding more than whitespace, its lines separated by newlines: `commit-format`, a guardrail's or a resource's `text`, and a member's `brief`. An assignment carries it as written, its placeholders expanded.
- `guardrails` and `resources`, by name: each entry holds its text and `profiles`, a non-empty list of `spec-producer`, `design-doc-producer`, `implementer`, and `reviewer`. A guardrail may also hold `once`, true or false: a council of several members runs one marked true once for all of them (§ Checks that run once).
- `variables`, by name: each a template, a non-empty string whose placeholders name pipeline facts only. A name matches `[a-z][a-z0-9-]*` and is no pipeline fact.
- `councils`, by `spec-producer`, `design-doc-producer`, or `reviewer`: each a non-empty list of the profile's **members**, in the owner's order, each holding its `id` and an optional `brief`. An id matches `[a-z0-9][a-z0-9-]*`, is unique in its council, and is not `secretary`. A profile `councils` leaves out has one member without an id; the reviewer's counts as `default`.
- `models`, by profile; by the name `<profile>-<member id>` of a member the run has, `reviewer-default` while `councils` leaves the reviewer out; by `secretary`; and by `<profile>-secretary` for a council of several members. Each entry holds an optional `model` and `subagent-model`, each a non-empty model name; a secretary's holds `model` alone.
- A member's model is the `model` of its own entry, else of its profile's; its subagent model is the `subagent-model` of its own entry, else of its profile's. A secretary's model is that of `<profile>-secretary`, else of `secretary`. Any may be none.
- `orchestrator-directions`: a list of strings, the owner's directions to the orchestrator about its own part of the pipeline's runs. `rp` validates it and otherwise ignores it: no assignment carries it.

No other key exists at any level; `lanes` and `consolidation-briefs` are rejected naming the changelog entry that migrates them. `check`, `next`, and `land` read the file where they read every pipeline file, and validate it whole. A missing `config.json` stops them, `rp: cannot read <path>: missing`, as does a missing intent. A file that is not one JSON object, or that breaks these rules, stops them with `rp: <path>: <reason>`, naming a malformed entry as `<key>.<name>…`, a member by its place, as in `councils.reviewer[0]`.

### Certification

`land` alone writes `certification/<path>.json`, the certification of the artifact or approval at `<path>`, relative to the pipeline folder. It is a JSON object holding only:

- `inputs`: a list of `<path>@<identity>`, one per pinned file, with paths relative to the pipeline folder. A pin may name the intent, a later input, an artifact, or a thread.
- `approved-commit`, on an approval only (§ Threads): the full hash of its approved commit (§ Net change and approval).
- `members`, on an approval only: the ids of the members of the council that gave it, in order. An approval without it was given by the one member `default`.

| What is certified | Required inputs |
| --- | --- |
| `1-spec/spec.md` | `0-intent/intent.md`; every later input targeting it; every `answered` thread its owner opened |
| `2-design-doc/design-doc.md` | `1-spec/spec.md`; every later input targeting it; every `answered` thread its owner opened |
| `3-implementation/notes.md` | `1-spec/spec.md`, `2-design-doc/design-doc.md`; every later input targeting it; every `answered` thread its owner opened |
| An approval | `0-intent/intent.md`; every later input |

- **Stale**: a required input is unpinned, or pinned at an identity that differs from the current one. A file without a certification is stale on each required input. Pins of other files are checked for grammar only. At target phase 3 or 4, `notes.md` is also stale while `git merge-tree --write-tree --name-only <tip> <base branch>` conflicts on a path outside the pipelines folder root; conflicts inside it are ignored. A merge's conflicts are the files it leaves unmerged and the paths its `CONFLICT` messages name.
- **Missing**: the file is absent. `notes.md` is also missing until its `status` is `done`.
- **Fresh**: neither.

`check` reads the certification of each artifact and approval present, in the working tree or at `--ref` alike, and never another file under `certification/`. A certification that is a symlink or not a regular file, a folder where it belongs, a file where its folder belongs, invalid JSON, a key outside those above or a missing one, an ill-formed or repeated pin, a pin naming no pinnable path, an `approved-commit` that is no full commit hash, or `members` that is no non-empty list of member ids, each once, stops the command: `rp: <path>: <reason>`, with no frontier.

### Later input

A later input's `target` is `<artifact>[#<id>][, <artifact>[#<id>]]...`. Each `<artifact>` is an artifact's name: `spec` for `1-spec/spec.md`, `design-doc` for `2-design-doc/design-doc.md`, or `implementation` for `3-implementation/notes.md`. A missing `target` or any other name makes the file malformed.

## Threads

A thread file is named `<n>-<opener>-<recipient>-<about>.md` after its frontmatter, with `<n>` a positive integer. Threads may share `<n>`. Roles write threads with `thread` (§ `thread`).

Its frontmatter holds four keys, five on a thread to `owner`:

```yaml
---
status: open | approved | resolved | withdrawn | escalated | answered
opener: <role>
recipient: <role>
about: intent | spec | design-doc | implementation
cites: <thread path | evidence path>
---
```

- `<role>` is `owner`, `implementer`, `spec-producer`, `design-doc-producer`, or `reviewer`: a council is one party, whatever its members. A thread whose opener or recipient is a seat of a producer council, `spec-producer-<id>` or `design-doc-producer-<id>`, is `malformed <thread>: a council's seat opens no thread, and gets none: <seats>`. A closed thread of a `reviewer-<id>` is valid, and is no review thread; an `open` one is `malformed <thread>: reviewer-<id> is no role; close the thread withdrawn`. A thread the reviewer opens about `spec` or `design-doc` is `malformed <thread>: a reviewer opens threads about implementation and intent alone`.
- `about` pairs with the recipient's profile: `intent`–`owner`, `spec`–`spec-producer`, `design-doc`–`design-doc-producer`, `implementation`–`implementer`.
- The opener is any role but `owner`, and differs from the recipient.
- A thread to `owner` has status `escalated` or `answered`, and `cites` with a non-empty value; no other thread has either status or the key. The value is not resolved.
- A review thread closes `approved` and any other thread `resolved`; neither status is valid on the other.

In the body, every line that starts with `## ` outside fenced code is a message heading: `## <author> — <commit>`, with `<author>` the opener, the recipient, or `owner`, an em dash, and 7 to 64 hexadecimal characters. Text before the first heading and between headings is free. A thread has at least one message, and the first is the opener's.

An `open` thread awaits its opener when its recipient wrote the last message, and its recipient otherwise. No other thread awaits anyone.

A **review thread** is one opened by `reviewer` to `implementer`. An **approval** is a review thread closed `approved`.

## Net change and approval

The **merge-base** is the merge-base of the tip with `config.json`'s `base-branch`: the latest of the base branch the tip holds. A `base-branch` that does not resolve, or has no merge-base with the tip, stops `check`. The **net change** is the diff `<merge-base>..<tip>` outside the pipelines folder root: what the reviewer reads.

An approval's `approved-commit` is the pipeline-branch commit that held the approval when it was certified, whose code is the review head its reviewer read (§ `land`). The approval is **fresh** when no required input changed, every configured member of the reviewer's council is among its `members` (§ Certification), and the tip's code is the approved commit's plus clean merges of the merge-base:

1. When the approved commit is the tip, the code is the approved code.
2. Otherwise, `git merge-tree --write-tree --name-only <approved commit> <merge-base>`. A conflict on a path outside the pipelines folder root changes the code; conflicts inside it are ignored.
3. Then `git diff --quiet <merged tree> <tip> -- . ':(top,exclude,literal)<pipelines folder root>'`. Any difference changes the code.

An approval without a certification is stale on its required inputs, and its code is not judged. An approval whose approved commit does not resolve to a commit in the clone, as after a squash merge or a deleted branch, is no approval: `unapproved`. The review is **approved** when the highest-numbered review thread is a fresh approval.

## `check`

```text
node rp.mjs check <pipeline folder> [--ref <commit>] [--json]
```

`check` reads the pipeline files and their certifications from the working tree, or with `--ref` from that commit. The tip is `HEAD`, or the `--ref` commit. A pipeline file that is a symlink or not a regular file, a folder where a pipeline file belongs, or a file where a pipeline folder belongs stops `check`, in the working tree and at a ref alike. `check` validates every pipeline file.

### Frontier

The frontier is every action of the first rule that holds:

1. **`malformed <path>: <reason>`** for each malformed file.
2. **`escalate <thread>`** for each `escalated` thread.
3. The lowest phase whose roles have work. Phases 1 to 3 belong to their artifact's owner, and phase 4 to the reviewer. Work is an `open` thread awaiting the role, in any phase, or the artifact missing or stale, through the target. `<artifact>` is the artifact's name:
   - The artifact missing: **`produce <artifact>`**.
   - The artifact stale, or a thread awaiting the artifact's owner: **`respond <artifact>`**. Beyond the target, only the thread counts.
   - Phase 4: **`review`** when a thread awaits the reviewer, or, at target phase 4, the review is not approved.
4. **`complete`**.

### Complete phases

A phase from 1 through the target is **complete** when every phase below it is complete and its work is done:

- Phase 1 or 2: its artifact is fresh, and no `open` thread awaits its producer.
- Phase 3: `notes.md` is fresh, its `status` `done`, and no `open` thread awaits the implementer.
- Phase 4: the review is approved, and no `open` thread awaits the reviewer.

On a `malformed` frontier no phase is complete.

### Output

Without `--json`, the frontier comes first, one line per action, then one line per fact:

```text
frontier <action>[ <target>][: <reason>]
artifact <artifact> <state>                    for each phase through the target
net-change <merge-base>..<tip>                 at target phase 4
review <approval>                              at target phase 4
thread <thread> <status>[ awaits <role>]
```

`<state>` is `missing`, `fresh`, or `stale` followed by the changed inputs and, when the base branch conflicts, `base`. `<approval>` is `approved`, `unapproved` when the latest review thread is no approval, or `stale` followed by the changed inputs, `code` when the code changed, and `members` when it lacks a configured member. On a `malformed` frontier, only the frontier lines are printed. Paths are relative to the pipeline folder; `base-conflicts` holds paths from the repository root.

`--json` prints one object:

- `pipeline`, `tip`, `target-phase`, `frontier`: always. Each frontier entry has `action`, and where they apply `target`, `reason`, `threads` (the threads awaiting the woken role), `changed` (the changed inputs of a stale artifact or approval), and `base-conflicts` (the paths that conflict when the base branch is merged into the tip, from the repository root).
- `phases`, `complete`, `threads`: unless the frontier is `malformed`. Each phase has `phase`, its number, `artifact`, its artifact's name, `path`, `state`, `stale` when stale, and `base-conflicts` when the base branch conflicts. `complete` lists the numbers of the complete phases (§ Complete phases), ascending. Each thread has `path`, `status`, `opener`, `recipient`, `about`, `awaits`, and `approved-commit`, from an approval's certification, else `null`.
- `net-change` (`<merge-base>..<tip>`), `review` (`approved`, `stale` with the changed inputs, `code-changed` when the code changed, `new-members` with the configured members its approval lacks): at target phase 4, unless the frontier is `malformed`. A `review` frontier entry carries `changed`, `code-changed`, and `new-members` the same way.

## `pipelines`

```text
node rp.mjs pipelines <pipelines folder root> --base <artifact base branch> [--issue <ref>] [--json]
```

Fetching is the caller's job. The pipelines folder root, absolute or relative to the process directory, selects the repository and names the folder of every pipeline, as a path inside it; it need not exist in the working tree. A path that is a file, the repository's root, or outside any repository stops the command. `pipelines` reads every local branch tip but a review branch's, one a turn record (§ Turn record) holds a turn on as `land` verifies it, and every remote-tracking branch tip:

1. Collect each pipeline folder (§ Pipeline files) of the pipelines folder root at each tip, with its tree id.
2. The pipeline is **live** at that tip when the folder's tree id differs from every tree id that folder had in the history of `--base`.
3. Every pipeline folder in the tree of `--base` is **merged**, reported once from `--base`.
4. With `--issue`, keep those whose intent names `issue <ref>` among its origins.

Of each pipeline folder, discovery reads only `0-intent/intent.md`, through the file grammar (§ `validate`): its origins are its frontmatter's `issue`, `starts-from`, and `re-attempts`, each as `<key> <value>`, in the order written. A pipeline whose intent is missing, not a regular file, or rejected by the file grammar stops the command, naming the intent and the reason, with or without `--issue`; no other file of a pipeline is read or validated. A missing or unresolving `--base`, a turn record that cannot be read or is malformed, or a git failure, stops the command. Branch and folder names are never matched. A pipeline at a local branch and its remote-tracking branch is listed for each.

Without `--json`, one line per pipeline: `<live|merged> <ref> <pipeline folder>`. `--json` prints a list of `{state, ref, commit, folder, origins}`.

## `start`

```text
node rp.mjs start <pipeline folder> --branch <pipeline branch> --config <file | -> [--apply]
```

`<pipeline folder>` is the pipeline folder's path in any worktree of the repository, such as the main checkout; it need not exist. `--config` names a file holding the pipeline configuration (§ `config.json`), against the process directory, or `-` for standard input. `start` prints the plan that starts a run, in the lines of § Plan and two of its own, and changes nothing. `pipeline` stands where another line names a role:

```text
hook before-creating-branch pipeline
hook before-creating-worktree pipeline <path>
create-branch <pipeline branch> <commit>
create-worktree pipeline <pipeline branch> <path>
write-config <path>
hook after-creating-branch pipeline
hook after-creating-worktree pipeline <path>
pipeline-folder <path>
```

1. **Branch.** A pipeline branch that does not exist is created: at the remote-tracking branch of the one remote that holds it, where that remote's fetch refspecs map it and none excludes it, which it then tracks; else at the configuration's `base-branch`, tracking nothing. Several remotes holding it, or a `--branch` no remote holds that names a remote-tracking branch, stop the command.
2. **Worktree.** The pipeline worktree is the worktree that has the pipeline branch checked out; when none has, the plan creates one at `<worktree folder root>/<pipeline branch>`, the root being the configuration's.
3. **`write-config`** names `config.json` in the pipeline folder of the pipeline worktree, when it does not hold the bytes given. A path there that is no folder where a folder belongs, or no regular file where `config.json` belongs, such as a symbolic link, stops the command.
4. **`pipeline-folder`** names the pipeline folder in the pipeline worktree, which `next` and `land` take.

With `--apply`, `start` prints the plan and carries it out: it creates the branch and the worktree, creates the pipeline branch's turn record (§ Turn record) naming the pipeline folder when it has none, then writes `config.json` byte for byte, committing nothing. Last, it continues the round the turn record holds open (§ Rounds): it clears the counts of the turns that ended without an answer, and a round out of drafts is over. A failed action stops it with `rp: start --apply: <action>: <reason>`; the actions before it stay done, and applying again plans and applies only what remains. A branch name Git rejects, a turn record that names another pipeline folder, a configuration that cannot be read or is malformed, a `base-branch` the branch would start at that does not resolve, and a worktree Git records whose folder is missing stop `start` before it creates anything.

## `next`

```text
node rp.mjs next <pipeline folder> [--apply]
```

`<pipeline folder>` is in the **pipeline worktree**, the worktree that has the pipeline branch checked out; its `HEAD` is the **tip**. `next` reads the pipeline as `check` reads it from the working tree, the review branch and the worktree that has it checked out, the turn record (§ Turn record), and the open round's council folder (§ Rounds), and prints the step's plan. It writes no ref, worktree, file in a worktree, assignment, or turn record; like `check`, it may add objects no ref names to the object store.

### Plan

The plan names everything applying it does and everything the orchestrator acts on, one line each. `<role>` is a role's name (§ Threads) or a **seat**'s of a council of several members: `<council's role>-<member id>` for a member, and `<council's role>-secretary` for its secretary. Every path is absolute, and a value that may hold spaces ends its line.

```text
frontier <action>[ <target>][: <reason>]
land <role>
stalled <council's role> <council folder>: <reason>
fix malformed <path>: <reason>
repair <role> malformed <path>: <reason>
create-branch <branch> <commit | review-head>
move-branch <branch> <commit | review-head>
create-worktree <role> <branch | commit | review-head> <path>
move-worktree <role> <commit | review-head> <path>
wake <role> profile <profile>
wake <role> model <model name>
wake <role> phase <phase>
wake <role> worktree <path>
wake <role> assignment <path>
wake <role> resource <name>
member <role> <profile | member | model | subagent-model | phase | worktree | assignment | resource> <value>
hook <hook> <role>[ <path>]
hook phase-started <phase>
```

`close` prints three more (§ `close`): `remove-worktree <role> <path>`, `delete-branch <branch>`, and `remove-council <path>`.

| Line | What it names |
| --- | --- |
| `frontier` | Each frontier line, as `check` prints it; while a round is open, the one it opened on |
| `land` | A turn to land before anything else: one that ended without landing, or a council's whose members confirmed its draft |
| `stalled` | A council whose round cannot go on (§ Rounds) |
| `fix` | A malformed file no role writes |
| `repair` | A malformed file the landing of the review branch would bring, which the role named repairs |
| `create-worktree`, `remove-worktree` | A worktree applying creates or removes, with the role it is for; a member's is created on no branch, at a commit |
| `move-worktree` | A member's worktree that applying returns to a commit, discarding what the member left there |
| `create-branch`, `move-branch`, `delete-branch` | A branch applying creates, moves, or deletes, and where it leaves it: a commit, or `review-head`, the review head built from the tip (§ The review branch) |
| `remove-council` | The folder of the pipeline's council folders |
| `wake` | A role to wake, one line per fact: its profile; its model name, when `config.json` gives it one; its phase; its worktree; the assignment applying writes for it; and each resource its assignment carries |
| `member` | A member the council's secretary starts, with the same facts, its member id, and its subagent model name, when `config.json` gives it one |
| `hook` | A lifecycle hook the step fires: a branch's with what the branch is for, a worktree's with what the worktree is for and its path, a spawning or landing one's with its role, `phase-started` with its phase. No hook line holds a branch's name |

No plan removes a worktree, but for a member's, that holds a file Git does not ignore that its branch lacks, modified or untracked: such a worktree stops the command while it plans, before any hook fires, with `rp: <command>: worktrees to remove hold files their branches lack: commit or delete them, then plan again:` and a line `<path>: <files>` for each.

The lines come in the order the orchestrator acts on them. A plan that names a turn to land holds only the frontier and that `land`, and one that names a stalled council only the frontier and that `stalled`. Any other plan lists the frontier; the files to fix and to repair; the `before-creating-worktree` hooks; the actions; the matching `after-` hooks and each `phase-started`; and each role to wake between `before-spawning-agent` and `after-spawning-agent` (`../reference/run/loop.md` § Waking a role says when they fire). A secretary's surround its members' lines and hooks too. `before-landing-review` and `after-landing-review` fire around the landing of `reviewer`: they surround its `land` line, or follow the `reviewer` a plan wakes. A secretary's turn has no landing hooks.

1. **Unlanded commits.** The review branch's **unlanded commits** are the ones landing has not brought onto the tip: each commit `git cherry <tip> <review branch>` marks `+`, other than a review base or a review head, and each merge commit the tip does not reach. When it holds some, whatever the frontier, `next` computes its landing (§ `land`) from commits alone; when the turn record holds no turn on that branch (§ `land`), it stops:
   - When the landing would bring no malformed file, the plan names the turn to land.
   - Otherwise the review is **under repair**: on any frontier but `escalate`, the turn's role is woken in its worktree as it stands, its branch not moved, with each such file's line among its malformed files, and the plan names each line with `repair`. The reviewer is dispatched for nothing else.

   A review branch that holds unlanded commits is never moved back or rebuilt.
2. **The open round.** While a round is open (§ Rounds), its secretary to wake, its council's confirmed draft to land, or its stall is the plan, whatever the frontier. A `malformed` frontier alone comes first, and the round goes on after it.
3. **Frontier lines.** Otherwise, each frontier line:

   | Frontier line | Plan |
   | --- | --- |
   | `produce <artifact>`, `respond <artifact>` | Its owner woken in the pipeline worktree |
   | `review` | The review branch at the review head built from the tip, with a worktree; the reviewer woken there |
   | `malformed <path>: <reason>` | Each role that writes a malformed file (§ Assignments) woken in its seat; each malformed file no role writes, to fix |
   | `escalate <thread>`, `complete` | Nothing |

   Where the role has a council of several members, a `produce`, `respond`, or `review` line opens a round, and a `malformed` one wakes the council's secretary alone, on a **Repair** turn that belongs to no round. Of two secretaries that would sit in the pipeline worktree, the lower phase's is woken.
4. **Seats.** `spec-producer`, `design-doc-producer`, `implementer`, and a producer council's secretary sit in the pipeline worktree, on the pipeline branch. `reviewer` and its council's secretary sit in the worktree that has the **review branch**, `<pipeline branch>-review`, checked out; when none has, the plan creates one at `<worktree folder root>/<review branch>`. The review branch is created at the review head built from the tip (§ The review branch), or moved to it unless it is at a review head that already holds what building it would give: each of the review head and its review base holding the tree building gives, the review base on the current merge-base. A member of a council of several sits in a worktree of its own, on no branch, at the round's commit: `<worktree folder root>/<pipeline branch>-<spec | design-doc | review>-<member id>`. A worktree that exists is not created and a branch at its target is not moved, so while the tip stays, a plan printed after the plan was applied names nothing to create or move.
5. **Woken roles.** A round wakes its secretary, who starts the members. Each is named with its profile, `secretary` for a secretary; its member id, for a member of a council of several; its model name as `config.json` gives it; its phase; its worktree; its assignment, `rp/<profile>.md` in the worktree's private git directory; and the names of the resources its assignment carries: those whose `profiles` hold its profile, none on a reviewer's repair turn or for a secretary.
6. **`phase-started`** is named for each phase of the woken roles that the last applied step woke no role of.

### Applying

`--tool` names the agentic coding tool whose file in `../tools/` a secretary's assignment copies the mechanics from; applying needs it while a council of several members takes its turn. With `--apply`, `next` prints the plan and, unless it names a turn to land or a stalled council, carries it out in this order:

1. It creates or moves the review branch, building its review head first. A branch a worktree has checked out moves with `git reset --keep` there, which stops on local changes it would overwrite.
2. It creates each worktree, and returns each member's to the round's commit with `git checkout --force --detach` and `git clean -ffd`, which keep the files Git ignores.
3. It opens the round, when the plan does (§ Rounds).
4. It writes the assignment of each woken role and each member (§ Assignments), its turn commit the tip of its worktree or, in a round, the round's commit, and then the turn record.

It changes no other ref or worktree, leaves the pipeline branch where it is, changes no file in the pipeline worktree's tree, and starts, messages, or stops no role. A failed action stops it with `rp: next --apply: <action>: <reason>`; the actions before it stay done, and applying again, once the cause is repaired, plans and applies only what remains. An assignment written again for an unchanged turn is byte-identical.

A member's worktree is created only where nothing is: anything at its path stops `next` while it plans, naming the path. Once Git has made it, `rp` marks it, writing the pipeline branch and the member's role name in the file `rp-member` of its private git directory, and records it in the turn record. A member's worktree is the one the turn record gives it, while it carries that mark. Any other at that path is someone else's, or one whose making was interrupted: `next` stops until it is moved or removed, and `close` leaves it. `rp` moves and removes a member's worktree only while no branch is checked out there. One that has a branch checked out, or a recorded path whose folder or `.git` is missing while Git still records it, stops the command, naming it.

### Rounds

The turn of a council of several members is a **round** (`../reference/run/state.md` § Councils), kept in its **council folder**, `<worktree folder root>/.council/<pipeline branch>/<council's role>/<n>/`, `<n>` counting the council's rounds from 1. The header of `council.mjs` is the grammar of that folder and the rules of the conversation.

- **Opening** a round places all its seats, its secretary's included, and writes `round.json` with the round's **commit**, the pipeline tip or in a review the review head; the members; and the frontier line it answers. The turn record then names the folder: that alone makes the round open. Every assignment of the round is written from the pipeline at the tip it opened on, so an input that arrives later is in none of them, and under `config.json` as it stands, but for the guardrails that run once (§ Checks that run once).
- **Under way**, every plan wakes the round's secretary, and names its members for it to start. Neither `council confirm` nor `land` goes on when the posted copy of the draft is gone or no longer gives its digest (§ `council`): both stop. The way on is to remove the round's council folder and run `next`: it costs the round, its positions included, and the council holds it again.
- **Over.** A round is over when its council folder is missing, or when the configured members, in order, are no longer its own; the plan then opens another from the frontier. `land` and `start` end one too.
- **Stalled.** `stalled <council's role> <council folder>: <reason>` gives as its reason `the secretary ended three turns with nothing new in the thread`, or `eight drafts without agreement`, once every member has answered the eighth draft and one of them does not confirm it. `start --apply` continues it: the secretary is woken again, or, after eight drafts, the round is over.

### Checks that run once

In a council of several members, the first member runs each guardrail marked `once` whose `profiles` hold the council's, and the others read its record. A record is the folder `checks/<n>/` in the council folder, made when the check is assigned: `check.json`, which `rp` writes, and `outcome.md`, which the member writes last, its first line `passed`, `failed`, or, for a check its environment kept from running or cut off, `blocked`. `rp` reads that line and nothing else.

- **When.** In a review, when the round opens: `council post` refuses the first member's position until every record has an outcome. In a spec or design doc council, on each draft that holds files and was posted without `--open`: `council confirm` refuses the first member until every record of that draft says `passed`.
- **On what.** In a review, the review head; in a spec or design doc council, the round's commit with the draft's `files/`.
- **Not again.** A record that says `passed` stands, in any round of the council, for the same guardrail with the same text on the same files: the same paths, contents, and modes. With no such record, assigning the check makes a new one, or keeps the round's own that has no outcome yet. The files of two review heads are the same when they differ in the reviewer's own threads alone.
- **Fixed for the round.** The guardrails that run once are those the round opened with, each with the text the first member was given then, whatever `config.json` comes to say of them. One that `config.json` marks `once` later is, until the next round, one that every member applies.

A council of one member, and the implementer, carry a guardrail marked `once` as any other.

### The review branch

The **reviewer's view** of the pipeline is, at the tip, every file under `<pipeline folder>/0-intent/`, and every thread `threads/<n>-reviewer-implementer-implementation.md` or `threads/<n>-reviewer-owner-intent.md` with every file in its folder (§ `thread`). The review head built from the tip is the second of two commits, built through a temporary index from commits alone, so no worktree's index, `HEAD`, or files affect them:

1. **Review base**: the merge-base's tree (§ Net change and approval) with the pipelines folder root replaced by the **reviewer's root**: the tip's root without its pipeline folders (§ Pipeline files), plus the reviewer's view; its parent is the merge-base; its message is `rp review base`.
2. **Review head**: the tip's tree with the root replaced by the same reviewer's root; its parent is the review base; its message is `rp review head`.

`git diff <review base> <review head>` is the net change; the root's tooling stays, at the tip's version, and the tree and history of the review branch hold no other pipeline.

### Turn record

The turn record is `rp-turns/<pipeline branch>.json` in the repository's common git directory, so it outlives the pipeline worktree: a JSON object holding:

- `folder`: the pipeline folder.
- `turns`: the latest turn of each role and each seat, by its name, each with its `worktree` and turn `commit`. The turn of a role, and a secretary's Repair, also has its `branch`, and on the review branch its `review-head`. A turn taken in a round has the council folder as `round`; a seat's there has no `branch`. The reviewer's also holds `member`, the id of the one member that takes it alone, and `members`, the ids of those who gave the last review that landed, with `reviewed`, the commit that review names: for a review that names another, who gave it is unknown.
- `woke`: the phases of the roles the last applied step woke. `complete`: the phases complete when it was applied. `reported`: the phases its landings reported. While a round is open, `woke` holds its phase, and the other two are those of the step that opened it.
- `round`: the open round, or null: its council's `role`, its council `folder`, `tip`, the pipeline tip it opened on, and `landing`, the tip its landing is moving the pipeline branch to.
- `councils`: the folder of the pipeline's council folders, once a round has opened.

Every commit is a full hash. `start` creates the record, applying writes it, landing adds to `reported`, and `close` removes it: while it exists, the pipeline is this machine's. A turn record that names another pipeline folder stops every command that reads it.

Everything `check` stops on, a detached pipeline worktree, a turn record that cannot be read or is malformed, a council folder that is malformed, a `base-branch` that does not resolve, an unreadable or malformed template, and a git failure stop `next`.

## `land`

```text
node rp.mjs land <pipeline folder> --role <role>
```

`<pipeline folder>` is in the pipeline worktree, as for `next`. For the secretary of an open round, `land` records that its turn ended, and prints nothing: a turn that ended with nothing new in the thread counts towards a stalled council, once however many times it is landed. A member's name is a wrong use. For any other `<role>`, a secretary's Repair included, it lands the turn the turn record holds:

1. **Verify.** The turn record holds the role's turn, and its branch exists and holds the turn commit; otherwise `land` stops, naming the role's worktree when the record holds its turn. The role of a council of several members lands only a draft its members confirmed, which `land` publishes first (§ Publication).
2. **Bring.** From commits alone. The review branch's unlanded commits (§ Plan) after its review head are picked onto the tip one by one, keeping their authors and messages, and none of the commits that built the review head. A role in the pipeline worktree has its commits on the tip already. A conflict, or a merge commit among the review branch's unlanded commits, stops `land`.
3. **Validate.** The pipeline files the turn's unlanded commits change, or for a role in the pipeline worktree its commits after its turn commit, are validated as `check` validates them, as the pipeline branch would hold them after the landing. A malformed one stops `land` with `rp: land: <worktree>: the turn brings malformed files:`, then each `malformed <path>: <reason>` line as `check` prints it. Whatever stops `check` on the pipeline after the landing, such as a `base-branch` that does not resolve, stops `land` too.
4. **Certify.** It writes `certification/<path>.json` (§ Certification) for the role's artifact when it exists, at the turn commit, but not after a secretary's Repair, which leaves the artifact's certification as it was, and for each approval among the files the turn brings, at the commit its reviewer's last message names, with `approved-commit` the last commit brought, the pipeline commit holding it, and `members` those who gave it: the round's members, or the one member that took the turn. A turn that repairs an approval keeps those who gave it (§ Assignments, Template); when neither its certification nor the turn record says who they are, a repair by a council of one credits its member, even one that never gave the approval. An approval whose named commit does not resolve, whose code outside the pipelines folder root differs from that pipeline commit's, or whose members are not known, lands uncertified, any certification its path held removed, so the review is not approved. A review thread the turn brings `open` or `withdrawn` loses its certification the same way. `inputs` are the file's required inputs at their identities in that commit's tree, whether or not the turn changed the file, so a response that leaves its artifact unchanged becomes fresh, and an input committed after that commit is not certified. Only what certifying reads at that commit is validated there: the intent, every later input (its `target` says whether it applies), and the file's upstream artifacts; one of them malformed, or a required input missing, stops `land`. The threads an artifact's owner opened to `owner` are read there too. While one is malformed there, the artifact's required inputs are not known and its certification is left as it is: the turn that follows the thread's repair certifies it.
5. **Commit.** It commits the certifications that change or are removed, the subject naming what it certified, such as `Certify spec` or `Certify review approval`, in the `landing-commit-format` template when one is set. A landing that changes no certification and brings no commit makes no commit.
6. **Move.** It fast-forwards the pipeline worktree to its last commit with `git merge --ff-only`, which stops on local changes it would overwrite.
7. **Report.** It prints `hook phase-completed <phase>` for each phase complete after the landing (§ Complete phases) that was not complete when the step was applied and that no earlier landing of the step reported, in phase order, and adds them to the turn record.

Every check comes before the pipeline branch moves, so a stop leaves the pipeline branch, the pipeline worktree, and every certification as they were. A role with no recorded turn, everything `check` stops on, a detached pipeline worktree, a turn record that cannot be read or is malformed, and a git failure also stop `land`.

## `close`

```text
node rp.mjs close <pipeline folder> --branch <pipeline branch> [--apply]
```

`<pipeline folder>` and `--branch` are as for `start`: the pipeline is read from its branch and its turn record, whichever worktree, if any, has the branch checked out. A pipeline branch with no turn record has nothing `start` made on this machine, so `close` prints nothing. Otherwise it prints what a pipeline that is merged or closed without merging leaves to remove, in the lines of § Plan: the `before-removing-worktree` hooks; the `remove-worktree` of the review's worktree and of each member's; a `delete-branch` for the review branch when it holds no unlanded commits (§ Plan); `remove-council`; the pipeline worktree's `remove-worktree`, named with `pipeline` where another line names a role, unless it is the main checkout; and the `after-removing-worktree` hooks. It changes nothing without `--apply`, and with nothing to remove prints nothing.

It removes what the turn record holds, and reads no `config.json`. For each recorded turn on a branch other than the pipeline branch, whatever its name, it removes the branch's worktree and deletes the branch once its commits have landed, while the branch holds the turn commit, as `land` verifies it. The commits of a turn that records a review head have landed when the branch holds no unlanded ones (§ Plan); those of any other, when the pipeline branch reaches them. For each member, it removes its worktree (§ Applying), whatever it holds. A branch or worktree that only bears such a name is left alone.

With `--apply`, it removes the worktrees with `git worktree remove`, stopping on one that has come to hold a file Git does not ignore that its branch lacks since it was planned; deletes the branches, each turn on one leaving the turn record as the branch goes; removes the council folders; and last removes the pipeline worktree. It then keeps in the turn record only the turns whose branches it keeps, and removes the record when none remain. It changes no other ref, worktree, or remote. A failed action stops it with `rp: close --apply: <action>: <reason>`; the actions before it stay done, and applying again plans and applies only what remains, so a closed pipeline closed again prints nothing. A turn record whose pipeline branch does not exist, one that cannot be read, is malformed, or names another pipeline folder, a worktree Git records whose folder is missing, a recorded worktree that Git still records and no longer has its branch checked out, a `councils` folder that is not the pipeline branch's, a worktree to remove that holds a file its branch lacks (§ Plan), and a git failure stop `close`.

## `council`

```text
node rp.mjs council post <council folder> --role <seat> --body <file | -> [--read <n>] [--open]
node rp.mjs council read <council folder> --role <seat>
node rp.mjs council wait <council folder> --role <seat> [--read <n>]
node rp.mjs council confirm <council folder> --role <seat> [--read <n>]
node rp.mjs council redraft <council folder> --role <seat> [--read <n>]
```

`council` is the conversation of the open round whose folder is `<council folder>`. The seat's assignment states each command with its folder and role.

- `post` adds a message to the thread: the bytes of the file `--body` names, or of standard input for `-`. The secretary's also freezes the draft: it copies `draft/` and `map.md`, following links, into `drafts/`, which the members read and `land` publishes, and records a digest of the copy: every path, content, and mode.
- `--open` is the secretary's, for a draft that still holds an open block. A draft posted without it is refused when it cannot be published (§ Publication): `post` builds the publication as `land` would, moving no branch.
- `--read` is a member's: the number of the last entry it has read, which everything it is given ends with, and 0 without it. Nothing else says what a member has read. When the thread holds a later entry it may read, `post`, `wait`, `confirm`, and `redraft` record nothing and print every entry after that number. A `wait`, `confirm`, or `redraft` whose result was lost is therefore safe to run again; a `post` run again adds its message again.
- `read` prints every entry the seat wrote or may read, and tells a member whether it has finished, and its answer. A member may not read what another wrote about the last draft until every member has finished its review of it, nor another's position before the first draft.
- `wait` says that the seat has nothing to do. It finishes a member's position or its review of a draft.
- `confirm` and `redraft` are a member's answers to the draft, and then wait as `wait` does. The draft is published as it is once every member's answer confirms it. An answer stands until its member, or any other, writes a message that its member had not read when it gave it.

`wait`, `confirm`, and `redraft` print what there is for the seat: what it has not read; for a member, that the others wait for its answer, or that the round is over; for the secretary, the draft that is due, with the messages it is written from, how the members are, when one ended its turn or nothing has come for 50 minutes, or that the round is over. While there is nothing, they print a line that ends in a mark. The plugin's hook, which runs after each shell command, finds the mark and holds the command's result until there is something. A seat that sees that line waits again, and reports that it has no hook when the line comes back at once.

A refused command writes nothing and says what to do instead. These are refused:

- any command, to a name with no seat in the round;
- `--open` from a member; `confirm`, `redraft`, or `--read` from the secretary;
- `--read` with a number that is no entry the member was given, its own included;
- a member's `post`, `confirm`, or `redraft` while the thread holds a later entry it may read, or while the secretary writes;
- a member's tenth message on one draft, and an empty message;
- `wait` before the member's position, and `confirm` or `redraft` before the first draft;
- `confirm` on a draft with open blocks;
- `confirm` on a draft whose copy is no longer as posted: it says the way on (§ Rounds), for the member to report;
- `confirm` by the first member of a spec or design doc council while a check of the draft has not passed (§ Checks that run once);
- `redraft` on a draft without open blocks when the member has written, and may read, no message about it;
- the secretary's `post` while no draft is due.

### Publication

A **draft folder** holds what the council's role would write in its turn, and nothing else:

- `files/`, optional: the role's artifact and its supporting folder, whole, at their paths from the pipeline folder. A file of the supporting folder that the draft leaves out is removed. A review's draft has none.
- `messages/<n>.md`, optional, `<n>` from 1 in the order they are written: a message to another role. Its first line is its command, and what follows the message's body, left out only where § `thread` lets a close leave it out:
  - `open <about>`, `reply <thread>`, `close <thread> <status>`, or `escalate <cites>`, each as `thread` does it (§ `thread`), but that a review's `open implementation` is refused while its review thread is `open`;
  - `<thread>` is a thread's file name without `.md`, or `new` for the last thread an earlier message of the draft opened;
  - `<cites>` is a path from the pipeline folder, or the name of a file in `messages/<n>/`.
- `messages/<n>/`: the files and folders the message attaches, as `--evidence` attaches them.
- `commit.md`: the commit message, required with files or messages.

A draft with neither files nor messages is published only in a round that answers a `respond` line: the artifact stands, and is certified again.

`land` publishes the confirmed draft from commits alone: the files in one commit, when they change something, and then the messages in another, both with the draft's commit message. Each message is headed by the files' commit, or by the round's commit when there is none, and `<this-commit>` in its body stands for the same one. A reviewer's threads are numbered as its review head shows them. The result lands as § `land` says, from **Validate** on, as a turn whose turn commit is the round's commit. The turn record names the landing before the pipeline branch moves, so a `land` interrupted after that is finished by running it again, publishing nothing twice; the round then ends.

`land` makes these commits with `git commit-tree`, so no commit hook runs on them and none is signed.

When the artifact, its supporting folder, or a thread the draft writes in, with its folder, differs between the tip the round opened on and the pipeline branch, `land` prints `superseded <council's role> <path>` for each, with paths from the pipeline folder, publishes nothing, and ends the round.

## `thread`

```text
node rp.mjs thread open <pipeline folder> --role <role> --about <spec | design-doc | implementation> --body <file | -> [--evidence <file | folder>]...
node rp.mjs thread reply <pipeline folder> --role <role> --thread <thread file> --body <file | -> [--evidence <file | folder>]...
node rp.mjs thread close <pipeline folder> --role <role> --thread <thread file> --status <approved | resolved | withdrawn> [--body <file | ->] [--evidence <file | folder>]...
node rp.mjs thread escalate <pipeline folder> --role <role> --cites <thread path | evidence path> --body <file | -> [--evidence <file | folder>]...
```

`thread` writes a thread (§ Threads) in the working tree of the worktree that holds `<pipeline folder>`, as `--role`, around each message's body: the bytes of the file `--body` names, or of standard input for `-`, written as given. It reads only the thread it writes and the names in `threads/`, never the pipeline configuration, so it works alike in the review branch's worktree and the pipeline worktree.

- `open` writes `threads/<n>-<role>-<recipient>-<about>.md`, `<recipient>` the owner of the artifact `--about` names, with status `open` and the role's message. `<n>` is one more than the highest number among the names `threads/<n>-….md` in the working tree, or 1 when it holds none; `threads/` is created when absent, and an existing file is never replaced.
- `escalate` writes `threads/<n>-<role>-owner-intent.md`, numbered the same way, with status `escalated`, `cites` the text given, quoted when the frontmatter needs it (§ Frontmatter), and the role's message.
- `reply` adds the role's message at the end of an `open` thread that awaits it, or of the reviewer's **own approval**, its highest-numbered review thread while that is an approval, which it sets `open`.
- `--evidence`, once per file or folder, against the process directory, attaches each to the message the command writes, in the message's folder `<n>/`, `<n>` its number in the thread, inside the thread's **folder**, the thread's path without `.md`. It copies each as `<n>/<its name>`: a file's contents, or a folder's files at their paths inside it, each as a regular file, following every link. It stages them with `git add --force`, whatever the repository's ignore rules, and ends the message's body with a blank line, `Evidence:`, a blank line, and a list item `` - `<path>` `` for each, its path from the pipeline folder. An escalation whose `--cites` names an attached source, or a path inside one that the attachment carries, cites its copy's path instead. The copies, the staging, and the thread are written together: when one fails, the command removes the files it wrote and each folder it created that is left empty, and unstages the files it staged. A thread is written whole: a new one only where no file is, and one that exists replaced at once by its complete new contents, with its permissions. A path on the way to the message's folder that is a link or no folder, or that the index holds as a file, stops the command before it writes.
- `close` sets the status of an `open` thread the role opened to `approved` for a review thread or `resolved` for any other, or to `withdrawn`, and with `--body` adds the role's closing message at the end. A review thread is closed `approved` without `--body` only when its last message is the reviewer's and names the commit its worktree stands on, the commit `land` certifies the approval at. It closes the role's own approval `approved` again.

A message is its heading `## <role> — <commit>` on a line of its own after a blank line, `<commit>` the full hash of the worktree's `HEAD`, then a blank line and the body. Every other byte of the file stays as it was, but for the status the command sets. The command writes the file only when the file grammar (§ `validate`) accepts it and reads in it the messages the command means, the role's last, and would read a message written after the role's; it then prints the file's absolute path. It writes nothing else but the files a message attaches: no certification, ref, or other file. Every other use is wrong, and writes nothing:

- any command by a seat of a council, whose messages are published as its council's role (§ Publication); `open` about the intent, about the artifact the role owns, or by the reviewer about anything but `implementation`; `escalate` whose `--cites` is empty;
- a `--thread` that names no thread file of the pipeline folder, or a file the file grammar rejects;
- `reply` to a thread that neither awaits the role nor is its own approval; `close` of a thread that is neither `open` nor the role's own approval, by a role other than its opener, or with another status, such as `approved` on a thread other than a review thread, or any but `approved` on its own approval; an approval without `--body` that the last message does not name;
- a body of whitespace alone, a body holding a line the grammar reads as a message heading, or one leaving fenced code open, which hides every heading after it;
- `--evidence` without a message; naming no file or folder; a source named `.git`, or a folder holding no file, a `.git`, a link back into itself, or anything that is no file or folder; two attachments of one name, or one whose name holds a backtick or a line break; a message's folder that the working tree or the index holds; an escalation's `--cites` naming a path inside an attachment that carries nothing there.

The owner's answer on a thread to `owner` is written by hand (`../reference/run/loop.md` § Owner escalation).

## `validate`

```text
node rp.mjs validate <pipeline folder> --role <role> [--file <path>]
```

`validate` checks the role's files (§ Assignments) as they stand in the working tree of the worktree that holds `<pipeline folder>`, committed or not, or with `--file` that one of them alone. It applies the **file grammar**, every check `check` makes of a pipeline file that reads the file alone, and prints `malformed <path>: <reason>` for each file it rejects, as `check` prints it; otherwise `accepted: every file of <role>`, or `accepted: <path>` with `--file`. It reads no pipeline configuration and no other file, and changes nothing. A seat's name is a wrong use: a secretary validates as its council's role. A `--file` outside the pipeline folder, or none of the role's files, is a wrong use; a role's file that cannot be read, a path of the wrong kind where a role's file or a folder holding one belongs, or a `--file` that is missing, stops it, as it stops `check`.

## Assignments

`next --apply` writes the assignment of each role it wakes, and of each member a secretary it wakes starts, from `config.json`, whichever worktree the role sits in. A seat of a council of several members gets its council's role's turn.

1. **Turn.** The frontier line that wakes the role gives its turn:

   | Frontier line | Role and turn |
   | --- | --- |
   | `produce <artifact>` | Its owner, mode Produce; Implement for the implementer |
   | `respond <artifact>` | Its owner, mode Respond |
   | `review` | The reviewer |
   | `malformed <path>: <reason>` | Each role that writes a malformed file; a producer or the implementer in Respond, a reviewer on its repair turn, a council of several's secretary in its place |

   A role writes its artifact, and every thread whose file name names it as opener or recipient: its **files**. The `malformed` lines of those files, and only those, are its malformed files. A review under repair (§ Plan) gets the turn of a `malformed` line for each malformed file its landing would bring.
2. **Template.** A secretary gets its own. A reviewer with malformed files gets the repair template. Otherwise its review thread is the highest-numbered `threads/<n>-reviewer-implementer-implementation.md`. While that thread is `open` or an approval, the template is the later-turn one, and `reviewer.diff` is written beside the assignment: the diff to the review head from the commit the council last reviewed merged with the merge-base (§ Net change and approval), outside the pipelines folder root, so it holds what the council has not reviewed: nothing a clean merge of the base branch brought, and a conflict's markers where its resolution is. The assignment lists the paths that conflict outside the pipelines folder root. That commit is an approval's approved commit, else the one the reviewer's last message names. The assignment lists the inputs that changed since the council read them: the changed inputs of a certified approval, else the intent and later inputs that differ from that commit. The diff is the whole net change instead, and no changed input is listed, when the clone lacks that commit, or when a configured member did not give the last review. Those who gave it are the members of an approval's certification, else those the turn record holds for it; when neither says, a council of one is taken to have given it, and a council of several not. Otherwise, as with an approval whose commit does not resolve, it is the first-turn one. A member of a council of several gets that template followed by `council-member.md`, and `reviewer.diff` beside it; so does the council's secretary.
3. **Write.** The template (`../templates/README.md`) is filled and written at the path `git rev-parse --git-path rp/<profile>.md` gives in the role's worktree, replacing the previous turn's. Every model name is written as `config.json` writes it, and each assignment states the command that runs `rp` as its role from its worktree (`../templates/README.md` § Values). Each path on that command line is one POSIX shell word, quoted when a character in it is one a shell does not take literally; each path an assignment shows for reading is as written.

### Placeholders

A placeholder is `{<name>}` in a guardrail's, a resource's, or the commit format's text, or in a member's brief, `<name>` matching `[a-z][a-z0-9-]*`, with no brace beside either of its braces; every other brace is text. In an assignment, each placeholder that names a pipeline fact or a variable is replaced by its value for the role, in one pass; a variable's value is its template with each fact replaced.

| Pipeline fact | Value |
| --- | --- |
| `pipeline-slug` | The pipeline folder's name |
| `role` | The role's name; a member's of a council of several, `<profile>-<member id>`; a secretary's, its council's role |
| `profile` | The role's profile; a secretary's, its council's role |
| `member` | The id of the member; `default` for the reviewer that `councils` leaves out; empty for the implementer, a secretary, and a producer that `councils` leaves out |
| `worktree` | The absolute path of the role's worktree |
| `branch` | The role's branch; a member's of a council of several, its council's |
| `merge-base` | The merge-base of the role's turn commit with `config.json`'s `base-branch` |

A placeholder that names neither stays as written, and the assignment then lists every pipeline fact with its value.

## Decisions

These fill details the specification leaves open; the prose aligns with them.

- **A thread to `owner`** opens as `escalated` and closes `answered`; `open`, `approved`, `resolved`, and `withdrawn` are malformed there.
- **A message by `owner`** on any thread leaves it awaiting the thread's recipient.
- **A woken opener** gets `produce` when its artifact is missing and `respond` otherwise, with the threads awaiting it. Beyond the target, a thread's recipient gets `respond` even when its artifact is missing.
- **An approval is merged with the merge-base**, not the base branch's tip, so a base branch that moved without being merged leaves approvals fresh.
- **Strict keys**: unknown frontmatter, pipeline configuration, and certification keys make a file malformed or stop the command.
