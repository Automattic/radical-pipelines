---
"@automattic/radical-pipelines": minor
---

BREAKING: Replace production lanes, review lanes, and consolidation with councils, whose members agree on the spec, the design doc, and the review.

The spec, the design doc, and the review each belong to a council. With one member, the default, the role works alone, as before. With several, each member works out the whole result alone; a secretary, a session of the new `secretary` profile, merges their positions into one draft; and each member reviews it alone before they talk it over freely, draft after draft, until every one of them confirms the same one. `rp land` then publishes exactly the confirmed draft, its artifact and its messages to other roles. The rest of the pipeline sees one role, whatever its members, and every return to a phase wakes the same council.

- `councils` replaces `lanes` in `config.json`: the members of `spec-producer`, `design-doc-producer`, or `reviewer`, in order, each with an `id` and an optional `brief`. `models` takes each member by `<profile>-<member id>`, and `secretary`. `lanes`, a lane's `after`, and `consolidation-briefs` are removed, and `rp` stops on them.
- The reviewer's role is `reviewer`, with one review thread and the branch `<pipeline branch>-review`. The frontier says `review`, and `rp check --json` has one `review` in place of `reviews`.
- A guardrail marked `once`, such as a test suite, is run by a council's first member for all of them.
- The secretary starts the members and the orchestrator wakes the secretary alone. They talk with `rp council post`, `read`, `wait`, `confirm`, and `redraft`, each in one turn: a new hook in both plugins holds a waiting command until there is something for its session, and a secretary learns at once that a member's turn ended. A council of several members needs one of the plugins, `rp next --apply --tool <tool>`, and in opencode `experimental.subagent_depth` at 3. The council's thread, drafts, and merge map stay beside the worktrees, never committed, until `rp close` removes them.
- `rp next` prints `stalled` when a council cannot go on, and `rp start --apply` continues it.
- The hooks `before-landing-lane` and `after-landing-lane` become `before-landing-review` and `after-landing-review`, and the placeholder `{lane}` becomes `{member}`.
- A later review in a clone that lacks the commit last reviewed reads the whole change instead of stopping.

The conventions version is now 9. Its migration turns each lane into a member and brings each pipeline under way to the new configuration; finish those pipelines first when you can.
