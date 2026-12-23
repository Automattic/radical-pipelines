import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { describe, it } from "node:test";

import {
  PIPELINE, abs, apply, commitAll, commitIn, conventions, git, ignore, landRole, pipeline, read, root, run, turnRecord, useRepo, wakeOf, withFrontmatter, worktreeAt, write, writeFile, REVIEW,
} from "./fixture.mjs";

const APPROVAL = "threads/1-reviewer-implementer-implementation.md";
const head = () => git(root, "rev-parse", "HEAD").trim();
const subjects = (range) => git(root, "log", "--first-parent", "--format=%s", range).split("\n").filter(Boolean);
// The turn record and the assignment `rp next --apply` wrote for `role`, by the plan `lines` printed.
const written = (lines, role) => [readFileSync(turnRecord(), "utf8"),
  readFileSync(wakeOf(lines, role).assignment, "utf8")];
// What `rp next --apply` prints and writes for `role`.
const applied = (role) => () => { const lines = apply(); return [lines, ...written(lines, role)]; };
// The output of `command` after each of `setups`, every one of which must equal the first.
function same(setups, command) {
  const [first, ...rest] = setups.map((setup) => { setup(); return command(); });
  for (const each of rest) assert.deepEqual(each, first);
  return first;
}

describe("the pipeline configuration", () => {
  useRepo();

  it("is all rp check, rp next, and rp land read of the project's conventions: the main checkout's .rp.md and .rp.local.md, absent, present, or edited between commands, change nothing they print or write", () => {
    ignore(".rp.md");
    ignore(".rp.local.md");
    conventions({ "landing-commit-format": "{subject} (orchestrator)", guardrails: { tests: { text: "Run the tests.", profiles: ["reviewer"] } } });
    pipeline(3);
    // The main checkout's .rp.md and .rp.local.md: absent, in prose, or holding conventions data in a JSON frontmatter.
    const projectFiles = [
      () => { rmSync(abs(".rp.md"), { force: true }); rmSync(abs(".rp.local.md"), { force: true }); },
      () => {
        writeFile(".rp.md", "---\nconventions: 7\n---\n\n## Shared conventions\n\n### Worktree folder root\n\n`.elsewhere`\n\n### Landing commit\n\n`{subject} (prose)`\n\n### Guardrails\n\n#### tests\n\nProfiles: reviewer\n\nRun the prose tests.\n");
        writeFile(".rp.local.md", "# Local overrides\n\n### Guardrails\n\n#### tests\n\nProfiles: reviewer\n\nRun the local tests.\n");
      },
      () => {
        writeFile(".rp.md", `---\n${JSON.stringify({ conventions: 7, "worktree-folder-root": ".data", "landing-commit-format": "{subject} (data)", guardrails: { tests: { text: "Run the data tests.", profiles: ["reviewer"] } } })}\n---\n`);
        writeFile(".rp.local.md", `---\n${JSON.stringify({ "commit-format": "Local data." })}\n---\n`);
      },
    ];
    same(projectFiles, () => run("check", abs(PIPELINE)));
    same(projectFiles, () => run("next", abs(PIPELINE)));
    apply();
    const [, , assignment] = same(projectFiles, applied("reviewer"));
    assert.match(assignment, /Run the tests\./);
    const wt = worktreeAt("demo-review");
    commitIn(wt, { [APPROVAL]: withFrontmatter({ status: "approved", ...REVIEW }, `\n## reviewer — ${git(wt, "rev-parse", "HEAD").trim()}\n`) }, "Approve");
    const before = head();
    projectFiles[1]();
    assert.equal(landRole("reviewer"), "hook phase-completed 4\n");
    assert.deepEqual(subjects(`${before}..HEAD`), ["Certify review approval (orchestrator)", "Approve"]);
  });

  it("holds the owner's directions to the orchestrator, which change nothing rp check, rp next, and rp land print or write, whether it holds some, none, or no list", () => {
    pipeline(0);
    const config = JSON.parse(read("config.json"));
    const directions = [
      () => write("config.json", JSON.stringify({ ...config, "orchestrator-directions": ["Keep the pipeline branch local.", "Report after every landing."] })),
      () => write("config.json", JSON.stringify({ ...config, "orchestrator-directions": [] })),
      () => write("config.json", JSON.stringify(config)),
    ];
    same(directions, () => run("check", abs(PIPELINE), "--json"));
    same(directions, () => run("next", abs(PIPELINE)));
    apply();
    same(directions, applied("spec-producer"));
    write("1-spec/spec.md", "# Spec\n");
    commitAll("Add the spec");
    // Landing records what it reported, so each landing starts from the same commit and the same turn record.
    const before = head(), turns = readFileSync(turnRecord(), "utf8");
    same(directions.map((setup) => () => { git(root, "reset", "--quiet", "--hard", before); writeFileSync(turnRecord(), turns); setup(); }), () => {
      const out = run("land", abs(PIPELINE), "--role", "spec-producer");
      return [out, subjects(`${before}..HEAD`), git(root, "ls-tree", "-r", "HEAD", "--", `${PIPELINE}/certification`)];
    });
  });
});
