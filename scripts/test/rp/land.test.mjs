import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { describe, it } from "node:test";

import {
  DESIGN, INTENT, NOTES, P, PIPELINE, REVIEW, SPEC, TO_OWNER, TO_SPEC, UPSTREAM,
  abs, apply, certification, check, commitAll, commitIn, conventions, frontier, git, landRole, later, pipeline, read, root, run, thread, useRepo, withFrontmatter, worktreeAt, write,
} from "./fixture.mjs";

const head = (at = root) => git(at, "rev-parse", "HEAD").trim();
const id = (rel, at = "HEAD") => git(root, "rev-parse", `${at}:${P(rel)}`).slice(0, 12);
const pin = (rel, at) => `${rel}@${id(rel, at)}`;
const subjects = (...range) => git(root, "log", "--format=%s", ...range).split("\n").filter(Boolean);
const APPROVAL = "threads/1-reviewer-implementer-implementation.md";
// The reviewer's review thread as it writes it in the review's worktree, with `status` and, under its heading, `body`.
const reviewThread = (status, commit, body = "") => withFrontmatter({ status, ...REVIEW }, `\n## reviewer — ${commit}\n${body}`);
// Everything a stopped landing leaves as it was: every ref, the pipeline worktree's status, and each certification.
const untouched = () => [git(root, "for-each-ref", "--format=%(refname) %(objectname)"), git(root, "status", "--porcelain", "--untracked-files=all"),
  git(root, "ls-tree", "-r", "HEAD", "--", P("certification"))];
const LANDING = { "landing-commit-format": "{subject} (orchestrator)" };

describe("rp land", () => {
  useRepo();

  describe("lands a turn", () => {
    it("of the review: picks its commits after its review head onto the pipeline branch, none that built the review head", () => {
      conventions(LANDING);
      pipeline(3);
      apply();
      const wt = worktreeAt("demo-review"), change = head(wt);
      const log = "threads/1-reviewer-implementer-implementation/1/run.log";
      commitIn(wt, { [APPROVAL]: reviewThread("approved", change, `\nMerge it.\n\nEvidence:\n\n- \`${log}\`\n`), [log]: "passed\n" }, "Approve");
      const before = head();
      assert.equal(landRole("reviewer"), "hook phase-completed 4\n");
      assert.deepEqual(subjects(`${before}..HEAD`), ["Certify review approval (orchestrator)", "Approve"]);
      assert.deepEqual(certification(APPROVAL), { inputs: [pin(INTENT, change)], "approved-commit": git(root, "rev-parse", "HEAD^").trim() });
      assert.deepEqual(subjects(`${before}..HEAD`).filter((subject) => subject.startsWith("rp review")), []);
      assert.deepEqual(check().review, { approved: true });
      assert.equal(read(log), "passed\n");
    });

    it("of the review taken while the pipeline branch moves: picks its commit onto the branch as it is, its worktree left as it was", () => {
      pipeline(3);
      apply();
      const wt = worktreeAt("demo-review"), change = head(wt);
      write("notes.txt", "more\n");
      commitAll("the pipeline branch moves");
      const work = commitIn(wt, { [APPROVAL]: reviewThread("open", "abc1234") }, "Open a review thread");
      const before = head();
      assert.equal(landRole("reviewer"), "");
      assert.deepEqual(subjects(`--first-parent`, `${before}..HEAD`), ["Open a review thread"]);
      assert.deepEqual([head(wt), git(wt, "rev-parse", "HEAD^").trim()], [work, change]);
      assert.equal(git(root, "status", "--porcelain", "--untracked-files=all"), "");
    });

    it("of a producer in the pipeline worktree: certifies the artifact at the turn commit, pinning the intent and the later inputs targeting it there, and commits", () => {
      conventions(LANDING);
      pipeline(0);
      write("0-intent/constraint-1.md", later(SPEC));
      write("0-intent/proposal-2.md", later(DESIGN));
      commitAll("later inputs");
      const turn = head();
      apply();
      write(SPEC, "# Spec\n");
      commitAll("Add the spec (spec-producer)");
      assert.equal(landRole("spec-producer"), "hook phase-completed 1\n");
      assert.deepEqual(certification(SPEC), { inputs: [pin("0-intent/constraint-1.md", turn), pin(INTENT, turn)] });
      assert.deepEqual([subjects("-1"), git(root, "status", "--porcelain", "--untracked-files=all")], [["Certify spec (orchestrator)"], ""]);
      assert.equal(check().phases[0].state, "fresh");
    });

    it("at its turn commit, not at the tip: an input changed while the role worked leaves the artifact stale", () => {
      pipeline(0);
      const turn = head();
      apply();
      write(INTENT, `${read(INTENT)}Changed while the producer worked.\n`);
      commitAll("the intent changes");
      write(SPEC, "# Spec\n");
      commitAll("Add the spec");
      assert.equal(landRole("spec-producer"), "");
      assert.deepEqual(certification(SPEC), { inputs: [pin(INTENT, turn)] });
      assert.deepEqual([check().phases[0].state, check().phases[0].stale], ["stale", [INTENT]]);
    });

    it("of each role a malformed thread woke in the pipeline worktree: each one's artifact at its turn commit", () => {
      pipeline(2);
      const path = thread({ ...TO_SPEC, status: "pending" });
      write(INTENT, `${read(INTENT)}Changed.\n`);
      const turn = commitAll("a rejected thread, and a changed intent");
      apply();
      write(path, read(path).replace("status: pending", "status: open"));
      commitAll("Repair the thread (spec-producer)");
      for (const role of ["spec-producer", "design-doc-producer"]) landRole(role);
      assert.deepEqual([certification(SPEC).inputs, certification(DESIGN).inputs], [[pin(INTENT, turn)], [pin(SPEC, turn)]]);
    });

    for (const rel of [SPEC, DESIGN, NOTES])
      it(`certifying ${rel} with its upstream artifacts and the later inputs targeting it`, () => {
        pipeline(3, { targetPhase: 3 });
        write("0-intent/constraint-1.md", later(`${rel}#item-1`));
        write("0-intent/proposal-1.md", later([SPEC, DESIGN, NOTES].find((path) => path !== rel)));
        const turn = commitAll("later inputs");
        const owner = { [SPEC]: "spec-producer", [DESIGN]: "design-doc-producer", [NOTES]: "implementer" }[rel];
        let lines = apply();
        while (!lines.some((line) => line === `wake ${owner} profile ${owner}`)) {
          const woken = lines.find((line) => /^wake \S+ profile /.test(line)).split(" ")[1];
          landRole(woken);
          lines = apply();
        }
        const at = head();
        write(rel, `${read(rel)}Revised.\n`);
        commitAll("revise");
        landRole(owner);
        assert.deepEqual(certification(rel).inputs, [...UPSTREAM[rel].map((path) => pin(path, at)), pin("0-intent/constraint-1.md", turn)].sort());
      });

    it("that left its artifact unchanged, making the artifact fresh at the inputs the turn read", () => {
      pipeline(3);
      write(INTENT, `${read(INTENT)}Clarified.\n`);
      commitAll("the intent changes");
      apply();
      landRole("spec-producer");
      assert.equal(check().phases[0].state, "fresh");
    });

    it("whose role's artifact no longer pins an input it no longer requires", () => {
      pipeline(1);
      write("0-intent/failure-1.md", later(SPEC));
      commitAll("a failure");
      apply();
      landRole("spec-producer");
      assert.equal(certification(SPEC).inputs.length, 2);
      write("0-intent/failure-1.md", later(DESIGN));
      thread({ ...TO_SPEC, messages: [["design-doc-producer", head()]] });
      commitAll("the failure moves, a thread to the spec");
      apply();
      landRole("spec-producer");
      assert.deepEqual(certification(SPEC).inputs, [pin(INTENT)]);
    });

    it("making no commit when it changes no certification and brings no commit", () => {
      conventions(LANDING);
      pipeline(3);
      const path = thread({ ...TO_SPEC, opener: "implementer", messages: [["implementer", head()]] });
      commitAll("a thread to the spec");
      apply();
      write(path, `${read(path)}\n## spec-producer — ${head()}\n\nIt stands.\n`);
      const answered = commitAll("Answer the thread (spec-producer)");
      landRole("spec-producer");
      assert.equal(head(), answered);
    });

    it("with each commit's subject alone without a landing commit template", () => {
      pipeline(0);
      apply();
      write(SPEC, "# Spec\n");
      commitAll("Add the spec");
      const before = head();
      landRole("spec-producer");
      assert.deepEqual(subjects(`${before}..HEAD`), ["Certify spec"]);
    });
  });

  describe("prints the phases its landing made complete", () => {
    it("for a producer's turn that makes the spec fresh, phase 1", () => {
      pipeline(0);
      apply();
      write(SPEC, "# Spec\n");
      commitAll("Add the spec");
      assert.equal(landRole("spec-producer"), "hook phase-completed 1\n");
    });

    it("for a review thread the review leaves open, none, and for its approval, phase 4", () => {
      pipeline(3);
      apply();
      const wt = worktreeAt("demo-review");
      commitIn(wt, { [APPROVAL]: reviewThread("open", head(wt)) }, "Review");
      assert.equal(landRole("reviewer"), "");
      write(APPROVAL, `${read(APPROVAL)}\n## implementer — ${head()}\n\nAnswered.\n`);
      commitAll("answer");
      apply();
      commitIn(wt, { [APPROVAL]: reviewThread("approved", head(wt)) }, "Approve");
      assert.equal(landRole("reviewer"), "hook phase-completed 4\n");
    });

    it("for the spec-producer's answer to the implementer's thread, the spec unchanged and notes.md not done, phases 1 and 2", () => {
      pipeline(2);
      const path = thread({ ...TO_SPEC, opener: "implementer", messages: [["implementer", head()]] });
      commitAll("a thread to the spec");
      apply();
      write(path, `${read(path)}\n## spec-producer — ${head()}\n\nIt stands.\n`);
      commitAll("Answer the thread");
      assert.equal(landRole("spec-producer"), "hook phase-completed 1\nhook phase-completed 2\n");
    });

    it("for the second of two landings of one step that each leave a phase complete, none", () => {
      pipeline(2);
      const path = thread({ ...TO_SPEC, status: "pending", messages: [["design-doc-producer", "abc1234"], ["spec-producer", "abc1234"]] });
      commitAll("a rejected thread");
      apply();
      write(path, read(path).replace("status: pending", "status: resolved"));
      commitAll("Repair the thread");
      assert.deepEqual([landRole("spec-producer"), landRole("design-doc-producer")], ["hook phase-completed 1\nhook phase-completed 2\n", ""]);
    });
  });

  describe("stops, landing nothing", () => {
    it("on a role whose branch lacks its turn commit, naming its worktree", () => {
      pipeline(3);
      apply();
      const wt = worktreeAt("demo-review");
      git(wt, "reset", "--quiet", "--hard", "main");
      const before = untouched();
      const out = run("land", abs(PIPELINE), "--role", "reviewer");
      assert.equal(out.status, 1);
      assert.match(out.stderr, new RegExp(`^rp: land: ${wt}: demo-review does not hold the turn commit [0-9a-f]{40}$`, "m"));
      assert.deepEqual(untouched(), before);
    });

    // [what, the phase it starts at, its role, its worktree's branch, the file and its contents, the reason]
    const rejections = [
      ["a spec with frontmatter", 0, "spec-producer", "demo", SPEC, withFrontmatter({ status: "done" }, "# a\n"), "carries no frontmatter"],
      ["a review thread with status pending", 3, "reviewer", "demo-review", APPROVAL,
        reviewThread("pending", "abc1234"), "status must be one of open | approved | resolved | withdrawn | escalated | answered"],
    ];
    for (const [what, upTo, role, branch, file, contents, reason] of rejections)
      it(`on ${what} the turn brings, naming it with the reason rp check gives`, () => {
        pipeline(upTo);
        apply();
        const wt = branch === "demo" ? realpathSync(root) : worktreeAt(branch);
        commitIn(wt, { [file]: contents }, "turn");
        const before = untouched();
        const out = run("land", abs(PIPELINE), "--role", role);
        assert.deepEqual([out.status, out.stdout], [1, ""]);
        assert.equal(out.stderr, `rp: land: ${wt}: the turn brings malformed files:\nmalformed ${file}: ${reason}\n`);
        assert.deepEqual(untouched(), before);
      });

    it("on a landing after which rp check could not read the pipeline", () => {
      pipeline(0);
      apply();
      // The turn commits a configuration naming no base branch, which the working tree's copy does not show.
      const config = read("config.json");
      write(SPEC, "# Spec\n");
      write("config.json", config.replace('"base-branch": "main"', '"base-branch": "missing-base"'));
      commitAll("turn");
      write("config.json", config);
      const before = untouched();
      const out = run("land", abs(PIPELINE), "--role", "spec-producer");
      assert.deepEqual([out.status, out.stdout], [1, ""]);
      assert.match(out.stderr, /^rp: base-branch does not resolve to a commit: missing-base$/m);
      assert.deepEqual(untouched(), before);
    });

    it("on the review's merge commit, which a pick cannot bring", () => {
      pipeline(3);
      apply();
      const wt = worktreeAt("demo-review");
      git(wt, "checkout", "--quiet", "-b", "side");
      commitIn(wt, { [APPROVAL]: reviewThread("open", "abc1234", "\nFindings.\n") }, "side");
      git(wt, "checkout", "--quiet", "demo-review");
      git(wt, "merge", "--quiet", "--no-ff", "-m", "merge side", "side");
      const merge = head(wt);
      assert.ok(run("next", abs(PIPELINE)).stdout.split("\n").includes("land reviewer"));
      const before = untouched();
      const out = run("land", abs(PIPELINE), "--role", "reviewer");
      assert.equal(out.status, 1);
      assert.match(out.stderr, new RegExp(`^rp: land: ${wt}: demo-review holds the merge commit ${merge}, which landing cannot pick`, "m"));
      assert.deepEqual(untouched(), before);
    });

    it("on a landing that conflicts", () => {
      pipeline(3);
      apply();
      commitIn(worktreeAt("demo-review"), { [APPROVAL]: reviewThread("open", "abc1234", "\nThe review's.\n") }, "review");
      write(APPROVAL, reviewThread("open", "abc1234", "\nAnother.\n"));
      commitAll("the same path on the pipeline branch");
      const before = untouched();
      const out = run("land", abs(PIPELINE), "--role", "reviewer");
      assert.equal(out.status, 1);
      assert.match(out.stderr, new RegExp(`^rp: land: ${worktreeAt("demo-review")}: landing demo-review conflicts on ${P(APPROVAL).replaceAll(".", "\\.")}$`, "m"));
      assert.deepEqual(untouched(), before);
    });
  });

  for (const repaired of [true, false])
    it(`leaves the certification as it is on a turn that starts with a malformed thread its role opened to the owner, ${repaired ? "repaired" : "left malformed"}`, () => {
      pipeline(3);
      const path = thread({ ...TO_OWNER, status: "answered", messages: [["spec-producer", "abc1234"], ["owner", "abc1234"]] });
      commitAll("an answered thread");
      apply();
      landRole("spec-producer");
      const pinned = certification(SPEC);
      assert.deepEqual(pinned.inputs.map((pin) => pin.split("@")[0]), [INTENT, path]);
      write(path, read(path).replace("status: answered", "status: pending"));
      commitAll("a rejected thread to the owner");
      apply();
      if (repaired) { write(path, `${read(path).replace("status: pending", "status: answered")}\nRepaired.\n`); commitAll("Repair the thread"); }
      landRole("spec-producer");
      assert.deepEqual(certification(SPEC), pinned);
      assert.deepEqual(frontier(), repaired ? ["respond spec"] : [`malformed ${path}`]);
    });

  it("certifies at the turn commit whatever it holds that the certification does not read", () => {
    pipeline(3);
    const path = thread({ ...TO_SPEC, status: "pending" });
    write(NOTES, "---\nstatus: [done]\n---\n");
    commitAll("a rejected thread, a rejected notes.md");
    apply();
    write(path, read(path).replace("status: pending", "status: open"));
    commitAll("Repair the thread");
    landRole("spec-producer");
    assert.ok(certification(SPEC));
  });
});
