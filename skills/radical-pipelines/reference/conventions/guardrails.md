# Guardrails

Guardrails are the rules a project's roles must satisfy — prose a profile follows, or a check it runs. Each guardrail has a name, the profiles it binds, its rule, and optionally the mark `once`.

## Obligation

The producers and the implementer satisfy every delivered rule before ending their turn; an unsatisfied rule is work to do, never a reason to skip its check or to commit while it still fails. The reviewer evaluates each delivered rule against the change and records its outcome and evidence; an unsatisfied rule is a finding.

## Checks that run once

In a council of several members, the first member listed runs each guardrail marked `once` and records its result, which the others rely on. Every member applies every other guardrail. The mark changes nothing for a role that works alone.

- Mark a check whose result depends only on the commit it runs on, whoever runs it: a test suite, a build, a linter.
- Leave unmarked a rule about what a role writes, a rule that takes judgment, and a check whose result depends on the environment of the member that runs it.
- Split a guardrail that holds both kinds.

A spec or design doc council publishes files only once each of its marked checks passes on them. A review states each one's outcome.
