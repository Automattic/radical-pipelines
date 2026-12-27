import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";

import {
  INTENT, P, PIPELINE, SPEC, TO_OWNER, TO_SPEC,
  RP, abs, apply, commitAll, configure, conventions, frontier, git, landRole, later, pipeline, plan, root, run, thread, turnRecord, useRepo, wakeOf, worktreeAt, write, writeFile,
} from "./fixture.mjs";
import { assignmentOf, copyOf, council, councilFolder, draftIn, hold, member, positions, postDraft, put, review, say, seated, toMerge } from "./seats.mjs";
import { digestOf } from "../../../skills/radical-pipelines/scripts/council.mjs";

const TWO = [member("a", { brief: "Look at {member} first." }), member("b")], COUNCILS = { "spec-producer": TWO, "design-doc-producer": TWO, reviewer: TWO };
const COMMIT = { "commit.md": "The council's result\n" };
const specDraft = (text = "One.", more = {}) => ({ ...COMMIT, [`files/${SPEC}`]: `# Spec\n\n${text}\n`, ...more });
const FINDING = { ...COMMIT, "messages/1.md": "open implementation\nFinding 1.\n" };
const REVIEW_THREAD = "threads/1-reviewer-implementer-implementation.md";
const once = (profiles, text = "Run `suite {worktree}`.") => ({ guardrails: { suite: { text, profiles, once: true }, prose: { text: "Write plainly.", profiles } } });
const reviewing = (config = {}) => { writeFile("src/new.js", "export const n = 1;\n"); commitAll("the change"); pipeline(3, { councils: COUNCILS, ...config }); };
const head = () => git(root, "rev-parse", "HEAD").trim();
// The runner's record: its first line and the commands.
const outcome = (record, says) => put(join(record, "outcome.md"), `${says}\n\nsuite\n`);
const has = (text, ...parts) => { for (const part of parts) assert.ok(text.includes(part), `the assignment lacks ${part}`); };
const lacks = (text, ...parts) => { for (const part of parts) assert.ok(!text.includes(part), `the assignment holds ${part}`); };
describe("the assignment of a member of a council", () => {
  useRepo("origin");

  it("holds its role's request, read in its own worktree, and writes in its own folder", () => {
    conventions({ resources: { staging: { text: "Use {worktree}.", profiles: ["spec-producer"] } } });
    pipeline(1, { councils: COUNCILS });
    write("0-intent/constraint-1.md", later("spec", "New.\n"));
    const answered = thread({ n: 2, ...TO_OWNER, status: "answered", messages: [["spec-producer", "abc1234"], ["owner", "abc1234"]] });
    const awaiting = thread({ n: 3, ...TO_SPEC });
    commitAll("inputs");
    const lines = apply();
    for (const id of ["a", "b"]) {
      const { worktree, member: named, profile } = wakeOf(lines, `spec-producer-${id}`), text = assignmentOf(lines, `spec-producer-${id}`), own = join(councilFolder("spec-producer"), "members", id);
      assert.deepEqual([worktree, named, profile], [worktreeAt(`demo-spec-${id}`), id, "spec-producer"]);
      has(text, ...[INTENT, "0-intent/constraint-1.md", answered, awaiting, SPEC].map((path) => join(worktree, PIPELINE, path)), own, `Use ${worktree}.`, head(), `council post ${councilFolder("spec-producer")} --role spec-producer-${id} `);
      lacks(text, join(own, "spec.md"));
      assert.equal(text.includes("Look at a first."), id === "a");
    }
  });

  it("tells the secretary all it takes to start each member, and where the round is kept", () => {
    pipeline(0, { councils: COUNCILS, models: { "spec-producer-b": { model: "other", "subagent-model": "tiny" } } });
    const lines = apply(), folder = councilFolder("spec-producer"), text = assignmentOf(lines, "spec-producer-secretary");
    has(text, ...["thread", "draft", "map.md"].map((path) => join(folder, path)), SPEC, "1-spec/spec/");
    for (const [id, model] of [["a", "Model: the orchestrator's\n"], ["b", "Model: other\n- Subagent model: tiny\n"]]) {
      const { worktree, assignment } = wakeOf(lines, `spec-producer-${id}`);
      has(text, `### ${id}\n\n- Instance name: demo spec-producer ${id}\n- Profile: spec-producer\n- ${model}- Worktree: ${worktree}\n- Assignment: ${assignment}\n- Folder: ${join(folder, "members", id)}\n`);
      has(assignmentOf(lines, `spec-producer-${id}`), join(folder, "members", id, "spec.md"));
    }
    assert.deepEqual(wakeOf(lines, "spec-producer-secretary").resources, []);
  });

  it("tells the secretary how its tool starts and wakes a session, as the skill's file for the tool says it, and stops on a tool with none", () => {
    pipeline(0, { councils: COUNCILS });
    for (const tool of ["claude-code", "opencode"]) {
      const text = assignmentOf(plan("--apply", "--tool", tool), "spec-producer-secretary"), file = readFileSync(join(dirname(RP), "../tools", `${tool}.md`), "utf8");
      for (const name of ["Spawn", "Resume", "Find a role after a compaction", "Turn end"]) has(text, `#${file.slice(file.indexOf(`## ${name}\n`)).split(/\n(?=## )/)[0].trimEnd()}\n`);
      lacks(text, "## Health ticks", "## Models", "## Stop");
    }
    for (const [args, reason] of [[[], /--tool <tool> is required while a council of several members takes its turn: one of claude-code, opencode/], [["--tool", "another"], /--tool names no tool: another: one of/]]) {
      const out = run("next", abs(PIPELINE), "--apply", ...args);
      assert.equal(out.status, 1);
      assert.match(out.stderr, reason);
    }
  });

  it("gives the secretary the pipeline folder and the intent in the worktree it sits in, for a producer's council and for the review's", () => {
    writeFile("src/new.js", "export const n = 1;\n");
    commitAll("the change");
    for (const [upTo, role] of [[0, "spec-producer"], [3, "reviewer"]]) {
      pipeline(upTo, { councils: COUNCILS });
      const lines = apply(), { worktree } = wakeOf(lines, `${role}-secretary`), text = assignmentOf(lines, `${role}-secretary`);
      assert.equal(worktree, role === "reviewer" ? worktreeAt("demo-review") : realpathSync(root));
      has(text, `${join(worktree, PIPELINE)}\n`, join(worktree, PIPELINE, INTENT));
      assert.ok(existsSync(join(worktree, PIPELINE, INTENT)));
      if (role === "reviewer") return;
      hold(role, specDraft());
    }
  });

  it("gives the secretary the council's role in the texts it carries, and its own name to post with", () => {
    pipeline(0, { councils: COUNCILS, "commit-format": "End with `({role} {profile} {member})`." });
    has(assignmentOf(apply(), "spec-producer-secretary"), "End with `(spec-producer spec-producer )`.", "--role spec-producer-secretary ");
  });

  it("carries each member's and the secretary's own models, its own entry's before its profile's", () => {
    pipeline(0, { councils: COUNCILS, models: { "spec-producer": { model: "large", "subagent-model": "small" }, "spec-producer-b": { model: "other", "subagent-model": "tiny" }, secretary: { model: "scribe" } } });
    const lines = apply();
    assert.deepEqual(["a", "b"].map((id) => wakeOf(lines, `spec-producer-${id}`).model), ["large", "other"]);
    has(assignmentOf(lines, "spec-producer-a"), "small");
    has(assignmentOf(lines, "spec-producer-b"), "tiny");
    assert.equal(wakeOf(lines, "spec-producer-secretary").model, "scribe");
  });
});

describe("a guardrail named as what every object of the language has", () => {
  useRepo("origin");

  for (const name of ["constructor", "toString"])
    it(`is carried as any other: ${name}`, () => {
      const profiles = ["spec-producer"], guardrails = { [name]: { text: "Verify {member}.", profiles }, suite: { text: "Run it.", profiles, once: true } };
      pipeline(0, { councils: COUNCILS, guardrails });
      const lines = apply();
      for (const id of ["a", "b"]) has(assignmentOf(lines, `spec-producer-${id}`), `### ${name}\n\n- rule: Verify ${id}.\n`);
    });
});

describe("the assignments of a council in a repository whose path a shell reads", () => {
  useRepo("a member's repo");

  it("state commands that run as written, for a member and for the secretary", () => {
    pipeline(0, { councils: COUNCILS });
    const folder = councilFolder("spec-producer");
    // A command of a seat's assignment, run by a shell with `message` as its body.
    const runAs = (seat, verb, message = "", read = "0") => {
      const command = assignmentOf(lines, seat).split("\n").find((line) => line.includes(` council ${verb} `)).replace("<file | ->", "-").replace(" [--open]", "").replace("<n>", read);
      const out = spawnSync("sh", ["-c", command], { encoding: "utf8", input: message });
      assert.equal(out.status, 0, out.stderr);
    };
    const lines = apply();
    for (const seat of seated(lines)) { runAs(seat, "post", "Position.\n"); runAs(seat, "wait"); }
    draftIn(folder, specDraft());
    runAs("spec-producer-secretary", "post", "The draft.\n");
    for (const seat of seated(lines)) { runAs(seat, "read"); runAs(seat, "confirm", "", "5"); }
    assert.ok(apply().includes("land spec-producer"));
  });
});

describe("a guardrail that runs once, in a review", () => {
  useRepo("origin");

  it("is the first member's to run before its position, and the others' to read, and every member applies the others", () => {
    reviewing(once(["reviewer"]));
    const lines = apply(), folder = councilFolder("reviewer"), record = join(folder, "checks/1");
    assert.deepEqual(JSON.parse(readFileSync(join(record, "check.json"), "utf8")), { guardrail: "suite", text: `Run \`suite ${worktreeAt("demo-review-a")}\`.`, commit: git(root, "rev-parse", "demo-review").trim() });
    has(assignmentOf(lines, "reviewer-a"), `suite — ${record}`, "Write plainly.");
    has(assignmentOf(lines, "reviewer-b"), `suite — ${record}`, "Write plainly.");
    // The rule of the one that runs once is in the council's part alone, so nothing else tells a member to apply it.
    for (const id of ["a", "b"]) {
      const [own, shared] = assignmentOf(lines, `reviewer-${id}`).split("\n## Council\n");
      has(own, "### prose\n"); lacks(own, "### suite\n"); has(shared, "### suite\n"); lacks(shared, "### prose\n");
    }
  });

  it("is run by the first member listed, not the first by name", () => {
    reviewing({ ...once(["reviewer"]), councils: { reviewer: [member("b"), member("a")] } });
    const lines = apply(), record = join(councilFolder("reviewer"), "checks/1");
    assert.deepEqual(seated(lines), ["reviewer-b", "reviewer-a"]);
    assert.equal(JSON.parse(readFileSync(join(record, "check.json"), "utf8")).text, `Run \`suite ${worktreeAt("demo-review-b")}\`.`);
    has(assignmentOf(lines, "reviewer-b"), `suite — ${record}`);
    has(assignmentOf(lines, "reviewer-a"), `suite — ${record}`);
    assert.equal(council(lines, "reviewer-a", "post", "Position.\n").status, 0);
    assert.match(council(lines, "reviewer-b", "post", "Position.\n").stderr, /suite has no outcome/);
  });

  it("is given to the first member to run only while its record does not say passed, each with its rule", () => {
    reviewing({ guardrails: Object.fromEntries(["suite", "docs"].map((name) => [name, { text: `Run ${name}.`, profiles: ["reviewer"], once: true }])) });
    apply();
    const record = (n) => join(councilFolder("reviewer"), "checks", String(n));
    outcome(record(1), "passed");
    const some = assignmentOf(apply(), "reviewer-a");
    has(some, "Run docs.", `docs — ${record(2)}`, `suite — ${record(1)}`, "write its full output");
    lacks(some, "Run suite.");
    outcome(record(2), "passed");
    const none = assignmentOf(apply(), "reviewer-a");
    lacks(none, "Run docs.", "Run suite.", "### Guardrails you run", "write its full output");
  });

  for (const [says, again] of [["passed", false], ["failed", true], ["blocked", true]])
    it(`that ${says} is ${again ? "" : "not "}run again in a new round on the same files, and is once they change`, () => {
      reviewing(once(["reviewer"]));
      const record = join(councilFolder("reviewer"), "checks/1");
      apply();
      outcome(record, says);
      hold("reviewer", FINDING);
      // An answer that changes no file.
      apply();
      const reply = say("Finding 1: it stands.\n", "thread", "reply", abs(PIPELINE), "--role", "implementer", "--thread", abs(P(REVIEW_THREAD)), "--body", "-");
      assert.equal(reply.status, 0, reply.stderr);
      commitAll("an answer");
      landRole("implementer");
      const lines = apply(), second = again ? join(councilFolder("reviewer", 2), "checks/1") : record;
      assert.equal(existsSync(join(councilFolder("reviewer", 2), "checks/1")), again);
      has(assignmentOf(lines, "reviewer-a"), `suite — ${second}`);
      has(assignmentOf(lines, "reviewer-b"), `suite — ${second}`);
      if (again) outcome(second, "passed");
      hold("reviewer", { ...COMMIT, "messages/1.md": `reply ${REVIEW_THREAD.slice("threads/".length, -".md".length)}\nFinding 1 stands.\n` });
      apply();
      writeFile("src/new.js", "export const n = 2;\n");
      const changed = say("Changed.\n", "thread", "reply", abs(PIPELINE), "--role", "implementer", "--thread", abs(P(REVIEW_THREAD)), "--body", "-");
      assert.equal(changed.status, 0, changed.stderr);
      commitAll("a change");
      landRole("implementer");
      has(assignmentOf(apply(), "reviewer-b"), `suite — ${join(councilFolder("reviewer", 3), "checks/1")}`);
    });

  for (const says of ["failed", "blocked"])
    it(`that ${says} stays for the members to judge: each may confirm the draft, and an approval lands`, () => {
      reviewing(once(["reviewer"]));
      apply();
      outcome(join(councilFolder("reviewer"), "checks/1"), says);
      hold("reviewer", { ...COMMIT, "messages/1.md": `open implementation\nThe suite: ${says}.\n`, "messages/2.md": "close new approved\n" });
      assert.deepEqual(frontier(), ["complete"]);
    });

  it("holds back the first member's position until it has an outcome, and so the approval", () => {
    reviewing(once(["reviewer"]));
    const lines = apply(), out = council(lines, "reviewer-a", "post", "I would merge it.\n");
    assert.equal(out.status, 1);
    assert.match(out.stderr, /suite has no outcome/);
    assert.equal(council(lines, "reviewer-b", "post", "I would merge it.\n").status, 0);
  });

  it("is run by the one member as any other, with no record", () => {
    reviewing({ ...once(["reviewer"]), councils: { reviewer: [member("a")] } });
    const text = assignmentOf(apply(), "reviewer");
    has(text, `Run \`suite ${worktreeAt("demo-review")}\`.`);
    lacks(text, "council post", ".council");
  });
});

describe("a guardrail that runs once, in a producer council", () => {
  useRepo("origin");
  const folder = (n = 1) => councilFolder("spec-producer", n), RUNNER = "spec-producer-a", OTHER = "spec-producer-b", SECRETARY = "spec-producer-secretary";
  const textOf = (record) => JSON.parse(readFileSync(join(record, "check.json"), "utf8")).text;
  // The round up to its first draft, posted.
  function drafted(draft = specDraft()) {
    pipeline(0, { councils: COUNCILS, ...once(["spec-producer"]) });
    const lines = toMerge();
    assert.equal(postDraft(lines, SECRETARY, draft).status, 0);
    return lines;
  }

  it("is named to every member with the round, comes with a draft that can be confirmed, and keeps the first member from confirming it until the record says passed", () => {
    const lines = drafted(), record = join(folder(), "checks/1");
    for (const seat of [RUNNER, OTHER]) has(assignmentOf(lines, seat).split("\n## Council\n")[1], "### suite\n");
    assert.deepEqual(JSON.parse(readFileSync(join(record, "check.json"), "utf8")), { guardrail: "suite", text: `Run \`suite ${worktreeAt("demo-spec-a")}\`.`, commit: head(), files: digestOf(join(copyOf(folder()), "files")) });
    for (const seat of [RUNNER, OTHER]) has(council(lines, seat, "read").stdout, `suite — ${record}`);
    for (const says of [null, "blocked", "failed"]) {
      if (says) outcome(record, says);
      const refused = council(lines, RUNNER, "confirm");
      assert.equal(refused.status, 1, says);
      assert.match(refused.stderr, /suite/);
    }
    assert.equal(council(lines, OTHER, "confirm").status, 0);
    assert.match(run("land", abs(PIPELINE), "--role", "spec-producer").stderr, /no draft of spec-producer is confirmed/);
    outcome(record, "passed");
    assert.equal(council(lines, RUNNER, "confirm").status, 0);
    assert.ok(apply().includes("land spec-producer"));
    assert.equal(landRole("spec-producer"), "hook phase-completed 1\n");
  });

  it("that failed on the same files, in a round that ended without landing, is run again", () => {
    drafted();
    outcome(join(folder(), "checks/1"), "failed");
    const held = JSON.parse(readFileSync(turnRecord(), "utf8"));
    writeFileSync(turnRecord(), JSON.stringify({ ...held, round: null }));
    const lines = toMerge(), second = join(folder(2), "checks/1");
    assert.equal(postDraft(lines, SECRETARY, specDraft()).status, 0);
    has(council(lines, RUNNER, "read").stdout, `suite — ${second}`);
    assert.match(council(lines, RUNNER, "confirm").stderr, /suite has no outcome/);
  });

  // The text and variables when the round opens, those the project has afterwards, what the round holds the check to, and
  // whether that still holds a placeholder, whose facts the assignment then lists.
  const texts = {
    "another text": ["Run `suite {worktree}`.", null, "Run `another`.", null, (own) => `Run \`suite ${own}\`.`, false],
    "a variable declared since": ["Run {variant} in {worktree}.", null, "Run {variant} in {worktree}.", { variant: "suite-new" }, (own) => `Run {variant} in ${own}.`, true],
    "another value of its variable": ["Run {variant}.", { variant: "suite-old" }, "Run {variant}.", { variant: "suite-new" }, () => "Run suite-old.", false],
  };
  for (const [what, [text, then, later, now, kept, holds]] of Object.entries(texts))
    it(`keeps for the whole round the text it opened with, whatever the project says since: ${what}; and a new round takes the new one`, () => {
      const project = (words, variables) => ({ councils: COUNCILS, ...once(["spec-producer"], words), ...(variables ? { variables } : {}) }), held = kept(worktreeAt("demo-spec-a"));
      pipeline(0, project(text, then));
      apply();
      configure(project(later, now));
      commitAll("the project changed");
      const lines = positions(apply());
      for (const seat of [RUNNER, OTHER]) { has(assignmentOf(lines, seat), `- rule: ${held}\n`); assert.equal(assignmentOf(lines, seat).includes("- `{member}`: "), holds); }
      for (const n of [1, 2]) {
        assert.equal(postDraft(lines, SECRETARY, specDraft(`${n}.`)).status, 0);
        assert.equal(textOf(join(folder(), "checks", String(n))), held);
        if (n === 1) review(lines, () => "An objection.\n");
      }
      writeFileSync(turnRecord(), JSON.stringify({ ...JSON.parse(readFileSync(turnRecord(), "utf8")), round: null }));
      lacks(assignmentOf(apply(), RUNNER), `- rule: ${held}\n`);
    });

  // The guardrails once the round is open, and those each member then applies beside the round's own, `suite`.
  const suite = { text: "Run `suite {worktree}`.", profiles: ["spec-producer"], once: true }, prose = { text: "Write plainly.", profiles: ["spec-producer"] };
  for (const [what, guardrails, applied] of [
    ["no longer runs once", { suite: { ...suite, once: undefined, text: "Another." }, prose }, ["prose"]], ["is gone", { prose }, ["prose"]], ["binds another profile", { suite: { ...suite, profiles: ["reviewer"] }, prose }, ["prose"]],
    ["has another name", { tests: suite, prose }, ["tests", "prose"]], ["is joined by another", { suite, prose: { ...prose, once: true } }, ["prose"]],
  ])
    it(`stays the round's, under one instruction, when the project's ${what}`, () => {
      pipeline(0, { councils: COUNCILS, ...once(["spec-producer"]) });
      apply();
      configure({ councils: COUNCILS, guardrails: JSON.parse(JSON.stringify(guardrails)) });
      commitAll("the project changed");
      const lines = apply();
      for (const seat of [RUNNER, OTHER]) {
        const named = assignmentOf(lines, seat).split("\n## Council\n").map((part) => [...part.matchAll(/^### (suite|prose|tests)$/gm)].map(([, name]) => name));
        assert.deepEqual(named, [applied, ["suite"]]);
        has(assignmentOf(lines, seat), "- rule: Run `suite ");
      }
    });

  it("is given to every member with the text the first runs", () => {
    pipeline(0, { councils: COUNCILS, ...once(["spec-producer"]) });
    const lines = apply();
    for (const seat of [RUNNER, OTHER]) has(assignmentOf(lines, seat), `Run \`suite ${worktreeAt("demo-spec-a")}\`.`);
  });

  it("that passed is not given to the first member to run on another draft of the same files", () => {
    const lines = drafted(), record = join(folder(), "checks/1");
    has(council(lines, RUNNER, "read").stdout, `Guardrails you run on this draft for the whole council, before you confirm it:\nsuite — ${record}\n`);
    outcome(record, "passed");
    review(lines, () => "Another commit message.\n");
    assert.equal(postDraft(lines, SECRETARY, { ...specDraft(), "commit.md": "Another\n" }).status, 0);
    const given = council(lines, RUNNER, "wait").stdout;
    has(given, `Guardrails that already passed on the same files, which you do not run again, and the record of each:\nsuite — ${record}\n`);
    lacks(given, "Guardrails you run");
  });

  it("has nothing to run on a draft that holds no file, which can be confirmed", () => {
    pipeline(1, { councils: COUNCILS, ...once(["spec-producer"]) });
    thread(TO_SPEC);
    commitAll("a finding");
    hold("spec-producer", { ...COMMIT, "messages/1.md": "reply 1-design-doc-producer-spec-producer-spec\nIt stands.\n" });
    assert.deepEqual(frontier(), ["produce design-doc"]);
  });
});
