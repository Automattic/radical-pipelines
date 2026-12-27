import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";

import {
  DESIGN, INTENT, NOTES, P, PIPELINE, REVIEW, RP, SPEC, TO_OWNER, TO_SPEC,
  abs, commitAll, commitIn, configure, conventions, git, ignore, land, landRole, later, member, pipeline, read, remove, revise, root, thread, useRepo, wakeOf, withFrontmatter, worktreeAt, write, writeFile,
} from "./fixture.mjs";

// A copy of `rp` in a skill folder of its own, beside `templates` by name. The tests own these templates, so they
// assert the values `rp` fills, never the delivered templates' wording.
const skills = [];
function skillWith(templates, name = null) {
  const temporary = mkdtempSync(join(tmpdir(), "rp-skill-")), folder = name ? join(temporary, name) : temporary;
  skills.push(temporary);
  if (name) mkdirSync(folder);
  mkdirSync(join(folder, "scripts"));
  for (const name of ["rp.mjs", "council.mjs"]) copyFileSync(join(dirname(RP), name), join(folder, "scripts", name));
  mkdirSync(join(folder, "templates"));
  for (const [name, text] of Object.entries(templates)) writeFileSync(join(folder, `templates/${name}.md`), text);
  return join(folder, "scripts/rp.mjs");
}
// A template naming itself under `## template`, then each flag that holds as a `## <flag>` heading, and each value
// alone under its own `## <name>` heading.
const COMMON = ["pipeline-slug", "role", "profile", "member", "worktree", "branch", "merge-base", "turn-commit", "rp", "base-branch", "subagent-model", "brief",
  "pipeline-folder", "pipeline-folder-arg", "intent", "spec", "design-doc", "later-inputs", "owner-answers", "malformed-files", "guardrails", "resources", "commit-format", "facts"];
const PRODUCER = [...COMMON, "mode", "supporting-folder", "changed-inputs", "threads", "base-conflicts", "write-to"];
const FLAGS = ["produce", "respond", "implement"];
const echo = (name, values, flags = []) => `${["## template", name, ...flags.flatMap((flag) => [`{{#${flag}}}`, `## ${flag}`, `{{/${flag}}}`]),
  ...values.flatMap((value) => [`## ${value}`, `{{${value}}}`])].join("\n")}\n`;
let ECHO;
before(() => {
  ECHO = skillWith({
    ...Object.fromEntries(["spec-producer", "design-doc-producer", "implementer"].map((name) => [name, echo(name, PRODUCER, FLAGS)])),
    "producer-alone": echo("producer-alone", ["role"]).replaceAll("## ", "## alone "),
    "reviewer-first": echo("reviewer-first", [...COMMON, "review-base"]),
    "reviewer-later": echo("reviewer-later", [...COMMON, "review-base", "thread", "thread-arg", "diff", "conflicts", "changed-inputs"], ["code-changed"]),
    "reviewer-repair": echo("reviewer-repair", [...COMMON, "review-base"]),
  });
});
after(() => { for (const folder of skills) rmSync(folder, { recursive: true, force: true }); });

// Runs a copy of `rp` from outside the repository.
const runWith = (script, args, env = process.env) => spawnSync(process.execPath, [script, ...args], { cwd: tmpdir(), encoding: "utf8", env });
// An echoed text's sections by `## ` heading, each its lines without the blank ones at its edges.
function sections(text) {
  const result = {};
  let heading = null;
  for (const line of text.split("\n")) {
    if (line.startsWith("## ")) { heading = line.slice(3); result[heading] = []; continue; }
    result[heading]?.push(line);
  }
  for (const lines of Object.values(result)) {
    while (lines.length && !lines[0].trim()) lines.shift();
    while (lines.length && !lines.at(-1).trim()) lines.pop();
  }
  return result;
}
// Applies the step's plan and reads a role it wakes: its assignment's path, contents, and echoed values, and its model
// in the plan, or null.
function assign(role, at = abs(PIPELINE), script = ECHO) {
  const out = runWith(script, ["next", at, "--apply"]);
  assert.equal(out.status, 0, out.stderr);
  const fields = wakeOf(out.stdout.trimEnd().split("\n"), role);
  assert.ok(fields.assignment, `the plan wakes no ${role}:\n${out.stdout}`);
  const text = readFileSync(fields.assignment, "utf8");
  return { path: fields.assignment, text, values: sections(text), model: fields.model ?? null };
}
// The flags that hold in an echoed text.
const flagsOf = (values) => FLAGS.filter((flag) => flag in values);

const head = (at = root) => git(at, "rev-parse", "HEAD").trim();
const in_ = (at, rel) => join(at, PIPELINE, rel);

describe("assignments", () => {
  useRepo();

  describe("of a producer or the implementer, for the turn the frontier gives it", () => {
    it("produce: its template, the mode, the artifact's later inputs, and the pipeline worktree's seat and tip", () => {
      pipeline(1);
      write("0-intent/constraint-1.md", later(DESIGN));
      write("0-intent/proposal-2.md", later(DESIGN));
      write("0-intent/failure-3.md", later(NOTES));
      const tip = commitAll("later inputs");
      const { path, values, model } = assign("design-doc-producer");
      const at = realpathSync(root);
      assert.equal(path, git(root, "rev-parse", "--path-format=absolute", "--git-path", "rp/design-doc-producer.md").trim());
      assert.deepEqual([values.template, values.mode, flagsOf(values), values["alone role"]], [["design-doc-producer"], ["Produce"], ["produce"], ["design-doc-producer"]]);
      assert.deepEqual([values.worktree, values.branch, values["turn-commit"], values.member], [[at], ["demo"], [tip], []]);
      assert.deepEqual(values["supporting-folder"], [`${in_(at, "2-design-doc/design-doc")}/`]);
      assert.deepEqual([values.intent, values.spec], [[in_(at, INTENT)], [in_(at, SPEC)]]);
      assert.deepEqual(values["later-inputs"], [in_(at, "0-intent/constraint-1.md"), in_(at, "0-intent/proposal-2.md")]);
      assert.deepEqual([values.threads, values["changed-inputs"], values["malformed-files"]], [["none"], ["none"], ["none"]]);
      assert.deepEqual(values["write-to"], [in_(at, DESIGN)]);
      assert.equal(model, null);
    });

    it("implement, then respond: each turn replaces the last, with the threads awaiting the role and its changed inputs", () => {
      pipeline(2);
      write("0-intent/constraint-1.md", later(NOTES));
      commitAll("constraint");
      const first = assign("implementer").values;
      assert.deepEqual([first.template, first.mode, flagsOf(first), first["alone role"]], [["implementer"], ["Implement"], ["implement"], undefined]);
      write(NOTES, withFrontmatter({ status: "done" }, "\n# Notes\n"));
      land(NOTES);
      const notesChanged = git(root, "log", "-1", "--format=%H", "--", P(NOTES)).trim();
      revise(DESIGN);
      const awaiting = thread({ n: 1, ...REVIEW, messages: [["reviewer", "abc1234"]] });
      const tip = commitAll("work");
      const { path, text, values } = assign("implementer");
      const at = realpathSync(root);
      assert.equal(readFileSync(path, "utf8"), text);
      assert.deepEqual([values.mode, flagsOf(values), values["turn-commit"], values["base-branch"]], [["Respond"], ["respond"], [tip], ["main"]]);
      assert.deepEqual(values["merge-base"], [git(root, "merge-base", "main", tip).trim()]);
      assert.deepEqual(values["later-inputs"], [in_(at, "0-intent/constraint-1.md")]);
      assert.deepEqual(values["changed-inputs"], [`${in_(at, DESIGN)} — changed since ${notesChanged}`]);
      assert.deepEqual(values.threads, [in_(at, awaiting)]);
    });

    it("respond: each changed input since the commit at which it is as its artifact's certification pins it, after a landing that left the artifact unchanged too", () => {
      pipeline(2);
      const version = (n) => `# Spec\n\nRequirement.\n\nVersion ${n}.\n`;
      write(SPEC, version(2));
      land(SPEC);
      commitAll("spec v2");
      assign("design-doc-producer");
      landRole("design-doc-producer");
      write(SPEC, version(3));
      write("0-intent/proposal-1.md", later(DESIGN));
      land(SPEC);
      const tip = commitAll("spec v3, a proposal");
      const changed = assign("design-doc-producer").values["changed-inputs"].map((line) => line.match(/^(.+) — changed since ([0-9a-f]{40})$/).slice(1));
      const at = realpathSync(root);
      assert.deepEqual(changed.map(([path]) => path), [in_(at, SPEC), in_(at, "0-intent/proposal-1.md")]);
      const [[, spec], [, proposal]] = changed;
      assert.equal(git(root, "show", `${spec}:${P(SPEC)}`), version(2));
      assert.match(git(root, "diff", spec, tip, "--", P(SPEC)), /^-Version 2\.\n\+Version 3\.$/m);
      assert.equal(git(root, "diff", "--numstat", spec, tip, "--", P(SPEC)).trim(), `1\t1\t${P(SPEC)}`);
      assert.throws(() => git(root, "cat-file", "-e", `${proposal}:${P("0-intent/proposal-1.md")}`));
      assert.equal(git(root, "cat-file", "-e", `${proposal}~0`), "");
    });

    it("respond to a base branch that conflicts: the paths that conflict, and none while it merges cleanly", () => {
      pipeline(3);
      writeFile("src/app.js", "export const a = 2;\n");
      const awaiting = thread({ n: 1, ...REVIEW, messages: [["reviewer", "abc1234"]] });
      commitAll("edit");
      assert.deepEqual(assign("implementer").values["base-conflicts"], ["none"]);
      git(root, "checkout", "--quiet", "main");
      writeFile("src/app.js", "export const a = 3;\n");
      commitAll("base moves");
      git(root, "checkout", "--quiet", "demo");
      remove(awaiting);
      commitAll("no thread");
      const { values } = assign("implementer");
      assert.deepEqual([values.mode, values["changed-inputs"], values["base-conflicts"]], [["Respond"], ["none"], ["src/app.js"]]);
      write(NOTES, withFrontmatter({ status: "in-progress" }, "\n# Notes\n"));
      commitAll("in progress");
      const unfinished = assign("implementer").values;
      assert.deepEqual([unfinished.mode, unfinished["base-conflicts"]], [["Implement"], ["src/app.js"]]);
      write(NOTES, withFrontmatter({ status: "done" }, "\n# Notes\n"));
      configure({ targetPhase: 2 });
      thread({ n: 1, ...REVIEW, messages: [["reviewer", "abc1234"]] });
      commitAll("beyond the target, a thread");
      assert.deepEqual(assign("implementer").values["base-conflicts"], ["src/app.js"]);
    });

    it("respond to an owner's answer: the answered thread the role opened, among its changed inputs, until its turn lands", () => {
      pipeline(1);
      const answered = thread({ n: 1, ...TO_OWNER, status: "answered", messages: [["spec-producer", "abc1234"], ["owner", "abc1234"]] });
      thread({ n: 2, ...TO_OWNER, opener: "implementer", status: "answered", messages: [["implementer", "abc1234"], ["owner", "abc1234"]] });
      commitAll("answered");
      const { values } = assign("spec-producer");
      const at = realpathSync(root);
      assert.deepEqual([values.mode, values["changed-inputs"].map((line) => line.split(" — ")[0]), values["owner-answers"], values["alone role"]], [["Respond"], [in_(at, answered)], [in_(at, answered)], ["spec-producer"]]);
      landRole("spec-producer");
      assert.deepEqual(JSON.parse(read(`certification/${SPEC}.json`)).inputs.map((pin) => pin.split("@")[0]), [INTENT, answered]);
      assert.equal(runWith(ECHO, ["check", abs(PIPELINE)]).stdout.split("\n")[0], "frontier produce design-doc");
    });

    it("produce: the answered threads the role opened, which its landing pins", () => {
      pipeline(0);
      const answered = thread({ n: 1, ...TO_OWNER, status: "answered", messages: [["spec-producer", "abc1234"], ["owner", "abc1234"]] });
      commitAll("answered before the spec exists");
      const { values } = assign("spec-producer");
      assert.deepEqual([values.mode, values["owner-answers"]], [["Produce"], [in_(realpathSync(root), answered)]]);
    });

    it("respond without changed inputs: the thread alone", () => {
      pipeline(3);
      const awaiting = thread(TO_SPEC);
      commitAll("thread");
      const { values } = assign("spec-producer");
      assert.deepEqual([values.mode, values["changed-inputs"], values.threads], [["Respond"], ["none"], [in_(realpathSync(root), awaiting)]]);
    });

    it("the one member of a producer's council: its brief and id, in the pipeline worktree, in produce and respond", () => {
      const councils = { "spec-producer": [{ id: "a", brief: "Read for what it demands.\n\nEvery outcome." }], "design-doc-producer": [{ id: "b" }] };
      pipeline(0, { councils });
      const { values } = assign("spec-producer"), at = realpathSync(root);
      assert.deepEqual([values.worktree, values.branch, values.member, values.role], [[at], ["demo"], ["a"], ["spec-producer"]]);
      assert.deepEqual(values["supporting-folder"], [`${in_(at, "1-spec/spec")}/`]);
      assert.deepEqual([values.mode, values.brief, values["write-to"]], [["Produce"], ["Read for what it demands.", "", "Every outcome."], [in_(at, SPEC)]]);
      write(SPEC, "# Spec\n");
      commitAll("spec");
      landRole("spec-producer");
      assert.deepEqual(assign("design-doc-producer").values.brief, []);
      write(INTENT, `${read(INTENT)}More.\n`);
      commitAll("intent changes");
      const respond = assign("spec-producer").values;
      assert.deepEqual([respond.mode, respond.brief], [["Respond"], ["Read for what it demands.", "", "Every outcome."]]);
    });

    const refusals = [
      ["a detached pipeline worktree", () => { pipeline(1); git(root, "checkout", "--quiet", "--detach"); }, /has no branch checked out/],
      ["a base that does not resolve", () => pipeline(1, { targetPhase: 3, base: "gone" }), /base-branch does not resolve to a commit: gone/],
    ];
    for (const [what, setup, message] of refusals)
      it(`stops on ${what}, writing no assignment`, () => {
        setup();
        const out = runWith(ECHO, ["next", abs(PIPELINE), "--apply"]);
        assert.equal(out.status, 1, out.stdout);
        assert.match(out.stderr, message);
        assert.equal(existsSync(join(root, ".git/rp")), false);
      });
  });

  describe("of the reviewer", () => {
    // A pipeline whose implementation is done, with a code change, later inputs, and a reviewer's member with a brief.
    const COUNCIL = { councils: { reviewer: [{ id: "a", brief: "Look for security holes." }] } };
    function reviewable() {
      pipeline(3, COUNCIL);
      writeFile("src/app.js", "export const a = 2;\n");
      write("0-intent/proposal-1.md", later(SPEC));
      write("0-intent/constraint-2.md", later(NOTES));
      land(SPEC);
      land(NOTES);
      commitAll("code and later inputs, landed");
    }
    const reviewed = () => git(root, "rev-parse", "demo-review").trim();

    it("first turn: the branch, the review base and review head built from the tip, every later input, the brief or none, and no thread", () => {
      reviewable();
      thread({ n: 4, status: "withdrawn", ...REVIEW, messages: [["reviewer", "abc1234"]] });
      commitAll("an earlier review, withdrawn");
      const { path, values, model } = assign("reviewer");
      const wt = worktreeAt("demo-review"), change = reviewed();
      assert.equal(path, git(wt, "rev-parse", "--path-format=absolute", "--git-path", "rp/reviewer.md").trim());
      assert.deepEqual([values.template, values.branch, values["review-base"], values["turn-commit"]], [["reviewer-first"], ["demo-review"], [git(root, "rev-parse", `${change}^`).trim()], [change]]);
      assert.deepEqual([values.intent, values["later-inputs"]], [[in_(wt, INTENT)], [in_(wt, "0-intent/constraint-2.md"), in_(wt, "0-intent/proposal-1.md")]]);
      assert.deepEqual([values.brief, values.member, model], [["Look for security holes."], ["a"], null]);
      assert.equal(existsSync(join(dirname(path), "reviewer.diff")), false);
      configure();
      commitAll("no council");
      assert.deepEqual(assign("reviewer").values.brief, []);
      const out = runWith(skillWith({ "reviewer-first": "{{thread}}\n" }), ["next", abs(PIPELINE), "--apply"]);
      assert.equal(out.status, 1);
      assert.match(out.stderr, /templates\/reviewer-first\.md:1: \{\{thread\}\} has no value/);
    });

    it("later turn: the open review thread awaiting the reviewer, and the diff from the commit its last message names to this turn's review head", () => {
      reviewable();
      assign("reviewer");
      const wt = worktreeAt("demo-review"), first = reviewed();
      const reviewThread = "threads/2-reviewer-implementer-implementation.md";
      commitIn(wt, { [reviewThread]: withFrontmatter({ status: "open", ...REVIEW }, `\n## reviewer — ${first}\n\nFindings.\n`) }, "review");
      landRole("reviewer");
      write(reviewThread, `${read(reviewThread)}\n## implementer — ${head()}\n\nAnswered.\n`);
      writeFile("src/app.js", "export const a = 3;\n");
      write("1-spec/spec/evidence.txt", "pipeline-only\n");
      commitAll("answer");
      const { path, values } = assign("reviewer");
      const second = reviewed(), diff = join(dirname(path), "reviewer.diff");
      assert.notEqual(second, first);
      assert.deepEqual([values.template, values.thread, values.diff, values["turn-commit"], values["changed-inputs"]], [["reviewer-later"], [in_(wt, reviewThread)], [diff], [second], ["none"]]);
      assert.equal(readFileSync(diff, "utf8"), git(root, "diff", first, second, "--", ".", ":(exclude).pipelines"));
      assert.match(readFileSync(diff, "utf8"), /export const a = 3/);
      thread({ n: 2, status: "approved", ...REVIEW, messages: [["reviewer", first], ["implementer", head()], ["reviewer", second]] });
      thread({ n: 3, ...REVIEW, messages: [["reviewer", second], ["implementer", head()]] });
      commitAll("approved, then a new review thread answered");
      assert.deepEqual(assign("reviewer").values.thread, [in_(wt, "threads/3-reviewer-implementer-implementation.md")]);
    });
  });

  describe("of the reviewer whose approval is stale", () => {
    const APPROVAL = "threads/1-reviewer-implementer-implementation.md";
    // The reviewer approves the change and its turn lands: the review head it read, and the approved commit.
    function approved() {
      pipeline(3);
      writeFile("src/app.js", "export const a = 2;\n");
      commitAll("code");
      assign("reviewer");
      const wt = worktreeAt("demo-review"), read_ = head(wt);
      commitIn(wt, { [APPROVAL]: withFrontmatter({ status: "approved", ...REVIEW }, `\n## reviewer — ${read_}\n\nMerge it.\n`) }, "approve");
      landRole("reviewer");
      return { wt, read: read_, approvedCommit: JSON.parse(read(`certification/${APPROVAL}.json`))["approved-commit"] };
    }
    const diffOf = (path) => readFileSync(join(dirname(path), "reviewer.diff"), "utf8");

    it("when the code changed: the later turn on its approval, and the diff from its approved commit to this turn's review head", () => {
      const { wt, approvedCommit } = approved();
      writeFile("src/app.js", "export const a = 3;\n");
      commitAll("a fix");
      const { path, values } = assign("reviewer");
      assert.deepEqual([values.template, values.thread, values["changed-inputs"]], [["reviewer-later"], [in_(wt, APPROVAL)], ["none"]]);
      assert.equal(diffOf(path), git(root, "diff", approvedCommit, head(wt), "--", ".", ":(exclude).pipelines"));
      assert.match(diffOf(path), /-export const a = 2;\n\+export const a = 3;/);
    });

    it("after several rounds of code changes: one later turn, whose diff spans every round since its approved commit", () => {
      const { wt, approvedCommit } = approved();
      for (const [round, code] of [[1, "export const a = 2;\nexport const b = 1;\n"], [2, "export const a = 2;\nexport const b = 2;\n"]]) {
        writeFile("src/app.js", code);
        commitAll(`round ${round}`);
        const out = runWith(ECHO, ["next", abs(PIPELINE)]);
        assert.deepEqual(out.stdout.split("\n").filter((line) => line.startsWith("frontier ")), ["frontier review"]);
      }
      writeFile("src/more.js", "export const more = 1;\n");
      commitAll("round 3");
      const { path, values } = assign("reviewer");
      assert.deepEqual([values.template, values.thread], [["reviewer-later"], [in_(wt, APPROVAL)]]);
      assert.equal(diffOf(path), git(root, "diff", approvedCommit, head(wt), "--", ".", ":(exclude).pipelines"));
      assert.match(diffOf(path), /\+export const b = 2;[^]*\+export const more = 1;/);
    });

    it("when an input changed: the later turn, the changed inputs in its worktree, and an empty diff", () => {
      const { wt } = approved();
      write("0-intent/constraint-1.md", later(NOTES));
      revise(NOTES);
      commitAll("notes certified");
      const { path, values } = assign("reviewer");
      assert.deepEqual([values.template, values.thread, values["changed-inputs"]], [["reviewer-later"], [in_(wt, APPROVAL)], [in_(wt, "0-intent/constraint-1.md")]]);
      assert.deepEqual([diffOf(path), "code-changed" in values], ["", false]);
    });

    it("after a conflict whose resolution kept a side whole: an empty diff, the code changed, and the path that conflicted", () => {
      approved();
      git(root, "checkout", "--quiet", "main");
      rmSync(abs("src/app.js"));
      commitAll("the base removes a file the change edits");
      git(root, "checkout", "--quiet", "demo");
      assert.throws(() => git(root, "merge", "--quiet", "--no-edit", "main"));
      commitAll("merge main, keeping the file");
      const { path, values } = assign("reviewer");
      assert.deepEqual([values.template, diffOf(path), values.conflicts, "code-changed" in values], [["reviewer-later"], "", ["src/app.js"], true]);
    });

    // The base branch adds a file and edits src/app.js, and the pipeline branch merges it, resolving a conflict with
    // `resolved` when the merge stops on one.
    function mergeBase(app, resolved) {
      git(root, "checkout", "--quiet", "main");
      writeFile("src/base.js", "export const b = 1;\n");
      if (app) writeFile("src/app.js", app);
      commitAll("base moves");
      git(root, "checkout", "--quiet", "demo");
      try { git(root, "merge", "--quiet", "--no-edit", "main"); }
      catch { writeFile("src/app.js", resolved); commitAll("merge main, resolving a conflict"); }
    }

    it("after a clean merge of the base and a fix: the diff holds the fix, and nothing the merge brought", () => {
      const { wt } = approved();
      mergeBase(null);
      writeFile("src/fix.js", "export const fix = 1;\n");
      commitAll("a fix");
      const { path, values } = assign("reviewer");
      assert.deepEqual([values.template, values.thread, "code-changed" in values], [["reviewer-later"], [in_(wt, APPROVAL)], true]);
      assert.deepEqual([...diffOf(path).matchAll(/^diff --git a\/(\S+)/gm)].map((match) => match[1]), ["src/fix.js"]);
    });

    it("after a merge of the base that conflicted: the diff holds the conflict's markers giving way to its resolution, and nothing the merge brought cleanly", () => {
      approved();
      mergeBase("export const a = 5;\n", "export const a = 7;\n");
      const { path, values } = assign("reviewer"), diff = diffOf(path);
      assert.deepEqual([values.conflicts, "code-changed" in values], [["src/app.js"], true]);
      assert.deepEqual([...diff.matchAll(/^diff --git a\/(\S+)/gm)].map((match) => match[1]), ["src/app.js"]);
      assert.match(diff, /^-<<<<<<< [^]*^-export const a = 2;\n[^]*^-export const a = 5;\n[^]*^\+export const a = 7;$/m);
    });

    // The reviewer approves while the pipeline branch moves, so its approval lands uncertified.
    function uncertified(move) {
      pipeline(3);
      write("0-intent/proposal-2.md", later(NOTES));
      revise(NOTES);
      commitAll("a later input the reviewer reads");
      assign("reviewer");
      const wt = worktreeAt("demo-review"), read_ = head(wt);
      commitIn(wt, { [APPROVAL]: withFrontmatter({ status: "approved", ...REVIEW }, `\n## reviewer — ${read_}\n\nMerge it.\n`) }, "approve");
      move();
      landRole("reviewer");
      assert.equal(existsSync(abs(P(`certification/${APPROVAL}.json`))), false);
      return { wt, read_ };
    }

    it("when it landed uncertified: the later turn, the diff from the commit its reviewer's last message names, and the inputs that differ from it", () => {
      const { wt, read_ } = uncertified(() => {
        writeFile("src/app.js", "export const a = 3;\n");
        write("0-intent/constraint-1.md", later(SPEC));
        write("0-intent/constraint-1/evidence.txt", "Evidence, no input.\n");
        remove("0-intent/proposal-2.md");
        commitAll("code and inputs move while the reviewer works");
        for (const rel of [SPEC, DESIGN, NOTES]) revise(rel);
        commitAll("certified");
      });
      const { path, values } = assign("reviewer");
      assert.deepEqual([values.template, values.thread, values["changed-inputs"]], [["reviewer-later"], [in_(wt, APPROVAL)], [in_(wt, "0-intent/constraint-1.md")]]);
      assert.equal(diffOf(path), git(root, "diff", read_, head(wt), "--", ".", ":(exclude).pipelines"));
      assert.match(diffOf(path), /\+export const a = 3;/);
    });

    it("when it landed uncertified and the clone lacks the commit its reviewer's last message names: the first turn", () => {
      uncertified(() => { writeFile("src/app.js", "export const a = 3;\n"); commitAll("code moves while the reviewer works"); });
      write(APPROVAL, read(APPROVAL).replace(/## reviewer — [0-9a-f]+/, `## reviewer — ${"1".repeat(40)}`));
      commitAll("as on a clone without the review head");
      assert.deepEqual(assign("reviewer").values.template, ["reviewer-first"]);
    });

    it("when the clone lacks its approved commit: the first turn", () => {
      approved();
      write(`certification/${APPROVAL}.json`, JSON.stringify({ ...JSON.parse(read(`certification/${APPROVAL}.json`)), "approved-commit": "1".repeat(40) }));
      commitAll("as on a clone without the approved commit");
      const { path, values } = assign("reviewer");
      assert.deepEqual(values.template, ["reviewer-first"]);
      assert.equal(existsSync(join(dirname(path), "reviewer.diff")), false);
    });
  });

  it("lists as malformed files the malformed lines of the files each role writes, wakes only those roles, and gives a reviewer the repair template", () => {
    pipeline(3);
    write(NOTES, withFrontmatter({ status: "done", owner: "me" }, "\n# Notes\n"));
    const rejected = thread({ n: 2, ...REVIEW, status: "pending" });
    const toOwner = thread({ n: 3, ...TO_OWNER, status: "pending" });
    const tip = commitAll("malformed files");
    const STATUS = "status must be one of open | approved | resolved | withdrawn | escalated | answered";
    const implementer = assign("implementer").values;
    assert.deepEqual(implementer["malformed-files"], [`malformed ${NOTES}: unexpected frontmatter key: owner`, `malformed ${rejected}: ${STATUS}`]);
    assert.deepEqual([implementer.mode, implementer.threads, implementer["changed-inputs"]], [["Respond"], ["none"], ["none"]]);
    assert.deepEqual(assign("spec-producer").values["malformed-files"], [`malformed ${toOwner}: ${STATUS}`]);
    const wt = worktreeAt("demo-review"), change = git(root, "rev-parse", "demo-review").trim();
    const { path, values: request } = assign("reviewer");
    assert.deepEqual([request.template, request["malformed-files"]], [["reviewer-repair"], [`malformed ${rejected}: ${STATUS}`]]);
    assert.deepEqual([request["turn-commit"], request["pipeline-folder"]], [[change], [in_(wt, "")]]);
    assert.notEqual(change, tip);
    assert.equal(existsSync(join(dirname(path), "reviewer.diff")), false);
    const out = runWith(ECHO, ["next", abs(PIPELINE)]);
    assert.equal(wakeOf(out.stdout.split("\n"), "design-doc-producer").assignment, undefined);
  });

  describe("carries the run's conventions", () => {
    const GUARDRAILS = { tests: { text: "Run the tests.", profiles: ["implementer", "reviewer"] }, docs: { text: "Follow the glossary.\n\n- Every term.", profiles: ["implementer"] } };
    const RESOURCES = { suite: { text: "The suite.", profiles: ["spec-producer", "design-doc-producer", "implementer", "reviewer"] } };
    const BOTH_GUARDRAILS = ["### tests", "", "- rule: Run the tests.", "", "### docs", "", "- rule: Follow the glossary.", "", "  - Every term."];

    it("each guardrail and resource whose profiles include the role's, under its name with its text, with or without a council, or none", () => {
      conventions({ guardrails: GUARDRAILS, resources: RESOURCES, "commit-format": "Imperative.\n\n- `Add spec (spec-producer)`" });
      pipeline(0, { councils: { "spec-producer": [{ id: "a" }] } });
      const spec = assign("spec-producer").values;
      assert.deepEqual([spec.guardrails, spec.resources], [["none"], ["### suite", "", "- resource: The suite."]]);
      assert.deepEqual(spec["commit-format"], ["Imperative.", "", "- `Add spec (spec-producer)`"]);
      pipeline(2);
      const implementer = assign("implementer").values;
      assert.deepEqual([implementer.guardrails, implementer.resources], [BOTH_GUARDRAILS, spec.resources]);
    });

    it("an imperative subject line as the commit format when the project sets none", () => {
      pipeline(2);
      assert.deepEqual(assign("implementer").values["commit-format"], ["An imperative subject line."]);
    });

    it("the worktree folder root, the commit format, and the landing commit format it records, in the review's worktree, assignments, and landing commits", () => {
      conventions({ "worktree-folder-root": ".elsewhere", "commit-format": "Committed.", "landing-commit-format": "{subject} (committed)" });
      ignore(".elsewhere/");
      pipeline(3);
      const values = assign("reviewer").values, wt = join(realpathSync(root), ".elsewhere/demo-review");
      assert.deepEqual([values.worktree, values["commit-format"]], [[wt], ["Committed."]]);
      commitIn(wt, { "threads/1-reviewer-implementer-implementation.md": withFrontmatter({ status: "approved", ...REVIEW }, `\n## reviewer — ${head(wt)}\n`) }, "approve");
      landRole("reviewer");
      assert.deepEqual(git(root, "log", "--first-parent", "-2", "--format=%s").trim().split("\n"), ["Certify review approval (committed)", "approve"]);
    });
  });

  describe("names models as config.json writes them", () => {
    // A woken role's model and subagent model, null where it has none.
    const models = (role) => { const { model, values } = assign(role); return [model, values["subagent-model"][0] ?? null]; };

    it("for each of a role's model and subagent model, its member's `<profile>-<id>` entry, else its profile's, or none and no model line", () => {
      const profiles = { "spec-producer": { model: "opus", "subagent-model": "sonnet" }, implementer: { model: "opus" } };
      // A configuration whose spec-producer's council, and reviewer's, name one member each, with that member's entry.
      const config = (spec, reviewer, entries) => ({ councils: { "spec-producer": [member(spec)], reviewer: [member(reviewer)] }, models: { ...profiles, ...entries } });
      const specs = [["a", { "spec-producer-a": { model: "astra" } }], ["b", { "spec-producer-b": { "subagent-model": "openai/gpt-6-astra#high" } }],
        ["c", { "spec-producer-c": { model: "astra", "subagent-model": "luna" } }], ["d", {}]];
      assert.deepEqual(specs.map(([id, entries]) => { pipeline(0, config(id, "y", entries)); return models("spec-producer"); }),
        [["astra", "sonnet"], ["opus", "openai/gpt-6-astra#high"], ["astra", "luna"], ["opus", "sonnet"]]);
      pipeline(1, config("a", "y", {}));
      assert.deepEqual(models("design-doc-producer"), [null, null]);
      pipeline(2, config("a", "y", {}));
      assert.deepEqual(models("implementer"), ["opus", null]);
      pipeline(3, config("a", "x", { "reviewer-x": { model: "astra", "subagent-model": "luna" } }));
      assert.deepEqual(models("reviewer"), ["astra", "luna"]);
      pipeline(3, config("a", "y", {}));
      assert.deepEqual(models("reviewer"), [null, null]);
      pipeline(3, { models: { reviewer: { model: "opus" }, "reviewer-default": { "subagent-model": "luna" } } });
      assert.deepEqual(models("reviewer"), ["opus", "luna"]);
    });

    it("config.json's, and the same plan and assignment under every agentic tool, whatever .rp.md and its tool sections say", () => {
      writeFile(".rp.md", "---\nconventions: 7\n---\n\n## Shared conventions\n\n### Models\n\n#### implementer\n\n- model: `sonnet`\n\n## opencode\n\n`sonnet` is `claude-agent/sonnet#xhigh`.\n");
      pipeline(2, { models: { implementer: { model: "opus", "subagent-model": "haiku" } } });
      const under = (extra) => {
        const out = runWith(ECHO, ["next", abs(PIPELINE), "--apply"], { ...process.env, OPENCODE: "1", CLAUDECODE: "", ...extra });
        assert.equal(out.status, 0, out.stderr);
        return [out.stdout, readFileSync(wakeOf(out.stdout.split("\n"), "implementer").assignment)];
      };
      under({});
      const [opencode, claudeCode] = [under({}), under({ OPENCODE: "", CLAUDECODE: "1" })];
      assert.equal(opencode[0], claudeCode[0]);
      assert.ok(opencode[1].equals(claudeCode[1]));
      assert.deepEqual(sections(opencode[1].toString())["subagent-model"], ["haiku"]);
      assert.match(opencode[0], /^wake implementer model opus$/m);
    });
  });

  describe("expands placeholders in the texts they carry", () => {
    const FACTS = "{pipeline-slug} {role} {profile} [{member}] {worktree} {branch} {merge-base}";

    it("each pipeline fact, the merge-base of the role's turn commit, and each declared variable to the role's value, a member's brief included, and lists no facts", () => {
      conventions({
        variables: { agent: "{pipeline-slug}-{role}" },
        guardrails: { facts: { text: FACTS, profiles: ["implementer", "reviewer", "spec-producer"] } },
        resources: { env: { text: "The environment `{agent}`.", profiles: ["implementer", "reviewer", "spec-producer"] } },
        "commit-format": "End with ({role}).",
      });
      pipeline(0, { councils: { "spec-producer": [{ id: "a", brief: "Read {branch} for {agent}." }] } });
      const spec = assign("spec-producer").values, at = realpathSync(root);
      assert.deepEqual(spec.brief, ["Read demo for demo-spec-producer."]);
      const baseOf = (commit) => git(root, "merge-base", "main", commit).trim();
      git(root, "checkout", "--quiet", "main");
      writeFile("src/later.js", "export const later = 1;\n");
      commitAll("main moves past the pipeline's base");
      git(root, "checkout", "--quiet", "demo");
      assert.notEqual(baseOf(head()), git(root, "rev-parse", "main").trim());
      assert.deepEqual(assign("spec-producer").values.guardrails.at(-1), `- rule: demo spec-producer spec-producer [a] ${at} demo ${baseOf(head())}`);
      assert.deepEqual(spec.resources.at(-1), "- resource: The environment `demo-spec-producer`.");
      assert.deepEqual([spec["commit-format"], spec.facts], [["End with (spec-producer)."], ["none"]]);
      pipeline(2, { councils: { reviewer: [{ id: "astra" }] } });
      const implementer = assign("implementer").values;
      assert.deepEqual(implementer.guardrails.at(-1), `- rule: demo implementer implementer [] ${at} demo ${baseOf(head())}`);
      assert.deepEqual([implementer.resources.at(-1), implementer.facts], ["- resource: The environment `demo-implementer`.", ["none"]]);
      pipeline(3, { councils: { reviewer: [{ id: "astra" }] } });
      const request = assign("reviewer").values, wt = worktreeAt("demo-review");
      assert.deepEqual(request.guardrails.at(-1), `- rule: demo reviewer reviewer [astra] ${wt} demo-review ${baseOf(head(wt))}`);
      assert.deepEqual([request.resources.at(-1), request.facts], ["- resource: The environment `demo-reviewer`.", ["none"]]);
    });

    it("keeps a placeholder that names neither as written, and then lists each pipeline fact with the role's value", () => {
      conventions({ resources: { ticket: { text: "Open {ticket} for {role}.", profiles: ["implementer", "reviewer"] } } });
      pipeline(2);
      const values = assign("implementer").values, at = realpathSync(root);
      assert.deepEqual(values.resources.at(-1), "- resource: Open {ticket} for implementer.");
      assert.deepEqual(values.facts, ["- `{pipeline-slug}`: demo", "- `{role}`: implementer", "- `{profile}`: implementer", "- `{member}`:", `- \`{worktree}\`: ${at}`, "- `{branch}`: demo",
        `- \`{merge-base}\`: ${git(root, "merge-base", "main", "HEAD").trim()}`]);
      pipeline(3);
      assert.ok(assign("reviewer").values.facts.includes("- `{member}`: default"));
      pipeline(0, { councils: { "spec-producer": [{ id: "a", brief: "Explore {ticket}." }] } });
      remove(SPEC);
      commitAll("a member whose brief alone keeps a placeholder");
      const spec = assign("spec-producer").values;
      assert.deepEqual([spec.brief, spec.resources, spec.facts[1]], [["Explore {ticket}."], ["none"], "- `{role}`: spec-producer"]);
    });

    it("leaves text outside the placeholder grammar as written, template syntax included, and lists no facts", () => {
      const text = "{{agent}} {Agent} { role } {agent_name} {{#guardrails}} {{/guardrails}} {{^brief}} $1 {";
      conventions({ variables: { agent: "{role}" }, guardrails: { raw: { text: `${text}\n{{commit-format}}`, profiles: ["implementer"] } }, "commit-format": "{{facts}}" });
      pipeline(2);
      const values = assign("implementer").values;
      assert.deepEqual(values.guardrails, ["### raw", "", `- rule: ${text}`, "  {{commit-format}}"]);
      assert.deepEqual([values["commit-format"], values.facts], [["{{facts}}"], ["none"]]);
    });
  });

  describe("stop on a malformed pipeline configuration, writing nothing", () => {
    // config.json in the pipeline worktree with `changes` over it, a key given as undefined removed.
    const configWith = (changes) => write("config.json", JSON.stringify({ ...JSON.parse(read("config.json")), ...changes }));
    const entry = (key, name, value) => configWith({ [key]: { [name]: value } });
    // [what, how config.json is broken, what the message names]: each stops rp check, rp next, and rp land.
    const configurations = [
      ["an empty worktree folder root", () => configWith({ "worktree-folder-root": " " }), /config\.json: worktree-folder-root: must be a folder/],
      ["a landing commit template without {subject}", () => configWith({ "landing-commit-format": "(orchestrator)" }), /config\.json: landing-commit-format: must hold \{subject\}/],
      ["a landing commit template naming another placeholder", () => configWith({ "landing-commit-format": "{subject} ({role})" }), /config\.json: landing-commit-format: \{role\} names no part of a landing commit/],
      ["an empty commit format", () => configWith({ "commit-format": "" }), /config\.json: commit-format: must be a text/],
      ["a guardrail without its text", () => entry("guardrails", "tests", { profiles: ["implementer"] }), /config\.json: guardrails\.tests\.text: must be a text/],
      ["a resource whose text holds no line", () => entry("resources", "suite", { text: " \n ", profiles: ["implementer"] }), /config\.json: resources\.suite\.text: must be a text/],
      ["a resource whose text is a list of lines", () => entry("resources", "test suite", { text: ["a", "b"], profiles: ["implementer"] }), /config\.json: resources\."test suite"\.text: must be a text/],
      ["a guardrail whose profiles name another", () => entry("guardrails", "tests", { text: "Run.", profiles: ["implementer", "implementor"] }), /config\.json: guardrails\.tests\.profiles: "implementor" is no profile/],
      ["a guardrail without profiles", () => entry("guardrails", "tests", { text: "Run." }), /config\.json: guardrails\.tests\.profiles: must be a non-empty list of profiles/],
      ["a resource with an empty profiles list", () => entry("resources", "suite", { text: "The suite.", profiles: [] }), /config\.json: resources\.suite\.profiles: must be a non-empty list/],
      ["a guardrail with an unknown key", () => entry("guardrails", "tests", { text: "Run.", profile: ["implementer"] }), /config\.json: guardrails\.tests: unexpected key: profile/],
      ["a member's model that is no name", () => configWith({ models: { "reviewer-a": { model: "" } } }), /config\.json: models\.reviewer-a\.model: must be a model name/],
      ["models for a member the run does not have", () => configWith({ models: { "reviewer-b": { model: "opus" } } }), /config\.json: models\.reviewer-b: names no profile and no member the run has/],
      ["a variable named like a pipeline fact", () => entry("variables", "role", "{profile}"), /config\.json: variables\.role: a pipeline fact is not declared/],
      ["a variable whose template names no pipeline fact", () => entry("variables", "agent", "{pipeline-slug}-{agent}"), /config\.json: variables\.agent: \{agent\} names no pipeline fact/],
      ["a variable name outside the grammar", () => entry("variables", "Agent", "{role}"), /config\.json: variables\."Agent": a variable name must match/],
      ["a variable with an empty template", () => entry("variables", "agent", ""), /config\.json: variables\.agent: must be a template/],
    ];
    for (const [what, breakIt, message] of configurations)
      it(`on ${what}`, () => {
        conventions({ guardrails: { tests: { text: "Run.", profiles: ["implementer"] } } });
        pipeline(2, { councils: { reviewer: [member("a")] } });
        const { path, text } = assign("implementer");
        breakIt();
        for (const args of [["next", abs(PIPELINE), "--apply"], ["land", abs(PIPELINE), "--role", "implementer"], ["check", abs(PIPELINE)]]) {
          const out = runWith(ECHO, args);
          assert.deepEqual([out.status, out.stdout], [1, ""]);
          assert.match(out.stderr, message);
        }
        assert.equal(readFileSync(path, "utf8"), text);
      });
  });

  describe("fill their templates by their syntax", () => {
    it("renders lists, parts, and flags as the syntax defines them", () => {
      const script = skillWith({
        implementer: [
          "inline-one: {{later-inputs}}", "inline-none: {{threads}}", "inline-many: {{changed-inputs}}",
          "{{#brief}}", "kept when something", "{{/brief}}", "{{^brief}}", "kept when nothing", "{{/brief}}",
          "{{#respond}}", "kept on the flag", "{{/respond}}", "{{#implement}}", "dropped on the flag", "{{/implement}}", "",
        ].join("\n"),
      });
      const landed = pipeline(3);
      write("0-intent/constraint-1.md", later(NOTES));
      revise(DESIGN);
      const at = realpathSync(root);
      assert.equal(assign("implementer", abs(PIPELINE), script).text, [
        `inline-one: ${in_(at, "0-intent/constraint-1.md")}`, "inline-none: none", "inline-many:",
        `  - ${in_(at, DESIGN)} — changed since ${landed}`, `  - ${in_(at, "0-intent/constraint-1.md")} — changed since ${landed}`,
        "kept when nothing", "kept on the flag", "",
      ].join("\n"));
    });

    // [what, the implementer template, what the message names]
    const broken = [
      ["a slot without a value", "## seat\n{{ticket}}\n", /templates\/implementer\.md:2: \{\{ticket\}\} has no value/],
      ["a slot naming no value", "{{Ticket}}\n", /templates\/implementer\.md:1: \{\{Ticket\}\} is no slot/],
      ["a flag in a slot", "{{implement}}\n", /templates\/implementer\.md:1: \{\{implement\}\} is a flag/],
      ["a list with text after it", "- {{later-inputs}} more\n", /templates\/implementer\.md:1: \{\{later-inputs\}\} is a list, which ends its line/],
      ["a marker beside text", "a {{#brief}}\n", /templates\/implementer\.md:1: \{\{#brief\}\} marks a part, which stands alone on its line/],
      ["a part never closed", "{{#brief}}\nx\n", /templates\/implementer\.md: \{\{brief\}\} opens a part that is never closed/],
      ["a part closed out of order", "{{#brief}}\n{{#member}}\n{{/brief}}\n", /templates\/implementer\.md:3: \{\{\/brief\}\} closes no open part/],
    ];
    for (const [what, template, message] of broken)
      it(`stop on ${what}, naming the template and writing nothing`, () => {
        const script = skillWith({ implementer: template });
        pipeline(2);
        const out = runWith(script, ["next", abs(PIPELINE), "--apply"]);
        assert.equal(out.status, 1);
        assert.match(out.stderr, message);
        assert.equal(existsSync(git(root, "rev-parse", "--path-format=absolute", "--git-path", "rp/implementer.md").trim()), false);
      });
  });

  it("are written for every role from a pipeline configuration and the delivered templates, for every kind of turn", () => {
    const data = {
      "commit-format": "Use imperative mood.\n\nExamples:\n\n- `Add spec (spec-producer)`\n- `Fix bug Y (assisted)`",
      guardrails: {
        tests: { text: "Run `npm test` and confirm it passes.", profiles: ["implementer", "reviewer"] },
        documentation: { text: "Follow `AGENTS.md` and `docs/glossary.md`, the canonical vocabulary.", profiles: ["implementer", "reviewer"] },
      },
      resources: { "test suite and scripts": { text: "The repository's test suite and scripts.", profiles: ["spec-producer", "design-doc-producer", "implementer", "reviewer"] } },
    };
    const demandsBrief = "Read the intent for what it demands.";
    const profiles = {
      "spec-producer": { model: "opus", "subagent-model": "sonnet" },
      "design-doc-producer": { model: "opus", "subagent-model": "sonnet" },
      implementer: { model: "opus", "subagent-model": "sonnet" },
    };
    // The councils and models of a run: a spec-producer's member, and a reviewer's or none, with their own models.
    const run = (spec, entries, reviewer) => ({ councils: { "spec-producer": [spec], ...(reviewer ? { reviewer: [reviewer] } : {}) }, models: { ...profiles, ...entries } });
    const config = run({ id: "demands", brief: demandsBrief }, { "reviewer-default": { model: "opus", "subagent-model": "sonnet" } });
    const omits = run({ id: "omits", brief: "Read the intent for what it leaves out." }, { "spec-producer-omits": { model: "sonnet" } });
    const astra = run({ id: "demands" }, { "reviewer-astra": { model: "astra", "subagent-model": "luna" } }, { id: "astra" });
    conventions(data);
    const commitFormat = data["commit-format"].split("\n");
    const carried = (key, field, name) => `- ${field}: ${data[key][name].text}`;
    // The delivered template's assignment for a role: written, holding the command that runs rp and each of `values`.
    const delivered = (role, values, at = abs(PIPELINE)) => {
      const { text, model } = assign(role, at, RP);
      for (const value of [`node ${RP} `, ...values]) assert.ok(text.includes(value), `${role}: ${value} in:\n${text}`);
      return model;
    };
    pipeline(0, config);
    const demands = assign("spec-producer").values;
    assert.deepEqual([demands.brief, demands.guardrails, demands["subagent-model"]], [[demandsBrief], ["none"], ["sonnet"]]);
    assert.deepEqual([demands.resources.at(-1), demands["commit-format"]], [carried("resources", "resource", "test suite and scripts"), commitFormat]);
    assert.equal(delivered("spec-producer", [demandsBrief, ...commitFormat.filter(Boolean)]), "opus");
    pipeline(0, omits);
    assert.equal(delivered("spec-producer", ["sonnet"]), "sonnet");
    pipeline(1, config);
    delivered("design-doc-producer", [carried("resources", "resource", "test suite and scripts")]);
    pipeline(2, config);
    delivered("implementer", [carried("guardrails", "rule", "tests"), carried("guardrails", "rule", "documentation")]);
    write(NOTES, withFrontmatter({ status: "done" }, "\n# Notes\n"));
    land(NOTES);
    revise(DESIGN);
    thread({ n: 1, ...TO_SPEC, opener: "implementer", about: "spec", recipient: "spec-producer", messages: [["implementer", head()], ["spec-producer", head()]] });
    commitAll("a stale notes and an answered thread");
    delivered("implementer", [`${in_(realpathSync(root), DESIGN)} — changed since`, in_(realpathSync(root), "threads/1-implementer-spec-producer-spec.md")]);
    conventions({ ...data, resources: { ...data.resources, ticket: { text: "Open {ticket}.", profiles: ["implementer"] } } });
    configure(config);
    write(NOTES, withFrontmatter({ status: "done", owner: "me" }, "\n# Notes\n"));
    commitAll("a malformed notes and a resource with a placeholder");
    delivered("implementer", [`malformed ${NOTES}: unexpected frontmatter key: owner`, "Open {ticket}.", "`{pipeline-slug}`: demo"]);
    conventions(data);
    thread({ n: 1, ...TO_SPEC, opener: "implementer", status: "resolved", messages: [["implementer", head()], ["spec-producer", head()]] });
    const review_ = (subagents) => [`\`${subagents}\``, carried("guardrails", "rule", "documentation"), carried("resources", "resource", "test suite and scripts")];
    pipeline(3, config);
    assert.equal(delivered("reviewer", review_("sonnet")), "opus");
    pipeline(3, astra);
    assert.equal(delivered("reviewer", review_("luna")), "astra");
    const wt = worktreeAt("demo-review"), change = head(wt);
    const review = "threads/2-reviewer-implementer-implementation.md";
    commitIn(wt, { [review]: withFrontmatter({ status: "open", ...REVIEW }, `\n## reviewer — ${change}\n\nFindings.\n`) }, "Open review thread (reviewer)");
    landRole("reviewer");
    write(review, `${read(review)}\n## implementer — ${head()}\n\nAnswered.\n`);
    commitAll("an answered review");
    delivered("reviewer", [in_(wt, review)]);
    assert.equal(readFileSync(wakeOf(runWith(RP, ["next", abs(PIPELINE)]).stdout.split("\n"), "reviewer").assignment, "utf8").includes("reviewer.diff"), false);
    writeFile("src/app.js", "export const a = 2;\n");
    commitAll("a fix");
    delivered("reviewer", ["reviewer.diff", in_(wt, review)]);
    write(review, read(review).replace("status: open", "status: pending"));
    commitAll("a rejected review thread");
    delivered("reviewer", [`malformed ${review}: status must be`, in_(wt, "")]);
    assert.match(readFileSync(git(wt, "rev-parse", "--path-format=absolute", "--git-path", "rp/reviewer.md").trim(), "utf8"), new RegExp(`, at \`${head(wt)}\``));
  });
});

describe("assignments in a repository and a skill whose paths hold a space and a quote", () => {
  useRepo("the repo's folder");
  let script;
  before(() => {
    script = skillWith({
      ...Object.fromEntries(["spec-producer", "design-doc-producer", "implementer"].map((name) => [name, echo(name, PRODUCER, FLAGS)])),
      "producer-alone": echo("producer-alone", ["role"]).replaceAll("## ", "## alone "),
    "reviewer-first": echo("reviewer-first", [...COMMON, "review-base"]),
      "reviewer-later": echo("reviewer-later", [...COMMON, "review-base", "thread", "thread-arg", "diff"]),
      "reviewer-repair": echo("reviewer-repair", [...COMMON, "review-base"]),
    }, "the skill's folder");
  });

  it("state the command that runs rp, which runs from the role's worktree as written and acts as the role, in each seat and each reviewer template, and show each path to read as written", () => {
    // `rp <command>` run from the role's worktree as its assignment's values state it, `input` on its standard input.
    const asStated = (values, command, input) => {
      const out = spawnSync("sh", ["-c", `${values.rp[0]} ${command} ${values["pipeline-folder-arg"][0]} --role ${values.role[0]}`], { cwd: values.worktree[0], encoding: "utf8", input });
      assert.equal(out.status, 0, out.stderr);
      return out.stdout;
    };
    // A path as one shell word: in single quotes, each quote in it closed, escaped, and reopened.
    const word = (path) => `'${path.replaceAll("'", "'\\''")}'`;
    pipeline(0);
    const spec = assign("spec-producer", abs(PIPELINE), script).values, wt0 = realpathSync(root);
    assert.deepEqual([spec.rp, spec.worktree, spec["pipeline-folder"], spec["pipeline-folder-arg"]], [[`node ${word(realpathSync(script))}`], [wt0], [in_(wt0, "")], [word(in_(wt0, ""))]]);
    assert.equal(asStated(spec, "validate"), "accepted: every file of spec-producer\n");
    pipeline(2);
    const implementer = assign("implementer", abs(PIPELINE), script).values;
    const opened = asStated(implementer, "thread open --about spec --body -", "Findings.\n").trimEnd();
    assert.deepEqual([dirname(opened), readFileSync(opened, "utf8").match(/^opener: (.*)$/m)[1]], [in_(realpathSync(root), "threads"), "implementer"]);
    assert.equal(asStated(implementer, "validate"), "accepted: every file of implementer\n");
    rmSync(opened);
    pipeline(3);
    const first = assign("reviewer", abs(PIPELINE), script).values, wt = worktreeAt("demo-review");
    assert.deepEqual(first.template, ["reviewer-first"]);
    const review = asStated(first, "thread open --about implementation --body -", "Findings.\n").trimEnd();
    assert.equal(review, in_(wt, "threads/1-reviewer-implementer-implementation.md"));
    commitIn(wt, {}, "review");
    landRole("reviewer");
    write("threads/1-reviewer-implementer-implementation.md", `${read("threads/1-reviewer-implementer-implementation.md")}\n## implementer — ${head()}\n\nAnswered.\n`);
    commitAll("answer");
    const later = assign("reviewer", abs(PIPELINE), script).values;
    assert.deepEqual([later.template, later.thread, later["thread-arg"]], [["reviewer-later"], [review], [word(review)]]);
    assert.equal(asStated(later, `validate --file ${later["thread-arg"][0]}`), "accepted: threads/1-reviewer-implementer-implementation.md\n");
    write("threads/1-reviewer-implementer-implementation.md", read("threads/1-reviewer-implementer-implementation.md").replace("status: open", "status: pending"));
    commitAll("a rejected review thread");
    const repair = assign("reviewer", abs(PIPELINE), script).values;
    assert.deepEqual(repair.template, ["reviewer-repair"]);
    assert.match(asStated(repair, "validate"), /^malformed threads\/1-reviewer-implementer-implementation\.md: status must be one of /);
  });
});
