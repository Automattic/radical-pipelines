---
"@automattic/radical-pipelines": patch
---

The upstream pull request's clean branch receives the pipeline's code commits cherry-picked one by one, oldest first, each without its changes inside the pipelines folder and with its message in the upstream commit format, instead of the net change applied as a single commit.
