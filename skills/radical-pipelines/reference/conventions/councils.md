# Councils

Defaults for the members of each council (`../run/state.md` § Councils): the `spec-producer`, `design-doc-producer`, and `reviewer` members, each named by its id and optionally given a brief. A council without members listed has one, who works alone.

- Several members each work out the whole result alone, then agree on one with a secretary who writes it. They cost one session each, and one more for the secretary. They need the Radical Pipelines plugin of a tool that `../../tools/` has a file for.
- A brief is a text copied into the member's assignment as written, its placeholders expanded. It says what the member looks at first; the member still answers for the whole result. A reviewer's brief replaces what the reviewer templates ask to report by default (`../../templates/reviewer-first.md`). Members on the same model differ by their briefs alone.
- The owner chooses the order of the members, which decides two things. The first member runs the guardrails marked `once` (`guardrails.md`). In a spec or a design doc, when no alternative has more than half of the members, the council takes that of the member listed first among those that hold one.
