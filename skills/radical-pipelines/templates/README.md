# Assignment templates

`rp next --apply` (`../scripts/README.md` § Assignments) fills one of these templates for each turn and writes it as the role's assignment: `<profile>.md` for a producer or the implementer, `secretary.md` for the secretary of a council of several members, and for a reviewer `reviewer-first.md`, `reviewer-later.md` while its review thread is open or approved, or `reviewer-repair.md` when files it wrote are malformed. A member of a council of several gets the template of its council's turn, a blank line, and `council-member.md`. They are the only source of an assignment's wording; the producers', the implementer's, and the secretary's headings and field names are those their profiles refer to by name.

## Syntax

- `{{<name>}}` is a slot, replaced by the value of `<name>`. A text reads as written. A list with no item reads `none`. A list alone on its line puts each item on its own line, with a blank line between items when one spans several lines. A list after other text ends its line: it holds its one item there, or starts a nested list of its items.
- A line `{{#<name>}}` opens a part and a line `{{/<name>}}` closes it. The lines between are kept when `<name>` has something: a true flag, a non-empty text, or a list with an item. A part opened with `{{^<name>}}` is kept when `<name>` has nothing.
- A value is inserted as written and never read as syntax. A template that breaks this syntax, or names something without a value, stops `rp next --apply` before it writes the assignment.

## Values

Every template may use:

- The pipeline facts, `pipeline-slug`, `role`, `profile`, `member`, `worktree`, `branch`, and `merge-base` (`../scripts/README.md` § Placeholders). A secretary's `role` and `profile` are the council's role, in its commit format too.
- `council`: a flag, true for a member of a council of several.
- `turn-commit`: the tip of the role's worktree; a reviewer's is the review head, or above it when its review branch is repaired in place (`../scripts/README.md` § `next`); a member's of a council of several, the round's commit.
- `rp`: `node` and the absolute path of the `rp` script writing the assignment, the path one POSIX shell word: as written when every character in it is one a shell takes literally, quoted otherwise. Each template states the role's `rp` commands in the form `{{rp}} <command> {{pipeline-folder-arg}} --role {{role}}`.
- `base-branch`: `config.json`'s `base-branch`.
- `subagent-model`: the subagent model name the run gives the role, or empty.
- `brief`: the member's brief, its placeholders expanded, or empty.
- `pipeline-folder`, `intent`, `spec`, `design-doc`: their paths in the role's worktree, as written; and `pipeline-folder-arg`, the pipeline folder's as one shell word, for a command line.
- `later-inputs`: a list of the later inputs that target the role's artifact; a reviewer's lists every later input.
- `owner-answers`: a list of the `answered` threads the role opened to `owner`, the required inputs of its artifact beside its later inputs; a reviewer's holds none.
- `malformed-files`: a list of the frontier's `malformed` lines naming a file the role writes, as `rp check` prints them.
- `guardrails`, `resources`: a list of the entries whose `profiles` include the role's profile, each `### <name>` over `- rule: <text>` or `- resource: <text>`, its placeholders expanded.
- `commit-format`: the commit format, its placeholders expanded, or `An imperative subject line.` when the project sets none.
- `facts`: when a carried text keeps a placeholder, a list of each pipeline fact as `` - `{<name>}`: <value> ``; otherwise no item.

A producer's and the implementer's templates also use:

- `mode`: `Produce`, `Respond`, or `Implement`; and the flags `produce`, `respond`, and `implement`, true for the turn's mode.
- `supporting-folder`, `write-to`: the role's supporting folder and artifact, in its worktree; for a member of a council of several, in its own folder of the council folder.
- `changed-inputs`: a list of each changed input as `<path> — changed since <commit>`, `<commit>` the latest one on the role's branch at which the input is as its artifact's certification pins it, or absent when it pins none.
- `threads`: a list of the threads awaiting the role; for a member of a council of several, those awaiting its council.
- `base-conflicts`: a list of the paths, from the repository root, that conflict when the base branch is merged into the turn commit; the implementer's alone holds any.

A reviewer's templates also use `review-base`, and its later-turn template:

- `thread`: the review thread; and `thread-arg`, that path as one shell word.
- `diff`: the diff it reads.
- `whole-change`: a flag, true when that diff is the whole change and not what changed since the reviewer's last message; and `new-member`, a flag, true when the reason is a configured member that did not give the last review, or in a council of several may not have, and not a commit the clone lacks.
- `code-changed`: a flag, true when that diff holds a change or a merge of the base branch conflicted.
- `conflicts`: a list of the paths that conflicted.
- `changed-inputs`: a list of the paths of the inputs that changed since the reviewer read them.

`council-member.md` and `secretary.md` both use:

- `step`: the number of the round's step; and `step-kind`, its kind (`../reference/run/state.md` § Councils).
- `council-thread`: the council's thread; and `council-folder-arg`, the council folder as one shell word.
- `earlier-rounds`: a list of the council folders of the council's earlier rounds.
- `artifact`: in a Respond turn, the council's artifact as it stands, in the role's worktree; otherwise empty.
- `respond`, `review`, `review-first`, `review-later`: flags, true for the turn of the council's role: a Respond turn, any turn of the reviewer, its first, and a later one.

`council-member.md` also uses `produce`, as above, and:

- `other-members`: the ids of the other members, in the council's order, as one text.
- `member-folder`: the member's own folder in the council folder.
- `published-supporting-folder`: the supporting folder of the council's artifact, from the pipeline folder, without a final slash; empty in a review.
- `draft`: the copy of the draft that the secretary's last post made; empty in a Position step.
- `position`, `confirming`, `open-blocks`, `later-respond`: flags, one of them true: in a Position step; in the first Respond step on a draft posted without `--open`, the one that can confirm it; in the first on a draft posted with `--open`; and in every other Respond step.
- `runner`: a flag, true for the member that runs the council's guardrails marked `once`.
- `all-apply`: a list of the names of the profile's guardrails not marked `once`, in a Position step.
- `once-run`: a list of the guardrails marked `once` that the member runs in this step, each `<guardrail> — <its folder>`.
- `once-read`: a list, in the same form, of the other guardrails marked `once` that have a record in this step.
- `once-later`: a list of the names of a spec or design doc council's guardrails marked `once`, in a step that gives them to nobody.

`secretary.md` also uses `thread`, `diff`, and `threads`, as above, and:

- `seat`: the secretary's role name, `<council's role>-secretary`.
- `members`: a list of the council's members in order, each `<member id> — <its folder>`.
- `council-folder`: the council folder, as written.
- `draft`: the secretary's working draft; and `map`, the merge map.
- `documents`: a list of the paths, from the pipeline folder, that the draft's `files/` may hold: the council's artifact and its supporting folder.

Its Repair step is the one with `malformed-files`. A value that does not apply to the turn is empty.
