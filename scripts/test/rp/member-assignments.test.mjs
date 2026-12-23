import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

import {
  INTENT, P, PIPELINE, SPEC, TO_OWNER, TO_SPEC,
  abs, apply, commitAll, configure, conventions, frontier, git, landRole, later, pipeline, root, run, thread, turnRecord, useRepo, wakeOf, worktreeAt, write, writeFile,
} from "./fixture.mjs";
import { answer, assignmentOf, councilFolder, draftIn, hold, member, postDraft, put, say, woken } from "./seats.mjs";
import { digestOf } from "../../../skills/radical-pipelines/scripts/council.mjs";

const TWO = [member("a", { brief: "Look at {member} first." }), member("b")], COUNCILS = { "spec-producer": TWO, "design-doc-producer": TWO, reviewer: TWO };
const COMMIT = { "commit.md": "The council's result\n" };
const specDraft = (text = "One.", more = {}) => ({ ...COMMIT, [`files/${SPEC}`]: `# Spec\n\n${text}\n`, ...more });
const FINDING = { ...COMMIT, "messages/1.md": "open implementation\nFinding 1.\n" };
const REVIEW_THREAD = "threads/1-reviewer-implementer-implementation.md";
const once = (profiles, text = "Run `suite {worktree}`.") => ({ guardrails: { suite: { text, profiles, once: true }, prose: { text: "Write plainly.", profiles } } });
const reviewing = (config = {}) => { writeFile("src/new.js", "export const n = 1;\n"); commitAll("the change"); pipeline(3, { councils: COUNCILS, ...config }); };
const head = () => git(root, "rev-parse", "HEAD").trim();
const steps = (folder) => JSON.parse(readFileSync(join(folder, "round.json"), "utf8")).steps;
const checksOf = (folder) => steps(folder).at(-1).checks ?? [];
// The runner's record: its first line and the commands.
const outcome = (record, says) => put(join(record, "outcome.md"), `${says}\n\nsuite\n`);
const has = (text, ...parts) => { for (const part of parts) assert.ok(text.includes(part), `the assignment lacks ${part}`); };
const lacks = (text, ...parts) => { for (const part of parts) assert.ok(!text.includes(part), `the assignment holds ${part}`); };
const stepOf = (text) => text.slice(text.indexOf("### This step"), text.indexOf("### Your council"));
// Every seat a plan wakes answers, a member with `message(seat)` and the secretary with `draft`, and its turn lands.
function take(lines, message, draft) {
  for (const seat of woken(lines)) {
    const out = seat.endsWith("-secretary") ? postDraft(lines, seat, draft) : answer(lines, seat, message(seat));
    assert.equal(out.status, 0, out.stderr);
    landRole(seat);
  }
}
const position = () => "Position.\n", agree = () => null;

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
      has(text, ...[INTENT, "0-intent/constraint-1.md", answered, awaiting, SPEC].map((path) => join(worktree, PIPELINE, path)), join(own, "spec.md"), `Use ${worktree}.`, head(), join(councilFolder("spec-producer"), "thread.md"));
      assert.equal(text.includes("Look at a first."), id === "a");
    }
  });

  it("names each draft as the secretary's post froze it, and the secretary's names every member's folder and where it writes", () => {
    pipeline(0, { councils: COUNCILS });
    const folder = councilFolder("spec-producer");
    take(apply(), position);
    const merge = apply(), text = assignmentOf(merge, "spec-producer-secretary");
    has(text, ...["members/a", "members/b", "thread.md", "draft", "map.md"].map((path) => join(folder, path)), SPEC, "1-spec/spec/");
    assert.deepEqual(wakeOf(merge, "spec-producer-secretary").resources, []);
    take(merge, null, specDraft());
    has(assignmentOf(apply(), "spec-producer-b"), join(folder, "drafts/1"));
  });

  it("gives the secretary the pipeline folder and the intent in the worktree it sits in, for a producer's council and for the review's", () => {
    writeFile("src/new.js", "export const n = 1;\n");
    commitAll("the change");
    for (const [upTo, role] of [[0, "spec-producer"], [3, "reviewer"]]) {
      pipeline(upTo, { councils: COUNCILS });
      take(apply(), position);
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
    take(apply(), position);
    const lines = apply(), text = assignmentOf(lines, "spec-producer-secretary");
    has(text, "End with `(spec-producer spec-producer )`.", "--role spec-producer-secretary --step 2");
  });

  it("carries each member's and the secretary's own models, its own entry's before its profile's", () => {
    pipeline(0, { councils: COUNCILS, models: { "spec-producer": { model: "large", "subagent-model": "small" }, "spec-producer-b": { model: "other", "subagent-model": "tiny" }, secretary: { model: "scribe" } } });
    const lines = apply();
    assert.deepEqual(["a", "b"].map((id) => wakeOf(lines, `spec-producer-${id}`).model), ["large", "other"]);
    has(assignmentOf(lines, "spec-producer-a"), "small");
    has(assignmentOf(lines, "spec-producer-b"), "tiny");
    take(lines, position);
    assert.equal(wakeOf(apply(), "spec-producer-secretary").model, "scribe");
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
    // The command of a seat's assignment, `post` or `confirm`, run by a shell with `message` as its body.
    const answerAs = (lines, seat, verb, message) => {
      const command = assignmentOf(lines, seat).split("\n").find((line) => line.includes(` council ${verb} `)).replace("<file | ->", "-").replace(" [--open]", "");
      const out = spawnSync("sh", ["-c", command], { encoding: "utf8", input: message });
      assert.equal(out.status, 0, out.stderr);
    };
    let lines = apply();
    for (const seat of woken(lines)) answerAs(lines, seat, "post", "Position.\n");
    lines = apply();
    draftIn(folder, specDraft());
    answerAs(lines, "spec-producer-secretary", "post", "The draft.\n");
    lines = apply();
    for (const seat of woken(lines)) answerAs(lines, seat, "confirm", "");
    assert.ok(apply().includes("land spec-producer"));
  });
});

describe("a guardrail that runs once, in a review", () => {
  useRepo("origin");

  it("is the first member's to run before its position, and the others' to read, and every member applies the others", () => {
    reviewing(once(["reviewer"]));
    const lines = apply(), folder = councilFolder("reviewer"), record = join(folder, "checks/1");
    assert.deepEqual(checksOf(folder), [record]);
    assert.deepEqual(JSON.parse(readFileSync(join(record, "check.json"), "utf8")), { guardrail: "suite", text: `Run \`suite ${worktreeAt("demo-review-a")}\`.`, commit: git(root, "rev-parse", "demo-review").trim() });
    has(assignmentOf(lines, "reviewer-a"), `suite — ${record}`, "Write plainly.");
    has(assignmentOf(lines, "reviewer-b"), `suite — ${record}`, "Write plainly.");
    // The step names every guardrail its members apply, marked or not.
    for (const id of ["a", "b"]) assert.match(stepOf(assignmentOf(lines, `reviewer-${id}`)), /: prose$/m);
  });

  it("is run by the first member listed, not the first by name", () => {
    reviewing({ ...once(["reviewer"]), councils: { reviewer: [member("b"), member("a")] } });
    const lines = apply(), record = join(councilFolder("reviewer"), "checks/1");
    assert.deepEqual(woken(lines), ["reviewer-b", "reviewer-a"]);
    assert.equal(JSON.parse(readFileSync(join(record, "check.json"), "utf8")).text, `Run \`suite ${worktreeAt("demo-review-b")}\`.`);
    has(assignmentOf(lines, "reviewer-b"), `suite — ${record}`);
    has(assignmentOf(lines, "reviewer-a"), `suite — ${record}`);
    assert.equal(answer(lines, "reviewer-a", "Position.\n").status, 0);
    assert.match(answer(lines, "reviewer-b", "Position.\n").stderr, /suite has no outcome/);
  });

  for (const [says, again] of [["passed", false], ["failed", true], ["blocked", true]])
    it(`that ${says} is ${again ? "" : "not "}run again in a new round on the same files, and is once they change`, () => {
      reviewing(once(["reviewer"]));
      const record = join(councilFolder("reviewer"), "checks/1");
      let lines = apply();
      outcome(record, says);
      take(lines, position);
      hold("reviewer", FINDING);
      // An answer that changes no file.
      apply();
      const reply = say("Finding 1: it stands.\n", "thread", "reply", abs(PIPELINE), "--role", "implementer", "--thread", abs(P(REVIEW_THREAD)), "--body", "-");
      assert.equal(reply.status, 0, reply.stderr);
      commitAll("an answer");
      landRole("implementer");
      lines = apply();
      const second = again ? join(councilFolder("reviewer", 2), "checks/1") : record;
      assert.deepEqual(checksOf(councilFolder("reviewer", 2)), [second]);
      assert.equal(existsSync(join(councilFolder("reviewer", 2), "checks")), again);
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
      apply();
      assert.deepEqual(checksOf(councilFolder("reviewer", 3)), [join(councilFolder("reviewer", 3), "checks/1")]);
    });

  for (const says of ["failed", "blocked"])
    it(`that ${says} stays for the members to judge: each may confirm the draft, and an approval lands`, () => {
      reviewing(once(["reviewer"]));
      const lines = apply();
      outcome(join(councilFolder("reviewer"), "checks/1"), says);
      take(lines, position);
      hold("reviewer", { ...COMMIT, "messages/1.md": `open implementation\nThe suite: ${says}.\n`, "messages/2.md": "close new approved\n" });
      assert.deepEqual(frontier(), ["complete"]);
    });

  it("holds back the first member's position until it has an outcome, and so the approval", () => {
    reviewing(once(["reviewer"]));
    const lines = apply(), out = answer(lines, "reviewer-a", "I would merge it.\n");
    assert.equal(out.status, 1);
    assert.match(out.stderr, /suite has no outcome/);
    assert.equal(answer(lines, "reviewer-b", "I would merge it.\n").status, 0);
    landRole("reviewer-b");
    assert.deepEqual(woken(apply()), ["reviewer-a"]);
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
  const folder = () => councilFolder("spec-producer");
  // The round up to the first Respond step on its first draft, whose plan it returns.
  function toRespond(draft = specDraft()) {
    pipeline(0, { councils: COUNCILS, ...once(["spec-producer"]) });
    const first = apply();
    assert.deepEqual([checksOf(folder()), existsSync(join(folder(), "checks"))], [[], false]);
    for (const id of ["a", "b"]) {
      lacks(assignmentOf(first, `spec-producer-${id}`), "suite — ");
      for (const name of ["prose", "suite"]) assert.match(stepOf(assignmentOf(first, `spec-producer-${id}`)), new RegExp(`: ${name}$`, "m"));
    }
    take(first, position);
    take(apply(), null, draft);
    return apply();
  }

  it("waits for a draft that can be confirmed, is then the first member's, and keeps it from confirming the draft until the record says passed", () => {
    const lines = toRespond(), record = join(folder(), "checks/1");
    assert.deepEqual(JSON.parse(readFileSync(join(record, "check.json"), "utf8")), { guardrail: "suite", text: `Run \`suite ${worktreeAt("demo-spec-a")}\`.`, commit: head(), files: digestOf(join(folder(), "drafts/1/files")) });
    has(assignmentOf(lines, "spec-producer-a"), `suite — ${record}`);
    has(assignmentOf(lines, "spec-producer-b"), `suite — ${record}`);
    for (const says of [null, "blocked", "failed"]) {
      if (says) outcome(record, says);
      const refused = answer(lines, "spec-producer-a", null);
      assert.equal(refused.status, 1, says);
      assert.match(refused.stderr, /suite/);
    }
    assert.equal(answer(lines, "spec-producer-b", null).status, 0);
    landRole("spec-producer-b");
    assert.equal(run("land", abs(PIPELINE), "--role", "spec-producer").status, 1);
    outcome(record, "passed");
    assert.equal(answer(lines, "spec-producer-a", null).status, 0);
    landRole("spec-producer-a");
    assert.ok(apply().includes("land spec-producer"));
    assert.equal(landRole("spec-producer"), "hook phase-completed 1\n");
  });

  it("that failed moves the draft to a revision without another run and without publication, and the new draft runs it again", () => {
    let lines = toRespond();
    const record = join(folder(), "checks/1");
    outcome(record, "failed");
    take(lines, (seat) => seat === "spec-producer-a" ? "The suite fails: run.log.\n" : null);
    lines = apply();
    // The step after the one that gave the check: the runner gets none, and asks for the next draft.
    assert.deepEqual([woken(lines), checksOf(folder())], [["spec-producer-a", "spec-producer-b"], []]);
    lacks(assignmentOf(lines, "spec-producer-a"), "suite — ");
    take(lines, agree);
    lines = apply();
    assert.deepEqual([woken(lines), existsSync(join(folder(), "checks/2"))], [["spec-producer-secretary"], false]);
    assert.equal(existsSync(abs(P(SPEC))), false);
    take(lines, null, specDraft("Two."));
    apply();
    assert.deepEqual(checksOf(folder()), [join(folder(), "checks/2")]);
  });

  it("that failed on the same files, in a round that ended without landing, is run again, and confirms the draft once it passes", () => {
    toRespond();
    const record = join(folder(), "checks/1");
    outcome(record, "failed");
    const held = JSON.parse(readFileSync(turnRecord(), "utf8"));
    writeFileSync(turnRecord(), JSON.stringify({ ...held, round: null }));
    take(apply(), position);
    take(apply(), null, specDraft());
    // The second round's first draft holds the first's files, on the same commit.
    const again = apply(), second = join(councilFolder("spec-producer", 2), "checks/1");
    assert.deepEqual(checksOf(councilFolder("spec-producer", 2)), [second]);
    has(assignmentOf(again, "spec-producer-a"), `suite — ${second}`);
    assert.match(answer(again, "spec-producer-a", null).stderr, /suite has no outcome/);
    outcome(second, "passed");
    take(again, agree);
    assert.ok(apply().includes("land spec-producer"));
  });

  it("that its first member answered for keeps its record and its text when the guardrail's text changes, through every later draft, and a new round runs the new text", () => {
    const own = { "spec-producer-a": worktreeAt("demo-spec-a"), "spec-producer-b": worktreeAt("demo-spec-b") }, FIRST = `Run \`suite ${own["spec-producer-a"]}\`.`, SECOND = "Run `another`.";
    // Every member is given one text for the check, and the record that answers for it.
    const given = (lines, text, record) => { for (const seat of woken(lines)) { has(assignmentOf(lines, seat), text, `suite — ${record}`); lacks(assignmentOf(lines, seat), text === FIRST ? SECOND : "Run `suite "); } };
    let lines = toRespond();
    const record = join(folder(), "checks/1"), textOf = (path) => JSON.parse(readFileSync(join(path, "check.json"), "utf8")).text;
    outcome(record, "passed");
    assert.equal(answer(lines, "spec-producer-a", null).status, 0);
    landRole("spec-producer-a");
    configure({ councils: COUNCILS, ...once(["spec-producer"], SECOND) });
    commitAll("another text");
    lines = apply();
    assert.deepEqual([woken(lines), checksOf(folder())], [["spec-producer-b"], [record]]);
    given(lines, FIRST, record);
    take(lines, () => "An objection.\n");
    take(apply(), agree);
    take(apply(), null, specDraft("Two."));
    lines = apply();
    const second = join(folder(), "checks/2");
    assert.deepEqual([checksOf(folder()), textOf(second)], [[second], FIRST]);
    given(lines, FIRST, second);
    outcome(second, "passed");
    take(lines, agree);
    assert.ok(apply().includes("land spec-producer"));
    landRole("spec-producer");
    write("0-intent/constraint-1.md", later("spec", "New.\n"));
    commitAll("a constraint");
    take(apply(), position);
    take(apply(), null, specDraft("Three."));
    lines = apply();
    const anew = join(councilFolder("spec-producer", 2), "checks/1");
    assert.equal(textOf(anew), SECOND);
    given(lines, SECOND, anew);
  });

  it("is given, once its text has changed since its record, as the record holds it: no placeholder in it is expanded again, and one it still holds lists the pipeline facts", () => {
    // Declares variables, or drops them, as the project's conventions do between two runs.
    const project = (text, variables) => ({ councils: COUNCILS, ...once(["spec-producer"], text), ...(variables ? { variables } : {}) });
    const FACTS = `- \`{member}\`: `, own = worktreeAt("demo-spec-a"), textOf = (path) => JSON.parse(readFileSync(join(path, "check.json"), "utf8")).text;
    // Each case: the text and variables when the first member answers for the check, those the project has afterwards, what
    // the record says, and whether it still holds a placeholder.
    const cases = [["Run {variant} in {worktree}.", null, { variant: "suite-new" }, `Run {variant} in ${own}.`, true], ["Run {variant}.", { variant: "suite-old" }, { variant: "suite-new" }, "Run suite-old.", false]];
    for (const [i, [text, then, now, kept, holds]] of cases.entries()) {
      if (i) { landRole("spec-producer"); write("0-intent/constraint-1.md", later("spec", "New.\n")); configure(project(text, then)); commitAll("a constraint"); } else pipeline(0, project(text, then));
      const council = councilFolder("spec-producer", i + 1), given = (lines) => {
        for (const seat of woken(lines)) { has(assignmentOf(lines, seat), `- rule: ${kept}\n`); lacks(assignmentOf(lines, seat), "suite-new"); assert.equal(assignmentOf(lines, seat).includes(FACTS), holds, seat); }
      };
      take(apply(), position);
      take(apply(), null, specDraft(`${i}.`));
      let lines = apply();
      assert.equal(textOf(join(council, "checks/1")), kept);
      assert.equal(answer(lines, "spec-producer-a", "An objection.\n").status, 0);
      landRole("spec-producer-a");
      configure(project(text, now));
      commitAll("other variables");
      // The other member in the same step, then the first on the next draft, whose record holds the same text.
      lines = apply();
      assert.deepEqual(woken(lines), ["spec-producer-b"]);
      given(lines);
      take(lines, agree);
      take(apply(), agree);
      take(apply(), null, specDraft(`${i}, again.`));
      lines = apply();
      assert.equal(textOf(join(council, "checks/2")), kept);
      given(lines);
      outcome(join(council, "checks/2"), "passed");
      take(lines, agree);
      assert.ok(apply().includes("land spec-producer"));
    }
  });

  it("names each member's own seat where its text does, while the text is the one its record holds", () => {
    const lines = toRespond();
    outcome(join(folder(), "checks/1"), "passed");
    assert.equal(answer(lines, "spec-producer-a", null).status, 0);
    landRole("spec-producer-a");
    has(assignmentOf(apply(), "spec-producer-b"), `Run \`suite ${worktreeAt("demo-spec-b")}\`.`);
  });

  it("has nothing to run on a draft that holds no file, which can be confirmed", () => {
    pipeline(1, { councils: COUNCILS, ...once(["spec-producer"]) });
    thread(TO_SPEC);
    commitAll("a finding");
    hold("spec-producer", { ...COMMIT, "messages/1.md": "reply 1-design-doc-producer-spec-producer-spec\nIt stands.\n" });
    assert.deepEqual(frontier(), ["produce design-doc"]);
  });

  it("that passed confirms nothing by itself: a member's objection keeps the draft from landing", () => {
    let lines = toRespond();
    outcome(join(folder(), "checks/1"), "passed");
    take(lines, (seat) => seat === "spec-producer-b" ? "An objection.\n" : null);
    lines = apply();
    assert.ok(!lines.some((line) => line.startsWith("land ")));
    const out = run("land", abs(PIPELINE), "--role", "spec-producer");
    assert.equal(out.status, 1);
    assert.match(out.stderr, /no draft of spec-producer is confirmed/);
  });
});
