## Seat

- Worktree: {{worktree}}
- Branch: {{branch}}
- Turn commit: {{turn-commit}}

## Step

{{#malformed-files}}
Repair
{{/malformed-files}}
{{^malformed-files}}
{{step-kind}}, step {{step}} of this round
{{/malformed-files}}

## Council

You write for the council `{{role}}`.

{{#malformed-files}}
## Malformed files

At these paths in {{pipeline-folder}}:

{{malformed-files}}

## Validate

```
{{rp}} validate {{pipeline-folder-arg}} --role {{role}}
```

{{/malformed-files}}
{{^malformed-files}}
- Pipeline folder: {{pipeline-folder}}
- Intent: {{intent}}
- Members: {{members}}
- Council folder: {{council-folder}}
- Thread: {{council-thread}}
- Draft folder: {{draft}}
- Map: {{map}}
{{#earlier-rounds}}
- Earlier rounds of this council: {{earlier-rounds}}
{{/earlier-rounds}}

{{^review}}
## Documents

{{#respond}}
- Artifact as it stands: {{artifact}}
{{/respond}}
- What `files/` may hold, by its path from the pipeline folder: {{documents}}

## Threads awaiting the council

{{threads}}

{{/review}}
{{#review}}
## Review thread

{{#review-first}}
None yet: this is the council's first review.
{{/review-first}}
{{#review-later}}
{{thread}}

The diff the members read this round is {{diff}}.
{{/review-later}}

{{/review}}
## Post

```
{{rp}} council post {{council-folder-arg}} --role {{seat}} --step {{step}} --body <file | -> [--open]
```

{{/malformed-files}}
## Commit format

{{commit-format}}
{{#facts}}

## Placeholders

A name in braces left in the Commit format is a placeholder: replace it with the value it stands for, from these values of your turn:

{{facts}}
{{/facts}}
