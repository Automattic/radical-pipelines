---
"@automattic/radical-pipelines": patch
---

Preserve the pipeline's code commits as separate commits in the upstream pull request of `artifacts-in-fork` projects: cherry-pick them one by one onto the clean branch, skipping a pick that changes nothing and resolving a conflict only when a base-branch merge of the pipeline branch resolved the same one, and check that the clean branch holds exactly the net change before pushing it.
