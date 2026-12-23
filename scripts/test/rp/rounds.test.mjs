import assert from "node:assert/strict";
import { cpSync, existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

import {
  DESIGN, NOTES, PIPELINE, SPEC, abs, apply, certify, commitAll, configure, frontier, git, landRole, later, pipeline, read, root, run, thread, turnRecord, useRepo, wakeOf, withFrontmatter, write, writeFile,
} from "./fixture.mjs";
import { answer, assignmentOf, commandOf, converse, councilFolder, gitIn, hold, member, put, say, woken } from "./seats.mjs";

const TWO = [member("a"), member("b")];
const COUNCILS = { "spec-producer": TWO, "design-doc-producer": TWO, reviewer: TWO };
const head = (at = root) => gitIn(at, "rev-parse", "HEAD").trim();
const reviewThread = (values = {}) => thread({ opener: "reviewer", recipient: "implementer", about: "implementation", ...values });
const REVIEW_THREAD = "1-reviewer-implementer-implementation";
const upTo3 = () => { writeFile("src/new.js", "export const n = 1;\n"); commitAll("the change"); pipeline(3); };
// The implementer's answer to a review the council gave at the tip, which its landing certified.
function answeredReview() {
  upTo3();
  const reviewed = head();
  writeFile("src/new.js", "export const n = 2;\n");
  reviewThread({ messages: [["reviewer", reviewed], ["implementer", reviewed]] });
  commitAll("the answer");
  certify(NOTES);
  commitAll("certify the answer");
}
function staleApproval() {
  upTo3();
  const reviewed = head(), path = reviewThread({ status: "approved", messages: [["reviewer", reviewed]] });
  commitAll("approve");
  certify(path);
  commitAll("certify the approval");
  writeFile("src/new.js", "export const n = 3;\n");
  commitAll("more");
}

// Each kind of turn a council takes: the pipeline that brings it, its role, and what it publishes, a draft folder's
// contents by path.
const files = (artifact, body, evidence = {}) => ({ [`files/${artifact}`]: body, ...Object.fromEntries(Object.entries(evidence).map(([name, text]) => [`files/${artifact.replace(/\.md$/, "")}/${name}`, text])) });
const TURNS = {
  "a missing spec, written with its evidence": { setup: () => pipeline(0), role: "spec-producer", draft: { ...files(SPEC, "# Spec\n\nRequirement.\n", { "log.txt": "log\n", "runs/1.txt": "one\n" }) } },
  "a missing design doc, written with a finding against the spec": { setup: () => pipeline(1), role: "design-doc-producer",
    draft: { ...files(DESIGN, "# Design doc\n"), "messages/1.md": "open spec\n\nRequirement 1 is unclear, as <this-commit> shows: probe.txt.\n", "messages/1/probe.txt": "probe\n" } },
  "a missing design doc a finding against the spec blocks": { setup: () => pipeline(1), role: "design-doc-producer", draft: { "messages/1.md": "open spec\nIt cannot be designed.\n" } },
  "a missing spec whose council takes a question to the owner": { setup: () => pipeline(0), role: "spec-producer", draft: { "messages/1.md": "escalate probe.txt\nWhat does the goal mean?\n", "messages/1/probe.txt": "probe\n" } },
  "a thread awaiting the council, answered in a revised artifact": { setup: () => { pipeline(1); thread({ opener: "design-doc-producer", recipient: "spec-producer", about: "spec" }); commitAll("a finding"); }, role: "spec-producer",
    draft: { ...files(SPEC, "# Spec\n\nRequirement, clearer.\n"), "messages/1.md": "reply 1-design-doc-producer-spec-producer-spec\nClearer in <this-commit>.\n" } },
  "a thread awaiting the council, answered as the artifact stands": { setup: () => { pipeline(1); thread({ opener: "design-doc-producer", recipient: "spec-producer", about: "spec" }); commitAll("a finding"); }, role: "spec-producer",
    draft: { "messages/1.md": "reply 1-design-doc-producer-spec-producer-spec\nIt stands.\n" } },
  "an answer to a thread the council opened, which it closes": { setup: () => { pipeline(2); thread({ opener: "design-doc-producer", recipient: "spec-producer", about: "spec", messages: [["design-doc-producer", "abc1234"], ["spec-producer", "abc1234"]] }); commitAll("an answer"); },
    role: "design-doc-producer", draft: { "messages/1.md": "close 1-design-doc-producer-spec-producer-spec resolved\n" } },
  "a missing design doc with an answer awaiting its council, which closes the thread": { setup: () => { pipeline(1); thread({ opener: "design-doc-producer", recipient: "spec-producer", about: "spec", messages: [["design-doc-producer", "abc1234"], ["spec-producer", "abc1234"]] }); commitAll("an answer"); },
    role: "design-doc-producer", draft: { ...files(DESIGN, "# Design doc\n"), "messages/1.md": "close 1-design-doc-producer-spec-producer-spec resolved\nAnswered.\n" } },
  "a later input the artifact already satisfies": { setup: () => { pipeline(1); write("0-intent/constraint-1.md", later("spec", "Keep it.\n")); commitAll("a constraint"); }, role: "spec-producer", draft: {} },
  "a changed spec, answered in the design doc": { setup: () => { pipeline(2); write(SPEC, "# Spec\n\nAnother.\n"); commitAll("a revision"); certify(SPEC); commitAll("certify"); }, role: "design-doc-producer", draft: files(DESIGN, "# Design doc\n\nAnother.\n", { "log.txt": "log\n" }) },
  "the owner's answer to a question": { setup: () => { pipeline(1); thread({ opener: "spec-producer", recipient: "owner", about: "intent", status: "answered", messages: [["spec-producer", "abc1234"], ["owner", "abc1234"]] }); commitAll("an answer"); }, role: "spec-producer",
    draft: files(SPEC, "# Spec\n\nAs the owner says.\n") },
  "a first review that asks for changes": { setup: upTo3, role: "reviewer", draft: { "messages/1.md": "open implementation\n\nFinding 1: n is wrong, at <this-commit>: run.log.\n", "messages/1/run.log": "failed\n" } },
  "a first review that approves": { setup: upTo3, role: "reviewer", draft: { "messages/1.md": "open implementation\nI would merge it.\n", "messages/2.md": "close new approved\n" } },
  "an answer to the review, which still asks for changes": { setup: answeredReview, role: "reviewer", draft: { "messages/1.md": `reply ${REVIEW_THREAD}\nFinding 1 stands.\n` } },
  "an answer to the review, which approves": { setup: answeredReview, role: "reviewer", draft: { "messages/1.md": `close ${REVIEW_THREAD} approved\nResolved in <this-commit>.\n` } },
  "an approval a later input made stale": { setup: () => { staleApproval(); write("0-intent/proposal-1.md", later("implementation", "Consider it.\n")); commitAll("a proposal"); certify(NOTES); commitAll("certify the notes"); }, role: "reviewer",
    draft: { "messages/1.md": `reply ${REVIEW_THREAD}\nThe proposal is not considered.\n` } },
  "a stale approval, given again": { setup: staleApproval, role: "reviewer", draft: { "messages/1.md": `close ${REVIEW_THREAD} approved\nStill good.\n` } },
};
const COMMIT = { "commit.md": "The council's result\n\nWith a body.\n" };

// The turn taken alone, as v4 takes it: one role in its seat writes the draft's files, commits them, writes its messages
// with `rp thread`, commits, and lands.
function takeAlone(at, role, draft) {
  const rpAt = (input, command, ...args) => { const out = say(input, ...command, join(at, PIPELINE), ...args); assert.equal(out.status, 0, out.stderr); return out.stdout; };
  const { worktree } = wakeOf(rpAt("", ["next"], "--apply").trimEnd().split("\n"), role), seat = join(worktree, PIPELINE);
  const commit = () => { gitIn(worktree, "add", "-A"); if (gitIn(worktree, "status", "--porcelain")) gitIn(worktree, "commit", "--quiet", "-m", COMMIT["commit.md"].trim()); };
  for (const [path, contents] of Object.entries(draft)) if (path.startsWith("files/")) put(join(seat, path.slice("files/".length)), contents);
  commit();
  let opened;
  for (const path of Object.keys(draft).filter((each) => /^messages\/\d+\.md$/.test(each)).sort()) {
    const [first, ...body] = draft[path].split("\n"), [verb, object, status] = first.split(" "), folder = join(at, "..", "evidence", path.replace(/\.md$/, ""));
    const evidence = Object.keys(draft).filter((each) => each.startsWith(`${path.replace(/\.md$/, "")}/`)).map((each) => { const file = join(folder, each.split("/").at(-1)); put(file, draft[each]); return file; });
    const text = body.join("\n").trimStart().replaceAll("<this-commit>", head(worktree));
    const target = verb === "open" ? ["--about", object] : verb === "escalate" ? ["--cites", evidence[0]] : ["--thread", object === "new" ? opened : join(seat, "threads", `${object}.md`)];
    opened = say(text, "thread", verb, seat, "--role", role, ...target, ...(status ? ["--status", status] : []), ...(text ? ["--body", "-"] : []), ...evidence.flatMap((file) => ["--evidence", file]));
    assert.equal(opened.status, 0, opened.stderr);
    opened = opened.stdout.trim();
  }
  commit();
  return rpAt("", ["land"], "--role", role);
}
// What a landing left: the subjects of its commits, every file of the pipeline but its configuration, each commit named
// by its subject and each thread's pin left out, with `members` taken out of the approval; and what `rp check` says.
function leftBy(at, since) {
  const named = (text) => text.replace(/\b[0-9a-f]{40}\b/g, (hash) => { try { return `<${gitIn(at, "log", "-1", "--format=%s", hash).trim()}>`; } catch { return hash; } }).replace(/(threads\/[^@"]+)@[0-9a-f]{12}/g, "$1");
  const contents = Object.fromEntries(gitIn(at, "ls-tree", "-r", "--name-only", "demo", "--", PIPELINE).trim().split("\n").filter((path) => !path.endsWith("/config.json"))
    .map((path) => [path, named(gitIn(at, "show", `demo:${path}`)).replace(/,\n {2}"members": \[[^\]]*\]/, "")]));
  const { tip, "net-change": change, ...state } = JSON.parse(say("", "check", join(at, PIPELINE), "--json").stdout);
  return { subjects: gitIn(at, "log", "--reverse", "--format=%B%x00", `${since}..demo`), contents, state: named(JSON.stringify(state)) };
}
// Every ref, worktree, and file `rp next --apply` writes: what applying it again must leave as it is.
const filesUnder = (folder) => !existsSync(folder) ? {} : Object.fromEntries(readdirSync(folder, { recursive: true }).sort().filter((name) => statSync(join(folder, name)).isFile()).map((name) => [name, readFileSync(join(folder, name), "utf8")]));
const everything = () => ({ refs: git(root, "for-each-ref"), worktrees: git(root, "worktree", "list", "--porcelain"), record: readFileSync(turnRecord(), "utf8"), councils: filesUnder(abs(".worktrees/.council")),
  assignments: readdirSync(abs(".git/worktrees")).map((name) => filesUnder(abs(`.git/worktrees/${name}/rp`))) });

describe("each turn of a council of several members", () => {
  useRepo("origin");

  for (const [name, { setup, role, draft }] of Object.entries(TURNS))
    it(`${name}: every member and then the secretary, a step at a time, and it leaves what one role alone leaves`, () => {
      setup();
      const alone = join(root, "../alone");
      cpSync(root, alone, { recursive: true });
      gitIn(alone, "commit", "--quiet", "--allow-empty", "-m", "councils");
      configure({ councils: COUNCILS });
      const start = commitAll("councils"), since = head(alone), seats = ["a", "b"].map((id) => `${role}-${id}`);

      const first = apply(), before = everything();
      assert.deepEqual(woken(first), seats);
      const again = apply();
      assert.deepEqual(again.filter((line) => /^(?:create|move|remove|delete)-|phase-started/.test(line)), []);
      assert.deepEqual(woken(again), seats);
      assert.deepEqual(everything(), before);
      const steps = [];
      const landed = hold(role, { ...COMMIT, ...draft }, (seat, step) => { steps.push(`${step} ${seat}`); });
      assert.deepEqual(steps, [...seats.map((seat) => `1 ${seat}`), `2 ${role}-secretary`, ...seats.map((seat) => `3 ${seat}`)]);
      assert.equal(landed, takeAlone(alone, role, draft));
      assert.deepEqual(leftBy(root, start), leftBy(alone, since));
      assert.equal(git(root, "status", "--porcelain"), "");
    });
});

describe("a round under way", () => {
  useRepo("origin");
  const SPEC_DRAFT = { ...COMMIT, ...files(SPEC, "# Spec\n") };

  it("changes nothing more when its plan is applied again: at every step, before and after each of its seats, and at its landing", () => {
    pipeline(0, { councils: COUNCILS, guardrails: { suite: { text: "Run `suite`.", profiles: ["spec-producer"], once: true } } });
    const record = join(councilFolder("spec-producer"), "checks/1"), asked = [];
    const applyAgain = () => { const before = everything(); apply(); assert.deepEqual(everything(), before, asked.at(-1)); };
    // A merge with open blocks, settled; the settled draft talked about, revised, and confirmed.
    const answers = { "spec-producer-b": { 5: "An objection.\n" }, "spec-producer-secretary": { 2: { open: true } } };
    const lines = converse((step) => ({ ...COMMIT, ...files(SPEC, `# Spec ${step}\n`) }), (seat, step) => {
      asked.push(`${step} ${seat}`);
      applyAgain();
      for (const at of [record, record.replace(/1$/, "2")]) if (existsSync(at)) put(join(at, "outcome.md"), "passed\n");
      return answers[seat]?.[step];
    });
    const members = (step) => ["a", "b"].map((id) => `${step} spec-producer-${id}`), secretary = (step) => `${step} spec-producer-secretary`;
    assert.deepEqual(asked, [...members(1), secretary(2), ...members(3), secretary(4), ...members(5), ...members(6), secretary(7), ...members(8)]);
    assert.ok(lines.includes("land spec-producer"));
    applyAgain();
    assert.equal(landRole("spec-producer"), "hook phase-completed 1\n");
  });

  it("comes before the frontier, whose line stays the one it opened on, and reads the pipeline as it was", () => {
    pipeline(1, { councils: COUNCILS });
    apply();
    write("0-intent/constraint-1.md", later("spec", "New.\n"));
    commitAll("a constraint on the spec");
    assert.deepEqual(frontier(), ["respond spec"]);
    const lines = apply();
    assert.equal(lines[0], "frontier produce design-doc");
    assert.deepEqual(woken(lines), ["design-doc-producer-a", "design-doc-producer-b"]);
    hold("design-doc-producer", { ...COMMIT, ...files(DESIGN, "# Design doc\n") });
    assert.deepEqual(frontier(), ["respond spec"]);
    const spec = apply();
    assert.match(assignmentOf(spec, "spec-producer-a"), /constraint-1\.md — changed since/);
  });

  it("gives way to a malformed file, which its author repairs, and then goes on with nothing lost", () => {
    pipeline(1, { councils: { "design-doc-producer": TWO } });
    const lines = apply();
    answer(lines, "design-doc-producer-a", "Position of a.\n");
    landRole("design-doc-producer-a");
    write(SPEC, withFrontmatter({ status: "x" }, "# Spec\n"));
    commitAll("a malformed spec");
    const repair = apply();
    assert.match(repair[0], /^frontier malformed 1-spec\/spec\.md/);
    assert.deepEqual(woken(repair), ["spec-producer"]);
    write(SPEC, "# Spec\n\nRequirement.\n");
    commitAll("repair");
    assert.equal(landRole("spec-producer"), "");
    const back = apply();
    assert.deepEqual(woken(back), ["design-doc-producer-b"]);
    assert.ok(!back.some((line) => line.startsWith("hook phase-started")));
    assert.equal(hold("design-doc-producer", { ...COMMIT, ...files(DESIGN, "# Design doc\n") }), "hook phase-completed 2\n");
  });

  it("asks a seat again that ended its turn without answering, stalls at the third, and goes on after rp start", () => {
    pipeline(0, { councils: COUNCILS });
    apply();
    answer(apply(), "spec-producer-a", "Position of a.\n");
    for (let n = 1; n <= 3; n++) {
      assert.deepEqual(woken(apply()), ["spec-producer-b"]);
      // Landing the turn twice counts it once.
      for (const _ of [1, 2]) assert.equal(landRole("spec-producer-b"), "");
    }
    const record = readFileSync(turnRecord(), "utf8");
    assert.deepEqual(apply(), ["frontier produce spec", `stalled spec-producer ${councilFolder("spec-producer")}: spec-producer-b ended three turns without answering`]);
    assert.equal(readFileSync(turnRecord(), "utf8"), record);
    writeFileSync(join(root, "../config.json"), read("config.json"));
    assert.equal(run("start", abs(PIPELINE), "--branch", "demo", "--config", join(root, "../config.json"), "--apply").status, 0);
    assert.deepEqual(woken(apply()), ["spec-producer-b"]);
    assert.equal(hold("spec-producer", SPEC_DRAFT), "hook phase-completed 1\n");
  });

  it("stalled after eight drafts, ends at rp start, and the next plan opens another that names it", () => {
    pipeline(0, { councils: COUNCILS });
    const lines = converse(SPEC_DRAFT, (seat, step) => step > 1 && seat === "spec-producer-a" && step % 3 === 0 ? "An objection.\n" : undefined);
    assert.deepEqual(lines, ["frontier produce spec", `stalled spec-producer ${councilFolder("spec-producer")}: eight drafts without agreement`]);
    assert.equal(JSON.parse(readFileSync(join(councilFolder("spec-producer"), "round.json"), "utf8")).steps.length, 24);
    writeFileSync(join(root, "../config.json"), read("config.json"));
    assert.equal(run("start", abs(PIPELINE), "--branch", "demo", "--config", join(root, "../config.json"), "--apply").status, 0);
    const next = apply();
    assert.deepEqual(commandOf(next, "spec-producer-a"), { folder: councilFolder("spec-producer", 2), role: "spec-producer-a", step: 1 });
    assert.ok(assignmentOf(next, "spec-producer-a").includes(councilFolder("spec-producer", 1)));
  });

  it("is refused a landing while no draft is confirmed, and a landing of a draft that landed", () => {
    pipeline(0, { councils: COUNCILS });
    apply();
    assert.match(run("land", abs(PIPELINE), "--role", "spec-producer").stderr, /no draft of spec-producer is confirmed/);
    hold("spec-producer", SPEC_DRAFT);
    const tip = head();
    assert.match(run("land", abs(PIPELINE), "--role", "spec-producer").stderr, /no draft of spec-producer is confirmed/);
    assert.equal(head(), tip);
  });

  it("completes the council's thread when its draft is confirmed", () => {
    pipeline(0, { councils: COUNCILS });
    converse(SPEC_DRAFT);
    assert.match(readFileSync(join(councilFolder("spec-producer"), "thread.md"), "utf8"), /## Step 3, b: confirms the draft/);
  });

  // The configured members, before any answer, after some, and after all: the round is over, and its answers stay in it.
  const answered = { "before any answer": 0, "after one": 1, "after every one": 2 };
  for (const [when, count] of Object.entries(answered))
    it(`whose members changed ${when} is over, and a new one opens that names it`, () => {
      pipeline(0, { councils: COUNCILS });
      const lines = apply();
      for (const id of ["a", "b"].slice(0, count)) answer(lines, `spec-producer-${id}`, `Position of ${id}.\n`);
      const old = filesUnder(councilFolder("spec-producer"));
      configure({ councils: { "spec-producer": [member("b"), member("c")] } });
      commitAll("another member");
      const next = apply();
      assert.deepEqual(woken(next), ["spec-producer-b", "spec-producer-c"]);
      assert.equal(commandOf(next, "spec-producer-b").folder, councilFolder("spec-producer", 2));
      assert.ok(assignmentOf(next, "spec-producer-c").includes(councilFolder("spec-producer", 1)));
      assert.deepEqual(filesUnder(councilFolder("spec-producer")), old);
      hold("spec-producer", SPEC_DRAFT);
      assert.deepEqual(frontier(), ["produce design-doc"]);
    });

  it("whose council has one member left goes on with it alone, and one whose lone turn landed opens as any other", () => {
    pipeline(0, { councils: COUNCILS });
    apply();
    configure({ councils: { "spec-producer": [member("a", { brief: "A brief." })] } });
    commitAll("one member");
    const lines = apply();
    assert.deepEqual(woken(lines), ["spec-producer"]);
    assert.equal(JSON.parse(readFileSync(turnRecord(), "utf8")).round, null);
    // Members added after it was woken change nothing about landing its turn.
    configure({ councils: COUNCILS });
    write(SPEC, "# Spec\n");
    commitAll("the spec");
    assert.equal(landRole("spec-producer"), "hook phase-completed 1\n");
    assert.deepEqual(woken(apply()), ["design-doc-producer-a", "design-doc-producer-b"]);
  });

  it("whose opening stopped halfway opens again once the cause is repaired, with one round and every seat", () => {
    pipeline(0, { councils: COUNCILS });
    // Git still records a worktree whose folder is gone, and makes no other in its place.
    const missing = join(root, ".worktrees/demo-spec-b");
    git(root, "worktree", "add", "--quiet", "--detach", missing);
    rmSync(missing, { recursive: true });
    const out = run("next", abs(PIPELINE), "--apply");
    assert.equal(out.status, 1);
    assert.match(out.stderr, /next --apply: create-worktree .*demo-spec-b/);
    git(root, "worktree", "prune");
    const lines = apply();
    assert.deepEqual(woken(lines), ["spec-producer-a", "spec-producer-b"]);
    assert.deepEqual(["a", "b"].map((id) => head(wakeOf(lines, `spec-producer-${id}`).worktree)), [head(), head()]);
    assert.equal(commandOf(lines, "spec-producer-a").folder, councilFolder("spec-producer", 1));
    assert.equal(hold("spec-producer", SPEC_DRAFT), "hook phase-completed 1\n");
  });

  it("whose folder is missing is over", () => {
    pipeline(0, { councils: COUNCILS });
    apply();
    rmSync(councilFolder("spec-producer"), { recursive: true });
    const lines = apply();
    assert.deepEqual(woken(lines), ["spec-producer-a", "spec-producer-b"]);
    assert.equal(commandOf(lines, "spec-producer-a").folder, councilFolder("spec-producer", 1));
  });

  it("takes a member's new brief and model at its next wake", () => {
    pipeline(0, { councils: COUNCILS });
    apply();
    configure({ councils: { "spec-producer": [member("a", { brief: "Another brief." }), member("b")] }, models: { "spec-producer-a": { model: "other" }, "spec-producer-secretary": { model: "scribe" } } });
    commitAll("a brief and a model");
    const lines = apply();
    assert.equal(commandOf(lines, "spec-producer-a").folder, councilFolder("spec-producer", 1));
    assert.equal(wakeOf(lines, "spec-producer-a").model, "other");
    assert.ok(assignmentOf(lines, "spec-producer-a").includes("Another brief."));
  });
});
