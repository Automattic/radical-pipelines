import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

import {
  NOTES, P, PIPELINE, REVIEW, TO_SPEC,
  abs, apply, certification, check, commitAll, commitIn, git, ignore, land, landRole, later, member, pipeline, read, revise, root, rp, thread, useRepo, withFrontmatter, worktreeAt, write, writeFile,
} from "./fixture.mjs";

// The review head rp next --apply built: the commit the review branch holds, and the review base below it.
const built = () => {
  const reviewHead = git(root, "rev-parse", "demo-review").trim();
  return { reviewHead, base: git(root, "rev-parse", `${reviewHead}^`).trim() };
};
const head = () => git(root, "rev-parse", "HEAD").trim();
const files = (commit) => git(root, "ls-tree", "-r", "--name-only", commit).split("\n").filter(Boolean).sort();
const patchId = (diff) => execFileSync("git", ["patch-id", "--stable"], { cwd: root, input: diff, encoding: "utf8" }).split(" ")[0];
const netChange = (tip) => git(root, "diff", git(root, "merge-base", "main", tip).trim(), tip, "--", ".", ":(exclude).pipelines");
// A thread the reviewer opened, answered by the implementer: it awaits the reviewer.
const answered = (n) => thread({ n, ...REVIEW, messages: [["reviewer", head()], ["implementer", head()]] });

// A pipeline on `demo` with a code change, every kind of pipeline file, another pipeline, a review thread awaiting the
// reviewer, and a closed thread of a `reviewer-<id>`, which is history.
function scenario() {
  git(root, "checkout", "--quiet", "main");
  writeFile(".pipelines/other/config.json", '{"target-phase": 4, "base-branch": "main", "worktree-folder-root": ".worktrees"}\n');
  writeFile(".pipelines/other/0-intent/intent.md", "---\nissue: 1\n---\n");
  commitAll("another pipeline");
  git(root, "checkout", "--quiet", "demo");
  git(root, "merge", "--quiet", "--no-edit", "main");
  pipeline(3, { councils: { reviewer: [member("a")] } });
  writeFile("src/app.js", "export const a = 2;\n");
  write("0-intent/constraint-1.md", later(NOTES));
  land(NOTES);
  thread({ ...TO_SPEC, status: "resolved" });
  answered(2);
  thread({ n: 3, opener: "reviewer", recipient: "owner", about: "intent", status: "answered" });
  thread({ n: 2, ...REVIEW, opener: "reviewer-a", status: "withdrawn" });
  write("1-spec/spec/evidence.txt", "x\n");
  for (const folder of ["2-reviewer-implementer-implementation", "2-reviewer-a-implementer-implementation", "1-design-doc-producer-spec-producer-spec"]) write(`threads/${folder}/1/run.log`, `${folder}\n`);
  return commitAll("work");
}

describe("the review", () => {
  useRepo();

  describe("are built from the pipeline tip", () => {
    it("as a review head whose tree holds the code, the intent, later inputs, and the review's own threads with their folders only", () => {
      scenario();
      apply();
      assert.deepEqual(files(built().reviewHead), [
        `${PIPELINE}/0-intent/constraint-1.md`,
        `${PIPELINE}/0-intent/intent.md`,
        `${PIPELINE}/threads/2-reviewer-implementer-implementation.md`,
        `${PIPELINE}/threads/2-reviewer-implementer-implementation/1/run.log`,
        `${PIPELINE}/threads/3-reviewer-owner-intent.md`,
        "src/app.js",
      ]);
    });

    it("on a review base holding the merge-base's code and the same pipeline files, on the merge-base, with no pipeline commit in its history", () => {
      const tip = scenario();
      apply();
      const { base, reviewHead: change } = built();
      const mergeBase = git(root, "merge-base", "main", tip).trim();
      assert.equal(git(root, "rev-parse", `${base}^`).trim(), mergeBase);
      assert.deepEqual(files(base), files(change));
      assert.equal(git(root, "show", `${base}:src/app.js`), "export const a = 1;\n");
      for (const commit of git(root, "rev-list", `${base}^`).split("\n").filter(Boolean))
        execFileSync("git", ["merge-base", "--is-ancestor", commit, "main"], { cwd: root });
    });

    it("so the diff from the review base to the review head is the net change", () => {
      const tip = scenario();
      apply();
      const { base, reviewHead: change } = built();
      assert.equal(patchId(git(root, "diff", base, change)), patchId(netChange(tip)));
    });

    // A pipelines folder root holding, in the base, tooling, folders without config.json, and another pipeline, and
    // tooling the pipeline branch changed, with the pipeline worktree's copy of the tooling differing from its HEAD.
    function tooling() {
      git(root, "checkout", "--quiet", "main");
      const files = {
        ".pipelines/bin/env.mjs": "base env\n", ".pipelines/bin/node_modules/agent-browser/SKILL.md": "skill\n", ".pipelines/README.md": "root notes\n",
        ".pipelines/v0/prompt.md": "v0\n", ".pipelines/v1/0-prompt/prompt.md": "v1\n", ".pipelines/v3/base/0-intent/intent.md": "v3\n",
        ".pipelines/v3-spec/1-spec/spec.md": "spec only\n", ".pipelines/v6/run-config.md": "---\n{\"format\": 6}\n---\n",
        ".pipelines/v7/config.json": '{"target-phase": 4, "base-branch": "main", "worktree-folder-root": ".worktrees"}\n', ".pipelines/v7/0-intent/intent.md": "---\nissue: 2\n---\n",
      };
      for (const [path, contents] of Object.entries(files)) writeFile(path, contents);
      commitAll("tooling, folders without config.json, and another pipeline");
      git(root, "checkout", "--quiet", "demo");
      git(root, "merge", "--quiet", "--no-edit", "main");
      pipeline(3);
      writeFile(".pipelines/bin/env.mjs", "pipeline env\n");
      writeFile("src/app.js", "export const a = 2;\n");
      const tip = commitAll("work");
      writeFile(".pipelines/bin/env.mjs", "uncommitted env\n");
      git(root, "add", ".pipelines/bin/env.mjs");
      writeFile(".pipelines/bin/env.mjs", "unstaged env\n");
      return tip;
    }

    it("keeping the root's tooling and every folder without config.json at the tip's version in both commits, and dropping every other pipeline", () => {
      const tip = tooling();
      apply();
      const { base, reviewHead: change } = built();
      const inRoot = (commit) => files(commit).filter((path) => path.startsWith(".pipelines/"));
      assert.deepEqual(inRoot(change), [
        ".pipelines/README.md", ".pipelines/bin/env.mjs", ".pipelines/bin/node_modules/agent-browser/SKILL.md", `${PIPELINE}/0-intent/intent.md`,
        ".pipelines/v0/prompt.md", ".pipelines/v1/0-prompt/prompt.md", ".pipelines/v3-spec/1-spec/spec.md", ".pipelines/v3/base/0-intent/intent.md", ".pipelines/v6/run-config.md",
      ]);
      assert.deepEqual(inRoot(base), inRoot(change));
      for (const commit of [base, change]) assert.equal(git(root, "show", `${commit}:.pipelines/bin/env.mjs`), "pipeline env\n");
      assert.equal(git(root, "show", `${base}:src/app.js`), "export const a = 1;\n");
      assert.equal(git(root, "diff", base, change, "--", ".pipelines"), "");
      assert.equal(patchId(git(root, "diff", base, change)), patchId(netChange(tip)));
    });

    it("from commits alone, whatever the pipeline worktree holds", () => {
      tooling();
      const before = git(root, "status", "--porcelain");
      apply();
      assert.equal(git(root, "status", "--porcelain"), before);
      assert.equal(readFileSync(abs(".pipelines/bin/env.mjs"), "utf8"), "unstaged env\n");
    });

    it("following the base branch merged into the pipeline branch after the pipeline started", () => {
      scenario();
      git(root, "checkout", "--quiet", "main");
      writeFile("src/base.js", "export const b = 1;\n");
      const moved = commitAll("base moves");
      git(root, "checkout", "--quiet", "demo");
      git(root, "merge", "--quiet", "--no-edit", "main");
      apply();
      const { base, reviewHead: change } = built();
      assert.equal(git(root, "rev-parse", `${base}^`).trim(), moved);
      assert.equal(git(root, "show", `${base}:src/base.js`), "export const b = 1;\n");
      assert.equal(patchId(git(root, "diff", base, change)), patchId(netChange(head())));
      assert.equal(git(root, "diff", "--stat", base, change, "--", "src/base.js"), "");
    });

    it("as a review head changing nothing when the net change is empty", () => {
      pipeline(3);
      apply();
      const { base, reviewHead: change } = built();
      assert.equal(git(root, "rev-parse", `${base}^{tree}`).trim(), git(root, "rev-parse", `${change}^{tree}`).trim());
    });

    it("holding every file of a thread's folder, whatever characters its name holds", () => {
      scenario();
      write("threads/2-reviewer-implementer-implementation/2/report/line\nbreak.txt", "x\n");
      commitAll("an attachment whose file name holds a line break");
      apply();
      assert.ok(files(built().reviewHead).includes(`"${PIPELINE}/threads/2-reviewer-implementer-implementation/2/report/line\\nbreak.txt"`));
    });

    it("giving a review with no threads yet only the intent", () => {
      pipeline(3);
      thread({ ...TO_SPEC, status: "resolved" });
      commitAll("thread");
      apply();
      assert.deepEqual(files(built().reviewHead).filter((path) => path.startsWith(PIPELINE)), [`${PIPELINE}/0-intent/intent.md`]);
    });

    it("again once the last turn's commits landed, moving the review's worktree to the new review head", () => {
      scenario();
      apply();
      const wt = worktreeAt("demo-review"), first = built().reviewHead;
      const reviewThread = "threads/2-reviewer-implementer-implementation.md";
      commitIn(wt, { [reviewThread]: `${readFileSync(join(wt, PIPELINE, reviewThread), "utf8")}\n## reviewer — ${first}\n\nAnother point.\n` }, "review");
      landRole("reviewer");
      write(reviewThread, `${read(reviewThread)}\n## implementer — ${head()}\n\nAnswered, as threads/2-reviewer-implementer-implementation/4/run.log shows.\n`);
      write("threads/2-reviewer-implementer-implementation/4/run.log", "implementer's run\n");
      commitAll("answer");
      apply();
      const second = built().reviewHead;
      assert.notEqual(second, first);
      assert.equal(git(wt, "rev-parse", "HEAD").trim(), second);
      assert.match(readFileSync(join(wt, PIPELINE, reviewThread), "utf8"), /Another point\.[\s\S]*## implementer — [0-9a-f]+\n\nAnswered, as threads\/2-reviewer-implementer-implementation\/4\/run\.log shows\./);
      assert.equal(readFileSync(join(wt, PIPELINE, "threads/2-reviewer-implementer-implementation/4/run.log"), "utf8"), "implementer's run\n");
      assert.equal(git(wt, "status", "--porcelain"), "");
    });
  });

  describe("land an approval", () => {
    const APPROVAL = "threads/4-reviewer-implementer-implementation.md";
    // The reviewer's turn approving the change it was given: its commit in the review's worktree.
    function approveInReview() {
      apply();
      const { reviewHead: change } = built();
      commitIn(worktreeAt("demo-review"), { [APPROVAL]: withFrontmatter({ status: "approved", ...REVIEW }, `\n## reviewer — ${change}\n\nMerge it.\n`) }, "approve");
      return change;
    }
    const reviewOf = (at = root) => JSON.parse(rp("check", `${at}/${PIPELINE}`, "--json")).review;
    const moveBase = () => {
      git(root, "checkout", "--quiet", "main");
      writeFile(".pipelines/other/0-intent/intent.md", "---\nissue: 1\n---\n\nFollow-up.\n");
      writeFile("src/base.js", "export const b = 1;\n");
      commitAll("base moves, another pipeline changes");
      git(root, "checkout", "--quiet", "demo");
    };

    it("anchored to the pipeline-branch commit that holds it", () => {
      scenario();
      const change = approveInReview();
      landRole("reviewer");
      const anchor = git(root, "rev-parse", "HEAD^").trim();
      assert.deepEqual(certification(APPROVAL), { inputs: certification(APPROVAL).inputs, "approved-commit": anchor, members: ["a"] });
      assert.equal(git(root, "show", `HEAD^:${P(APPROVAL)}`).includes(`## reviewer — ${change}`), true);
      assert.deepEqual(reviewOf(), { approved: true });
    });

    it("after other roles' thread commits landed", () => {
      scenario();
      approveInReview();
      write("threads/5-implementer-spec-producer-spec.md", withFrontmatter({ status: "open", opener: "implementer", recipient: "spec-producer", about: "spec" }, "\n## implementer — abc1234\n\nA point.\n"));
      commitAll("another role's thread lands");
      landRole("reviewer");
      assert.deepEqual(reviewOf(), { approved: true });
    });

    it("uncertified when the pipeline commit holding it has code other than the review head's, and the review is not approved", () => {
      scenario();
      approveInReview();
      writeFile("src/app.js", "export const a = 3;\n");
      commitAll("code moves after the build");
      landRole("reviewer");
      assert.equal(read(APPROVAL).includes("Merge it."), true);
      assert.equal(certification(APPROVAL), null);
      assert.deepEqual(reviewOf(), { approved: false, stale: ["0-intent/intent.md", "0-intent/constraint-1.md"] });
    });

    it("uncertified when its reviewer's last heading names no commit, removing the certification its path held", () => {
      pipeline(3);
      approveInReview();
      landRole("reviewer");
      assert.ok(certification(APPROVAL));
      write(APPROVAL, read(APPROVAL).replace("status: approved", "status: pending"));
      commitAll("the approval is rejected");
      apply();
      const wt = worktreeAt("demo-review");
      const repaired = readFileSync(join(wt, PIPELINE, APPROVAL), "utf8").replace("status: pending", "status: approved").replace(/## reviewer — [0-9a-f]+/, "## reviewer — deadbeef");
      commitIn(wt, { [APPROVAL]: repaired }, "repair");
      const before = head();
      assert.equal(landRole("reviewer"), "hook phase-completed 1\nhook phase-completed 2\nhook phase-completed 3\n");
      assert.deepEqual(git(root, "log", "--first-parent", "--format=%s", `${before}..HEAD`).trim().split("\n"), ["Remove the certification of review approval", "repair"]);
      assert.equal(certification(APPROVAL), null);
      assert.deepEqual(reviewOf(), { approved: false, stale: ["0-intent/intent.md"] });
    });

    it("stale on a later input that reached the pipeline branch after its review head was built", () => {
      pipeline(3);
      writeFile("src/app.js", "export const a = 2;\n");
      commitAll("work");
      approveInReview();
      write("0-intent/failure-1.md", later(NOTES, "\nIt broke.\n"));
      commitAll("a failure lands while the reviewer works");
      landRole("reviewer");
      assert.deepEqual(reviewOf(), { approved: false, stale: ["0-intent/failure-1.md"] });
      revise(NOTES, "failure-1 does not reproduce.");
      commitAll("notes certified");
      assert.deepEqual(check().frontier, [{ action: "review", threads: [], changed: ["0-intent/failure-1.md"] }]);
    });

    // How the pipeline branch moves after the approval: [what, move, approved].
    const after = [
      ["the base moves without being merged", () => moveBase(), true],
      ["the base, touching another pipeline, is merged", () => { moveBase(); git(root, "merge", "--quiet", "--no-edit", "main"); }, true],
      ["the code changes", () => { writeFile("src/app.js", "export const a = 3;\n"); commitAll("code moves"); }, false],
    ];
    for (const [what, move, approved] of after)
      it(`fresh ${approved ? "still" : "no longer"} when ${what}`, () => {
        scenario();
        approveInReview();
        landRole("reviewer");
        move();
        assert.deepEqual(reviewOf(), approved ? { approved: true } : { approved: false, "code-changed": true });
      });

    it("readable on a clone of the pipeline branch that never had the review head", () => {
      scenario();
      const change = approveInReview();
      landRole("reviewer");
      ignore(".clone/");
      git(root, "clone", "--quiet", "--no-local", "--single-branch", "--branch", "demo", root, `${root}/.clone`);
      git(`${root}/.clone`, "fetch", "--quiet", "origin", "main:main");
      assert.throws(() => execFileSync("git", ["cat-file", "-e", `${change}^{commit}`], { cwd: `${root}/.clone`, stdio: "ignore" }));
      assert.deepEqual(reviewOf(`${root}/.clone`), { approved: true });
    });
  });
});
