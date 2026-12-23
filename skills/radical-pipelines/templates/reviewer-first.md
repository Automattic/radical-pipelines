{{#council}}
Review the code at this commit, `{{turn-commit}}`, against `{{review-base}}`. It addresses this issue: {{intent}}.
{{/council}}
{{^council}}
Review the code on this branch, `{{branch}}`, against `{{review-base}}`. It addresses this issue: {{intent}}.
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

{{^council}}
Write your review as you would post it on the pull request, and open it with this command, your review in place of `<your review>`:

```
{{rp}} thread open {{pipeline-folder-arg}} --role {{role}} --about implementation --body - <<'EOF'
<your review>
EOF
```

It prints the path of your review thread. If you would merge the change as it stands, approve it then:

```
{{rp}} thread close {{pipeline-folder-arg}} --role {{role}} --thread <that path> --status approved
```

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
