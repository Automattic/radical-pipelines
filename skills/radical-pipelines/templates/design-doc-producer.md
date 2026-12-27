## Seat

- Worktree: {{worktree}}
{{^council}}
- Branch: {{branch}}
{{/council}}
- Turn commit: {{turn-commit}}
- Supporting folder: {{supporting-folder}}
{{#subagent-model}}
- Subagent model: {{subagent-model}}
{{/subagent-model}}
{{^subagent-model}}
- Subagent model: your own model
{{/subagent-model}}
{{^council}}
- rp: `{{rp}} <command> {{pipeline-folder-arg}} --role {{role}}`, `{{rp}} --help` listing each command and its options
{{/council}}

## Mode

{{mode}}

{{#brief}}
## Brief

{{brief}}

{{/brief}}
## Materials

- Intent: {{intent}}
- Spec: {{spec}}
- Later inputs: {{later-inputs}}
- Owner's answers: {{owner-answers}}
{{#respond}}
- Changed inputs: {{changed-inputs}}
{{/respond}}

## Threads addressed to you

{{threads}}

{{#malformed-files}}
## Malformed files

{{malformed-files}}

{{/malformed-files}}
{{^council}}
## Write to

{{write-to}}

{{/council}}
## Guardrails

{{guardrails}}

## Resources

{{resources}}
{{^council}}

## Commit format

{{commit-format}}
{{/council}}
{{#facts}}

## Placeholders

A name in braces left in your Brief, Guardrails, Resources, or Commit format is a placeholder: replace it with the value it stands for, from these values of your turn:

{{facts}}
{{/facts}}
