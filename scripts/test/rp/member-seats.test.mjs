import assert from "node:assert/strict";
import { chmodSync, existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

import {
  DESIGN, INTENT, P, PIPELINE, REVIEW, SPEC, TO_SPEC,
  abs, apply, certification, check, commitAll, commitIn, configure, frontier, git, ignore, landRole, pipeline, plan, read, remove, root, run, thread, turnRecord, useRepo, wakeOf, withFrontmatter, worktreeAt, write, writeFile,
} from "./fixture.mjs";
import { assignmentOf, commandOf, councilFolder, gitIn, hold, member, position, put, seated, woken } from "./seats.mjs";

const TWO = [member("a"), member("b")], COUNCILS = { "spec-producer": TWO, "design-doc-producer": TWO, reviewer: TWO };
const COMMIT = { "commit.md": "The council's result\n" };
const SPEC_DRAFT = { ...COMMIT, [`files/${SPEC}`]: "# Spec\n" }, DESIGN_DRAFT = { ...COMMIT, [`files/${DESIGN}`]: "# Design doc\n" };
const APPROVAL = { ...COMMIT, "messages/1.md": "open implementation\nI would merge it.\n", "messages/2.md": "close new approved\n" };
const FINDING = { ...COMMIT, "messages/1.md": "open implementation\nFinding 1.\n" };
const REVIEW_THREAD = "threads/1-reviewer-implementer-implementation.md";
const head = (at = root) => gitIn(at, "rev-parse", "HEAD").trim();
const branchOf = (at) => gitIn(at, "branch", "--show-current").trim();
const record = () => JSON.parse(readFileSync(turnRecord(), "utf8"));
const rewrite = (change) => { const held = record(); change(held); writeFileSync(turnRecord(), JSON.stringify(held)); };
const branches = () => git(root, "for-each-ref", "--format=%(refname:short)", "refs/heads").trim().split("\n");
const worktrees = () => git(root, "worktree", "list", "--porcelain").split("\n").filter((line) => line.startsWith("worktree ")).map((line) => line.slice("worktree ".length));
const refs = () => [git(root, "for-each-ref"), git(root, "worktree", "list", "--porcelain")];
const close = (...args) => { const out = run("close", abs(PIPELINE), "--branch", "demo", ...args); assert.equal(out.status, 0, out.stderr); return out.stdout.split("\n").filter(Boolean); };
const change = (n) => { writeFile("src/new.js", `export const n = ${n};\n`); return commitAll(`change ${n}`); };
const reviewing = () => { change(1); pipeline(3, { councils: COUNCILS }); };

describe("the seats of a council of several members", () => {
  useRepo("origin");

  it("of a review: every one on one review head, whose diff is the net change and whose tree holds no other pipeline file", () => {
    reviewing();
    thread({ ...TO_SPEC, status: "resolved" });
    const tip = commitAll("another role's thread"), lines = apply();
    const reviewHead = git(root, "rev-parse", "demo-review").trim();
    const members = ["a", "b"].map((id) => wakeOf(lines, `reviewer-${id}`).worktree);
    assert.deepEqual(members, ["demo-review-a", "demo-review-b"].map(worktreeAt));
    assert.deepEqual([...members, worktreeAt("demo-review")].map((at) => [head(at), branchOf(at)]), [[reviewHead, ""], [reviewHead, ""], [reviewHead, "demo-review"]]);
    assert.equal(git(root, "diff", `${reviewHead}^`, reviewHead), git(root, "diff", "main", tip, "--", ".", ":(exclude).pipelines"));
    assert.deepEqual(git(root, "ls-tree", "-r", "--name-only", reviewHead, "--", ".pipelines").trim().split("\n"), [P("0-intent/intent.md")]);
    assert.equal(run("pipelines", abs(".pipelines"), "--base", "main").stdout, `live demo ${PIPELINE}\n`);
  });

  it("of a spec: each member's own worktree at the pipeline tip, on no branch, and the secretary in the pipeline worktree", () => {
    pipeline(0, { councils: COUNCILS });
    const lines = apply();
    for (const id of ["a", "b"]) {
      const { worktree } = wakeOf(lines, `spec-producer-${id}`);
      assert.deepEqual([worktree, head(worktree), branchOf(worktree)], [worktreeAt(`demo-spec-${id}`), head(), ""]);
    }
    assert.equal(wakeOf(lines, "spec-producer-secretary").worktree, realpathSync(root));
    assert.deepEqual(branches(), ["demo", "main"]);
  });

  it("land nothing: what a member commits stays off the pipeline branch, and its worktree starts the next round clean at the new commit, its ignored files kept", () => {
    ignore("node_modules/");
    pipeline(0, { councils: COUNCILS });
    const seat = wakeOf(apply(), "spec-producer-a").worktree, tip = head();
    put(join(seat, "node_modules/installed.js"), "installed\n");
    commitIn(seat, { [SPEC]: "# A member's spec\n" });
    put(join(seat, "src/app.js"), "export const a = 'edited';\n");
    put(join(seat, "scratch/repo/file.txt"), "x\n");
    gitIn(join(seat, "scratch/repo"), "init", "--quiet");
    const out = run("land", abs(PIPELINE), "--role", "spec-producer-a");
    assert.deepEqual([out.status, out.stdout], [1, ""]);
    assert.match(out.stderr, /--role names a member, whose turns its secretary sees to: spec-producer-a/);
    assert.equal(landRole("spec-producer-secretary"), "");
    assert.equal(head(), tip);
    hold("spec-producer", SPEC_DRAFT);
    write(SPEC, `${read(SPEC)}\nBy hand.\n`);
    write("0-intent/constraint-1.md", withFrontmatter({ target: "spec" }, "New.\n"));
    commitAll("a constraint");
    const again = apply();
    assert.ok(again.includes(`move-worktree spec-producer-a ${head()} ${seat}`));
    assert.deepEqual([head(seat), branchOf(seat), gitIn(seat, "status", "--porcelain"), existsSync(join(seat, "scratch"))], [head(), "", "", false]);
    assert.equal(readFileSync(join(seat, "node_modules/installed.js"), "utf8"), "installed\n");
  });

  it("are created again when a member's worktree was removed, with its hooks, and stay where they are through a round", () => {
    pipeline(0, { councils: COUNCILS });
    const lines = apply(), seat = wakeOf(lines, "spec-producer-a").worktree;
    git(root, "worktree", "remove", "--force", seat);
    const again = apply();
    assert.deepEqual(again.filter((line) => line.includes("worktree") && !/^(?:wake|member) /.test(line)), [
      `hook before-creating-worktree spec-producer-a ${seat}`, `create-worktree spec-producer-a ${head()} ${seat}`, `hook after-creating-worktree spec-producer-a ${seat}`,
    ]);
    assert.equal(commandOf(again, "spec-producer-a").folder, councilFolder("spec-producer", 1));
    assert.equal(head(seat), head());
  });

  // What makes a recorded worktree no member's: how it comes to be, and the reason the commands stop with.
  const mismatches = {
    "has a branch checked out": [(seat) => gitIn(seat, "checkout", "--quiet", "-b", "side"), /demo-spec-a, the worktree of spec-producer-a, has side checked out/],
    "lost its folder": [(seat) => rmSync(seat, { recursive: true }), /the worktree of spec-producer-a is missing: .*demo-spec-a/],
    "is no worktree any more": [(seat) => rmSync(join(seat, ".git")), /demo-spec-a, the worktree of spec-producer-a, holds no \.git/],
  };
  for (const [what, [spoil, reason]] of Object.entries(mismatches))
    it(`are neither moved nor removed when a member's worktree ${what}: next and close stop, naming it`, () => {
      pipeline(0, { councils: COUNCILS });
      const seat = wakeOf(apply(), "spec-producer-a").worktree;
      hold("spec-producer", SPEC_DRAFT);
      write("0-intent/constraint-1.md", withFrontmatter({ target: "spec" }, "New.\n"));
      commitAll("a constraint");
      spoil(seat);
      const before = refs();
      for (const args of [["next", abs(PIPELINE), "--apply"], ["close", abs(PIPELINE), "--branch", "demo", "--apply"]]) {
        const out = run(...args);
        assert.equal(out.status, 1, args[0]);
        assert.match(out.stderr, reason);
        assert.deepEqual(refs(), before);
      }
    });

  // What stands where a member's worktree goes, which this pipeline did not put there.
  const others = {
    "a detached worktree": (path) => git(root, "worktree", "add", "--quiet", "--detach", path),
    "the worktree of a branch": (path) => git(root, "worktree", "add", "--quiet", "-b", "demo-spec-b", path),
    "a folder": () => {},
  };
  for (const [what, make] of Object.entries(others))
    it(`are not made over ${what}: next stops as often as it runs, recording nothing`, () => {
      pipeline(0, { councils: COUNCILS });
      const other = worktreeAt("demo-spec-b");
      make(other);
      put(join(other, "work.txt"), "work\n");
      const before = refs();
      for (const args of [[], ["--apply"], ["--apply"]]) {
        const out = run("next", abs(PIPELINE), ...args);
        assert.deepEqual([out.status, out.stdout], [1, ""]);
        assert.match(out.stderr, /something is at .*demo-spec-b, where the worktree of spec-producer-b goes/);
      }
      assert.deepEqual([refs(), existsSync(turnRecord()), readFileSync(join(other, "work.txt"), "utf8")], [before, false, "work\n"]);
    });

  it("are not made over a member's of another pipeline, whose branch and member give the same path", () => {
    pipeline(0, { councils: { "spec-producer": [member("a-spec-b"), member("b")] } });
    apply();
    const theirs = worktreeAt("demo-spec-a-spec-b"), other = join(worktreeAt("other"), PIPELINE);
    put(join(theirs, "work.txt"), "work\n");
    git(root, "worktree", "add", "--quiet", "-b", "demo-spec-a", worktreeAt("other"));
    const out = run("next", other, "--apply", "--tool", "claude-code");
    assert.equal(out.status, 1);
    assert.match(out.stderr, /something is at .*demo-spec-a-spec-b, where the worktree of spec-producer-b goes/);
    assert.deepEqual([existsSync(turnRecord("demo-spec-a")), readFileSync(join(theirs, "work.txt"), "utf8")], [false, "work\n"]);
  });

  // Stops the opening of the spec's round at the seat of member `id`: Git still records a worktree whose folder is gone, and
  // makes no other in its place until it is pruned.
  function stopAt(id) {
    const missing = worktreeAt(`demo-spec-${id}`);
    git(root, "worktree", "add", "--quiet", "--detach", missing);
    rmSync(missing, { recursive: true });
    const out = run("next", abs(PIPELINE), "--apply", "--tool", "claude-code");
    assert.equal(out.status, 1);
    assert.match(out.stderr, new RegExp(`create-worktree .*demo-spec-${id}`));
    git(root, "worktree", "prune");
  }

  it("are the pipeline's once Git has made them: where an opening stopped before one, another pipeline's member keeps its worktree through a retry and close", () => {
    pipeline(0, { councils: { "spec-producer": ["first", "stopped", "a-spec-b", "b"].map((id) => member(id)) } });
    stopAt("stopped");
    assert.deepEqual(Object.keys(record().turns), ["spec-producer-first"]);
    git(root, "worktree", "add", "--quiet", "-b", "demo-spec-a", worktreeAt("other"));
    const theirs = worktreeAt("demo-spec-a-spec-b"), other = run("next", join(worktreeAt("other"), PIPELINE), "--apply", "--tool", "claude-code");
    assert.equal(other.status, 0, other.stderr);
    put(join(theirs, "work.txt"), "work\n");
    const again = run("next", abs(PIPELINE), "--apply", "--tool", "claude-code");
    assert.equal(again.status, 1);
    assert.match(again.stderr, /something is at .*demo-spec-a-spec-b, where the worktree of spec-producer-a-spec-b goes/);
    assert.deepEqual(close("--apply").filter((line) => line.startsWith("remove-worktree ")), [`remove-worktree spec-producer-first ${worktreeAt("demo-spec-first")}`]);
    assert.equal(readFileSync(join(theirs, "work.txt"), "utf8"), "work\n");
  });

  it("are the pipeline's once Git has made them: a person's worktree put where an opening stopped is not cleaned, and the round opens once it is moved", () => {
    pipeline(0, { councils: COUNCILS });
    stopAt("a");
    const seat = worktreeAt("demo-spec-b"), moved = worktreeAt("theirs");
    git(root, "worktree", "add", "--quiet", "--detach", seat);
    put(join(seat, "work.txt"), "work\n");
    const out = run("next", abs(PIPELINE), "--apply", "--tool", "claude-code");
    assert.equal(out.status, 1);
    assert.match(out.stderr, /something is at .*demo-spec-b, where the worktree of spec-producer-b goes/);
    git(root, "worktree", "move", seat, moved);
    assert.deepEqual(seated(apply()), ["spec-producer-a", "spec-producer-b"]);
    assert.equal(hold("spec-producer", SPEC_DRAFT), "hook phase-completed 1\n");
    close("--apply");
    assert.equal(readFileSync(join(moved, "work.txt"), "utf8"), "work\n");
  });

  it("are the pipeline's while they carry its mark: where a close stopped half-way after it removed one, another pipeline's member keeps its worktree when the close is run again", () => {
    pipeline(0, { councils: { "spec-producer": [member("a-spec-b"), member("b")] } });
    apply();
    const theirs = worktreeAt("demo-spec-a-spec-b"), locked = worktreeAt("demo-spec-b");
    git(root, "worktree", "lock", locked);
    const stopped = run("close", abs(PIPELINE), "--branch", "demo", "--apply");
    assert.equal(stopped.status, 1);
    assert.match(stopped.stderr, /remove-worktree .*demo-spec-b: /);
    assert.deepEqual([existsSync(theirs), record().turns["spec-producer-a-spec-b"].worktree], [false, theirs]);
    git(root, "worktree", "add", "--quiet", "-b", "demo-spec-a", worktreeAt("other"));
    const other = run("next", join(worktreeAt("other"), PIPELINE), "--apply", "--tool", "claude-code");
    assert.equal(other.status, 0, other.stderr);
    put(join(theirs, "work.txt"), "work\n");
    git(root, "worktree", "unlock", locked);
    assert.deepEqual(close("--apply").filter((line) => line.startsWith("remove-worktree ")), [`remove-worktree spec-producer-b ${locked}`]);
    assert.deepEqual([readFileSync(join(theirs, "work.txt"), "utf8"), existsSync(turnRecord())], ["work\n", false]);
  });

  for (const [what, on] of [["detached", ["--detach"]], ["on a branch", ["-b", "side"]]])
    it(`are the pipeline's while they carry its mark: a person's worktree, ${what}, put where one was is not cleaned by next, which stops until it is moved, nor removed by close`, () => {
      pipeline(0, { councils: COUNCILS });
      const seat = wakeOf(apply(), "spec-producer-a").worktree, moved = worktreeAt("theirs"), work = () => readFileSync(join(seat, "work.txt"), "utf8");
      const theirs = () => { git(root, "worktree", "add", "--quiet", ...on, seat); put(join(seat, "work.txt"), "work\n"); };
      // Next, when a round opens and in the middle of it: the record gives the path to the member in both.
      hold("spec-producer", SPEC_DRAFT);
      write("0-intent/constraint-1.md", withFrontmatter({ target: "spec" }, "New.\n"));
      commitAll("a constraint");
      rmSync(seat, { recursive: true });
      git(root, "worktree", "prune");
      theirs();
      for (const args of [[], ["--apply"], ["--apply"]]) {
        const out = run("next", abs(PIPELINE), ...args);
        assert.deepEqual([out.status, out.stdout], [1, ""]);
        assert.match(out.stderr, /something is at .*demo-spec-a, where the worktree of spec-producer-a goes: move or remove it/);
      }
      git(root, "worktree", "move", seat, moved);
      assert.deepEqual(seated(apply()), ["spec-producer-a", "spec-producer-b"]);
      git(root, "worktree", "remove", "--force", seat);
      git(root, "worktree", "move", moved, seat);
      assert.match(run("next", abs(PIPELINE), "--apply", "--tool", "claude-code").stderr, /something is at .*demo-spec-a, /);
      assert.deepEqual(close("--apply").filter((line) => line.startsWith("remove-worktree ")), [`remove-worktree spec-producer-b ${worktreeAt("demo-spec-b")}`]);
      assert.deepEqual([work(), existsSync(turnRecord())], ["work\n", false]);
    });

  it("are no member's when their making stopped before the mark: next stops, naming the path, as often as it runs, and makes them once it is cleared; close leaves them", () => {
    pipeline(0, { councils: COUNCILS });
    const seat = worktreeAt("demo-spec-b"), hook = abs(".git/hooks/post-checkout");
    // A folder in the mark's place, made as Git makes the worktree, keeps the mark from being written.
    const failing = () => { writeFile(".git/hooks/post-checkout", "#!/bin/sh\ncase \"$PWD\" in *demo-spec-b) mkdir \"$(git rev-parse --git-dir)/rp-member\";; esac\n"); chmodSync(hook, 0o755); };
    const stops = () => { const out = run("next", abs(PIPELINE), "--apply", "--tool", "claude-code"); assert.equal(out.status, 1); return out.stderr; };
    // The first time the record gives the member no worktree, and the second the one it had.
    for (const before of [() => {}, () => git(root, "worktree", "remove", "--force", seat)]) {
      before();
      failing();
      assert.match(stops(), /rp-member/);
      rmSync(hook);
      put(join(seat, "work.txt"), "work\n");
      for (let i = 0; i < 2; i++) assert.match(stops(), /something is at .*demo-spec-b, where the worktree of spec-producer-b goes: move or remove it/);
      assert.equal(readFileSync(join(seat, "work.txt"), "utf8"), "work\n");
      git(root, "worktree", "remove", "--force", seat);
      assert.deepEqual(seated(apply()), ["spec-producer-a", "spec-producer-b"]);
    }
    git(root, "worktree", "remove", "--force", seat);
    failing();
    stops();
    rmSync(hook);
    close("--apply");
    assert.deepEqual([existsSync(seat), existsSync(worktreeAt("demo-spec-a")), existsSync(turnRecord())], [true, false, false]);
  });

  it("another worktree the record does not give to a member is left as it is", () => {
    pipeline(0, { councils: COUNCILS });
    const other = worktreeAt("demo-spec-c");
    git(root, "worktree", "add", "--quiet", "--detach", other);
    put(join(other, "work.txt"), "work\n");
    apply();
    close("--apply");
    assert.equal(readFileSync(join(other, "work.txt"), "utf8"), "work\n");
  });
});

describe("the repair of files a council of several wrote", () => {
  useRepo("origin");
  const spoiled = "---\nstatus: done\n---\n# Spec\n";

  it("wakes its secretary alone, in the pipeline worktree, opening no round, and lands its commits as the council's role", () => {
    pipeline(1, { councils: COUNCILS });
    write(SPEC, spoiled);
    commitAll("by hand");
    const lines = apply(), text = assignmentOf(lines, "spec-producer-secretary");
    assert.deepEqual(woken(lines), ["spec-producer-secretary"]);
    assert.ok(text.includes(`malformed ${SPEC}`) && text.includes(`validate ${realpathSync(root)}/${PIPELINE} --role spec-producer`));
    assert.doesNotMatch(text, /council post/);
    assert.equal(existsSync(councilFolder("spec-producer")), false);
    write(SPEC, "# Spec\n");
    const repair = commitAll("Repair the spec");
    assert.equal(landRole("spec-producer-secretary"), "hook phase-completed 1\n");
    assert.equal(head(), repair);
    assert.deepEqual(frontier(), ["produce design-doc"]);
  });

  // The spec was certified, or not, and an input it does not rest on came in the commit that spoiled it, or not: who
  // repairs it, what its certification then pins, what landing completes, and what comes next.
  const CONSTRAINT = "0-intent/constraint-1.md", SECRETARY = "spec-producer-secretary", LONE = "spec-producer";
  const repairs = [
    [SECRETARY, { certified: true, constraint: false }, [INTENT], "hook phase-completed 1\n", ["produce design-doc"]],
    [SECRETARY, { certified: true, constraint: true }, [INTENT], "", ["respond spec"]],
    [SECRETARY, { certified: false, constraint: false }, null, "", ["respond spec"]],
    [SECRETARY, { certified: false, constraint: true }, null, "", ["respond spec"]],
    [LONE, { certified: true, constraint: false }, [INTENT], "hook phase-completed 1\n", ["produce design-doc"]],
    [LONE, { certified: true, constraint: true }, [CONSTRAINT, INTENT], "hook phase-completed 1\n", ["produce design-doc"]],
    [LONE, { certified: false, constraint: false }, [INTENT], "hook phase-completed 1\n", ["produce design-doc"]],
  ];
  for (const [name, { certified, constraint }, pinned, completed, then] of repairs)
    it(`by ${name}, of a spec ${certified ? "certified" : "with no certification"}${constraint ? " and a new constraint" : ""}, ${name === LONE ? "certifies it at what its turn read" : "leaves its certification as it was"}`, () => {
      pipeline(1, name === LONE ? {} : { councils: COUNCILS });
      if (!certified) remove(`certification/${SPEC}.json`);
      if (constraint) write(CONSTRAINT, withFrontmatter({ target: "spec" }, "New.\n"));
      write(SPEC, spoiled);
      commitAll("by hand");
      const before = certification(SPEC);
      assert.deepEqual(woken(apply()), [name]);
      write(SPEC, "# Spec\n");
      commitAll("Repair the spec");
      assert.equal(landRole(name), completed);
      assert.deepEqual(certification(SPEC)?.inputs.map((pin) => pin.split("@")[0]) ?? null, pinned);
      if (name === SECRETARY) assert.deepEqual(certification(SPEC), before);
      assert.deepEqual(frontier(), then);
      if (constraint && name === SECRETARY) assert.deepEqual(seated(apply()), ["spec-producer-a", "spec-producer-b"]);
    });

  it("of two councils in one worktree wakes the lower phase's secretary first, and beside it each role that works alone", () => {
    pipeline(3, { councils: COUNCILS });
    write(SPEC, spoiled);
    write(DESIGN, spoiled);
    write("3-implementation/notes.md", withFrontmatter({ status: "done", by: "hand" }, "# Notes\n"));
    commitAll("by hand");
    assert.deepEqual(woken(apply()), ["spec-producer-secretary", "implementer"]);
    write(SPEC, "# Spec\n");
    commitAll("Repair the spec");
    landRole("spec-producer-secretary");
    assert.deepEqual(woken(apply()), ["design-doc-producer-secretary", "implementer"]);
  });

  it("of a review the council gave keeps who gave it, and lands from the review branch", () => {
    reviewing();
    hold("reviewer", APPROVAL);
    const approval = read(REVIEW_THREAD);
    write(REVIEW_THREAD, approval.replace("about: implementation", "about: implementation\nnote: x"));
    commitAll("by hand");
    const lines = apply(), { worktree } = wakeOf(lines, "reviewer-secretary");
    assert.deepEqual([woken(lines).filter((name) => /^reviewer/.test(name)), worktree], [["reviewer-secretary"], worktreeAt("demo-review")]);
    commitIn(worktree, { [REVIEW_THREAD]: approval }, "Repair the review");
    landRole("reviewer-secretary");
    assert.deepEqual(certification(REVIEW_THREAD).members, ["a", "b"]);
    assert.deepEqual(check().review, { approved: true });
  });

  it("that would land a malformed review is planned again in place, and one that ended without landing is named to land", () => {
    reviewing();
    hold("reviewer", FINDING);
    const finding = read(REVIEW_THREAD);
    write(REVIEW_THREAD, finding.replace("status: open", "status: opened"));
    commitAll("by hand");
    const { worktree } = wakeOf(apply(), "reviewer-secretary");
    const still = commitIn(worktree, { [REVIEW_THREAD]: finding.replace("status: open", "status: opens") }, "Repair the review");
    const lines = apply();
    assert.ok(lines.some((line) => line.startsWith(`repair reviewer-secretary malformed ${REVIEW_THREAD}: `)));
    assert.deepEqual([woken(lines).filter((name) => /^reviewer/.test(name)), head(worktree)], [["reviewer-secretary"], still]);
    commitIn(worktree, { [REVIEW_THREAD]: finding }, "Repair the review again");
    assert.ok(plan().includes("land reviewer-secretary"));
    landRole("reviewer-secretary");
    assert.deepEqual(frontier(), ["respond implementation"]);
  });
});

describe("rp close of a pipeline with councils of several", () => {
  useRepo("origin");
  const seats = (role, phase) => ["a", "b"].map((id) => [`${role}-${id}`, worktreeAt(`demo-${phase}-${id}`)]);

  it("removes each member's worktree whatever it holds, the review's with its branch, and what the councils kept, and a second close prints nothing", () => {
    pipeline(0, { councils: COUNCILS });
    hold("spec-producer", SPEC_DRAFT);
    hold("design-doc-producer", DESIGN_DRAFT);
    write("3-implementation/notes.md", withFrontmatter({ status: "done" }, "\n# Notes\n"));
    change(1);
    apply();
    landRole("implementer");
    hold("reviewer", APPROVAL);
    assert.deepEqual(frontier(), ["complete"]);
    put(join(worktreeAt("demo-spec-a"), "left.txt"), "x\n");
    commitIn(worktreeAt("demo-design-doc-b"), { "x.md": "x\n" });
    const removed = [["reviewer-secretary", worktreeAt("demo-review")], ...seats("spec-producer", "spec"), ...seats("design-doc-producer", "design-doc"), ...seats("reviewer", "review")];
    const councils = join(councilFolder("x"), "../..");
    const before = refs(), printed = close(), sorted = (lines) => [...lines].sort();
    assert.deepEqual(refs(), before);
    assert.deepEqual(sorted(printed), sorted([...removed.flatMap(([name, path]) => [`hook before-removing-worktree ${name} ${path}`, `remove-worktree ${name} ${path}`, `hook after-removing-worktree ${name} ${path}`]), "delete-branch demo-review", `remove-council ${councils}`]));
    assert.deepEqual(close("--apply"), printed);
    assert.deepEqual([branches(), worktrees().length, existsSync(councils), existsSync(turnRecord())], [["demo", "main"], 1, false, false]);
    assert.deepEqual(close("--apply"), []);
  });

  it("closes in the middle of a round, and what a clone of the pipeline would hold is left as it was", () => {
    reviewing();
    position(apply(), "reviewer-a");
    const tip = head();
    close("--apply");
    assert.deepEqual([branches(), worktrees().length, head()], [["demo", "main"], 1, tip]);
  });

  it("removes nothing as the councils' folder but the one of its pipeline branch", () => {
    pipeline(0, { councils: COUNCILS });
    apply();
    rewrite((held) => { held.councils = abs("src"); });
    const out = run("close", abs(PIPELINE), "--branch", "demo", "--apply");
    assert.equal(out.status, 1);
    assert.match(out.stderr, /gives .*\/src as the councils' folder of demo/);
    assert.ok(existsSync(abs("src/app.js")));
  });

  it("removes the councils' folder it recorded, after the worktree folder root changed in the configuration", () => {
    pipeline(0, { councils: COUNCILS });
    apply();
    configure({ councils: COUNCILS, "worktree-folder-root": "elsewhere" });
    commitAll("another root");
    close("--apply");
    assert.equal(existsSync(join(councilFolder("x"), "../..")), false);
    assert.equal(worktrees().length, 1);
  });
});
