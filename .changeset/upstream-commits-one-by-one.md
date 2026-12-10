---
"@automattic/radical-pipelines": patch
---

Preserve the pipeline's code commits as separate commits in the upstream pull request of `artifacts-in-fork` projects: cherry-pick them one by one onto the clean branch, resolving each conflict as the pipeline's base-branch merge resolved it, and check that the clean branch holds exactly the net change before pushing it.
