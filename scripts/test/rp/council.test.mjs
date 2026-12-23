import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import {
  COUNCIL_COMMANDS, RpError, applyStep, continueRound, digestOf, earlierRounds, endTurn, firstStep, newDraft, newRoundFolder, nextStep, openRound, pathsOf, readRound,
} from "../../../skills/radical-pipelines/scripts/council.mjs";

const SCRIPT = new URL("../../../skills/radical-pipelines/scripts/council.mjs", import.meta.url).href;
const SPEC = "spec-producer", REVIEW = "reviewer";
const C1 = "1".repeat(40), C2 = "2".repeat(40);
const DRAFTING = ["Merge", "Revise", "Settle"];

let rounds;
beforeEach(() => { rounds = join(mkdtempSync(join(tmpdir(), "rp-council-")), "council"); });
afterEach(() => rmSync(dirname(rounds), { recursive: true, force: true }));

function put(path, contents) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, contents);
}
// Every file under a folder, by its path in it.
function snapshot(folder) {
  const files = {};
  for (const name of readdirSync(folder, { recursive: true }).sort()) if (lstatSync(join(folder, name)).isFile()) files[name] = readFileSync(join(folder, name), "utf8");
  return files;
}

// A round built directly in its council folder. `steps` are `[kind, answers, fields]`: `answers` by member id, or the
// secretary's alone, each a message, `open`, or null, a member's without a message; a seat without one has not answered.
// `fields` are over the step's own in round.json. Each draft the secretary posted holds one file, or `fields.files`.
function round(steps, { role = SPEC, members = ["a", "b"], n = 1, commit = C1 } = {}) {
  const folder = join(rounds, String(n)), recorded = [];
  // What a member answers step `i` with when it has no message.
  const agrees = (i) => DRAFTING.includes(steps[i - 1]?.[0]) && steps[i - 1][1] !== "open" ? "confirm" : "redraft";
  let drafts = 0;
  for (const [i, [kind, answers = {}, { files = { "1-spec/spec.md": "# Spec\n" }, ...fields } = {}]] of steps.entries()) {
    const drafting = DRAFTING.includes(kind), given = drafting ? (Object.keys(answers).length ? { secretary: answers } : {}) : answers;
    let posted = "";
    if (drafting && Object.keys(given).length) {
      const draft = join(folder, "drafts", String(++drafts));
      put(join(draft, "commit.md"), "Write the spec\n");
      for (const [path, contents] of Object.entries(files)) put(join(draft, "files", path), contents);
      posted = ` ${digestOf(draft)}`;
    }
    for (const [id, answer] of Object.entries(given)) put(join(folder, "answers", String(i + 1), `${role}-${id}`), answer === null ? `${agrees(i)}\n` : answer === "open" ? `open${posted}\nWith OPEN-1.\n` : `post${posted}\n${answer}\n`);
    recorded.push({ kind, seats: (drafting ? ["secretary"] : members).map((id) => `${role}-${id}`), woken: [], unanswered: {}, checks: [], ...fields });
  }
  put(join(folder, "round.json"), JSON.stringify({ role, pipeline: "/repo/.pipelines/demo", commit, members, frontier: { action: "produce", target: "spec" }, steps: recorded }));
  return folder;
}
const POSITIONS = ["Position", { a: "Position of a.", b: "Position of b." }], MERGED = ["Merge", "Draft."];
const AGREED = { a: null, b: null }, OBJECTION = { a: "An objection.", b: null };
const times = (n, step) => Array.from({ length: n }, () => step);
// The steps up to a draft posted as the round's `n`th, each earlier one objected to and revised.
const upToDraft = (n, posted = "Draft.") => [POSITIONS, ...times(n - 1).flatMap((_, i) => [[i ? "Revise" : "Merge", "Draft."], ["Respond", OBJECTION], ["Respond", AGREED]]), [n > 1 ? "Revise" : "Merge", posted]];
const next = (folder, members = ["a", "b"]) => nextStep(folder, members);
const seats = (...ids) => ids.map((id) => `${SPEC}-${id}`);
const wake = (folder, step, kind, ids, draft) => ({ action: "wake", step, kind, seats: seats(...ids), draft: draft ? join(folder, "drafts", String(draft)) : null });

// Runs a council command in this process: the line it prints, or the RpError that refused it. Only that line is taken from
// the standard output, which the test runner reports on too.
async function command(name, folder, seat, step, { message = "A message.", publishable = () => {}, ...args } = {}) {
  const file = join(dirname(rounds), "message.md"), write = process.stdout.write;
  writeFileSync(file, message);
  let stdout = "";
  process.stdout.write = (text, ...rest) => /^step \d+ answered/.test(text) ? Boolean(stdout += text) : write.call(process.stdout, text, ...rest);
  try { await COUNCIL_COMMANDS[name].run({ _: [folder], role: seat, step: String(step), body: name === "council post" ? file : null, open: false, ...args }, publishable); }
  catch (error) { if (!(error instanceof RpError)) throw error; return { refused: error.message }; }
  finally { process.stdout.write = write; }
  return { stdout };
}
const post = (...args) => command("council post", ...args);
const confirm = (...args) => command("council confirm", ...args);
const redraft = (...args) => command("council redraft", ...args);
// Asserts that a command is refused with `reason` and changes no file of the folder.
async function refused(folder, reason, run) {
  const before = snapshot(folder), { refused: message } = await run();
  assert.match(message ?? "accepted", reason);
  assert.deepEqual(snapshot(folder), before);
}

// Runs a council command in a process of its own, the check for publication taking `publishing` milliseconds and printing
// `checking` first: its exit status and output, once it ends, killed as it checks when `kill` is set.
const DRIVER = `import { COUNCIL_COMMANDS } from ${JSON.stringify(SCRIPT)};
  const [publishing, name, folder, role, step, body] = process.argv.slice(1);
  const publishable = () => { process.stdout.write("checking\\n"); return new Promise((done) => setTimeout(done, Number(publishing))); };
  COUNCIL_COMMANDS[name].run({ _: [folder], role, step, body, open: false }, publishable).catch((error) => { console.error(error.message); process.exitCode = 1; });`;
const inProcess = (args, { publishing = 50, kill = false } = {}) => new Promise((done) => {
  const child = spawn(process.execPath, ["--input-type=module", "-e", DRIVER, "--", String(publishing), ...args]);
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => { output += chunk; if (kill && output.includes("checking")) child.kill("SIGKILL"); });
  child.on("close", (status) => done({ status, output }));
});
// Messages for commands run in processes, each a file.
const messages = (count) => Array.from({ length: count }, (_, i) => { const path = join(dirname(rounds), `${i}.md`); writeFileSync(path, `Message ${i}.\n`); return path; });

describe("what comes next in a round", () => {
  // Each case: the steps so far, and the next plan, from the round's folder.
  const land = (n) => (folder) => ({ action: "land", draft: join(folder, "drafts", String(n)) });
  const drafts8 = () => ({ action: "stalled", reason: "eight drafts without agreement" });
  const to = (...args) => (folder) => wake(folder, ...args);
  const cases = {
    "a round with no step opens with every member's position": [[], to(1, "Position", ["a", "b"])],
    "a step nobody answered wakes all of it": [[["Position"]], to(1, "Position", ["a", "b"])],
    "a step some answered wakes the others": [[["Position", { a: "Position of a." }]], to(1, "Position", ["b"])],
    "the positions are merged": [[POSITIONS], to(2, "Merge", ["secretary"])],
    "a merge without its post wakes the secretary": [[POSITIONS, ["Merge"]], to(2, "Merge", ["secretary"])],
    "a draft is answered by every member": [[POSITIONS, MERGED], to(3, "Respond", ["a", "b"], 1)],
    "a response some gave wakes the others, whatever was answered": [[POSITIONS, MERGED, ["Respond", { b: null }]], to(3, "Respond", ["a"], 1)],
    "a draft every member confirms is published": [[POSITIONS, MERGED, ["Respond", AGREED]], land(1)],
    "a message about a draft keeps it from being confirmed in the same step": [[POSITIONS, MERGED, ["Respond", OBJECTION]], to(4, "Respond", ["a", "b"], 1)],
    "every member asking for the next draft after a message revises it": [[POSITIONS, MERGED, ["Respond", OBJECTION], ["Respond", AGREED]], to(5, "Revise", ["secretary"], 1)],
    "a revision without its post keeps the draft it revises": [[POSITIONS, MERGED, ["Respond", OBJECTION], ["Respond", AGREED], ["Revise"]], to(5, "Revise", ["secretary"], 1)],
    "a revised draft is answered again": [upToDraft(2), to(6, "Respond", ["a", "b"], 2)],
    "a revised draft is confirmed as the first": [[...upToDraft(2), ["Respond", AGREED]], land(2)],
    "a draft with open blocks nobody posts about is settled": [[POSITIONS, ["Merge", "open"], ["Respond", AGREED]], to(4, "Settle", ["secretary"], 1)],
    "a draft with open blocks is talked about as any other": [[POSITIONS, ["Merge", "open"], ["Respond", OBJECTION]], to(4, "Respond", ["a", "b"], 1)],
    "a draft with open blocks is revised after messages as any other": [[POSITIONS, ["Merge", "open"], ["Respond", OBJECTION], ["Respond", AGREED]], to(5, "Revise", ["secretary"], 1)],
    "a settled draft is answered": [[POSITIONS, ["Merge", "open"], ["Respond", AGREED], ["Settle", "Draft."]], to(5, "Respond", ["a", "b"], 2)],
    "a settled draft is confirmed as any other": [[POSITIONS, ["Merge", "open"], ["Respond", AGREED], ["Settle", "Draft."], ["Respond", AGREED]], land(2)],
    "eight responses with messages are followed by a ninth": [[POSITIONS, MERGED, ...times(8, ["Respond", OBJECTION])], to(11, "Respond", ["a", "b"], 1)],
    "eight responses, the last without a message, are followed by a revision": [[POSITIONS, MERGED, ...times(7, ["Respond", OBJECTION]), ["Respond", AGREED]], to(11, "Revise", ["secretary"], 1)],
    "nine responses with messages are settled": [[POSITIONS, MERGED, ...times(9, ["Respond", OBJECTION])], to(12, "Settle", ["secretary"], 1)],
    "nine responses, the last without a message, are settled": [[POSITIONS, MERGED, ...times(8, ["Respond", OBJECTION]), ["Respond", AGREED]], to(12, "Settle", ["secretary"], 1)],
    "the responses are counted on each draft": [[...upToDraft(2), ...times(8, ["Respond", OBJECTION])], to(14, "Respond", ["a", "b"], 2)],
    "an eighth draft is written": [[...upToDraft(7), ["Respond", OBJECTION], ["Respond", AGREED]], to(23, "Revise", ["secretary"], 7)],
    "an eighth draft can be confirmed": [[...upToDraft(8), ["Respond", AGREED]], land(8)],
    "a seventh draft can still be talked about": [[...upToDraft(7), ["Respond", OBJECTION]], to(22, "Respond", ["a", "b"], 7)],
    "an eighth draft waits for every member's first response": [[...upToDraft(8), ["Respond", { a: "An objection." }]], to(24, "Respond", ["b"], 8)],
    "an eighth draft stalls at the first message about it, which no response can undo": [[...upToDraft(8), ["Respond", OBJECTION]], drafts8],
    "an eighth draft stalls at a message from every member": [[...upToDraft(8), ["Respond", { a: "An objection.", b: "Another." }]], drafts8],
    "an eighth draft with open blocks nobody posts about stalls": [[...upToDraft(8, "open"), ["Respond", AGREED]], drafts8],
    "two turns without an answer wake the seat again": [[["Position", { a: "Position of a." }, { unanswered: { [`${SPEC}-b`]: 2 } }]], to(1, "Position", ["b"])],
    "three turns without an answer stall the round, naming the seat": [[["Position", {}, { unanswered: { [`${SPEC}-b`]: 3 } }]], () => ({ action: "stalled", reason: `${SPEC}-b ended three turns without answering` })],
    "a secretary that ends three turns without its post stalls the round": [[POSITIONS, ["Merge", {}, { unanswered: { [`${SPEC}-secretary`]: 3 } }]], () => ({ action: "stalled", reason: `${SPEC}-secretary ended three turns without answering` })],
    "a seat that answered in the end stalls nothing": [[["Position", { b: "Position of b." }, { unanswered: { [`${SPEC}-b`]: 3 } }]], to(1, "Position", ["a"])],
  };
  for (const [name, [steps, expected]] of Object.entries(cases))
    it(name, () => {
      const folder = round(steps), before = snapshot(folder);
      assert.deepEqual(next(folder), expected(folder));
      assert.deepEqual(snapshot(folder), before);
    });

  it("tells the first response to a draft from the others, by how it was posted", () => {
    const all = [POSITIONS, ["Merge", "open"], ["Respond", AGREED], ["Settle", "Draft."], ["Respond", OBJECTION], ["Respond", AGREED], ["Revise", "Draft."], ["Respond", AGREED]];
    const folder = round(all), posted = all.map((_, i) => newDraft(folder, i + 1));
    assert.deepEqual(posted, [null, null, "open", null, "post", null, null, "post"]);
    // What a member is told of its step holds before anyone has answered it.
    for (const [i, [kind]] of all.entries()) assert.equal(newDraft(round([...all.slice(0, i), [kind]], { n: i + 2 }), i + 1), posted[i], `step ${i + 1}`);
  });

  it("wakes every member of a larger council, and needs each one to confirm", () => {
    const members = ["c", "a", "b"], all = { c: null, a: null, b: null }, positions = ["Position", { c: "C.", a: "A.", b: "B." }];
    assert.deepEqual(next(round([positions, MERGED, ["Respond", { c: null, b: null }]], { members }), members).seats, seats("a"));
    assert.equal(next(round([positions, MERGED, ["Respond", all]], { members, n: 2 }), members).action, "land");
    assert.deepEqual(next(round([positions, MERGED, ["Respond", { ...all, b: "No." }]], { members, n: 3 }), members).seats, seats("c", "a", "b"));
  });

  it("is over once the configured members are not the round's, in order, before any answer, after some, and after all", () => {
    const answers = [{}, { a: "An objection." }, OBJECTION, AGREED];
    for (const [i, given] of answers.entries()) {
      const folder = round([POSITIONS, MERGED, ["Respond", given]], { n: i + 1 }), before = snapshot(folder);
      for (const members of [["b"], ["a"], ["b", "a"], ["a", "b", "c"], ["c", "d"]]) assert.deepEqual(next(folder, members), { action: "over" });
      assert.deepEqual(snapshot(folder), before);
      assert.notDeepEqual(next(folder), { action: "over" });
    }
  });

  it("is over once its folder is missing", () => {
    assert.deepEqual(next(join(rounds, "1")), { action: "over" });
    assert.equal(readRound(join(rounds, "1")), null);
  });

  it("stops on what is malformed, naming the file and the reason", () => {
    const at = (path, value) => (data) => { const keys = path.split("."), last = keys.pop(); keys.reduce((each, key) => each[key], data)[last] = value; return data; };
    const edits = [
      [() => "{", /round\.json: not valid JSON/], [() => [], /round: must be a JSON object/],
      [({ commit, ...data }) => data, /round: missing commit/], [at("extra", 1), /round: unexpected key: extra/],
      [at("role", "implementer"), /role: must be one of/], [at("pipeline", ".pipelines/demo"), /pipeline: must be an absolute path/], [at("commit", "abc"), /commit: must be a full commit hash/],
      [at("members", "a"), /members: must be a non-empty list of members/], [at("members", []), /members: must be a non-empty list of members/], [at("members", ["a"]), /members: must be two or more members/],
      [at("members", ["a", "a"]), /members\[1\]: names a member twice: a/], [at("members", ["a", "secretary"]), /members\[1\]: secretary is the council's secretary/], [at("members", ["a", "B"]), /members\[1\]: must match/],
      [at("frontier", "produce spec"), /frontier: must be a JSON object/], [at("steps", {}), /steps: must be a list/],
      [at("steps.0.kind", "Vote"), /steps\.1\.kind: must be one of/], [at("steps.0.seats", [`${SPEC}-a`]), /steps\.1\.seats: must be/], [at("steps.0.woken", ["a"]), /steps\.1\.woken: must be/],
      [at("steps.0.unanswered", { [`${SPEC}-a`]: 0 }), /steps\.1\.unanswered: must/], [at("steps.0.unanswered", { a: 1 }), /steps\.1\.unanswered: must/], [at("steps.0.checks", ["checks/1"]), /steps\.1\.checks: must be/],
    ];
    const folder = round([["Position"]]), path = join(folder, "round.json"), good = readFileSync(path, "utf8");
    for (const [edit, reason] of edits) {
      const data = edit(JSON.parse(good));
      writeFileSync(path, typeof data === "string" ? data : JSON.stringify(data));
      assert.throws(() => next(folder), (error) => error instanceof RpError && error.message.startsWith(path) && reason.test(error.message), String(reason));
    }
    rmSync(path);
    assert.throws(() => next(folder), /cannot read .*round\.json: missing/);
    writeFileSync(path, good);
    for (const first of ["maybe", "ready", "post 7", "post it"]) {
      put(join(folder, "answers/1", `${SPEC}-a`), `${first}\nA message.\n`);
      assert.throws(() => next(folder), /answers\/1\/spec-producer-a: its first line must be post/, first);
    }
  });

  it("stops on an answer its step does not take, naming its file, wherever the step is, as the commands refuse to give it", async () => {
    const settled = [POSITIONS, ["Merge", "open"], ["Respond", AGREED], ["Settle", "Draft."], ["Respond", AGREED]], revised = [POSITIONS, MERGED, ["Respond", OBJECTION], ["Respond", AGREED]];
    const commands = { post, open: (...args) => post(...args, { open: true }), confirm, redraft };
    // The kinds of answer each step of the two rounds takes.
    const cases = [[settled, [["post"], ["post", "open"], ["post", "redraft"], ["post", "open"], ["post", "confirm"]]], [revised, [["post"], ["post", "open"], ["post", "confirm"], ["post", "redraft"]]]];
    let n = 0;
    for (const [steps, taken] of cases)
      for (const [i, takes] of taken.entries())
        for (const [kind, give] of Object.entries(commands)) {
          const [name] = steps[i], [seat] = seats(DRAFTING.includes(name) ? "secretary" : "a"), what = `${kind} in step ${i + 1}, ${name}`;
          const asked = round([...steps.slice(0, i), [name]], { n: ++n });
          for (const path of ["draft/commit.md", "map.md"]) put(join(asked, path), "x\n");
          assert.equal("stdout" in await give(asked, seat, i + 1), takes.includes(kind), what);
          if (takes.includes(kind)) continue;
          const folder = round(steps, { n: ++n }), path = join(folder, "answers", String(i + 1), seat);
          writeFileSync(path, readFileSync(path, "utf8").replace(/^\w+/, kind));
          const before = snapshot(folder);
          for (const action of [() => next(folder), () => applyStep(folder, { action: "stalled" }), () => continueRound(folder)])
            assert.throws(action, (error) => error instanceof RpError && error.message.startsWith(`${path}: its first line must be ${takes.join(" or ")}`), what);
          assert.deepEqual(snapshot(folder), before);
        }
  });

  it("stops on a step that is over without one of its answers, whichever it is, and writes no thread without it", () => {
    const steps = [POSITIONS, MERGED, ["Respond", OBJECTION], ["Respond", AGREED]];
    for (const answer of [`1/${SPEC}-a`, `1/${SPEC}-b`, `2/${SPEC}-secretary`, `3/${SPEC}-b`]) {
      rmSync(rounds, { recursive: true, force: true });
      const folder = round(steps), path = join(folder, "answers", answer);
      applyStep(folder, next(folder));
      const thread = readFileSync(join(folder, "thread.md"), "utf8");
      rmSync(path);
      const stops = (action) => assert.throws(action, (error) => error instanceof RpError && error.message.startsWith(`cannot read ${path}: missing`), answer);
      stops(() => next(folder));
      stops(() => applyStep(folder, wake(folder, 5, "Revise", ["secretary"], 1)));
      stops(() => continueRound(folder));
      assert.equal(readFileSync(join(folder, "thread.md"), "utf8"), thread);
    }
    // In the last step, whose seats still answer, it only wakes the seat.
    const folder = round([...steps.slice(0, 3), ["Respond", { a: null }]], { n: 2 });
    assert.deepEqual(next(folder), wake(folder, 4, "Respond", ["b"], 1));
  });
});

describe("opening and applying", () => {
  const opening = { role: SPEC, pipeline: "/repo/.pipelines/demo", commit: C1, members: ["a", "b"], frontier: { action: "produce", target: "spec", threads: [] } };

  it("numbers a council's rounds from 1, and keeps what the round opened on", () => {
    const first = newRoundFolder(rounds);
    assert.equal(first, join(rounds, "1"));
    assert.equal(existsSync(rounds), false);
    openRound(first, opening);
    assert.deepEqual(readRound(first), { ...opening, steps: [] });
    assert.equal(newRoundFolder(rounds), join(rounds, "2"));
    for (const n of [2, 9, 10]) openRound(join(rounds, String(n)), opening);
    assert.equal(newRoundFolder(rounds), join(rounds, "11"));
    assert.deepEqual(earlierRounds(join(rounds, "10")).map((folder) => basename(folder)), ["1", "2", "9"]);
    assert.deepEqual(earlierRounds(first), []);
  });

  it("opens no round over another, nor one that round.json could not hold", () => {
    const folder = join(rounds, "1");
    openRound(folder, opening);
    const before = snapshot(rounds);
    assert.throws(() => openRound(folder, { ...opening, commit: C2 }), /cannot open the round .*: it exists/);
    assert.throws(() => openRound(join(rounds, "2"), { ...opening, members: ["a"] }), /members: must be two or more/);
    assert.deepEqual(snapshot(rounds), before);
    assert.deepEqual(readdirSync(rounds), ["1"]);
  });

  it("plans a new round's first step as the opened round's", () => {
    openRound(join(rounds, "1"), opening);
    assert.deepEqual(firstStep(SPEC, ["a", "b"]), next(join(rounds, "1")));
  });

  it("opens each new step, marks the seats it wakes, and changes nothing more when applied again", () => {
    for (const [i, steps] of [[], [POSITIONS], [POSITIONS, MERGED], [POSITIONS, MERGED, ["Respond", OBJECTION]], [POSITIONS, MERGED, ["Respond", OBJECTION], ["Respond", AGREED]]].entries()) {
      const folder = round(steps, { n: i + 1 }), planned = next(folder);
      applyStep(folder, planned);
      const { steps: recorded } = readRound(folder), before = snapshot(folder);
      assert.equal(recorded.length, steps.length + 1);
      assert.deepEqual(recorded.at(-1), { kind: planned.kind, seats: planned.seats, woken: planned.seats, unanswered: {}, checks: [] });
      assert.deepEqual(next(folder), planned);
      applyStep(folder, next(folder));
      assert.deepEqual(snapshot(folder), before);
    }
  });

  it("opens no response to a draft whose copy is gone or no longer as posted, nor wakes anyone for it, writing nothing", () => {
    const over = (folder) => new RegExp(`^${folder}/drafts/1 is gone or no longer what spec-producer-secretary posted: remove ${folder} and run rp next: this costs the round`);
    // Each case: the steps, and the plan to apply: a first response, one with an answer in, and a later one, also to a draft
    // whose checks a member may have run on the changed copy, which would stand for the next draft with the posted files.
    for (const [i, steps] of [[POSITIONS, MERGED], [POSITIONS, MERGED, ["Respond", { a: null }]], [POSITIONS, ["Merge", "open"], ["Respond", OBJECTION]], [POSITIONS, MERGED, ["Respond", OBJECTION]]].entries()) {
      const folder = round(steps, { n: i + 1 }), copy = join(folder, "drafts/1"), planned = next(folder), stops = () => {
        const before = snapshot(folder);
        assert.throws(() => applyStep(folder, planned), (error) => error instanceof RpError && over(folder).test(error.message));
        assert.deepEqual(snapshot(folder), before);
      };
      writeFileSync(join(copy, "commit.md"), "Changed\n");
      stops();
      rmSync(copy, { recursive: true });
      stops();
    }
  });

  it("wakes in an open step only the seats that have not answered, keeping the other marks and the counts", () => {
    const folder = round([["Position", { a: "Position of a." }, { woken: seats("a"), unanswered: { [`${SPEC}-b`]: 1 } }]]);
    applyStep(folder, next(folder));
    assert.deepEqual(readRound(folder).steps, [{ kind: "Position", seats: seats("a", "b"), woken: seats("a", "b"), unanswered: { [`${SPEC}-b`]: 1 }, checks: [] }]);
  });

  it("writes every finished step's answers in order, and none of a step still open", () => {
    const folder = round([POSITIONS, ["Merge", "open"], ["Respond", { a: "An objection.\n\n## With a heading", b: null }], ["Respond", { a: "Unseen." }]]);
    applyStep(folder, next(folder));
    assert.equal(readFileSync(pathsOf(folder).thread, "utf8"), [
      "# Step 1: Position\n", "## Step 1, a\n\nPosition of a.\n", "## Step 1, b\n\nPosition of b.\n",
      "# Step 2: Merge\n", "## Step 2, secretary: draft 1, with open blocks\n\nWith OPEN-1.\n",
      "# Step 3: Respond\n", "## Step 3, a\n\nAn objection.\n\n## With a heading\n", "## Step 3, b: asks for the next draft\n",
    ].join("\n"));
  });

  it("writes the thread whole again whatever it held, also when the round lands or stalls", () => {
    for (const [i, steps] of [[POSITIONS, MERGED, ["Respond", AGREED]], [...upToDraft(8, "open"), ["Respond", AGREED]], [POSITIONS, ["Merge", {}, { unanswered: { [`${SPEC}-secretary`]: 3 } }]]].entries()) {
      const folder = round(steps, { n: i + 1 }), before = readFileSync(join(folder, "round.json"), "utf8");
      writeFileSync(pathsOf(folder).thread, "half writ");
      assert.deepEqual(applyStep(folder, next(folder)), { assigned: false, checks: [], texts: {} });
      const thread = readFileSync(pathsOf(folder).thread, "utf8"), finished = i === 2 ? 1 : steps.length;
      assert.deepEqual(thread.match(/^# Step \d+/gm), Array.from({ length: finished }, (_, at) => `# Step ${at + 1}`));
      assert.equal(readFileSync(join(folder, "round.json"), "utf8"), before);
    }
  });

  it("goes on from a step interrupted before round.json was written, and past what an interrupted write left", () => {
    const folder = round([POSITIONS]), planned = next(folder), state = readFileSync(join(folder, "round.json"), "utf8");
    applyStep(folder, planned);
    const whole = snapshot(folder);
    writeFileSync(join(folder, "round.json"), state);
    writeFileSync(join(folder, ".round.json-1-x.tmp"), "{");
    mkdirSync(join(rounds, ".2-1-x.tmp"));
    assert.deepEqual(next(folder), planned);
    applyStep(folder, planned);
    rmSync(join(folder, ".round.json-1-x.tmp"));
    assert.deepEqual(snapshot(folder), whole);
    assert.equal(newRoundFolder(rounds), join(rounds, "2"));
  });
});

describe("turns that end", () => {
  it("counts a turn that ended without an answer once, however many times it is landed", () => {
    const folder = round([]), [, b] = seats("a", "b");
    for (const count of [1, 2, 3]) {
      applyStep(folder, next(folder));
      endTurn(folder, b);
      endTurn(folder, b);
      assert.deepEqual(readRound(folder).steps[0].unanswered, { [b]: count });
    }
    assert.deepEqual(next(folder), { action: "stalled", reason: `${b} ended three turns without answering` });
  });

  it("counts no turn that answered, that no plan woke, or that is of no open round", async () => {
    const folder = round([]), [a, b] = seats("a", "b");
    applyStep(folder, next(folder));
    await post(folder, a, 1);
    endTurn(folder, a);
    assert.deepEqual(readRound(folder).steps[0], { kind: "Position", seats: [a, b], woken: [b], unanswered: {}, checks: [] });
    const before = snapshot(folder);
    endTurn(folder, a);
    endTurn(folder, `${SPEC}-secretary`);
    endTurn(join(rounds, "7"), a);
    assert.deepEqual(snapshot(rounds), Object.fromEntries(Object.entries(before).map(([path, text]) => [join("1", path), text])));
  });

  it("starts a seat's count again in the next step", async () => {
    const folder = round([["Position", { a: "Position of a." }, { woken: seats("b"), unanswered: { [`${SPEC}-b`]: 2 } }]]);
    await post(folder, `${SPEC}-b`, 1);
    endTurn(folder, `${SPEC}-b`);
    applyStep(folder, next(folder));
    assert.deepEqual(readRound(folder).steps[1].unanswered, {});
  });

  it("continues a round stalled on a seat at the same step, keeping what the others answered", () => {
    const b = `${SPEC}-b`, folder = round([["Position", { a: "Position of a." }, { woken: [b], unanswered: { [b]: 3 } }]]), before = snapshot(folder);
    assert.equal(continueRound(folder), true);
    const { "round.json": state, ...others } = snapshot(folder), { "round.json": was, ...othersBefore } = before;
    assert.deepEqual(others, othersBefore);
    const expected = JSON.parse(was);
    expected.steps[0].unanswered = {};
    assert.deepEqual(JSON.parse(state), expected);
    assert.deepEqual(next(folder), wake(folder, 1, "Position", ["b"]));
  });

  it("continues a round that is not stalled, clearing its counts alone", () => {
    const folder = round([["Position", {}, { woken: seats("a"), unanswered: { [`${SPEC}-b`]: 2 } }]]);
    assert.equal(continueRound(folder), true);
    assert.deepEqual(readRound(folder).steps[0], { kind: "Position", seats: seats("a", "b"), woken: seats("a"), unanswered: {}, checks: [] });
    assert.equal(continueRound(round([], { n: 2 })), true);
  });

  it("ends a round out of drafts, leaving its folder as it is, and one whose folder is missing", () => {
    const folder = round([...upToDraft(8, "open"), ["Respond", AGREED, { unanswered: { [`${SPEC}-a`]: 1 } }]]), before = snapshot(folder);
    assert.equal(continueRound(folder), false);
    assert.deepEqual(snapshot(folder), before);
    assert.equal(continueRound(join(rounds, "2")), false);
  });
});

describe("answers", () => {
  const talk = () => round([POSITIONS, MERGED, ["Respond"]]);

  it("records a member's answer, and hides it until every member has answered", async () => {
    const folder = talk(), [a, b] = seats("a", "b");
    assert.deepEqual(await post(folder, a, 3, { message: "An objection.\n" }), { stdout: "step 3 answered: end your turn\n" });
    assert.equal(readFileSync(join(folder, "answers/3", a), "utf8"), "post\nAn objection.\n");
    applyStep(folder, next(folder));
    assert.doesNotMatch(readFileSync(pathsOf(folder).thread, "utf8"), /An objection/);
    assert.deepEqual(next(folder).seats, [b]);
    assert.deepEqual(await confirm(folder, b, 3), { stdout: "step 3 answered: end your turn\n" });
    assert.equal(readFileSync(join(folder, "answers/3", b), "utf8"), "confirm\n");
    applyStep(folder, next(folder));
    assert.match(readFileSync(pathsOf(folder).thread, "utf8"), /An objection/);
  });

  it("without a message is `confirm` where the draft can be confirmed and `redraft` in every other response, each refused in the other's", async () => {
    const [a] = seats("a"), AGAIN = "your post asks for discussion. To ask for the next draft, run `council redraft` when you next answer this draft.\n";
    // Each case: the steps before the response, and whether it can confirm the draft.
    const cases = [[[POSITIONS, MERGED], true], [upToDraft(2), true], [[POSITIONS, ["Merge", "open"], ["Respond", AGREED], ["Settle", "Draft."]], true],
      [[POSITIONS, ["Merge", "open"]], false], [[POSITIONS, MERGED, ["Respond", OBJECTION]], false], [[POSITIONS, ["Merge", "open"], ["Respond", OBJECTION]], false]];
    for (const [i, [steps, confirms]] of cases.entries()) {
      const at = steps.length + 1, folder = round([...steps, ["Respond"]], { n: 2 * i + 1 }), posting = round([...steps, ["Respond"]], { n: 2 * i + 2 }), done = `step ${at} answered: end your turn\n`;
      if (confirms) await refused(folder, /council redraft: this draft can be confirmed\nin this step, confirm the draft as written or post the changes you want$/, () => redraft(folder, a, at));
      else await refused(folder, /council confirm: this draft cannot be confirmed\nrun council redraft once/, () => confirm(folder, a, at));
      assert.deepEqual(await (confirms ? confirm : redraft)(folder, a, at), { stdout: done });
      assert.equal(readFileSync(join(folder, "answers", String(at), a), "utf8"), confirms ? "confirm\n" : "redraft\n");
      assert.deepEqual(await post(posting, a, at), { stdout: confirms ? done : `step ${at} answered: ${AGAIN}end your turn\n` });
    }
  });

  it("given twice in a step is refused the second time, whatever either is, saying what the first one does", async () => {
    const [a] = seats("a"), confirmable = [POSITIONS, MERGED], later = [...confirmable, ["Respond", OBJECTION]], open = [POSITIONS, ["Merge", "open"]];
    const cases = [[confirmable, "A message.", "is a message: it does not confirm the draft"], [confirmable, null, "confirms the draft"], [later, "A message.", "is a message: it does not ask for the next draft"],
      [later, null, "asks for the next draft"], [open, "A message.", "is a message: it does not ask for the next draft"], [open, null, "asks for the next draft"]];
    for (const [i, [steps, given, does]] of cases.entries()) {
      const at = steps.length + 1, folder = round([...steps, ["Respond", { a: given }]], { n: i + 1 });
      for (const run of [post, confirm, redraft]) await refused(folder, new RegExp(`: step ${at} takes one answer, and yours ${does}\\. This command recorded nothing\nend your turn$`), () => run(folder, a, at));
    }
  });

  it("confirms no draft whose copy is gone or no longer as posted, writing nothing", async () => {
    const folder = talk(), [a] = seats("a"), copy = join(folder, "drafts/1"), spec = join(copy, "files/1-spec/spec.md");
    const changed = () => refused(folder, new RegExp(`^council confirm: ${copy} is gone or no longer what spec-producer-secretary posted: remove ${folder} and run rp next: this costs the round, its positions included, .*\nreport this whole message as a blocker, and stop$`), () => confirm(folder, a, 3));
    writeFileSync(spec, "# Another\n");
    await changed();
    rmSync(copy, { recursive: true });
    await changed();
    put(join(copy, "commit.md"), "Write the spec\n");
    put(spec, "# Spec\n");
    assert.deepEqual(await confirm(folder, a, 3), { stdout: "step 3 answered: end your turn\n" });
  });

  it("is refused, writing nothing, when the seat has nothing to answer or answers it wrongly", async () => {
    const folder = talk(), [a, secretary] = seats("a", "secretary"), positions = round([["Position"]], { n: 2 }), merge = round([POSITIONS, ["Merge"]], { n: 3 }), done = round([POSITIONS, MERGED, ["Respond", { a: null }]], { n: 4 });
    for (const run of [post, confirm, redraft]) {
      await refused(folder, /step 2 is over\nend your turn/, () => run(folder, a, 2));
      await refused(folder, /step 4 has not begun\ngive --step/, () => run(folder, a, 4));
      await refused(folder, /spec-producer-secretary has no turn in step 3, Respond\nend your turn/, () => run(folder, secretary, 3));
      await refused(merge, /spec-producer-a has no turn in step 2, Merge/, () => run(merge, a, 2));
      await refused(done, /step 3 takes one answer, and yours confirms the draft\. This command recorded nothing\nend your turn$/, () => run(done, a, 3));
      await refused(folder, /spec-producer-c has no seat in this council\ngive --role .*: spec-producer-a, spec-producer-b, spec-producer-secretary/, () => run(folder, `${SPEC}-c`, 3));
      await refused(folder, /no council folder: .*\ngive the council folder/, () => run(join(rounds, "9"), a, 3));
      for (const step of ["0", "x", "03"]) await refused(folder, /--step names a step by its number: .*\nusage: node rp\.mjs council/, () => run(folder, a, step));
      for (const missing of [{ _: [] }, { role: null }, { step: null }]) await refused(folder, /missing (<council folder>|--role <seat>|--step <n>)\nusage: node rp\.mjs council/, () => run(folder, a, 3, missing));
    }
    for (const run of [confirm, redraft]) {
      await refused(positions, /council (confirm|redraft): Position is answered with a message\nrun node rp\.mjs council post/, () => run(positions, a, 1));
      await refused(merge, /council (confirm|redraft): Merge is answered with a message/, () => run(merge, secretary, 2));
    }
    await refused(folder, /council post: --open is the secretary's/, () => post(folder, a, 3, { open: true }));
    await refused(folder, /council post: the message in .* is empty\nwrite it/, () => post(folder, a, 3, { message: " \n" }));
    await refused(folder, /council post: missing --body/, () => post(folder, a, 3, { body: null }));
    await refused(folder, /cannot read .*nowhere\.md/, () => post(folder, a, 3, { body: join(rounds, "nowhere.md") }));
  });

  it("records every seat's answer given at the same time", async () => {
    const members = ["a", "b", "c", "d", "e"], folder = round([["Position"]], { members }), files = messages(5);
    const results = await Promise.all(members.map((id, i) => inProcess(["council post", folder, `${SPEC}-${id}`, "1", files[i]])));
    assert.deepEqual(results.map(({ status }) => status), [0, 0, 0, 0, 0], JSON.stringify(results));
    assert.deepEqual(snapshot(join(folder, "answers/1")), Object.fromEntries(members.map((id, i) => [`${SPEC}-${id}`, `post\nMessage ${i}.\n`])));
    assert.deepEqual(next(folder, members), wake(folder, 2, "Merge", ["secretary"]));
  });

  it("refuses an answer once another of the same seat was recorded while it read its message", { timeout: 20000 }, async () => {
    const folder = round([["Position"]]), seat = `${SPEC}-a`, pipe = join(dirname(rounds), "pipe");
    execFileSync("mkfifo", [pipe]);
    const slower = inProcess(["council post", folder, seat, "1", pipe]);
    // The pipe opens once the command reads its message, having found the step unanswered.
    const message = await open(pipe, "w");
    await post(folder, seat, 1, { message: "The first.\n" });
    await message.writeFile("The second.\n");
    await message.close();
    const { status, output } = await slower;
    assert.deepEqual([status, output], [1, "council post: step 1 takes one answer, and yours is a message. This command recorded nothing\nend your turn\n"]);
    assert.deepEqual(snapshot(join(folder, "answers/1")), { [seat]: "post\nThe first.\n" });
  });

  it("records one of the answers a seat gives at the same time, a member's or the secretary's with its draft", async () => {
    const files = messages(4), member = round([["Position"]]), merge = round([POSITIONS, ["Merge"]], { n: 2 });
    put(join(pathsOf(merge).draft, "commit.md"), "Write the spec\n");
    put(pathsOf(merge).map, "# Map\n");
    for (const [folder, seat, step] of [[member, `${SPEC}-a`, "1"], [merge, `${SPEC}-secretary`, "2"]]) {
      const results = await Promise.all(files.map((file) => inProcess(["council post", folder, seat, step, file]))), accepted = results.findIndex(({ status }) => status === 0);
      assert.equal(results.filter(({ status }) => status === 0).length, 1, JSON.stringify(results));
      const posted = folder === merge ? ` ${digestOf(join(merge, "drafts/1"))}` : "";
      assert.deepEqual(snapshot(join(folder, "answers", step)), { [seat]: `post${posted}\nMessage ${accepted}.\n` });
    }
    assert.deepEqual(snapshot(join(merge, "drafts")), { "1/commit.md": "Write the spec\n", "1/map.md": "# Map\n" });
  });
});

describe("the secretary's post", () => {
  const secretary = `${SPEC}-secretary`;
  // A round at a drafting step, with a working draft and a map.
  function drafting(steps = [POSITIONS, ["Merge"]], n = 1) {
    const folder = round(steps, { n }), { draft, map } = pathsOf(folder);
    put(join(draft, "commit.md"), "Write the spec\n");
    put(join(draft, "files/1-spec/spec.md"), "# Spec\n\nConfirmed.\n");
    put(join(draft, "messages/1.md"), "open spec\n\nA question.\n");
    put(map, "# Map\n");
    return folder;
  }
  const COPY = { "commit.md": "Write the spec\n", "files/1-spec/spec.md": "# Spec\n\nConfirmed.\n", "map.md": "# Map\n", "messages/1.md": "open spec\n\nA question.\n" };

  it("freezes the draft and the map as they stand, by the number of the post", async () => {
    const folder = drafting();
    assert.deepEqual(await post(folder, secretary, 2), { stdout: "step 2 answered: end your turn\n" });
    writeFileSync(join(pathsOf(folder).draft, "files/1-spec/spec.md"), "Changed later.\n");
    writeFileSync(pathsOf(folder).map, "Changed later.\n");
    assert.deepEqual(snapshot(join(folder, "drafts/1")), COPY);
    assert.deepEqual(readdirSync(join(folder, "drafts")), ["1"]);
    const revising = drafting([POSITIONS, MERGED, ["Respond", OBJECTION], ["Respond", AGREED], ["Revise"]], 2), first = snapshot(join(revising, "drafts/1"));
    await post(revising, secretary, 5);
    assert.deepEqual(snapshot(join(revising, "drafts/2")), COPY);
    assert.deepEqual(snapshot(join(revising, "drafts/1")), first);
    assert.deepEqual(next(revising), wake(revising, 6, "Respond", ["a", "b"], 2));
  });

  it("records the digest of its copy, which a change of a file's bytes, of the mode Git keeps, or of the paths changes, and nothing else does", async () => {
    const folder = drafting(), copy = join(folder, "drafts/1"), kept = join(folder, "kept"), spec = "files/1-spec/spec.md";
    await post(folder, secretary, 2);
    const [, posted] = readFileSync(join(folder, "answers/2", secretary), "utf8").split("\n", 1)[0].split(" ");
    cpSync(copy, kept, { recursive: true });
    // Each change to the copy, and whether it still gives the digest.
    const changes = {
      "none": [() => {}, true], "the same bytes written again": [() => writeFileSync(join(copy, spec), COPY[spec]), true], "a permission Git does not keep": [() => chmodSync(join(copy, spec), 0o600), true],
      "a file's bytes": [() => writeFileSync(join(copy, spec), "# Spec\n"), false], "a file's mode": [() => chmodSync(join(copy, spec), 0o755), false], "a file more": [() => put(join(copy, "files/1-spec/spec/log.txt"), ""), false],
      "a file less": [() => rmSync(join(copy, "commit.md")), false], "a file's name": [() => renameSync(join(copy, spec), join(copy, "files/1-spec/spac.md")), false], "the whole copy": [() => rmSync(copy, { recursive: true }), false],
    };
    for (const [what, [change, same]] of Object.entries(changes)) {
      change();
      assert.equal(digestOf(copy) === posted, same, what);
      rmSync(copy, { recursive: true, force: true });
      cpSync(kept, copy, { recursive: true });
    }
  });

  it("freezes the files the draft links to, and refuses a link back into the draft", async () => {
    const folder = drafting(), evidence = join(folder, "members/a/evidence"), { draft } = pathsOf(folder);
    put(join(evidence, "run.log"), "ok\n");
    symlinkSync(evidence, join(draft, "messages/1"));
    symlinkSync("..", join(draft, "files/loop"));
    await refused(folder, /links back into itself/, () => post(folder, secretary, 2));
    rmSync(join(draft, "files/loop"));
    symlinkSync("missing", join(draft, "files/broken"));
    await refused(folder, /cannot copy .*broken/, () => post(folder, secretary, 2));
    rmSync(join(draft, "files/broken"));
    await post(folder, secretary, 2);
    put(join(evidence, "run.log"), "changed\n");
    assert.deepEqual(snapshot(join(folder, "drafts/1")), { ...COPY, "messages/1/run.log": "ok\n" });
  });

  it("is refused, writing nothing, when the draft cannot be published, and is accepted once corrected", async () => {
    const folder = drafting(), given = [];
    const publishable = async (council, draft) => {
      given.push([council, snapshot(draft)]);
      return /^open spec/.test(readFileSync(join(draft, "messages/1.md"), "utf8")) ? "messages/1.md: a spec-producer opens no thread about spec" : null;
    };
    await refused(folder, /council post: the draft cannot be published: messages\/1\.md: a spec-producer opens no thread about spec\ncorrect it in .*\/draft, and run/, () => post(folder, secretary, 2, { publishable }));
    assert.deepEqual(given, [[folder, COPY]]);
    assert.deepEqual(next(folder), wake(folder, 2, "Merge", ["secretary"]));
    writeFileSync(join(pathsOf(folder).draft, "messages/1.md"), "escalate intent\n\nA question.\n");
    assert.deepEqual(await post(folder, secretary, 2, { publishable }), { stdout: "step 2 answered: end your turn\n" });
    assert.equal(next(folder).kind, "Respond");
  });

  it("is refused by what no correction of the draft mends in its own words, writing nothing", async () => {
    const folder = drafting(), before = snapshot(folder);
    await refused(folder, /^council post: its round is over\nend your turn$/, () => post(folder, secretary, 2, { publishable: () => { throw new RpError("council post: its round is over\nend your turn"); } }));
    assert.deepEqual(snapshot(folder), before);
  });

  it("holds open blocks with --open, without being checked for publication", async () => {
    const folder = drafting();
    await post(folder, secretary, 2, { open: true, publishable: () => { throw new RpError("not checked"); } });
    assert.equal(readFileSync(join(folder, "answers/2", secretary), "utf8"), `open ${digestOf(join(folder, "drafts/1"))}\nA message.`);
    assert.deepEqual(snapshot(join(folder, "drafts/1")), COPY);
  });

  it("is refused without a draft or a map", async () => {
    const { draft, map } = pathsOf(join(rounds, "1"));
    for (const path of [draft, map]) {
      const folder = drafting();
      rmSync(path, { recursive: true });
      await refused(folder, /no (draft|map) at .*\nwrite it there/, () => post(folder, secretary, 2));
    }
  });

  it("keeps the draft of the answer recorded first, checking none for a step already answered", async () => {
    const folder = drafting(), { draft } = pathsOf(folder);
    const slower = await post(folder, secretary, 2, { publishable: async () => {
      writeFileSync(join(draft, "commit.md"), "Written while the first post was checked\n");
      const written = await inProcess(["council post", folder, secretary, "2", messages(1)[0]]);
      assert.equal(written.status, 0, written.output);
    } });
    assert.match(slower.refused, /step 2 takes one answer, and yours is a message\. This command recorded nothing\nend your turn/);
    assert.deepEqual(snapshot(join(folder, "drafts/1")), { ...COPY, "commit.md": "Written while the first post was checked\n" });
    await refused(folder, /step 2 takes one answer/, () => post(folder, secretary, 2, { publishable: () => assert.fail("checked") }));
  });

  it("goes on after a post killed while its draft was checked", async () => {
    const folder = drafting(), planned = next(folder), args = ["council post", folder, secretary, "2", messages(1)[0]];
    const { status, output } = await inProcess(args, { publishing: 60000, kill: true });
    assert.deepEqual([status, output], [null, "checking\n"]);
    assert.deepEqual(next(folder), planned);
    assert.equal(existsSync(join(folder, "drafts/1")), false);
    assert.equal((await inProcess(args)).status, 0);
    assert.deepEqual(snapshot(join(folder, "drafts/1")), COPY);
    assert.deepEqual(next(folder), wake(folder, 3, "Respond", ["a", "b"], 1));
  });

  it("leaves no draft when it is interrupted, and replaces a copy whose answer was never written", async () => {
    const folder = drafting(), before = snapshot(folder);
    await assert.rejects(post(folder, secretary, 2, { publishable: () => { throw new TypeError("interrupted"); } }), TypeError);
    assert.deepEqual(snapshot(folder), before);
    cpSync(pathsOf(folder).draft, join(folder, "drafts/1"), { recursive: true });
    put(join(folder, "drafts/1/files/1-spec/old.md"), "Of the interrupted post.\n");
    assert.deepEqual(next(folder), wake(folder, 2, "Merge", ["secretary"]));
    await post(folder, secretary, 2);
    assert.deepEqual(snapshot(join(folder, "drafts/1")), COPY);
  });
});

describe("checks that run once", () => {
  const TESTS = { name: "tests", text: "Run `npm test`." }, LINT = { name: "lint", text: "Run `npm run lint`." };
  const outcome = (record, first) => put(join(record, "outcome.md"), `${first}\n\nnpm test\n`);
  const apply = (folder, { guardrails = [TESTS], sameFiles = () => false, members = ["a", "b"] } = {}) => applyStep(folder, nextStep(folder, members), { guardrails, sameFiles });
  const check = (folder, n = 1, stands = false, guardrail = "tests") => ({ guardrail, folder: join(folder, "checks", String(n)), stands });
  const drafted = (options, files) => round([POSITIONS, ["Merge", "Draft.", files ? { files } : {}]], options);
  const review = (options) => round([], { role: REVIEW, ...options });

  it("are assigned in a review's Position alone, and stay in view of its later steps", () => {
    const folder = review();
    assert.deepEqual(apply(folder, { guardrails: [TESTS, LINT] }), { assigned: true, checks: [check(folder), check(folder, 2, false, "lint")], texts: {} });
    assert.deepEqual(JSON.parse(readFileSync(join(folder, "checks/1/check.json"), "utf8")), { guardrail: "tests", text: TESTS.text, commit: C1 });
    assert.deepEqual(readRound(folder).steps[0].checks, [join(folder, "checks/1"), join(folder, "checks/2")]);
    outcome(join(folder, "checks/1"), "passed");
    outcome(join(folder, "checks/2"), "failed");
    const later = round([[...POSITIONS, { checks: readRound(folder).steps[0].checks }], MERGED], { role: REVIEW });
    assert.deepEqual(apply(later), { assigned: false, checks: [check(folder, 1, true), check(folder, 2, false, "lint")], texts: {} });
    assert.deepEqual(readRound(later).steps.at(-1).checks, []);
    assert.deepEqual(readdirSync(join(folder, "checks")), ["1", "2"]);
  });

  it("are assigned in a producer council only in the first response to a draft posted to be confirmed that holds files", () => {
    const cases = [
      [[], false], [[POSITIONS], false], [[POSITIONS, MERGED], true], [[POSITIONS, ["Merge", "open"]], false], [[POSITIONS, ["Merge", "Draft.", { files: {} }]], false],
      [[POSITIONS, MERGED, ["Respond", OBJECTION]], false], [[POSITIONS, MERGED, ["Respond", OBJECTION], ["Respond", AGREED]], false], [upToDraft(2), true],
      [[POSITIONS, ["Merge", "open"], ["Respond", AGREED], ["Settle", "Draft."]], true],
    ];
    for (const [i, [steps, assigned]] of cases.entries()) {
      const folder = round(steps, { n: i + 1, commit: String(i).repeat(40) });
      assert.deepEqual(apply(folder), { assigned, checks: assigned ? [check(folder)] : [], texts: {} }, JSON.stringify(steps));
      assert.equal(existsSync(join(folder, "checks")), assigned);
    }
    assert.deepEqual(JSON.parse(readFileSync(join(rounds, "8/checks/1/check.json"), "utf8")), { guardrail: "tests", text: TESTS.text, commit: "7".repeat(40), files: digestOf(join(rounds, "8/drafts/2/files")) });
  });

  it("are none when the project marks none", () => {
    for (const folder of [review(), drafted({ n: 2 })]) assert.deepEqual(apply(folder, { guardrails: [] }), { assigned: false, checks: [], texts: {} });
  });

  it("change nothing when the step is applied again, or was interrupted once they were made", () => {
    for (const folder of [review(), drafted({ n: 2 })]) {
      const state = readFileSync(join(folder, "round.json"), "utf8"), given = apply(folder), before = snapshot(folder);
      assert.deepEqual(apply(folder), given);
      assert.deepEqual(snapshot(folder), before);
      writeFileSync(join(folder, "round.json"), state);
      assert.deepEqual(apply(folder), given);
      assert.deepEqual(snapshot(folder), before);
    }
  });

  it("in the same step, keep a record that passed or has no outcome, and give a new one for one that failed or was blocked, only while the runner has not answered", () => {
    for (const [i, [first, folderOf]] of [["passed", review], ["failed", review], ["blocked", review], ["Passed, I think", review], [null, review], ["passed", drafted], ["failed", drafted], ["blocked", drafted], [null, drafted]].entries()) {
      const folder = folderOf({ n: i + 1, commit: String(i).repeat(40) }), role = readRound(folder).role;
      apply(folder);
      if (first) outcome(join(folder, "checks/1"), first);
      const expected = ["failed", "blocked"].includes(first) ? check(folder, 2) : check(folder, 1, first === "passed");
      for (const again of [1, 2]) assert.deepEqual(apply(folder), { assigned: true, checks: [expected], texts: {} }, `${first}, ${again}`);
      const last = readRound(folder).steps.length;
      if (first) outcome(expected.folder, "blocked");
      put(join(folder, "answers", String(last), `${role}-a`), "post\nIt is blocked.\n");
      assert.deepEqual(apply(folder).checks, [{ ...expected, stands: false }]);
    }
  });

  it("are not run again in a later round on the same files by the same guardrail and text, once they passed", () => {
    const text = { name: "tests", text: "Run `npm run test:all`." }, renamed = { ...TESTS, name: "suite" };
    // Each case: what the first round's check had, what the second round's changes, and whether the record is reused.
    const cases = [
      ["passed", {}, true], ["failed", {}, false], ["blocked", {}, false], [null, {}, false],
      ["passed", { guardrails: [text] }, false], ["passed", { guardrails: [renamed] }, false], ["failed", { commit: C2, sameFiles: () => true }, false],
      ["passed", { commit: C2 }, false], ["passed", { commit: C2, sameFiles: (a, b) => a === C1 && b === C2 }, "review"], ["passed", { files: { "1-spec/spec.md": "# Another\n" } }, false],
      ["passed", { files: { "1-spec/spec.md": "# Spec\n", "1-spec/spec/log.txt": "ok\n" } }, false],
    ];
    for (const kind of ["review", "producer"])
      for (const [first, { commit = C1, files, ...options }, reused] of cases) {
        if (kind === "review" && files) continue;
        rmSync(rounds, { recursive: true, force: true });
        const make = (n, at, held) => kind === "review" ? review({ n, commit: at }) : drafted({ n, commit: at }, held);
        const old = make(1, C1);
        apply(old);
        if (first) outcome(join(old, "checks/1"), first);
        const before = snapshot(old), folder = make(2, commit, files), same = reused === true || reused === kind;
        assert.deepEqual(apply(folder, options), { assigned: true, checks: [same ? check(old, 1, true) : check(folder, 1, false, options.guardrails?.[0].name)], texts: {} }, `${kind}: ${JSON.stringify([first, commit, files, options])}`);
        assert.deepEqual(snapshot(old), before);
      }
  });

  it("are not run again on the next draft when its files are the same, whatever its messages, and are when their bytes, modes, or paths differ", () => {
    const evidence = "drafts/2/files/1-spec/spec/check.sh";
    const drafts = {
      "the same files": [() => writeFileSync(join(rounds, "1/drafts/2/commit.md"), "Answer the thread\n"), true],
      "other bytes": [() => writeFileSync(join(rounds, "1", evidence), "exit 1\n"), false],
      "another mode": [() => chmodSync(join(rounds, "1", evidence), 0o755), false],
      "a file more": [() => put(join(rounds, "1", `${evidence}.log`), "ok\n"), false],
    };
    for (const [what, [change, same]] of Object.entries(drafts)) {
      rmSync(rounds, { recursive: true, force: true });
      const files = { "1-spec/spec.md": "# Spec\n", "1-spec/spec/check.sh": "exit 0\n" }, [positions, , objected, agreed] = upToDraft(2);
      const first = [positions, ["Merge", "Draft.", { files }]], folder = round(first), record = join(folder, "checks/1");
      apply(folder);
      outcome(record, "passed");
      round([...first, objected, agreed, ["Revise", "Draft.", { files }]]);
      change();
      put(join(folder, "answers/5", `${SPEC}-secretary`), `post ${digestOf(join(folder, "drafts/2"))}\nDraft.\n`);
      assert.deepEqual(apply(folder), { assigned: true, checks: [same ? check(folder, 1, true) : check(folder, 2)], texts: {} }, what);
    }
  });

  it("belong to the first member listed, which confirms no draft until each says passed", async () => {
    const members = ["b", "a"], folder = round([["Position", { b: "B.", a: "A." }], MERGED], { members });
    apply(folder, { members, guardrails: [TESTS, LINT] });
    const [runner, other] = seats("b", "a"), at = (n) => join(folder, "checks", String(n));
    await refused(folder, /council confirm: tests has no outcome: .*checks\/1\/outcome\.md has no first line passed, failed, blocked\n.*copy of what .*\/drafts\/1\/files holds.* the check that .*\/checks\/1\/check\.json states/, () => confirm(folder, runner, 3));
    outcome(at(1), "passed");
    await refused(folder, /lint has no outcome: .*checks\/2\/outcome\.md has no first line/, () => confirm(folder, runner, 3));
    for (const [says, instead] of [["failed", "post its result"], ["blocked", "report it as a blocker"]]) {
      outcome(at(2), says);
      await refused(folder, new RegExp(`lint has not passed: .* says ${says}\n${instead}`), () => confirm(folder, runner, 3));
    }
    assert.deepEqual(await confirm(folder, other, 3), { stdout: "step 3 answered: end your turn\n" });
    outcome(at(2), "passed");
    assert.deepEqual(await confirm(folder, runner, 3), { stdout: "step 3 answered: end your turn\n" });
    assert.equal(next(folder, members).action, "land");
  });

  it("keep the name and the text they were answered for, whatever the project's guardrails say since, while the round lasts", async () => {
    const another = { guardrails: [{ name: "suite", text: "Run `npm run suite`." }] }, folder = review(), draft = drafted({ n: 2 });
    for (const [at, seat, step] of [[folder, `${REVIEW}-a`, 1], [draft, `${SPEC}-a`, 3]]) {
      apply(at);
      outcome(join(at, "checks/1"), "passed");
      await post(at, seat, step);
      assert.deepEqual(apply(at, another), { assigned: true, checks: [check(at, 1, true)], texts: {} });
    }
    // A review's later steps.
    await post(folder, `${REVIEW}-b`, 1);
    assert.deepEqual(apply(folder, another), { assigned: false, checks: [check(folder, 1, true)], texts: {} });
  });

  it("keep the text of their first record on every later draft, which a new round no longer holds them to", async () => {
    const changed = { name: "tests", text: "Run `npm run test:all`." }, texts = { tests: TESTS.text }, checkText = (folder, n) => JSON.parse(readFileSync(join(folder, "checks", String(n), "check.json"), "utf8")).text;
    const steps = [POSITIONS, MERGED, ["Respond", OBJECTION], ["Respond", AGREED], ["Revise", "Draft.", { files: { "1-spec/spec.md": "# Another\n" } }]], folder = round(steps.slice(0, 2));
    assert.deepEqual(apply(folder), { assigned: true, checks: [check(folder)], texts: {} });
    // While the runner has not answered, a new text replaces it: no answer was given for the first.
    assert.deepEqual(apply(folder, { guardrails: [changed] }), { assigned: true, checks: [check(folder, 2)], texts: {} });
    assert.deepEqual(apply(folder), { assigned: true, checks: [check(folder)], texts: {} });
    outcome(join(folder, "checks/1"), "failed");
    const { checks } = readRound(folder).steps[2];
    round(steps.map(([kind, answers, fields], i) => [kind, answers, i === 2 ? { checks } : fields]));
    for (const again of [1, 2]) assert.deepEqual(apply(folder, { guardrails: [changed, LINT] }), { assigned: true, checks: [check(folder, 3), check(folder, 4, false, "lint")], texts }, String(again));
    assert.equal(checkText(folder, 3), TESTS.text);
    const anew = drafted({ n: 2 });
    assert.deepEqual(apply(anew, { guardrails: [changed] }), { assigned: true, checks: [check(anew)], texts: {} });
    assert.equal(checkText(anew, 1), changed.text);
  });

  it("that failed move a producer's draft to another step without a second run", async () => {
    const folder = drafted(), [a, b] = seats("a", "b");
    apply(folder);
    outcome(join(folder, "checks/1"), "failed");
    await refused(folder, /says failed/, () => confirm(folder, a, 3));
    await post(folder, a, 3, { message: "The tests fail." });
    await confirm(folder, b, 3);
    assert.deepEqual(apply(folder), { assigned: false, checks: [], texts: {} });
    for (const seat of [a, b]) await redraft(folder, seat, 4);
    assert.deepEqual(next(folder), wake(folder, 5, "Revise", ["secretary"], 1));
    assert.deepEqual(readdirSync(join(folder, "checks")), ["1"]);
  });

  it("refuse the runner's position in a review until each has an outcome, whichever it is, and no other member's", async () => {
    for (const [i, says] of ["passed", "failed", "blocked"].entries()) {
      const folder = review({ n: i + 1, commit: String(i).repeat(40) }), [a, b] = [`${REVIEW}-a`, `${REVIEW}-b`];
      apply(folder, { guardrails: [TESTS, LINT] });
      const lacks = (name, n) => refused(folder, new RegExp(`council post: ${name} has no outcome: .*checks/${n}/outcome\\.md has no first line passed, failed, blocked\n.* the check that .*/checks/${n}/check\\.json states`), () => post(folder, a, 1));
      await lacks("tests", 1);
      outcome(join(folder, "checks/1"), says);
      await lacks("lint", 2);
      outcome(join(folder, "checks/2"), `It ${says}`);
      await lacks("lint", 2);
      assert.deepEqual(await post(folder, b, 1), { stdout: "step 1 answered: end your turn\n" });
      outcome(join(folder, "checks/2"), "passed");
      assert.deepEqual(await post(folder, a, 1), { stdout: "step 1 answered: end your turn\n" });
    }
  });

  it("without an outcome refuse no message of a producer council's runner", async () => {
    const folder = drafted();
    apply(folder);
    assert.deepEqual(await post(folder, `${SPEC}-a`, 3), { stdout: "step 3 answered: end your turn\n" });
  });

  it("that did not pass leave a review's members free to answer", async () => {
    const folder = review(), [a, b] = [`${REVIEW}-a`, `${REVIEW}-b`];
    apply(folder);
    outcome(join(folder, "checks/1"), "failed");
    for (const seat of [a, b]) await post(folder, seat, 1);
    apply(folder);
    put(join(pathsOf(folder).draft, "commit.md"), "Review the change\n");
    put(pathsOf(folder).map, "# Map\n");
    await post(folder, `${REVIEW}-secretary`, 2);
    apply(folder);
    for (const seat of [a, b]) assert.deepEqual(await confirm(folder, seat, 3), { stdout: "step 3 answered: end your turn\n" });
    assert.equal(next(folder).action, "land");
  });

  it("stop on a malformed record, naming it", () => {
    const folder = review(), path = join(folder, "checks/1/check.json");
    for (const [text, reason] of [["{", /not valid JSON/], ["{}", /missing guardrail/], [JSON.stringify({ guardrail: "tests", text: "x", commit: "abc" }), /commit: must be/], [JSON.stringify({ guardrail: "tests", text: "x", commit: C1, files: "1" }), /files: must be/]]) {
      put(path, text);
      assert.throws(() => apply(folder), (error) => error instanceof RpError && error.message.startsWith(path) && reason.test(error.message));
    }
    rmSync(path);
    assert.throws(() => apply(folder), /cannot read .*check\.json: missing/);
  });
});
