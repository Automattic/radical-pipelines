# Set up project conventions

Enter from `load.md`:

- `.rp.md` absent: Fresh setup.
- Conventions version absent or older: Migration.
- Current conventions version with missing required facts: interview only those facts, then Write.

Tell the owner what exists and what is missing. Offer setup. If declined, stop and list the missing facts.

Read `tools/<tool>.md`. When it exists, tell the owner which spawn, seating, addressing, stopping, health-loop, and model mechanics it already defines, so they will not be asked for.

## Fresh setup

Interview the required rows one at a time, then offer each optional row. Mark each as required or optional and provide a default or example. Record project facts only. When the skill ships no `tools/<tool>.md`, interview its mechanics.

### Issues (required)

Where issues live; how to read the body and comments, create, modify, and comment; the canonical reference the intent's `issue` names.

### Pipeline slug (required)

How the pipeline slug in `../run/state.md` § Names is derived from the issue. It distinguishes issues. Suggested: `<issue-id>-<short-description>`.

### Pipeline branch format (optional)

The pipeline branch as a template over `<pipeline slug>`.

### Worktree folder root (required)

The root holding the worktrees that `rp` creates and removes, the pipeline's, the review's, and each council member's, and the councils' folders. Suggested: `.worktrees/`. Check the location rule in `tools/<tool>.md` (for example, that the root must be inside the repository).

### Pipelines folder root (optional)

The root containing pipeline folders. Default: `.pipelines/`.

### Artifact storage (required)

How this project stores Radical Pipelines artifacts.

Running Radical Pipelines creates three kinds of files that need a home:

- The project-level `.rp.md` config file (the conventions captured during this setup).
- The pipelines folder containing the pipeline folders and their phase artifacts.
- A `.gitignore` entry for the worktree folder root.

They can live either in the project's repository alongside the code, or in a separate fork. The fork option is used when the project does not accept these kinds of commits, or when the owner wants to keep the pipeline workflow private.

Explain this and ask the owner:

> Can `.rp.md`, the pipelines folder, and any related `.gitignore` entries be committed directly to this repository?

**If yes**, the mode is `artifacts-in-repo`, the default. Everything lives in a single repository; the artifact base branch is the repository's main branch.

**If no** (the repository belongs to someone else, or upstream does not accept non-code changes), the mode is `artifacts-in-fork`. Before asking for any further information, explain how this mode works:

- A fork of the repository is required. All artifact-bearing pipeline work happens on branches in the fork.
- `.rp.md`, the pipelines folder, and per-phase commits live in the fork only. They are never pushed to `upstream`.
- The upstream PR is never opened without explicit owner approval.
- When the owner approves opening a PR, the orchestrator performs the upstream PR transformation in `../run/close-out.md`: artifact commits never reach `upstream`, and the PR ships from a clean branch — viewers of the PR never see the fork, and if the fork is private, its existence is hidden entirely.

Then collect the information needed to operate in fork mode:

**Identify the remotes.** Run `git remote -v` to list the configured remotes.

- If two or more remotes are configured, ask the owner to confirm which one is the upstream (canonical) repository and which one is the fork (where Radical Pipelines work happens).
- If only one remote is configured or no fork exists, a fork must be created. Ask the owner two things in sequence:
  - Whether the fork should be **public** or **private**. A private fork keeps the artifact-bearing branches out of public view; the PR itself reveals nothing about the fork either way.
  - To create the fork on the repository's hosting platform (private if that was chosen) and add it as a remote.

Wait for confirmation, then re-run `git remote -v` and confirm the assignment.

**Recommend the standard remote names.** Recommend naming the fork remote `origin` and the canonical repository's remote `upstream`, unless they already are. Never rename a remote without the owner's explicit approval; if they decline, record the current names.

**Declare the artifact base branch.** The fork's branch pipelines start from — declared explicitly, since it need not be the fork's main branch.

**Define the upstream PR transformation.** Ask the owner for:

- **Upstream branch format**: the name of the cherry-pick branch pushed to `upstream` as the PR source. Can be derived from the pipeline slug.
- **Upstream commit format**: the message format used for the cherry-picked clean commits. Should follow upstream's contribution guidelines. Can be derived from the fork's commit format.

These are consulted by the orchestrator only, at PR time. They are never passed down to roles.

Suggested defaults:

- Upstream branch: the pipeline slug.
- Upstream commit: `<commit-description>` (no agent attribution).

Capture:

- `mode`: `artifacts-in-repo` or `artifacts-in-fork`
- The artifact base branch
- For `artifacts-in-fork`:
  - `upstream`: name and URL of the upstream remote
  - `fork`: name and URL of the fork remote
  - Upstream branch format
  - Upstream commit format

### Commit format (optional)

The format of the roles' commits and of yours, which `rp land` makes; every assignment carries it. Capture one example. Suggested: `<commit-description> (<profile>)`, your profile being `orchestrator`.

### PR format (optional)

The pull request title and description template, required sections, style, and an example.

### Guardrails (optional)

Checks and judgment rules the project's work must satisfy. Offer to inspect the project and test each rule. Capture each as `guardrails.md` defines it, and propose the mark `once` for each check that its § Checks that run once lets a project mark.

### Resources (optional)

Offer to inspect the project. Capture each as `resources.md` defines it.

### Lifecycle hooks (optional)

Show `lifecycle-hooks.md` § Hook points. Capture instructions for each hook the owner selects.

### Councils (optional)

Defaults for each council's members (`councils.md`). Propose two `reviewer` members without a brief, each named after its model. Tell the owner that the member listed first runs the guardrails marked `once` and decides a tie.

### Models (optional)

Defaults for each profile's and member's models, and for the `secretary`'s (`models.md`). Propose models from different providers for the two `reviewer` members. Tell the owner which subagent models the active tool cannot give a role.

### Health monitoring (optional)

The recurring health loop's interval and stall threshold. Offer the defaults in `health-monitoring.md`.

## Write

Keep `.rp.md` to the conventions above. Include other discovered facts or instructions only at the owner's explicit request; under-specification is safe.

Write each value and text as the owner gave it. When a guardrail, resource, commit-format, or brief text uses a placeholder that names no pipeline fact, offer to declare it as a variable, proposing as its template the definition another section of `.rp.md` gives it in prose, when one does.

1. Show the proposed changes and get the owner's confirmation. When `.rp.md` exists, offer to overwrite or merge/append it and follow the owner's choice.
2. Resolve every required answer before writing a complete file. With unresolved answers, stop or, only when the owner requests a draft, mark each unresolved fact in an incomplete file.
3. On the artifact base branch, write `.rp.md`: the frontmatter `conventions: 9`, then the conventions.
4. With permission, append the worktree folder root's entry to `.gitignore`.
5. Commit the approved `.rp.md` on that branch, co-committing `.gitignore` when changed. In `artifacts-in-fork`, remind the owner that both changes stay in the fork.
6. Report whether `.rp.md` was created or updated and whether setup is complete.

## Migration

1. Read `changelog.md`. The project's version is its conventions version, or 0 when absent.
2. Walk every later entry in order. With owner confirmation for each action: apply heading renames mechanically; show removals, then delete them; interview new required facts; offer new optional facts.
3. Set the conventions version to the current one, then follow Write.
4. Warn that `.rp.local.md` is not rewritten; the owner must apply its corresponding changes.
