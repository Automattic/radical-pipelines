# Conventions changelog

Entries are ordered by version. Version 0 is a `.rp.md` without a conventions version.

## 9

Migrate from version 8.

### Pipelines under way

Do this first: `rp` stops on a `config.json` that holds `lanes` or `consolidation-briefs`. Ask the owner to finish each pipeline under way with the skill's previous version when they can. For each one they cannot finish, and each merged one they continue, with the owner's confirmation:

1. On each machine that has worked on it, list the branches its turn record holds (`../run/state.md` § Names), then apply the plan of `rp close <pipeline folder> --branch <pipeline branch>` (`lifecycle-hooks.md` § Applying a plan). It removes the pipeline worktree and keeps the pipeline branch, and each listed branch whose commits never landed. When a listed branch other than the pipeline branch remains, name it to the owner and stop until that work is recovered.
2. Check out the pipeline branch in a temporary worktree, for the steps that follow.
3. In `config.json`, convert `lanes` to `councils`: each profile's object of lanes becomes a list of members in the same order, so `"reviewer": { "a": { "brief": "…" }, "b": {} }` becomes `"reviewer": [{ "id": "a", "brief": "…" }, { "id": "b" }]`. Make in it the changes that § Lanes makes in `.rp.md`, and remove `consolidation-briefs` and the `models` entries of lanes that no longer exist. Remove `1-spec/lanes/` and `2-design-doc/lanes/`, and the same folders under `certification/`.
4. For each `open` thread of a `reviewer-<lane>`, also in a pipeline without `lanes`, show the owner its open findings, ask what becomes of each, and set its `status` to `withdrawn`. `rp check` reports such a thread as malformed while it is open.
5. Commit, and remove the temporary worktree.

The finished artifacts stand, with their ids and certifications, and the closed threads stay as history. The review council reviews the change from its first round, whatever a `reviewer-<lane>` approved.

### Lanes

`Lanes` becomes `Councils` (`councils.md`):

- Each lane becomes a member with its id and brief, in the order the lanes are declared. The `Lane` column of `Models` becomes `Member`. Rename a member called `secretary`.
- Show, then remove, each lane's `after` and each consolidation brief. Offer to say the same in a member's brief.
- A producer with a single lane has one member, who writes the artifact alone: there is no second session to consolidate it. Ask the owner which model and brief that member keeps, the lane's or the profile's.
- Tell the owner what the order of the members decides.

### Renames

| Existing lifecycle hook | New heading             |
| ----------------------- | ----------------------- |
| `before-landing-lane`   | `before-landing-review` |
| `after-landing-lane`    | `after-landing-review`  |

These hooks fire for the review alone. Offer to move what they did for a production lane to a phase or worktree hook.

In `Variables`, rename a variable called `member` and its uses. Then rename the placeholder `{lane}` to `{member}` wherever a text uses it.

### Additions

- In `Models`, optional: the model of `secretary`. For each producer that had lanes, offer the model of the profile's own row, which consolidated them.
- In `Guardrails`, optional: the mark `once`. Offer it for each check that `guardrails.md` § Checks that run once lets a project mark.

## 8

Migrate from version 7.

### Removals

- The `before-terminating-agent` and `after-terminating-agent` lifecycle hooks. Offer to move each of their instructions: one about a lane's role to `before-removing-worktree` or `after-removing-worktree`; one about the roles without a lane to `run-ended`, which names no role, so the instruction must cover each of them.

## 7

Migrate from version 6.

### Frontmatter

Rewrite the frontmatter as the line `conventions: 7`.

### Tool files

Move the content of each `.rp.<tool>.md` into `.rp.md`, stating the tool it applies to, and delete the file.

### Agents

Split `Agents` into `Lanes`, each profile's lanes and their briefs, and `Models`, each profile's and lane's model and subagent model, every text and value unchanged.

### Renames

| Existing lifecycle hook | New heading           |
| ----------------------- | --------------------- |
| `before-merging-lanes`  | `before-landing-lane` |
| `after-merging-lanes`   | `after-landing-lane`  |

### Additions

- `Variables`, optional: the placeholders the guardrail, resource, commit-format, and brief texts use (`setup.md` § Write).

## 6

Migrate from version 5.

### Profiles

Four profiles remain: `spec-producer`, `design-doc-producer`, `implementer`, `reviewer`. In `Agents`, and in the `agents` of every `Guardrails` and `Resources` block:

| Existing profile | Becomes |
| --- | --- |
| `build-worker`, `document-worker` | `implementer` |
| `build-reviewer`, `document-reviewer` | `reviewer` |
| `build-plan-producer`, `document-plan-producer`, `spec-reviewer`, `design-doc-reviewer`, `helper` | removed |

When renamed blocks give one profile different models, ask the owner which to keep. Drop a block's removed profiles, and the block when none remain.

### Lanes

- `build-reviewer` and `document-reviewer` lanes become `reviewer` lanes. Named `reviewer` lanes replace the implicit review lane instead of running beside it: when the project has any, offer to declare a `default` lane without a brief beside them. Ask the owner whether each `spec-reviewer` or `design-doc-reviewer` lane becomes a production lane of that artifact's producer, keeping its brief as the direction it explores, or is dropped.
- Remove every lane's `materials` and `after`.

## 5

Migrate from version 4.

### Renames

`build-worker-tdd`, `build-worker-edit`, and `build-worker-e2e` become one profile, `build-worker`, wherever `.rp.md` names them. When their models differ, ask the owner which to keep.

## 4

Migrate from version 3.

### Additions

- `Resources`, optional: what agents have available and how to use it. Where a `Guardrails` rule describes something agents can use, offer to move that description into a `Resources` block and keep only the obligation in the rule.

## 3

Migrate from version 2.

### Renames

| Existing section | New heading     |
| ---------------- | --------------- |
| `Branch naming`  | `Pipeline slug` |

Reword its body to describe the slug.

### Additions

- `Pipeline branch format`, optional: the pipeline branch as a template over `<pipeline slug>`.

## 2

Migrate from version 1.

### Frontmatter

Rewrite the frontmatter as a JSON object.

### Renames

In `Agents`, the `researcher` block becomes `helper`.

### Removals

- `researcher` from every `Guardrails` block's `agents`, dropping a block left with none.

## 1

Migrate from version 0.

### Renames

| Existing section                              | New heading             |
| --------------------------------------------- | ----------------------- |
| `Branch name base`                            | `Branch naming`         |
| The per-issue pipeline-folder section         | `Pipelines folder root` |
| `Worktree root`                               | `Worktree folder root`  |

`Pipelines folder root` now names one root containing all pipeline folders, rather than a per-issue path.

### Removals

- For an active tool with a skill `tools/<tool>.md`, remove the `.rp.md` sections defining agent spawn, address, seat, and termination mechanics, and health-loop start and cancel commands. That file owns them; `Health monitoring` keeps only interval and stall-threshold overrides. For other tools, retain the confirmed mechanics in the active tool section.
- Run-layout descriptions.
- The former branch grammar beyond the issue-derived slug.
- Status-specific review filenames.
- Per-phase completion-predicate tables.
- Blocker instructions for agents.

### Model tables

Move the model table into an `Agents` section — one block per profile — renaming the rows — `spec-lead` → `spec-producer`, `design-doc-lead` → `design-doc-producer`, `build-planner` → `build-plan-producer`, `build-writer-<kind>` → `build-worker-<kind>`, `document-planner` → `document-plan-producer`, `document-writer` → `document-worker`, `spec-researcher` and `design-doc-researcher` → `researcher`; drop `spec-consolidator` and `design-doc-consolidator` — leaving one row per current profile:

- `spec-producer`
- `spec-reviewer`
- `design-doc-producer`
- `design-doc-reviewer`
- `build-plan-producer`
- `build-plan-reviewer`
- `build-worker-tdd`
- `build-worker-edit`
- `build-worker-e2e`
- `build-reviewer`
- `document-plan-producer`
- `document-plan-reviewer`
- `document-worker`
- `document-reviewer`
- `researcher`

Keep one `researcher` row, asking the owner which existing research value to retain when values differ.

### Additions

- `Agents`, optional: model per profile and named lanes (replaces `Agent models`).
- `Artifact storage`, required, gains the artifact base branch.
- Frontmatter schema stamp 1.
