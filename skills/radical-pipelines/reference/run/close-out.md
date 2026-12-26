# Close-out

The run stops: the frontier is `complete`, an owner escalation is pending, a council is stalled, the owner cancelled, or something failed.

1. Cancel health monitoring (`../conventions/health-monitoring.md`); stop every role of the run, a council's secretary before the members it started.
2. Make sure every commit, certifications included, is on the pipeline branch and pushed.
3. Fire `run-ended` with the cause.
4. Complete through the target phase: tell the owner the pipeline is ready for the closure actions below.
5. Any other cause: report to the owner what stopped the run, the frontier as `rp check` shows it, and — for an escalation — the dossier (`loop.md` § Owner escalation). For a stalled council, give the reason the plan states, the secretary's last report or error, the paths of the draft and the thread in the council folder it prints (`state.md` § Names), and the owner's ways on: continue as it is, give a later input that settles what the members dispute, or change the council's members. Leave the tree exactly as it is; a later triage continues from it.
6. Report to the owner: pipeline, branch, pull requests, phases completed (`rp check --json`'s `complete`), constraints satisfied, proposals and reported failures adopted or refuted, and pending escalations.

## Closure actions

Closure actions are moments the owner invokes on a pipeline: opening its pull request, merging it, closing without merging. Each fires its `before-`/`after-` hooks where the project defines them; beyond the steps below, the work lives in the hooks or with the owner. Merging and closing without merging end with closing the pipeline, after their `after-` hook: apply the plan of `rp close <pipeline folder> --branch <pipeline branch>` (`../conventions/lifecycle-hooks.md` § Applying a plan), passing the pipeline folder's absolute path in the main checkout. A pipeline may have several pull requests over its life.

### Open the pull request

1. Fire `before-opening-pr`.
2. Open it, writing its title and description per the **PR format** convention. Compose the description from the intent, the spec, the design doc, `notes.md`, and the approving review thread: what shipped, why, and how, and the limitations and out-of-scope observations the approval lists.
   - `artifacts-in-repo`: push the pipeline branch and open the pull request from it onto the artifact base branch with your own tools.
   - `artifacts-in-fork`: perform the upstream PR transformation below.
3. Fire `after-opening-pr` and report the outcome.

When the pull request already exists, update its description the same way.

#### The upstream PR transformation

Consult the **Artifact storage** convention for the remotes and the upstream branch and commit formats, then:

1. Generate a clean branch name for `upstream` from the upstream branch format — separate from the fork branch — and create the branch at `upstream`'s main branch.
2. For each non-merge commit from the merge-base (`state.md` § Terms) to the pipeline tip, oldest first, cherry-pick onto the clean branch only its changes outside the pipelines folder, with its message in the upstream commit format; skip a pick that changes nothing. When a pick conflicts exactly as a later base-branch merge of the pipeline branch did, resolve it as that merge did; abort any other conflicting pick.
3. When a pick was aborted, or the clean branch does not change `upstream`'s main branch by exactly the net change, bring the artifact base branch up to date with `upstream`'s main branch and merge it into the pipeline branch, aborting a merge that conflicts; run the loop until the frontier is `complete`, delete the clean branch, and start again from step 1. When the same net change fails again, stop and tell the owner.
4. Push the clean branch directly to `upstream`.
5. Open the pull request in `upstream` from that clean branch. Its source branch lives in `upstream`, not in the fork — viewers of the pull request never see the fork.

### Merge the pull request

1. Fire `before-merging-pr`.
2. Merge it with your own tools.
3. Fire `after-merging-pr`, close the pipeline, and report the outcome.

When the owner reports the pull request merged, continue at step 3.

### Close without merging

Fire `before-closing-without-merge`, then `after-closing-without-merge`, close the pipeline, and report the outcome.
