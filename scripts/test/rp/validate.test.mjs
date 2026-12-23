import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { NOTES, P, PIPELINE, REVIEW, TO_SPEC, abs, apply, commitAll, commitIn, pipeline, remove, rp, run, thread, useRepo, withFrontmatter, worktreeAt, write, writeFile } from "./fixture.mjs";

// What `rp validate` prints for `role` on the pipeline folder in `worktree`, with `options`, as its lines.
const validate = (role, options = [], worktree = abs("")) => rp("validate", `${worktree}/${PIPELINE}`, "--role", role, ...options).trimEnd().split("\n");
// The malformed lines `rp check` prints for the pipeline, without their `frontier ` prefix.
const checkRejects = () => rp("check", abs(PIPELINE)).split("\n").filter((line) => line.startsWith("frontier malformed ")).map((line) => line.slice("frontier ".length));

describe("rp validate", () => {
  useRepo();

  it("prints the line rp check prints for each of the role's malformed files, committed or not, and none for another role's file or another pipeline folder's", () => {
    pipeline(3);
    const review = thread({ n: 2, ...REVIEW, status: "pending" });
    write(`threads/3-implementer-spec-producer-spec.md`, withFrontmatter({ status: "open", opener: "implementer", recipient: "spec-producer", about: "spec" }, "\n## implementer — abc1234\n\n## Summary\n"));
    const another = thread({ n: 4, ...TO_SPEC, status: "pending" });
    writeFile(".pipelines/other/threads/1-implementer-spec-producer-spec.md", "status: open\nopener: implementer\n");
    commitAll("rejected files");
    write(NOTES, withFrontmatter({ status: "done", owner: "me" }, "\n# Notes\n"));
    const lines = validate("implementer");
    assert.deepEqual(lines, [
      `malformed ${NOTES}: unexpected frontmatter key: owner`,
      `malformed ${review}: status must be one of open | approved | resolved | withdrawn | escalated | answered`,
      "malformed threads/3-implementer-spec-producer-spec.md: message heading must be ## <role> — <commit>: ## Summary",
    ]);
    assert.deepEqual(checkRejects().filter((line) => !line.includes(another)), lines);
    assert.deepEqual(validate("design-doc-producer"), [checkRejects().find((line) => line.includes(another))]);
  });

  it("says the role's files are accepted when none is malformed, and with --file reports that file alone", () => {
    pipeline(3);
    const rejected = thread({ n: 1, ...REVIEW, status: "pending" });
    commitAll("a rejected review thread");
    assert.deepEqual(validate("implementer", ["--file", abs(P(NOTES))]), [`accepted: ${NOTES}`]);
    assert.deepEqual(validate("reviewer", ["--file", abs(P(rejected))]), [`malformed ${rejected}: status must be one of open | approved | resolved | withdrawn | escalated | answered`]);
    assert.deepEqual(validate("spec-producer"), ["accepted: every file of spec-producer"]);
    const out = run("validate", abs(PIPELINE), "--role", "implementer", "--file", abs(P("threads/9-implementer-spec-producer-spec.md")));
    assert.deepEqual([out.status, out.stderr], [1, "rp: cannot read .pipelines/demo/threads/9-implementer-spec-producer-spec.md: missing\n"]);
  });

  it("reports an open thread of a reviewer-<id> as rp check does, by the file alone, to each role it names, and reads past a closed one", () => {
    pipeline(0);
    const seat = { ...REVIEW, opener: "reviewer-gone", messages: [["reviewer-gone", "abc1234"], ["implementer", "abc1234"]] };
    const open = thread({ n: 1, ...seat });
    thread({ n: 2, ...seat, status: "withdrawn" });
    commitAll("threads a reviewer-<id> left");
    const reason = `malformed ${open}: reviewer-gone is no role; close the thread withdrawn`;
    assert.deepEqual(checkRejects(), [reason]);
    assert.deepEqual(validate("implementer"), [reason]);
    assert.deepEqual(validate("reviewer"), ["accepted: every file of reviewer"]);
  });

  // [the role, the folder a file stands in place of, whether that folder holds the role's files]
  const misplaced = [["reviewer", "threads", true], ["spec-producer", "1-spec", true], ["reviewer", "1-spec", false]];
  for (const [role, folder, holds] of misplaced)
    it(`${holds ? "stops, as rp check stops, on" : "reads past"} a file where ${folder}/ belongs, for ${role}`, () => {
      pipeline(0);
      remove(folder);
      write(folder, "a file where a folder belongs\n");
      const stop = `rp: cannot read ${PIPELINE}/${folder}: a file where a folder belongs\n`;
      assert.equal(run("check", abs(PIPELINE)).stderr, stop);
      const out = run("validate", abs(PIPELINE), "--role", role);
      assert.deepEqual([out.status, out.stderr, out.stdout], holds ? [1, stop, ""] : [0, "", `accepted: every file of ${role}\n`]);
    });

  it("reports the reviewer's thread in the review's worktree", () => {
    pipeline(3);
    apply();
    const wt = worktreeAt("demo-review"), path = "threads/1-reviewer-implementer-implementation.md";
    const written = (status) => withFrontmatter({ status, ...REVIEW }, "\n## reviewer — abc1234\n\nFindings.\n");
    commitIn(wt, { [path]: written("draft") }, "a review thread");
    assert.deepEqual(validate("reviewer", [], wt), [`malformed ${path}: status must be one of open | approved | resolved | withdrawn | escalated | answered`]);
    commitIn(wt, { [path]: written("open") }, "the thread repaired");
    assert.deepEqual(validate("reviewer", [], wt), ["accepted: every file of reviewer"]);
  });
});
