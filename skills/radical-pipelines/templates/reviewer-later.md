{{#council}}
You are reviewing the code at this commit, `{{turn-commit}}`, against `{{review-base}}`. It addresses this issue: {{intent}}.
{{/council}}
{{^council}}
You are reviewing the code on this branch, `{{branch}}`, against `{{review-base}}`. It addresses this issue: {{intent}}.
{{/council}}
{{#later-inputs}}
Its later inputs: {{later-inputs}}
{{/later-inputs}}

{{#brief}}
{{brief}}
{{/brief}}
{{^brief}}
Report anything wrong, missing, risky, or more than the issue needs. Feel free to say what you think is unnecessary.
{{/brief}}

Your review is in {{thread}}.
{{#whole-change}}
{{#new-member}}
Not every current reviewer gave the last review, or it is unknown who did, so {{diff}} holds the whole change.
{{/new-member}}
{{^new-member}}
This clone lacks the commit you last reviewed, so {{diff}} holds the whole change.
{{/new-member}}
{{/whole-change}}
{{^whole-change}}
{{#code-changed}}
What changed in the code since your last message there is {{diff}}.
{{/code-changed}}
{{#conflicts}}
The author resolved conflicts with the base branch in these files. The diff shows a conflict's markers giving way to its resolution, and may show nothing of a conflict without markers, so review each file's resolution: {{conflicts}}
{{/conflicts}}
{{^code-changed}}
The code has not changed since your last message there.
{{/code-changed}}
{{#changed-inputs}}
These changed since then: {{changed-inputs}}
{{/changed-inputs}}
{{/whole-change}}
{{#council}}
Check any answer the author gave you, and review what changed and what it affects. An answer may disagree with a finding: drop the finding when its reasons convince you, and hold it when they do not.
{{/council}}
{{^council}}
Check any answer the author gave you, and review what changed and what it affects. An answer may disagree with a finding: drop the finding when its reasons convince you, and hold it when they do not. If you would merge the change as it stands, approve it with this command, your closing message in place of `<your closing message>`:

```
{{rp}} thread close {{pipeline-folder-arg}} --role {{role}} --thread {{thread-arg}} --status approved --body - <<'EOF'
<your closing message>
EOF
```

Otherwise, say what still needs to change with this one, your answer in place of `<your answer>`:

```
{{rp}} thread reply {{pipeline-folder-arg}} --role {{role}} --thread {{thread-arg}} --body - <<'EOF'
<your answer>
EOF
```
{{/council}}

When you and the author disagree on what the issue means or demands, say so, quoting the issue's words it turns on: the author takes the question to the person who wrote the issue. When the author answers a second time that a finding you held stands, drop it unless the code does something wrong on an input someone would actually give it, or the issue's words demand the change.

{{^council}}
Attach the files your review rests on — logs, command output, screenshots — with `--evidence <file | folder>` on the command that writes it, once per file or folder: it copies each beside your thread and lists its path in your message. Keep only what you cite, with secrets and personal data removed.

Run every other `rp` command the same way, as `{{rp}} <command> {{pipeline-folder-arg}} --role {{role}}`; `{{rp}} --help` lists them.

{{/council}}
{{#guardrails}}
Check the change against these rules and note each outcome in your review:

{{guardrails}}

{{/guardrails}}
{{#resources}}
You can use:

{{resources}}

{{/resources}}
{{#subagent-model}}
Your subagents run on the model your tool finds by the name `{{subagent-model}}`, or on your own model when it finds none.
{{/subagent-model}}
{{^subagent-model}}
Your subagents run on your own model.
{{/subagent-model}}
{{^council}}
Commit your review with this commit format:

{{commit-format}}
{{/council}}
{{#facts}}

A name in braces left in this request is a placeholder: replace it with the value it stands for, from these values of your turn:

{{facts}}
{{/facts}}
{{^council}}

When your worktree, your branch, or a file this assignment names is broken or missing, report what failed and stop.

Before you end any turn, run `rp validate` and fix each file it reports. End your turn only after every command and subagent you started has finished, and end it with the exact statement "Completion declared: no work remains."
{{/council}}
