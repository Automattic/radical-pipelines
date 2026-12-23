import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

import {
  DESIGN, NOTES, P, PIPELINE, SPEC,
  apply, certification, check, commitAll, configure, frontier, git, landRole, later, pipeline, read, root, run, turnRecord, useRepo, wakeOf, worktreeAt, write, writeFile,
} from "./fixture.mjs";
import { answer, assignmentOf, commandOf, councilFolder, gitIn, hold, member, postDraft, say, woken } from "./seats.mjs";

const council = (...ids) => ids.map((id) => member(id)), ALL = { "spec-producer": council("a", "b"), "design-doc-producer": council("a", "b"), reviewer: council("a", "b") };
const COMMIT = { "commit.md": "The council's result\n" };
const specDraft = (text) => ({ ...COMMIT, [`files/${SPEC}`]: `# Spec\n\n${text}\n` });
const APPROVAL = { ...COMMIT, "messages/1.md": "open implementation\nI would merge it.\n", "messages/2.md": "close new approved\n" };
const FINDING = { ...COMMIT, "messages/1.md": "open implementation\nFinding 1.\n" };
const NAME = "1-reviewer-implementer-implementation", REVIEW_THREAD = `threads/${NAME}.md`;
const APPROVED = { ...COMMIT, "messages/1.md": `close ${NAME} approved\nI would merge it.\n` }, STANDS = { ...COMMIT, "messages/1.md": `reply ${NAME}\nFinding 1 stands.\n` };
const head = (at = root) => gitIn(at, "rev-parse", "HEAD").trim();
const reviewers = (...ids) => { configure({ councils: { ...ALL, reviewer: council(...ids) } }); commitAll(`reviewers ${ids}`); };
const diffOf = (lines, seat) => readFileSync(join(wakeOf(lines, seat).assignment, "../reviewer.diff"), "utf8");
const wholeChange = () => git(root, "diff", "main", "demo", "--", ".", ":(exclude).pipelines");
const reviewing = (councils = ALL) => { writeFile("src/new.js", "export const n = 1;\n"); writeFile("src/untouched.js", "export const u = 1;\n"); commitAll("the change"); pipeline(3, { councils }); };
// The implementer answers the review with a change of its own.
function answerReview(n = 2) {
  apply();
  writeFile("src/new.js", `export const n = ${n};\n`);
  const out = say("Finding 1: changed.\n", "thread", "reply", join(root, PIPELINE), "--role", "implementer", "--thread", join(root, P(REVIEW_THREAD)), "--body", "-");
  assert.equal(out.status, 0, out.stderr);
  write(NOTES, read(NOTES));
  commitAll("the answer");
  landRole("implementer");
}

describe("a council that returns to its phase", () => {
  useRepo("origin");

  it("holds a second round with the same members in the same seats, which reads what changed and names the first", () => {
    pipeline(0, { councils: ALL });
    hold("spec-producer", specDraft("One."));
    write("0-intent/constraint-1.md", later("spec", "New.\n"));
    commitAll("a constraint");
    const lines = apply();
    assert.deepEqual(woken(lines), ["spec-producer-a", "spec-producer-b"]);
    for (const id of ["a", "b"]) {
      const { worktree } = wakeOf(lines, `spec-producer-${id}`), text = assignmentOf(lines, `spec-producer-${id}`);
      assert.deepEqual([worktree, head(worktree)], [worktreeAt(`demo-spec-${id}`), head()]);
      assert.deepEqual(commandOf(lines, `spec-producer-${id}`), { folder: councilFolder("spec-producer", 2), role: `spec-producer-${id}`, step: 1 });
      assert.ok(text.includes(councilFolder("spec-producer", 1)) && text.includes(join(worktree, PIPELINE, SPEC)));
    }
    assert.ok(!lines.some((line) => /^hook (?:phase-started|before-creating)/.test(line)));
    hold("spec-producer", specDraft("Two."));
    assert.deepEqual(frontier(), ["produce design-doc"]);
  });

  it("opens a new round on a machine that holds nothing of the last: a round under way there starts again, and a delivered artifact is the one it goes on from", () => {
    pipeline(0, { councils: ALL });
    hold("spec-producer", specDraft("One."));
    answer(apply(), "design-doc-producer-a", "Position.\n");
    const clone = join(root, "../clone");
    git(root, "clone", "--quiet", "--no-local", "--branch", "demo", root, clone);
    git(clone, "branch", "--quiet", "main", "origin/main");
    const out = say("", "next", join(clone, PIPELINE), "--apply");
    assert.equal(out.status, 0, out.stderr);
    const lines = out.stdout.trimEnd().split("\n");
    assert.deepEqual(woken(lines), ["design-doc-producer-a", "design-doc-producer-b"]);
    const { folder, step } = commandOf(lines, "design-doc-producer-a");
    assert.match(folder, /\/clone\/\.worktrees\/\.council\/demo\/design-doc-producer\/1$/);
    assert.equal(step, 1);
  });

  it("opens a new round when what the councils kept was removed, and the first of a new count", () => {
    pipeline(0, { councils: ALL });
    hold("spec-producer", specDraft("One."));
    rmSync(join(councilFolder("x"), "../.."), { recursive: true });
    write("0-intent/constraint-1.md", later("spec", "New.\n"));
    commitAll("a constraint");
    assert.equal(commandOf(apply(), "spec-producer-a").folder, councilFolder("spec-producer", 1));
    hold("spec-producer", specDraft("Two."));
    assert.deepEqual(frontier(), ["produce design-doc"]);
  });
});

describe("a review council that returns", () => {
  useRepo("origin");

  it("gives every member the diff since the commit the council last reviewed, and the secretary the same, on its one thread", () => {
    reviewing();
    hold("reviewer", FINDING);
    const reviewed = head(worktreeAt("demo-review"));
    answerReview();
    const lines = apply();
    const since = git(root, "diff", reviewed, "demo", "--", ".", ":(exclude).pipelines");
    for (const id of ["a", "b"]) {
      assert.equal(diffOf(lines, `reviewer-${id}`), since);
      assert.ok(assignmentOf(lines, `reviewer-${id}`).includes(join(worktreeAt(`demo-review-${id}`), P(REVIEW_THREAD))));
      answer(lines, `reviewer-${id}`, "Position.\n");
    }
    assert.equal(diffOf(apply(), "reviewer-secretary"), since);
    hold("reviewer", APPROVED);
    assert.deepEqual(frontier(), ["complete"]);
    assert.equal(git(root, "ls-files", P("threads/*.md")).trim(), P(REVIEW_THREAD));
  });

  // The review `ids` give, which asks for changes, and lands.
  function giveReview(ids) {
    if (ids.length > 1) return hold("reviewer", FINDING);
    const { worktree } = wakeOf(apply(), "reviewer");
    const out = say("Finding 1.\n", "thread", "open", join(worktree, PIPELINE), "--role", "reviewer", "--about", "implementation", "--body", "-");
    assert.equal(out.status, 0, out.stderr);
    gitIn(worktree, "add", "-A");
    gitIn(worktree, "commit", "--quiet", "-m", "review");
    return landRole("reviewer");
  }
  // The next plan wakes the reviewers `ids`, each on the council's thread, to read the whole change or the diff since `reviewed`.
  function assertReads(ids, whole, reviewed) {
    const lines = apply(), since = git(root, "diff", reviewed, "demo", "--", ".", ":(exclude).pipelines");
    assert.notEqual(since, wholeChange());
    assert.deepEqual(woken(lines), ids.length > 1 ? ids.map((id) => `reviewer-${id}`) : ["reviewer"]);
    for (const name of woken(lines)) {
      assert.equal(diffOf(lines, name), whole ? wholeChange() : since, name);
      assert.ok(assignmentOf(lines, name).includes(join(wakeOf(lines, name).worktree, P(REVIEW_THREAD))));
    }
  }

  // Who gave the last review and who gives the next: whether each member then reads the whole change.
  const memberships = [
    ["the same members", ["a", "b"], ["a", "b"], false],
    ["the same members in another order", ["a", "b"], ["b", "a"], false],
    ["one member fewer", ["a", "b", "c"], ["a", "b"], false],
    ["a new member", ["a", "b"], ["a", "c"], true],
    ["one member more", ["a"], ["a", "b"], true],
    ["the one member that gave it", ["a"], ["a"], false],
    ["one of those who gave it alone", ["a", "b"], ["b"], false],
    ["another member alone", ["a"], ["b"], true],
    ["a new member alone in place of several", ["a", "b"], ["c"], true],
  ];
  for (const [what, before, after, whole] of memberships)
    it(`with ${what} gives ${whole ? "every member the whole change" : "the diff since the last review"}`, () => {
      reviewing({ reviewer: council(...before) });
      giveReview(before);
      const reviewed = head(worktreeAt("demo-review"));
      answerReview();
      reviewers(...after);
      assertReads(after, whole, reviewed);
    });

  // With no turn record, as in another clone or after `rp close`, nothing says who gave the last review.
  for (const [ids, whole] of [[["a", "b"], true], [["a"], false], [["default"], false]])
    it(`gives ${ids.join(" and ")} ${whole ? "the whole change" : "the diff since the last review"} when nothing says who gave it`, () => {
      reviewing({ reviewer: council(...ids) });
      giveReview(ids);
      const reviewed = head(worktreeAt("demo-review"));
      answerReview();
      assert.equal(run("close", join(root, PIPELINE), "--branch", "demo", "--apply").status, 0);
      assert.equal(existsSync(turnRecord()), false);
      assertReads(ids, whole, reviewed);
    });

  it("does not take who gave a later review, since reverted, to have given the one it left", () => {
    reviewing();
    hold("reviewer", FINDING);
    const reviewed = head(worktreeAt("demo-review")), first = head();
    answerReview();
    reviewers("c", "d");
    hold("reviewer", STANDS);
    git(root, "checkout", "--quiet", first, "--", "src", ...["threads", "certification"].map(P));
    commitAll("revert the second review and what it was of");
    assert.deepEqual(frontier(), ["respond implementation"]);
    answerReview(3);
    assertReads(["c", "d"], true, reviewed);
  });

  it("gives the whole change to a member whose first round never landed, and to every other", () => {
    reviewing();
    hold("reviewer", FINDING);
    answerReview();
    reviewers("a", "c");
    answer(apply(), "reviewer-c", "Position.\n");
    landRole("reviewer-c");
    reviewers("c", "a");
    const lines = apply();
    assert.deepEqual([woken(lines), diffOf(lines, "reviewer-c")], [["reviewer-c", "reviewer-a"], wholeChange()]);
    hold("reviewer", APPROVED);
    assert.deepEqual(certification(REVIEW_THREAD).members, ["c", "a"]);
  });

  // The members of the approval and those configured after it: the ones it lacks, which make it stale.
  const coverage = [[["a", "b"], ["b", "a"], []], [["a", "b", "c"], ["a", "c"], []], [["a", "b"], ["a", "b", "c"], ["c"]], [["a", "b"], ["c", "d"], ["c", "d"]], [["a", "b"], ["default"], ["default"]]];
  for (const [before, after, lacks] of coverage)
    it(`has an approval of ${before.join(" and ")} that ${lacks.length ? `is stale for want of ${lacks.join(" and ")}` : "stands"} once the members are ${after.join(" and ")}`, () => {
      reviewing({ ...ALL, reviewer: council(...before) });
      hold("reviewer", APPROVAL);
      assert.deepEqual(certification(REVIEW_THREAD).members, before);
      reviewers(...after);
      assert.deepEqual(frontier(), lacks.length ? ["review"] : ["complete"]);
      const { review } = check();
      assert.deepEqual([review.approved, review["new-members"]], lacks.length ? [false, lacks] : [true, undefined]);
      if (!lacks.length) return;
      const lines = apply();
      assert.equal(diffOf(lines, woken(lines)[0]), wholeChange());
      // Its new approval stands with nothing changed.
      if (after.length > 1) hold("reviewer", APPROVED);
      else {
        const { worktree } = wakeOf(lines, "reviewer");
        const out = say("I would merge it.\n", "thread", "close", join(worktree, PIPELINE), "--role", "reviewer", "--thread", join(worktree, P(REVIEW_THREAD)), "--status", "approved", "--body", "-");
        assert.equal(out.status, 0, out.stderr);
        gitIn(worktree, "commit", "--quiet", "-am", "review");
        landRole("reviewer");
      }
      assert.deepEqual(frontier(), ["complete"]);
      assert.deepEqual(certification(REVIEW_THREAD).members, after.join() === "default" ? undefined : after);
    });

  // [when the council reviews, what it is reviewing after, the messages of its draft, the reason they are refused or null]
  const OPEN = "open implementation\nFinding 9.\n";
  const openings = [
    ["beside its open review", () => { hold("reviewer", FINDING); answerReview(); }, [OPEN], /messages\/1\.md: threads\/1-reviewer-implementer-implementation\.md is open/],
    ["beside its open review, to approve in it", () => { hold("reviewer", FINDING); answerReview(); }, [OPEN, "close new approved\n"], /messages\/1\.md: threads\/1-.* is open/],
    ["twice in its first review", () => {}, [OPEN, OPEN], /messages\/2\.md: threads\/1-.* is open/],
    ["once it closed the open one", () => { hold("reviewer", FINDING); answerReview(); }, [`close ${NAME} withdrawn\nDropped.\n`, OPEN], null],
    ["after an approval whose commit the clone lacks", () => {
      hold("reviewer", APPROVAL);
      write(`certification/${REVIEW_THREAD}.json`, JSON.stringify({ ...certification(REVIEW_THREAD), "approved-commit": "a".repeat(40) }));
      commitAll("an approval of another clone");
    }, [OPEN], null],
  ];
  for (const [when, before, given, reason] of openings)
    it(`${reason ? "opens no second review" : "opens another review"} ${when}`, () => {
      reviewing();
      before();
      const lines = ["a", "b"].reduce((plan, id) => { answer(plan, `reviewer-${id}`, "Position.\n"); return plan; }, apply()), merge = apply(), refs = git(root, "for-each-ref");
      assert.deepEqual([woken(lines), woken(merge)], [["reviewer-a", "reviewer-b"], ["reviewer-secretary"]]);
      const out = postDraft(merge, "reviewer-secretary", { ...COMMIT, ...Object.fromEntries(given.map((text, i) => [`messages/${i + 1}.md`, text])) });
      assert.equal(git(root, "for-each-ref"), refs);
      if (!reason) return assert.equal(out.status, 0, out.stderr);
      assert.equal(out.status, 1);
      assert.match(out.stderr, reason);
    });

  it("keeps an approval the implementer's later work made stale on its thread, and asks each member for the change since", () => {
    reviewing();
    hold("reviewer", APPROVAL);
    const approved = head();
    writeFile("src/new.js", "export const n = 5;\n");
    commitAll("more");
    const lines = apply();
    assert.equal(diffOf(lines, "reviewer-b"), git(root, "diff", approved, "demo", "--", ".", ":(exclude).pipelines"));
    hold("reviewer", STANDS);
    assert.deepEqual(frontier(), ["respond implementation"]);
    assert.equal(existsSync(join(root, P(`certification/${REVIEW_THREAD}.json`))), false);
  });
});
