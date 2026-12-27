import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

import { P, PIPELINE, RP, commitAll, commitIn, git, pipeline, root, useRepo, wakeOf, writeFile } from "./fixture.mjs";

// Runs rp on the pipeline folder of `at`, with `input` on standard input, failing on a stop.
function rp(at, command, args = [], input = "") {
  const out = spawnSync(process.execPath, [RP, ...command, join(at, PIPELINE), ...args], { encoding: "utf8", input });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout;
}
const next = (at) => wakeOf(rp(at, ["next"], ["--apply"]).trimEnd().split("\n"), "reviewer");

describe("a later review in a clone that lacks the commit last reviewed", () => {
  useRepo("origin");

  // A review that asked for changes landed, the implementer answered it, and the pipeline branch alone was cloned.
  function cloned() {
    writeFile("src/new.js", "export const n = 1;\n");
    commitAll("the change");
    pipeline(3);
    const { worktree } = next(root);
    const thread = rp(worktree, ["thread", "open"], ["--role", "reviewer", "--about", "implementation", "--body", "-"], "Finding 1: n is wrong.\n").trim();
    commitIn(worktree, {});
    rp(root, ["land"], ["--role", "reviewer"]);
    rp(root, ["next"], ["--apply"]);
    writeFile("src/new.js", "export const n = 2;\n");
    const path = thread.slice(join(worktree, PIPELINE).length + 1);
    rp(root, ["thread", "reply"], ["--role", "implementer", "--thread", join(root, P(path)), "--body", "-"], "Finding 1: changed.\n");
    commitAll("the answer");
    rp(root, ["land"], ["--role", "implementer"]);
    const clone = join(root, "../clone");
    git(root, "clone", "--quiet", "--no-local", "--single-branch", "--branch", "demo", root, clone);
    for (const [key, value] of [["user.name", "RP Test"], ["user.email", "rp-test@example.com"]]) git(clone, "config", key, value);
    git(clone, "branch", "--quiet", "main", git(root, "rev-parse", "main").trim());
    return { clone, path };
  }

  it("reads the whole change, in its later turn on its thread, and its approval lands", () => {
    const { clone, path } = cloned();
    const { worktree, assignment } = next(clone);
    assert.equal(readFileSync(join(assignment, "../reviewer.diff"), "utf8"), git(clone, "diff", "main", "demo", "--", ".", ":(exclude).pipelines"));
    const text = readFileSync(assignment, "utf8"), thread = join(worktree, PIPELINE, path);
    assert.ok(text.includes(`--thread ${thread} --status approved`) && text.includes("thread reply"));
    rp(worktree, ["thread", "close"], ["--role", "reviewer", "--thread", thread, "--status", "approved", "--body", "-"], "I would merge it.\n");
    commitIn(worktree, {});
    rp(clone, ["land"], ["--role", "reviewer"]);
    assert.deepEqual(JSON.parse(rp(clone, ["check"], ["--json"])).frontier, [{ action: "complete" }]);
  });
});
