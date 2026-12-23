import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

import {
  DESIGN, INTENT, NOTES, PIPELINE, REVIEW, SPEC, TO_OWNER, TO_SPEC,
  abs, apply, commitAll, commitIn, conventions, git, landRole, member, pipeline, plan, read, remove, root, run, thread, turnRecord, useRepo, wakeOf, withFrontmatter, worktreeAt, write, writeFile,
} from "./fixture.mjs";

const APPROVAL = "threads/1-reviewer-implementer-implementation.md";
const openReview = withFrontmatter({ status: "open", ...REVIEW }, "\n## reviewer — abc1234\n\nFindings.\n");
const head = (at = root) => git(at, "rev-parse", "HEAD").trim();
const at = () => realpathSync(root);
const gitDir = (worktree) => realpathSync(git(worktree, "rev-parse", "--path-format=absolute", "--git-dir").trim());
const worktreePaths = () => git(root, "worktree", "list", "--porcelain").split("\n").filter((line) => line.startsWith("worktree ")).map((line) => realpathSync(line.slice(9)));
// Everything a plan may change: every ref, every worktree with its status, every file in each worktree's private git
// directory under rp/, the assignments among them, and the turn record.
function snapshot() {
  return {
    record: existsSync(turnRecord()) ? readFileSync(turnRecord(), "utf8") : null,
    refs: git(root, "for-each-ref", "--format=%(refname) %(objectname)").split("\n").filter(Boolean),
    worktrees: worktreePaths().map((path) => {
      const prepared = join(gitDir(path), "rp");
      return [path, git(path, "status", "--porcelain", "--untracked-files=all"), existsSync(prepared) ? readdirSync(prepared).sort().map((name) => [name, readFileSync(join(prepared, name), "utf8")]) : []];
    }),
  };
}
// The lines of a plan that name what applying does.
const ACTIONS = /^(?:remove-worktree|delete-branch|create-branch|move-branch|create-worktree) /;
const actions = (lines) => lines.filter((line) => ACTIONS.test(line));
// Whether each line appears in `lines`, in this order.
const inOrder = (lines, ...expected) => {
  const at = expected.map((line) => lines.indexOf(line));
  assert.ok(at.every((index, i) => index !== -1 && (i === 0 || index > at[i - 1])), `${expected.join("\n")}\nin order among:\n${lines.join("\n")}`);
};
// A done implementation with a code change to review.
function reviewable(config) {
  pipeline(3, config);
  writeFile("src/app.js", "export const a = 2;\n");
  return commitAll("code");
}

describe("rp next", () => {
  useRepo();

  describe("prints the plan and changes nothing", () => {
    // [what, how the step is reached]
    const steps = [
      ["a review to build", () => reviewable()],
      ["a review to move to the new tip", () => { pipeline(3); apply(); writeFile("src/app.js", "export const a = 2;\n"); commitAll("code"); }],
    ];
    for (const [what, reach] of steps)
      it(`with ${what}: no file, ref, worktree, assignment, or turn record`, () => {
        reach();
        const before = snapshot();
        assert.ok(actions(plan()).length);
        assert.deepEqual(snapshot(), before);
      });
  });

  describe("names what each frontier line dispatches", () => {
    for (const [what, config, model] of [
      ["with its member's model", { councils: { reviewer: [member("a")] }, models: { "reviewer-a": { model: "opus" } } }, "opus"],
      ["with no model line where none is configured", {}, undefined],
    ])
      it(`review, ${what}: its branch and its worktree under the worktree folder root, the hooks around the worktree's creation and no branch hook, and the role to wake there`, () => {
        conventions({ resources: { suite: { text: "The suite.", profiles: ["reviewer"] }, "browser tools": { text: "A browser.", profiles: ["reviewer", "implementer"] }, other: { text: "X.", profiles: ["implementer"] } } });
        pipeline(3, config);
        const lines = plan(), path = join(at(), ".worktrees", "demo-review");
        assert.equal(lines[0], `frontier review`);
        inOrder(lines, `hook before-creating-worktree reviewer ${path}`, `create-branch demo-review review-head`, `create-worktree reviewer demo-review ${path}`,
          `hook after-creating-worktree reviewer ${path}`, `hook before-spawning-agent reviewer`, `wake reviewer profile reviewer`, `hook after-spawning-agent reviewer`,
          `hook before-landing-review reviewer`, `hook after-landing-review reviewer`);
        assert.deepEqual(wakeOf(lines, "reviewer"), {
          profile: "reviewer", ...(model ? { model } : {}), phase: "4", worktree: path,
          assignment: join(gitDir(root), "worktrees", "demo-review", "rp/reviewer.md"), resources: ["suite", "browser tools"],
        });
        assert.deepEqual(lines.filter((line) => /branch/.test(line) && line.startsWith("hook ")), []);
        assert.ok(lines.includes("hook phase-started 4"));
      });

    it("produce and respond: the artifact's owner in the pipeline worktree, nothing to create, and no hook but those of its spawning", () => {
      pipeline(1);
      let lines = plan();
      assert.deepEqual([actions(lines), wakeOf(lines, "design-doc-producer")], [[], { profile: "design-doc-producer", phase: "2", worktree: at(), assignment: join(gitDir(root), "rp/design-doc-producer.md"), resources: [] }]);
      assert.deepEqual(lines.filter((line) => line.startsWith("hook ") && / design-doc-producer$/.test(line)), ["hook before-spawning-agent design-doc-producer", "hook after-spawning-agent design-doc-producer"]);
      pipeline(3);
      thread(TO_SPEC);
      commitAll("thread");
      lines = plan();
      assert.deepEqual([lines[0], actions(lines), wakeOf(lines, "spec-producer").worktree], [`frontier respond spec`, [], at()]);
    });

    it("review: the review branch at the review head built from the tip, a worktree on it, and its reviewer to wake there with its first-turn template", () => {
      const tip = reviewable();
      const lines = apply();
      const path = worktreeAt("demo-review"), change = git(root, "rev-parse", "demo-review").trim();
      assert.ok(lines.includes(`create-branch demo-review review-head`) && lines.includes(`create-worktree reviewer demo-review ${path}`));
      assert.deepEqual([git(root, "log", "-1", "--format=%s", change), git(root, "log", "-1", "--format=%s", `${change}^`)], ["rp review head\n", "rp review base\n"]);
      assert.equal(git(root, "rev-parse", `${change}^^`).trim(), git(root, "merge-base", "main", tip).trim());
      assert.equal(git(root, "diff", tip, change, "--", ".", ":(exclude).pipelines"), "");
      assert.equal(head(path), change);
      assert.deepEqual([wakeOf(lines, "reviewer").worktree, wakeOf(lines, "reviewer").phase], [path, "4"]);
      assert.ok(readFileSync(wakeOf(lines, "reviewer").assignment, "utf8").includes(` thread open ${join(path, PIPELINE)} --role reviewer `));
    });

    it("malformed: each role that writes a malformed file, where it sits, and each malformed file no role writes", () => {
      conventions({ resources: { suite: { text: "The suite.", profiles: ["spec-producer", "design-doc-producer", "implementer", "reviewer"] } } });
      pipeline(3);
      const between = thread({ n: 1, ...TO_SPEC, status: "pending" });
      const review = thread({ n: 2, ...REVIEW, status: "pending" });
      write(INTENT, withFrontmatter({ issue: 7, pins: "x" }, "\n# Intent\n"));
      commitAll("rejected files");
      const STATUS = "status must be one of open | approved | resolved | withdrawn | escalated | answered";
      const lines = apply();
      assert.deepEqual(lines.filter((line) => line.startsWith("frontier ") || line.startsWith("fix ")), [
        `frontier malformed ${INTENT}: unexpected frontmatter key: pins`, `frontier malformed ${between}: ${STATUS}`, `frontier malformed ${review}: ${STATUS}`,
        `fix malformed ${INTENT}: unexpected frontmatter key: pins`,
      ]);
      for (const role of ["spec-producer", "design-doc-producer"]) {
        assert.deepEqual([wakeOf(lines, role).worktree, wakeOf(lines, role).resources], [at(), ["suite"]]);
        assert.match(readFileSync(wakeOf(lines, role).assignment, "utf8"), new RegExp(`## Malformed files\n\nmalformed ${between}: ${STATUS.replaceAll("|", "\\|")}\n`));
      }
      const reviewer = wakeOf(lines, "reviewer");
      assert.deepEqual([reviewer.worktree, reviewer.resources], [worktreeAt("demo-review"), []]);
      assert.match(readFileSync(reviewer.assignment, "utf8"), /rejects these files you wrote/);
      assert.equal(wakeOf(lines, "implementer").worktree, at());
    });

    it("malformed on a file no role writes: the file to fix, and no role to wake", () => {
      pipeline(1);
      write(INTENT, withFrontmatter({ issue: 7, pins: "x" }, "\n# Intent\n"));
      commitAll("a rejected intent");
      assert.deepEqual(plan(), [`frontier malformed ${INTENT}: unexpected frontmatter key: pins`, `fix malformed ${INTENT}: unexpected frontmatter key: pins`]);
    });

    it("escalate and complete: the frontier alone", () => {
      pipeline(3);
      const escalated = thread(TO_OWNER);
      commitAll("escalation");
      assert.deepEqual(plan(), [`frontier escalate ${escalated}`]);
      remove(escalated);
      pipeline(3, { targetPhase: 3 });
      assert.deepEqual(plan(), ["frontier complete"]);
    });
  });

  describe("with --apply", () => {
    it("changes exactly the worktrees, branches, and assignments the plan names, and applying again changes nothing", () => {
      const tip = reviewable(), status = git(root, "status", "--porcelain", "--untracked-files=all");
      const before = snapshot(), lines = apply(), after = snapshot();
      const named = lines.filter((line) => /-branch /.test(line) && !line.startsWith("hook ")).map((line) => `refs/heads/${line.split(" ")[1]}`);
      assert.deepEqual(after.refs.filter((ref) => !before.refs.includes(ref)).map((ref) => ref.split(" ")[0]), named);
      assert.deepEqual(before.refs.filter((ref) => !after.refs.includes(ref)), []);
      assert.deepEqual(after.worktrees.map(([path]) => path).slice(1), lines.filter((line) => line.startsWith("create-worktree ")).map((line) => line.split(" ").slice(3).join(" ")));
      assert.notEqual(after.record, null);
      assert.equal(existsSync(wakeOf(lines, "reviewer").assignment), true);
      assert.deepEqual([head(), git(root, "status", "--porcelain", "--untracked-files=all")], [tip, status]);
      const again = apply();
      assert.deepEqual(snapshot(), after);
      assert.deepEqual([actions(again), actions(plan())], [[], []]);
    });

    it("moves the review's branch and worktree to the new tip's review head, creating no worktree, its turn commit that review head", () => {
      pipeline(3);
      apply();
      writeFile("src/app.js", "export const a = 2;\n");
      const tip = commitAll("code");
      const lines = apply(), wt = worktreeAt("demo-review");
      assert.deepEqual(actions(lines), [`move-branch demo-review review-head`]);
      assert.equal(git(wt, "show", "HEAD:src/app.js"), git(root, "show", `${tip}:src/app.js`));
      const turn = JSON.parse(readFileSync(turnRecord(), "utf8")).turns.reviewer;
      assert.deepEqual([turn.commit, turn["review-head"]], [head(wt), head(wt)]);
    });

    it("stops on a failed action naming it and its reason, keeps the actions it completed, and applies only the rest once the cause is gone", () => {
      pipeline(3);
      const blocked = worktreeAt("demo-review");
      writeFile(".worktrees/demo-review", "in the way\n");
      const first = run("next", abs(PIPELINE), "--apply");
      assert.equal(first.status, 1);
      assert.match(first.stderr, new RegExp(`^rp: next --apply: create-worktree ${blocked}: git worktree add .*already exists`, "m"));
      assert.deepEqual([worktreePaths(), git(root, "branch", "--list", "demo-review", "--format=%(refname:short)")], [[at()], "demo-review\n"]);
      rmSync(abs(".worktrees/demo-review"));
      const rest = plan();
      assert.deepEqual(rest.filter((line) => ACTIONS.test(line) || /-creating-worktree /.test(line)), [
        `hook before-creating-worktree reviewer ${blocked}`, `create-worktree reviewer demo-review ${blocked}`, `hook after-creating-worktree reviewer ${blocked}`,
      ]);
      const lines = apply();
      assert.deepEqual(worktreePaths(), [at(), blocked]);
      assert.equal(existsSync(wakeOf(lines, "reviewer").assignment), true);
    });
  });

  describe("keeps the review's commits that did not land", () => {
    it("naming to land a review whose only change is a merge commit's own, which git cherry leaves out", () => {
      pipeline(3);
      apply();
      write("notes.txt", "more\n");
      commitAll("the pipeline branch moves");
      const wt = worktreeAt("demo-review");
      git(wt, "merge", "--quiet", "--no-ff", "--no-commit", "demo");
      const merge = commitIn(wt, { [APPROVAL]: openReview }, "merge the pipeline branch, adding the thread");
      assert.deepEqual(apply().filter((line) => line.startsWith("land ")), ["land reviewer"]);
      assert.equal(head(wt), merge);
    });

    it("stopping on a review whose branch holds commits that did not land and no turn on it is recorded", () => {
      pipeline(3);
      apply();
      commitIn(worktreeAt("demo-review"), { [APPROVAL]: openReview });
      rmSync(turnRecord());
      const out = run("next", abs(PIPELINE));
      assert.equal(out.status, 1);
      assert.match(out.stderr, /^rp: next: demo-review holds commits the pipeline branch lacks, and no turn of reviewer on it is recorded/m);
    });

    it("naming its turn alone to land, which applying leaves as it is", () => {
      pipeline(3);
      apply();
      const unlanded = commitIn(worktreeAt("demo-review"), { [APPROVAL]: openReview }, "review");
      write(INTENT, `${read(INTENT)}More.\n`);
      commitAll("the intent changes");
      const before = snapshot();
      const expected = [`frontier respond spec`, "hook before-landing-review reviewer", "land reviewer", "hook after-landing-review reviewer"];
      assert.deepEqual(apply(), expected);
      assert.deepEqual(snapshot(), before);
      landRole("reviewer");
      assert.ok(!git(root, "cherry", "demo", unlanded).includes(`+ ${unlanded}`));
    });

    it("waking the reviewer whose landing would bring a malformed file it wrote in its worktree as it stands, its next landing bringing both turns", () => {
      pipeline(3);
      apply();
      const rejected = withFrontmatter({ status: "pending", ...REVIEW }, "\n## reviewer — abc1234\n\nFindings.\n");
      const reason = "status must be one of open | approved | resolved | withdrawn | escalated | answered";
      const wt = worktreeAt("demo-review"), turn1 = commitIn(wt, { [APPROVAL]: rejected }, "first turn");
      const stopped = run("land", abs(PIPELINE), "--role", "reviewer");
      assert.equal(stopped.status, 1);
      write(INTENT, `${read(INTENT)}More.\n`);
      commitAll("the intent changes");
      const lines = apply();
      assert.ok(lines.includes(`repair reviewer malformed ${APPROVAL}: ${reason}`), lines.join("\n"));
      assert.deepEqual([actions(lines), head(wt), wakeOf(lines, "reviewer").worktree], [[], turn1, wt]);
      assert.match(readFileSync(wakeOf(lines, "reviewer").assignment, "utf8"), new RegExp(`${turn1}[\\s\\S]*malformed ${APPROVAL}: ${reason.replaceAll("|", "\\|")}`));
      const turn2 = commitIn(wt, { [APPROVAL]: openReview }, "repair");
      landRole("reviewer");
      const unlanded = git(root, "cherry", "demo", turn2).split("\n").filter((line) => line.startsWith("+ ")).map((line) => line.slice(2));
      assert.deepEqual(unlanded.filter((commit) => [turn1, turn2].includes(commit)), []);
      assert.ok(read(APPROVAL).includes("status: open"));
    });
  });

  describe("names phase-started", () => {
    it("on the first step that wakes a role of a phase and on a step that resumes it, never on a step applied again", () => {
      pipeline(0);
      assert.ok(apply().includes("hook phase-started 1"));
      assert.deepEqual([plan(), apply()].map((lines) => lines.filter((line) => line.startsWith("hook phase-started"))), [[], []]);
      write(SPEC, "# Spec\n");
      commitAll("Add spec");
      landRole("spec-producer");
      assert.deepEqual(apply().filter((line) => line.startsWith("hook phase-started")), ["hook phase-started 2"]);
      thread({ ...TO_SPEC, messages: [["design-doc-producer", head()]] });
      commitAll("Open a thread to the spec");
      landRole("design-doc-producer");
      assert.deepEqual(apply().filter((line) => line.startsWith("hook phase-started")), ["hook phase-started 1"]);
    });
  });

  it("wakes a role whose turn did not land for the same work, with the same changed inputs and commits", () => {
    pipeline(2);
    write(INTENT, `${read(INTENT)}Changed.\n`);
    commitAll("the intent changes");
    const first = apply(), assignment = readFileSync(wakeOf(first, "spec-producer").assignment, "utf8");
    assert.match(assignment, /## Mode\n\nRespond\n[\s\S]*Changed inputs: .*intent\.md — changed since [0-9a-f]{40}/);
    const second = apply();
    assert.deepEqual([second, readFileSync(wakeOf(second, "spec-producer").assignment, "utf8")], [first.filter((line) => !line.startsWith("hook phase-started")), assignment]);
  });

  describe("and rp land take only their own options", () => {
    // [the arguments after the pipeline folder, what the message names]
    const misuses = [
      [["next", "--ref", "HEAD"], /^rp: next: unknown option: --ref$/m],
      [["next", "--role", "implementer"], /^rp: next: unknown option: --role$/m],
      [["next", "--members", "a,b"], /^rp: next: unknown option: --members$/m],
      [["next", "x"], /^rp: next: unexpected argument: x$/m],
      [["land", "--role", "implementer", "--at", "HEAD"], /^rp: land: unknown option: --at$/m],
      [["land", "--role", "implementer", "--members", "a"], /^rp: land: unknown option: --members$/m],
      [["land", "--apply"], /^rp: land: unknown option: --apply$/m],
      [["land"], /^rp: land: --role <role> is required\nusage: node rp\.mjs land <pipeline folder> --role <role>$/m],
      [["land", "--role", "nobody"], /^rp: land: --role names no role: nobody$/m],
      [["land", "--role", "owner"], /^rp: land: --role names no role: owner$/m],
      [["land", "--role", "spec-producer-z"], /^rp: land: no turn of spec-producer-z is recorded/m],
      [["land", "--role", "reviewer"], /^rp: land: no turn of reviewer is recorded/m],
    ];
    for (const [[command, ...args], message] of misuses)
      it(`stopping on rp ${command} ${args.join(" ")}`, () => {
        pipeline(1);
        const before = snapshot();
        const out = run(command, abs(PIPELINE), ...args);
        assert.deepEqual([out.status, out.stdout], [1, ""]);
        assert.match(out.stderr, message);
        assert.deepEqual(snapshot(), before);
      });

    for (const command of ["assign", "review", "stamp"])
      it(`and rp has no ${command} command`, () => {
        assert.match(run(command, abs(PIPELINE)).stderr, new RegExp(`^rp: unknown command: ${command}$`, "m"));
      });
  });

  it("reads a turn record it wrote, and stops naming one that is malformed", () => {
    pipeline(1);
    apply();
    const record = turnRecord();
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(record, "utf8"))), ["folder", "turns", "woke", "complete", "reported", "round", "councils"]);
    const written = JSON.parse(readFileSync(record, "utf8"));
    assert.deepEqual(written.turns["design-doc-producer"], { worktree: at(), branch: "demo", commit: head() });
    const turn = { worktree: at(), branch: "demo-review", commit: head() };
    // [what, the record, the reason]
    const malformed = [
      ["a phase that is no phase", { ...written, woke: ["1"] }, "woke: must be a list of phases"],
      ["a turn commit that is no full commit hash", { ...written, turns: { "design-doc-producer": { ...turn, commit: "abc1234" } } }, "turns.design-doc-producer.commit: must be a full commit hash"],
      ["a reviewer's turn without its review head", { ...written, turns: { reviewer: turn } }, "turns.reviewer.review-head: must be a full commit hash"],
      ["no pipeline folder", { ...written, folder: "" }, "folder: must be a non-empty string"],
      ["a turn that names no role", { ...written, turns: { nobody: turn } }, "turns.nobody: names no role"],
      ["a role's turn on no branch", { ...written, turns: { "design-doc-producer": { worktree: at(), commit: head() } } }, "turns.design-doc-producer.branch: must be a non-empty string"],
      ...[[[], ": must be a non-empty list of members"], [["a", "a"], "\\[1\\]: names a member twice: a"], [["a", "secretary"], "\\[1\\]: secretary is the council's secretary, and no member's id"], [["A"], "\\[0\\]: must match .*"]].map(([members, reason]) =>
        [`members ${JSON.stringify(members)}`, { ...written, turns: { reviewer: { ...turn, "review-head": head(), members, reviewed: head() } } }, `turns.reviewer.members${reason}`]),
      ["members without the commit their review names", { ...written, turns: { reviewer: { ...turn, "review-head": head(), members: ["a"] } } }, "turns.reviewer.reviewed: must be the commit a message names"],
      ["a round of a role no council takes", { ...written, round: { role: "implementer", folder: at(), tip: head() } }, "round.role: must be one of spec-producer, design-doc-producer, reviewer"],
      ["a round without its pipeline tip", { ...written, round: { role: "reviewer", folder: at() } }, "round.tip: must be a full commit hash"],
      ["a landing that is no full commit hash", { ...written, round: { role: "reviewer", folder: at(), tip: head(), landing: "abc1234" } }, "round.landing: must be a full commit hash"],
      ["a councils' folder that is no path", { ...written, councils: 1 }, "councils: must be a non-empty string"],
    ];
    for (const [what, data, reason] of malformed) {
      writeFile(".git/rp-turns/demo.json", `${JSON.stringify(data)}\n`);
      for (const args of [["next"], ["land", "--role", "reviewer"]])
        assert.match(run(args[0], abs(PIPELINE), ...args.slice(1)).stderr, new RegExp(`^rp: ${record.replaceAll(".", "\\.")}: ${reason}$`, "m"), what);
    }
  });
});
