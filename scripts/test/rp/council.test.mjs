import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import {
  COUNCIL_COMMANDS, RpError, checksOf, continueRound, digestOf, earlierRounds, endTurn, hold, memberTurn, newRoundFolder, nextStep, openRound, pathsOf, readRound, requirePosted, wakeSecretary,
} from "../../../skills/radical-pipelines/scripts/council.mjs";

const SCRIPT = new URL("../../../skills/radical-pipelines/scripts/council.mjs", import.meta.url).href;
const SPEC = "spec-producer", REVIEW = "reviewer";
const C1 = "1".repeat(40), C2 = "2".repeat(40);

let rounds;
beforeEach(() => { rounds = join(mkdtempSync(join(tmpdir(), "rp-council-")), "council"); });
afterEach(() => rmSync(dirname(rounds), { recursive: true, force: true }));

function put(path, contents) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, contents);
}
// Every file under a folder, by its path in it, but for the seats' waits.
function snapshot(folder) {
  const files = {};
  if (existsSync(folder)) for (const name of readdirSync(folder, { recursive: true }).sort()) if (!name.startsWith("waits") && lstatSync(join(folder, name)).isFile()) files[name] = readFileSync(join(folder, name), "utf8");
  return files;
}

// A round built directly in its council folder, its thread given as `[seat, kind, message]` entries; each draft holds one file, or `files`.
function round(entries = [], { role = SPEC, members = ["a", "b"], n = 1, commit = C1, guardrails = [], secretary = { woken: false, ended: 0, entries: 0 }, files = { "1-spec/spec.md": "# Spec\n" } } = {}) {
  const folder = join(rounds, String(n));
  put(join(folder, "round.json"), JSON.stringify({ role, pipeline: "/repo/.pipelines/demo", commit, members, frontier: { action: "produce", target: "spec" }, guardrails, secretary }));
  let drafts = 0;
  for (const [i, [seat, kind, message = ""]] of entries.entries()) {
    let digest = "";
    if (seat === "secretary") {
      const draft = join(folder, "making");
      put(join(draft, "commit.md"), `Draft ${++drafts}\n`);
      for (const [path, contents] of Object.entries(files)) put(join(draft, "files", path), contents);
      digest = digestOf(draft);
      mkdirSync(join(folder, "drafts"), { recursive: true });
      renameSync(draft, join(folder, "drafts", `${drafts}-${digest.slice(0, 12)}`));
    }
    put(join(folder, "thread", `${i + 1}.md`), `${seat} ${kind}${digest && ` ${digest}`}\n${message}`);
  }
  return folder;
}
const copyOf = (folder, n) => join(folder, "drafts", readdirSync(join(folder, "drafts")).find((name) => name.startsWith(`${n}-`)));
// The number a member names, by its folder and id: the last one a command that was not refused gave it.
const numbers = new Map();
const reads = (folder, id, n) => numbers.set(`${folder} ${id}`, String(n));
const kinds = (folder) => Object.keys(snapshot(join(folder, "thread"))).map((name) => parseInt(name, 10)).sort((a, b) => a - b).map((n) => readFileSync(join(folder, "thread", `${n}.md`), "utf8").split("\n", 1)[0].split(" ").slice(0, 2).join(" "));
const POSITIONS = [["a", "post", "Position of a."], ["b", "post", "Position of b."], ["a", "wait"], ["b", "wait"]], DRAFT = ["secretary", "draft", "The draft."], OPEN = ["secretary", "open", "With OPEN-1."];
const times = (n, ...items) => Array.from({ length: n }, () => items).flat();
const next = (folder, members = ["a", "b"]) => nextStep(folder, members);

// Runs a council command in this process: what it prints, or the reason it was refused.
async function command(name, folder, id, { message = "A message.", publishable = () => null, role = readRound(folder).role, ...args } = {}) {
  const file = join(dirname(rounds), "message.md"), write = process.stdout.write;
  writeFileSync(file, message);
  let stdout = "";
  // The test runner reports on this output in bytes, and a command prints text.
  process.stdout.write = (text, ...rest) => typeof text === "string" ? Boolean(stdout += text) : write.call(process.stdout, text, ...rest);
  try { await COUNCIL_COMMANDS[`council ${name}`].run({ _: [folder], role: `${role}-${id}`, body: name === "post" ? file : null, read: name === "read" ? null : numbers.get(`${folder} ${id}`) ?? null, open: false, ...args }, publishable); }
  catch (error) { if (!(error instanceof RpError)) throw error; return `refused: ${error.message}`; }
  finally { process.stdout.write = write; }
  const given = stdout.match(/ give --read (\d+) /);
  if (given) reads(folder, id, given[1]);
  return stdout;
}
const MARK = /\[rp-council-wait /;
const takes = async (pattern, ...args) => assert.match(await command(...args), pattern);
async function refuses(reason, name, folder, ...rest) {
  const before = snapshot(folder), out = await command(name, folder, ...rest);
  assert.match(out, /^refused: /);
  assert.match(out, reason);
  assert.deepEqual(snapshot(folder), before);
}
// The secretary's working draft and map.
function drafting(folder, files = { "commit.md": "Write the spec\n", "files/1-spec/spec.md": "# Spec\n" }) {
  rmSync(pathsOf(folder).draft, { recursive: true, force: true });
  for (const [path, contents] of Object.entries(files)) put(join(pathsOf(folder).draft, path), contents);
  put(pathsOf(folder).map, "# Map\n");
  return folder;
}
// A command in a process of its own: its exit status and its output.
const DRIVER = `import { COUNCIL_COMMANDS } from ${JSON.stringify(SCRIPT)};
  const [name, folder, role, body, read] = process.argv.slice(1);
  Promise.resolve().then(() => COUNCIL_COMMANDS[name].run({ _: [folder], role, body, read, open: false }, () => new Promise((done) => setTimeout(done, 30, null)))).catch((error) => { console.error(error.message); process.exitCode = 1; });`;
const inProcess = (...args) => new Promise((done) => {
  const child = spawn(process.execPath, ["--input-type=module", "-e", DRIVER, "--", ...args]);
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => { output += chunk; });
  child.on("close", (status) => done({ status, output }));
});

describe("what comes next in a round", () => {
  const land = (n) => (folder) => ({ action: "land", draft: copyOf(folder, n) }), wake = () => ({ action: "wake" }), stalled = (reason) => () => ({ action: "stalled", reason });
  const REVISED = [["a", "post", "An objection."], ["a", "wait"], ["b", "wait"], ["a", "redraft"], ["b", "redraft"]];
  const drafts = (n) => [...POSITIONS, ...times(n - 1, DRAFT, ...REVISED), DRAFT];
  const cases = {
    "an empty thread": [[], wake],
    "a draft every member confirms is published": [[...POSITIONS, DRAFT, ["a", "confirm"], ["b", "confirm"]], land(1)],
    "a draft one member has not answered is not": [[...POSITIONS, DRAFT, ["a", "confirm"], ["b", "wait"]], wake],
    "a draft some confirm and some do not is revised": [[...POSITIONS, DRAFT, ["a", "post", "x"], ["a", "redraft"], ["b", "wait"], ["a", "redraft"], ["b", "confirm"]], wake],
    "a confirmation given before the others' review opened does not stand against a message in it": [[...POSITIONS, DRAFT, ["b", "post", "x"], ["b", "confirm"], ["a", "confirm"]], wake],
    "one given again once the message was open does": [[...POSITIONS, DRAFT, ["b", "post", "x"], ["b", "confirm"], ["a", "confirm"], ["a", "confirm"]], land(1)],
    "a later message cancels every other's answer": [[...POSITIONS, DRAFT, ["a", "confirm"], ["b", "wait"], ["b", "post", "x"], ["b", "confirm"]], wake],
    "a member's own message cancels its answer": [[...POSITIONS, DRAFT, ["a", "confirm"], ["a", "post", "x"], ["b", "confirm"], ["b", "confirm"]], wake],
    "a wait after an answer leaves it as it was": [[...POSITIONS, DRAFT, ["a", "confirm"], ["a", "wait"], ["b", "confirm"]], land(1)],
    "a revised draft is confirmed as the first": [[...drafts(2), ["a", "confirm"], ["b", "confirm"]], land(2)],
    "an answer to one draft says nothing of the next": [[...POSITIONS, DRAFT, ["a", "post", "x"], ["a", "wait"], ["b", "wait"], ["a", "redraft"], ["b", "confirm"], DRAFT, ["a", "confirm"]], wake],
    "an eighth draft can be confirmed": [[...drafts(8), ["a", "confirm"], ["b", "confirm"]], land(8)],
    "an eighth draft that is not stalls the round": [[...drafts(8), ...REVISED], stalled("eight drafts without agreement")],
    "a seventh that is not does not": [[...drafts(7), ...REVISED], wake],
  };
  for (const [name, [entries, expected]] of Object.entries(cases))
    it(name, () => { const folder = round(entries); assert.deepEqual(next(folder), expected(folder)); });

  it("needs each member of a larger council", () => {
    const members = ["c", "a", "b"], positions = members.flatMap((id) => [[id, "post", "Position."], [id, "wait"]]), all = members.map((id) => [id, "confirm"]);
    assert.equal(next(round([...positions, DRAFT, ...all.slice(1)], { members }), members).action, "wake");
    assert.equal(next(round([...positions, DRAFT, ...all], { members, n: 2 }), members).action, "land");
  });

  it("is over once the configured members are not the round's, in order, or its folder is missing", () => {
    const folder = round([...POSITIONS, DRAFT, ["a", "confirm"], ["b", "confirm"]]);
    for (const members of [["b"], ["b", "a"], ["a", "b", "c"], ["c", "d"]]) assert.deepEqual(next(folder, members), { action: "over" });
    assert.deepEqual(next(join(rounds, "9")), { action: "over" });
    assert.equal(readRound(join(rounds, "9")), null);
  });

  it("stalls once the secretary ends three turns in a row with nothing new in the thread, each turn counted once, until the round is continued", () => {
    const folder = round(POSITIONS, { secretary: { woken: false, ended: 0, entries: 4 } });
    for (const count of [1, 2, 3]) {
      assert.deepEqual(next(folder), { action: "wake" });
      wakeSecretary(folder);
      for (const _ of [1, 2]) endTurn(folder);
      assert.deepEqual(readRound(folder).secretary, { woken: false, ended: count, entries: 4 });
    }
    assert.deepEqual(next(folder), { action: "stalled", reason: "the secretary ended three turns with nothing new in the thread" });
    assert.equal(continueRound(folder), true);
    assert.deepEqual(next(folder), { action: "wake" });
  });
  it("counts no turn of the secretary in which the thread got something new, and starts again from it", () => {
    const folder = round(POSITIONS, { secretary: { woken: true, ended: 2, entries: 3 } });
    endTurn(folder);
    assert.deepEqual(readRound(folder).secretary, { woken: false, ended: 0, entries: 4 });
  });
  it("does not go on after eight drafts, nor without its folder", () => {
    assert.equal(continueRound(round([...drafts(8), ...REVISED])), false);
    assert.equal(continueRound(join(rounds, "9")), false);
    endTurn(join(rounds, "9"));
  });

  it("stops on what is malformed, naming the file and the reason", () => {
    const at = (path, value) => (data) => { const keys = path.split("."), last = keys.pop(); keys.reduce((each, key) => each[key], data)[last] = value; return data; };
    const edits = [
      [() => "{", /not valid JSON/], [() => [], /round: must be a JSON object/], [({ commit, ...data }) => data, /round: missing commit/], [at("extra", 1), /round: unexpected key: extra/],
      [at("role", "implementer"), /role: must be one of/], [at("pipeline", ".pipelines/demo"), /pipeline: must be an absolute path/], [at("commit", "abc"), /commit: must be a full commit hash/],
      [at("members", ["a"]), /members: must be two or more members/], [at("members", ["a", "a"]), /names a member twice: a/], [at("members", ["a", "secretary"]), /secretary is the council's secretary/],
      [at("frontier", "produce spec"), /frontier: must be a JSON object/], [at("guardrails", {}), /guardrails: must be a list/], [at("guardrails", [{ name: "x" }]), /guardrails\[0\]: missing text/],
      [at("secretary.woken", 1), /secretary: must hold/], [at("secretary.ended", -1), /secretary: must hold/],
    ];
    const folder = round(), path = join(folder, "round.json"), good = readFileSync(path, "utf8");
    for (const [edit, reason] of edits) {
      const data = edit(JSON.parse(good));
      writeFileSync(path, typeof data === "string" ? data : JSON.stringify(data));
      assert.throws(() => next(folder), (error) => error instanceof RpError && error.message.startsWith(path) && reason.test(error.message), String(reason));
    }
    rmSync(path);
    assert.throws(() => next(folder), /cannot read .*round\.json: missing/);
    writeFileSync(path, good);
    for (const first of ["a", "a ready", "c post", "secretary post", `a draft ${"0".repeat(64)}`, "secretary draft", "secretary draft 12"]) {
      put(join(folder, "thread/1.md"), `${first}\nA message.\n`);
      assert.throws(() => next(folder), /thread\/1\.md: its first line names no entry/, first);
    }
    rmSync(join(folder, "thread/1.md"));
    for (const [entries, n, reason] of [[[["a", "confirm"]], 2, /answers a draft, and the thread holds none/], [[...POSITIONS, OPEN, ["a", "confirm"]], 3, /confirms a draft with open blocks/]])
      assert.throws(() => next(round(entries, { n })), reason);
    put(join(folder, "thread/2.md"), "a post\nA message.\n");
    assert.throws(() => next(folder), /cannot read .*thread\/1\.md: missing/);
  });
});

describe("opening a round", () => {
  const opening = { role: SPEC, pipeline: "/repo/.pipelines/demo", commit: C1, members: ["a", "b"], frontier: { action: "produce", target: "spec", threads: [] }, guardrails: [{ name: "tests", text: "Run it." }] };

  it("numbers a council's rounds from 1, and keeps what the round opened on", () => {
    const first = newRoundFolder(rounds);
    assert.equal(first, join(rounds, "1"));
    openRound(first, opening);
    assert.deepEqual(readRound(first), { ...opening, secretary: { woken: false, ended: 0, entries: 0 } });
    for (const n of [2, 9, 10]) openRound(join(rounds, String(n)), opening);
    assert.equal(newRoundFolder(rounds), join(rounds, "11"));
    assert.deepEqual(earlierRounds(join(rounds, "10")).map((folder) => basename(folder)), ["1", "2", "9"]);
  });
  it("opens none over another, nor one that round.json could not hold", () => {
    openRound(join(rounds, "1"), opening);
    const before = snapshot(rounds);
    assert.throws(() => openRound(join(rounds, "1"), opening), /it exists/);
    assert.throws(() => openRound(join(rounds, "2"), { ...opening, members: ["a"] }), /members: must be two or more/);
    assert.deepEqual(snapshot(rounds), before);
  });
});

describe("the positions", () => {
  it("are hidden from the other members until the first draft, which comes with them", async () => {
    const folder = round();
    await takes(/^message 1 posted\. Run council wait/, "post", folder, "a", { message: "Position of a.\n" });
    await takes(/^The thread holds nothing you may read yet\.\n\nYou have not finished your position\./, "read", folder, "b");
    await refuses(/there is no draft yet/, "confirm", folder, "a");
    await refuses(/your position is not in the thread/, "wait", folder, "b");
    await takes(MARK, "wait", folder, "a");
    await takes(MARK, "wait", folder, "secretary");
    await takes(/^message 3 posted/, "post", folder, "b", { message: "Position of b.\n" });
    await takes(MARK, "wait", folder, "b");
    await takes(MARK, "wait", folder, "a");
    assert.deepEqual(kinds(folder), ["a post", "a wait", "b post", "b wait"]);
    const merge = await command("wait", folder, "secretary");
    assert.match(merge, /^Your step: Merge\. The next draft is draft 1\./);
    assert.match(merge, /=== Message 1, a ===\nPosition of a\.\n\n=== Message 3, b ===\nPosition of b\./);
    await refuses(/every member has answered, and the secretary is writing/, "post", folder, "a");
    await takes(/^draft 1 posted/, "post", drafting(folder), "secretary", { message: "Draft one.\n" });
    const given = await command("wait", folder, "a");
    assert.match(given, /=== Message 3, b ===\nPosition of b\.\n\n=== Message 5, secretary: draft 1, in .*\/drafts\/1-[0-9a-f]{12} ===\nDraft one\./);
    assert.doesNotMatch(given, /Position of a/);
    assert.equal(kinds(folder).length, 5);
  });
});

describe("the review of a draft", () => {
  const reviewing = (...more) => { const folder = round([...POSITIONS, DRAFT, ...more]); for (const id of ["a", "b"]) reads(folder, id, 5); return folder; };

  it("is asked of nobody who has not read the draft: every command but read and wait is refused, and wait gives it", async () => {
    const folder = round([...POSITIONS, DRAFT]);
    for (const name of ["post", "confirm", "redraft"]) await refuses(/holds 2 messages after the last one you say you have read\. This command recorded nothing\nread them, .*\n\n=== Message 2, b ===[^]* give --read 5 /, name, folder, "a");
    await takes(/draft 1, in/, "wait", folder, "a");
    assert.equal(kinds(folder).length, 5);
    await takes(/^message 6 posted/, "post", folder, "a");
  });

  it("is each member's own until every one has finished, by wait or by an answer, and then opens to all", async () => {
    const folder = reviewing();
    await takes(/The others read it once every member has finished/, "post", folder, "a", { message: "Objection of a.\n" });
    await takes(MARK, "wait", folder, "a");
    for (const [i, verb] of ["wait", "read"].entries()) assert.doesNotMatch(await command(verb, round([...POSITIONS, DRAFT, ["a", "post", "Objection of a."], ["a", "wait"]], { n: i + 2 }), "b"), /Objection of a/);
    await takes(/^message 8 posted/, "post", folder, "b", { message: "Objection of b.\n" });
    assert.doesNotMatch(await command("read", folder, "a"), /Objection of b/);
    const given = await command("confirm", folder, "b");
    assert.match(given, /^You confirm the draft as it stands\.\n\n=== Message 6, a ===\nObjection of a\./);
    assert.equal(nextStep(folder, ["a", "b"]).action, "wake");
    await takes(/=== Message 8, b ===\nObjection of b\./, "read", folder, "a");
  });

  it("goes on as a conversation: each message reaches the others at once, and none is written over one unread", async () => {
    const folder = reviewing(["a", "wait"], ["b", "wait"]);
    await takes(/^message 8 posted\. When you have nothing to add/, "post", folder, "a", { message: "One.\n" });
    for (const name of ["post", "confirm", "redraft"]) await refuses(/holds 1 message after the last one you say you have read[^]*=== Message 8, a ===\nOne\./, name, folder, "b");
    await takes(/=== Message 8, a ===\nOne\./, "read", folder, "b");
    await takes(/^message 9 posted/, "post", folder, "b", { message: "Two.\n" });
    await takes(/=== Message 9, b ===\nTwo\./, "wait", folder, "a");
    await takes(MARK, "redraft", folder, "a");
    await takes(/^You ask for the next draft\./, "redraft", folder, "b");
    assert.deepEqual(kinds(folder).slice(7), ["a post", "b post", "a redraft", "b redraft"]);
    await takes(/^Your step: Revise\. The next draft is draft 2\.\n\nAnswers: a redraft, b redraft\.\n\n=== Message 8, a ===/, "wait", folder, "secretary");
  });

  it("ends once every member confirms, for each of them and, once they had the time to end their turns, for the secretary", async () => {
    const folder = reviewing();
    await takes(MARK, "confirm", folder, "a");
    await takes(/^You confirm the draft as it stands\.\n\nEvery member confirmed the draft: end your turn\.\n$/, "confirm", folder, "b");
    await takes(/Every member confirmed the draft: end your turn/, "wait", folder, "a");
    for (const id of ["a", "secretary"]) await refuses(/the conversation is over/, "post", folder, id);
    await takes(MARK, "wait", folder, "secretary");
    utimesSync(join(folder, "thread/7.md"), 1, 1);
    await takes(/Every member confirmed the draft: end your turn/, "wait", folder, "secretary");
  });

  it("asks each member without an answer for one once nobody has anything left to read, also when every one of them waits", async () => {
    const folder = reviewing(["a", "wait"], ["b", "wait"]);
    for (const id of ["a", "b", "a"]) await takes(/^Every member waits.*the council needs your answer/, "wait", folder, id);
    assert.equal(kinds(folder).length, 7);
    await takes(MARK, "confirm", folder, "a");
    await takes(MARK, "wait", folder, "a");
    await takes(/^Every member waits/, "wait", folder, "b");
    await takes(/Every member confirmed/, "confirm", folder, "b");
  });

  it("takes no confirmation of open blocks, and no call for another draft that nobody has asked a change of", async () => {
    await refuses(/you have read no change asked for in this draft/, "redraft", reviewing(), "a");
    const folder = round([...POSITIONS, OPEN], { n: 2 });
    for (const id of ["a", "b"]) reads(folder, id, 5);
    await refuses(/this draft has open blocks, and cannot be confirmed/, "confirm", folder, "a");
    for (const id of ["a", "b"]) await command("redraft", folder, id);
    await takes(/^Your step: Settle\..*\n\nAnswers: .*\n\nNo member wrote about this draft\./, "wait", folder, "secretary");
  });

  it("takes nine messages of a member, whose next answer has the draft settled", async () => {
    const folder = reviewing(...times(9, ["a", "post", "Again."]));
    await refuses(/you have written 9 messages on this draft/, "post", folder, "a");
    await command("redraft", folder, "a");
    await refuses(/you have read no change asked for/, "redraft", folder, "b");
    await takes(/=== Message 6, a ===/, "wait", folder, "b");
    await takes(MARK, "redraft", folder, "b");
    await takes(/^Your step: Settle\./, "wait", folder, "secretary");
  });

  it("confirms nothing whose copy is gone or no longer as posted", async () => {
    const folder = reviewing(), copy = copyOf(folder, 1);
    requirePosted(folder);
    writeFileSync(join(copy, "commit.md"), "Changed\n");
    await refuses(/is gone or no longer what the secretary posted: remove .*\/council\/1 and run rp next.*\nreport this whole message as a blocker/, "confirm", folder, "a");
    rmSync(copy, { recursive: true });
    assert.throws(() => requirePosted(folder), /is gone or no longer/);
  });

  it("gives long messages by their paths", async () => {
    const folder = reviewing(["a", "wait"], ["b", "wait"], ["a", "post", "x".repeat(20001)]);
    assert.equal(await command("wait", folder, "b"), `Read each file whole:\n=== Message 8, a ===\n${join(folder, "thread/8.md")}\n\nOnce you have read this, give --read 8 in each command, until another number comes.\n`);
  });
});

describe("what a member has read", () => {
  // Every case: the thread, the number the member names, the command it runs, and what that gives it, a later message lost
  // on its way to it the first time.
  const lost = {
    "the first draft, by the wait after the position": [[...POSITIONS, DRAFT], 0, "wait", 5],
    "the next draft, by an answer to the one before": [[...POSITIONS, DRAFT, ["a", "wait"], ["b", "post", "x"], ["b", "wait"], ["a", "redraft"], ["b", "redraft"], DRAFT], 5, "confirm", 11],
    "an objection to the draft it answered": [[...POSITIONS, DRAFT, ["a", "confirm"], ["b", "wait"], ["b", "post", "x"]], 5, "confirm", 8],
    "an objection, by the wait after": [[...POSITIONS, DRAFT, ["a", "confirm"], ["b", "wait"], ["b", "post", "x"]], 5, "wait", 8],
    "an objection, by its own message": [[...POSITIONS, DRAFT, ["a", "wait"], ["b", "wait"], ["b", "post", "x"]], 5, "post", 8],
  };
  for (const [what, [entries, read, name, last]] of Object.entries(lost))
    it(`is what it names, so what was lost is given again and nothing is recorded: ${what}`, async () => {
      const folder = round(entries);
      for (const _ of [1, 2]) {
        reads(folder, "a", read);
        const out = await command(name, folder, "a");
        assert.match(out, new RegExp(`=== Message ${last}, [^]* give --read ${last} `));
        assert.equal(kinds(folder).length, entries.length);
      }
    });

  it("is no number of its own message, nor of one it was not given, and is not the secretary's to say", async () => {
    const folder = round([...POSITIONS, DRAFT, ["b", "post", "x"], ["a", "post", "y"]]);
    for (const read of ["1", "3", "6", "7", "8", "x", "-1"]) await refuses(/is no message this round gave you/, "wait", folder, "a", { read });
    await refuses(/--read is a member's/, "wait", folder, "secretary", { read: "5" });
  });

  it("is all of it again for one that lost its context, with its own messages, the draft's copy, and where it stands", async () => {
    const folder = round([...POSITIONS, DRAFT, ["a", "post", "An objection."]]), before = await command("read", folder, "a");
    assert.match(before, /=== Message 1, a ===\nPosition of a\.[^]*draft 1, in .*\/drafts\/1-[^]*=== Message 6, a ===\nAn objection\.[^]* give --read 5 [^]*You have not finished your review of draft 1\./);
    await command("redraft", folder, "a");
    await takes(/You have finished your review of draft 1, and your answer, redraft, stands\./, "read", folder, "a");
    await takes(/=== Message 1, a ===[^]*=== Message 6, a ===/, "read", folder, "secretary");
  });
});

describe("the secretary's draft", () => {
  const FILES = { "commit.md": "Write the spec\n", "files/1-spec/spec.md": "# Spec\n\nConfirmed.\n", "messages/1.md": "open spec\n\nA question.\n" }, COPY = { ...FILES, "map.md": "# Map\n" };
  const due = () => drafting(round(POSITIONS), FILES);

  it("is frozen with the map as they stand, under the digest its entry records", async () => {
    const folder = due();
    await takes(/^draft 1 posted\. Run council wait\./, "post", folder, "secretary");
    put(join(pathsOf(folder).draft, "commit.md"), "Changed later.\n");
    assert.deepEqual(snapshot(copyOf(folder, 1)), COPY);
    const digest = digestOf(copyOf(folder, 1));
    assert.equal(readFileSync(join(folder, "thread/5.md"), "utf8"), `secretary draft ${digest}\nA message.`);
    assert.equal(basename(copyOf(folder, 1)), `1-${digest.slice(0, 12)}`);
  });

  it("changes its digest with a file's bytes, the mode Git keeps, or the paths, and with nothing else", async () => {
    const folder = due(), kept = join(folder, "kept"), spec = "files/1-spec/spec.md";
    await command("post", folder, "secretary");
    const copy = copyOf(folder, 1), posted = digestOf(copy);
    cpSync(copy, kept, { recursive: true });
    const changes = {
      "the same bytes written again": [() => writeFileSync(join(copy, spec), COPY[spec]), true], "a permission Git does not keep": [() => chmodSync(join(copy, spec), 0o600), true],
      "a file's bytes": [() => writeFileSync(join(copy, spec), "# Spec\n"), false], "a file's mode": [() => chmodSync(join(copy, spec), 0o755), false], "a file more": [() => put(join(copy, "files/log.txt"), ""), false],
      "a file less": [() => rmSync(join(copy, "commit.md")), false], "a file's name": [() => renameSync(join(copy, spec), join(copy, "files/1-spec/spac.md")), false],
    };
    for (const [what, [change, same]] of Object.entries(changes)) {
      change();
      assert.equal(digestOf(copy) === posted, same, what);
      rmSync(copy, { recursive: true, force: true });
      cpSync(kept, copy, { recursive: true });
    }
  });

  it("holds the files it links to, and no link back into itself", async () => {
    const folder = due(), evidence = join(folder, "members/a/evidence"), { draft } = pathsOf(folder);
    put(join(evidence, "run.log"), "ok\n");
    symlinkSync(evidence, join(draft, "messages/1"));
    symlinkSync("..", join(draft, "files/loop"));
    await refuses(/links back into itself/, "post", folder, "secretary");
    rmSync(join(draft, "files/loop"));
    await command("post", folder, "secretary");
    put(join(evidence, "run.log"), "changed\n");
    assert.deepEqual(snapshot(copyOf(folder, 1)), { ...COPY, "messages/1/run.log": "ok\n" });
  });

  it("is refused, writing nothing, when it cannot be published, unless it is posted with open blocks", async () => {
    const folder = due(), publishable = async () => "messages/1.md: a spec-producer opens no thread about spec";
    await refuses(/the draft cannot be published: messages\/1\.md: a spec-producer opens no thread about spec\ncorrect it in .*\/draft, and run/, "post", folder, "secretary", { publishable });
    await takes(/^draft 1 posted/, "post", folder, "secretary", { publishable, open: true });
    assert.equal(kinds(folder).at(-1), "secretary open");
  });

  it("is refused while none is due, without a draft or a map, and with an empty message", async () => {
    const early = drafting(round(POSITIONS.slice(0, 3), { n: 2 }));
    await refuses(/no draft is due: the members are at work/, "post", early, "secretary");
    const folder = due();
    await refuses(/is empty/, "post", folder, "secretary", { message: " \n" });
    for (const path of ["map", "draft"]) { rmSync(pathsOf(folder)[path], { recursive: true }); await refuses(new RegExp(`no ${path} at`), "post", folder, "secretary"); }
  });

  it("is posted once by posts that run beside each other, and the copy stays the recorded one's", async () => {
    const folder = due(), files = [0, 1, 2, 3].map((n) => { const path = join(dirname(rounds), `${n}.md`); writeFileSync(path, `Message ${n}.\n`); return path; });
    const results = await Promise.all(files.map(async (file, i) => {
      await new Promise((done) => setTimeout(done, i * 25));
      put(join(pathsOf(folder).draft, "commit.md"), `Version ${i}\n`);
      return inProcess("council post", folder, `${SPEC}-secretary`, file);
    }));
    assert.equal(results.filter(({ status }) => status === 0).length, 1, JSON.stringify(results));
    assert.equal(kinds(folder).filter((kind) => kind === "secretary draft").length, 1);
    requirePosted(folder);
  });
});

describe("commands", () => {
  it("are refused to who has no seat, outside a council folder, and to the wrong seat", async () => {
    const folder = round([...POSITIONS, DRAFT]);
    await refuses(/spec-producer-c has no seat in this council\ngive --role your own role name: spec-producer-a, spec-producer-b, spec-producer-secretary/, "wait", folder, "c");
    for (const name of ["confirm", "redraft"]) await refuses(/it is a member's/, name, folder, "secretary");
    await refuses(/--open is the secretary's/, "post", folder, "a", { open: true });
    assert.match(await command("wait", join(rounds, "9"), "a", { role: SPEC }), /no council folder/);
  });

  it("written at the same moment lose no entry and each take a number of their own", async () => {
    const members = ["a", "b", "c", "d", "e", "f"], folder = round([], { members }), file = join(dirname(rounds), "position.md");
    writeFileSync(file, "Position.\n");
    const results = await Promise.all(members.map((id) => inProcess("council post", folder, `${SPEC}-${id}`, file)));
    assert.ok(results.every(({ status }) => status === 0), JSON.stringify(results));
    assert.deepEqual(kinds(folder).sort(), members.map((id) => `${id} post`));
    await Promise.all(members.map((id) => inProcess("council wait", folder, `${SPEC}-${id}`)));
    assert.equal(kinds(folder).length, 12);
    await takes(/^Your step: Merge/, "wait", folder, "secretary");
  });

  it("written at the same moment in a conversation never go over one another unread", async () => {
    for (let n = 1; n <= 8; n++) {
      const folder = round([...POSITIONS, DRAFT, ["a", "wait"], ["b", "wait"]], { n }), file = join(dirname(rounds), "message.md");
      for (const id of ["a", "b"]) reads(folder, id, 5);
      writeFileSync(file, "At once.\n");
      const results = await Promise.all(["a", "b"].map((id) => inProcess("council post", folder, `${SPEC}-${id}`, file, "5")));
      assert.deepEqual(results.map(({ status }) => status).sort(), [0, 1], JSON.stringify(results));
      assert.equal(kinds(folder).length, 8);
    }
  });
});

describe("waiting", () => {
  const fast = { poll: 5 };
  const waiting = async (entries = [...POSITIONS, DRAFT, ["a", "wait"], ["b", "wait"], ["b", "post", "One."], ["b", "redraft"]]) => {
    const folder = round(entries);
    for (const id of ["a", "b"]) reads(folder, id, 8);
    return { folder, printed: await command("redraft", folder, "a") };
  };
  // A member that waits while the other is at work.
  const held = async () => { const folder = round([...POSITIONS, DRAFT]); for (const id of ["a", "b"]) reads(folder, id, 5); return { folder, printed: await command("confirm", folder, "a") }; };

  const waitsOf = (folder, id) => readdirSync(join(folder, "waits", id)).filter((name) => name.endsWith(".json")).map((name) => join(folder, "waits", id, name));

  it("holds the result until there is something for the seat, and puts it in place of the line", async () => {
    const { folder, printed } = await held(), result = hold(`before\n${printed}after`, fast);
    await new Promise((done) => setTimeout(done, 40));
    await command("post", folder, "b", { message: "An objection.\n" });
    await command("wait", folder, "b");
    assert.equal(await result, "before\nYou confirm the draft as it stands.\n\n=== Message 7, b ===\nAn objection.\n\nOnce you have read this, give --read 7 in each command, until another number comes.\nafter");
    assert.deepEqual(readdirSync(join(folder, "waits/a")), []);
  });

  it("gives the secretary its step, and how the members are when nothing comes for long", async () => {
    const folder = round(POSITIONS.slice(0, 3)), printed = await command("wait", folder, "secretary");
    await command("wait", folder, "a");
    const report = await hold(printed, { ...fast, report: 20 });
    assert.match(report, /^Nothing for you yet\. a waits; b does not wait, and last wrote 0 minutes ago\. See to the members/);
    const result = hold(await command("wait", folder, "secretary"), fast);
    await command("wait", folder, "b");
    assert.match(await result, /^Your step: Merge/);
  });

  it("tells the secretary once that a member ended its turn, before a step alone, and never once the draft is confirmed", async () => {
    const start = (folder, id) => { put(join(folder, "../rp/spec-producer.md"), `- Your folder: ${folder}/members/${id}\n`); return `Read your assignment: ${join(folder, "../rp/spec-producer.md")}.`; };
    const folder = round(POSITIONS.slice(0, 3));
    await command("wait", folder, "a");
    memberTurn(start(folder, "b"), true);
    await takes(/^Nothing for you yet\. a waits; b has ended its turn\. See to the members/, "wait", folder, "secretary");
    await takes(/rp-council-wait/, "wait", folder, "secretary");
    memberTurn(start(folder, "b"), true);
    await command("wait", folder, "b");
    await takes(/^Your step: Merge/, "wait", folder, "secretary");
    const done = round([...POSITIONS, DRAFT]);
    for (const id of ["a", "b"]) { reads(done, id, 5); await command("confirm", done, id); memberTurn(start(done, id), true); }
    await takes(/rp-council-wait/, "wait", done, "secretary");
  });

  it("tells a secretary that has waited long which member does not wait, its last answer aside, and nothing once the draft is confirmed", async () => {
    const folder = round([...POSITIONS, DRAFT]), late = { ...fast, report: 0 };
    for (const id of ["a", "b"]) reads(folder, id, 5);
    await hold(await command("wait", folder, "a"), { ...fast, limit: 0 });
    await command("confirm", folder, "b");
    assert.match(await hold(await command("wait", folder, "secretary"), late), /^Nothing for you yet\. a does not wait, and last wrote 0 minutes ago; b waits\./);
    await command("confirm", folder, "a");
    let stopped = false;
    const result = hold(await command("wait", folder, "secretary"), { ...late, gone: () => stopped });
    await new Promise((done) => setTimeout(done, 40));
    stopped = true;
    assert.equal(await result, null);
  });

  it("holds nothing without a mark, for a mark already held or ended, for one a minute old, and once nobody waits for the result", async () => {
    assert.equal(await hold("Some output.\n", fast), null);
    assert.equal(await hold('[rp-council-wait {"folder":"/none","seat":"a","token":"00"}]', fast), null);
    assert.equal(await hold("[rp-council-wait {broken}]", fast), null);
    const { folder, printed } = await held();
    let stopped = false;
    const first = hold(printed, { ...fast, gone: () => stopped });
    assert.equal(await hold(printed, fast), null);
    stopped = true;
    assert.equal(await first, null);
    assert.deepEqual(waitsOf(folder, "a"), []);
    const again = await command("wait", folder, "a"), second = hold(again, fast);
    await command("read", folder, "a");
    assert.equal(await second, null);
    assert.equal(await hold(again, fast), null);
    assert.equal(await hold(printed, fast), null);
    const old = await command("wait", folder, "a"), [path] = waitsOf(folder, "a"), wait = JSON.parse(readFileSync(path, "utf8"));
    writeFileSync(path, JSON.stringify({ ...wait, at: wait.at - 61e3 }));
    assert.equal(await hold(old, fast), null);
  });

  it("shows that it is held by the time of its file, which goes when nobody waits for the result any more", async () => {
    const { folder, printed } = await held(), [path] = waitsOf(folder, "a");
    let stopped = false;
    const result = hold(printed, { ...fast, gone: () => stopped });
    utimesSync(path, 1, 1);
    await new Promise((done) => setTimeout(done, 40));
    assert.ok(Date.now() - statSync(path).mtimeMs < 1000);
    stopped = true;
    await result;
    assert.equal(existsSync(path), false);
  });

  it("goes alone when nobody waits for its result: the seat's next wait, made at that moment, stays", async () => {
    const { folder, printed } = await held();
    const [path] = waitsOf(folder, "a"), next = join(dirname(path), "ff.json");
    assert.equal(await hold(printed, { ...fast, gone: () => { writeFileSync(next, readFileSync(path)); return true; } }), null);
    assert.deepEqual(waitsOf(folder, "a"), [next]);
  });

  it("is claimed by one hook, whose claim another call neither takes nor ends", async () => {
    const { folder, printed } = await held(), first = hold(printed, fast);
    for (const _ of [1, 2]) assert.equal(await hold(printed, fast), null);
    await command("post", folder, "b", { message: "An objection.\n" });
    await command("wait", folder, "b");
    assert.match(await first, /An objection/);
  });

  it("gives the next command what comes once nobody waits for the result", async () => {
    const { folder, printed } = await held(), result = hold(printed, { ...fast, gone: () => true });
    await command("post", folder, "b");
    await command("wait", folder, "b");
    assert.equal(await result, null);
    await takes(/=== Message 7, b ===/, "wait", folder, "a");
  });

  it("ends when the round's folder goes, asks for another wait at its limit, and tells what is malformed", async () => {
    const { folder, printed } = await held();
    assert.match(await hold(printed, { ...fast, limit: 10 }), /Nothing new yet: run council wait again\.\n$/);
    const broken = hold(await command("wait", folder, "a"), fast);
    put(join(folder, "thread/7.md"), "nonsense\n");
    assert.match(await broken, /^rp: .*thread\/7\.md: its first line names no entry/);
    rmSync(join(folder, "thread/7.md"));
    const result = hold(await command("wait", folder, "a"), fast);
    rmSync(folder, { recursive: true });
    assert.match(await result, /The council's round is over: end your turn/);
  });

  it("holds a member whose answer stands while the secretary writes, and gives it the next draft", async () => {
    const { folder, printed } = await waiting(), result = hold(printed, fast);
    await command("post", drafting(folder), "secretary", { message: "Draft two.\n" });
    assert.match(await result, /=== Message 11, secretary: draft 2, in .*\/drafts\/2-[0-9a-f]{12} ===\nDraft two\./);
  });
});

describe("checks that run once", () => {
  const TESTS = { name: "tests", text: "Run `npm test`." }, LINT = { name: "lint", text: "Run `npm run lint`." };
  const outcome = (record, first) => put(join(record, "outcome.md"), `${first}\n\nnpm test\n`);
  const open = (n, { role = REVIEW, commit = C1, guardrails = [TESTS], sameFiles = () => false } = {}) => {
    const folder = join(rounds, String(n));
    openRound(folder, { role, pipeline: "/repo/.pipelines/demo", commit, members: ["a", "b"], frontier: {}, guardrails }, sameFiles);
    return folder;
  };
  const record = (folder, n = 1) => join(folder, "checks", String(n));
  const assigned = (folder) => JSON.parse(readFileSync(join(folder, "checks", `${basename(copyOf(folder, readdirSync(join(folder, "drafts")).length))}.json`), "utf8"));
  // A producer's round up to its first draft, posted by the command.
  const drafted = async ({ files, open: blocks = false, ...options } = {}) => {
    const folder = drafting(round(POSITIONS, { guardrails: [TESTS], ...options }), files);
    assert.match(await command("post", folder, "secretary", { open: blocks }), /^draft 1 posted/);
    return folder;
  };

  it("are a review's from its opening, and hold back the first member's position alone until each has an outcome", async () => {
    const folder = open(1, { guardrails: [TESTS, LINT] });
    assert.deepEqual(JSON.parse(readFileSync(join(record(folder), "check.json"), "utf8")), { guardrail: "tests", text: TESTS.text, commit: C1 });
    assert.deepEqual(checksOf(folder), [{ guardrail: "tests", folder: record(folder), stands: false }, { guardrail: "lint", folder: record(folder, 2), stands: false }]);
    await takes(/^message 1/, "post", folder, "b");
    await refuses(/tests has no outcome: .*checks\/1\/outcome\.md has no first line passed, failed, blocked/, "post", folder, "a");
    outcome(record(folder), "failed");
    await refuses(/lint has no outcome/, "post", folder, "a");
    outcome(record(folder, 2), "passed");
    await takes(/^message 2/, "post", folder, "a");
    assert.deepEqual(checksOf(folder).map(({ stands }) => stands), [false, true]);
  });

  it("are not run again in a later round on the same files by the same guardrail and text, once they passed", () => {
    // Each case: the first round's outcome, the second round's options, and whether the record is reused.
    const cases = [["passed", {}, true], ["failed", {}, false], ["blocked", {}, false], [null, {}, false], ["passed", { guardrails: [{ ...TESTS, text: "Other." }] }, false], ["passed", { guardrails: [{ ...TESTS, name: "suite" }] }, false],
      ["passed", { commit: C2 }, false], ["passed", { commit: C2, sameFiles: (a, b) => a === C1 && b === C2 }, true]];
    for (const [says, options, reused] of cases) {
      rmSync(rounds, { recursive: true, force: true });
      const old = open(1);
      if (says) outcome(record(old), says);
      const folder = open(2, options);
      assert.deepEqual(checksOf(folder).map(({ folder: at, stands }) => [at, stands]), [[record(reused ? old : folder), reused]], JSON.stringify([says, options]));
    }
  });

  it("are a producer council's on each draft that can be confirmed and holds files, given to the members with it", async () => {
    const folder = await drafted(), given = await command("wait", folder, "a"), other = await command("wait", folder, "b");
    assert.deepEqual(assigned(folder), [record(folder)]);
    assert.equal(JSON.parse(readFileSync(join(record(folder), "check.json"), "utf8")).files, digestOf(join(copyOf(folder, 1), "files")));
    assert.ok(given.includes(`Guardrails you run on this draft for the whole council, before you confirm it:\ntests — ${record(folder)}\n`));
    assert.ok(other.includes(`Guardrails that run once, and the record of each:\ntests — ${record(folder)}\n`));
    for (const options of [{ n: 2, open: true }, { n: 3, files: { "commit.md": "x\n", "messages/1.md": "open spec\nx\n" } }, { n: 4, guardrails: [] }]) {
      const none = await drafted(options);
      assert.equal(existsSync(record(none)), false);
      assert.doesNotMatch(await command("wait", none, "a"), /Guardrails/);
    }
  });

  it("keep the first member alone from confirming a producer council's draft until each says passed", async () => {
    const folder = await drafted();
    for (const id of ["a", "b"]) await command("read", folder, id);
    await refuses(/tests has no outcome: .*\n.*copy of what .*\/files holds, then run the check/, "confirm", folder, "a");
    for (const [says, instead] of [["failed", "post its result"], ["blocked", "report it as a blocker"]]) {
      outcome(record(folder), says);
      await refuses(new RegExp(`tests has not passed: .* says ${says}\n${instead}`), "confirm", folder, "a");
    }
    await takes(MARK, "confirm", folder, "b");
    outcome(record(folder), "passed");
    await takes(/Every member confirmed/, "confirm", folder, "a");
  });

  it("run again on the next draft when its files differ, or when they failed, and not when they passed on the same files", async () => {
    const cases = [["passed", "# Spec\n", 1], ["passed", "# Another\n", 2], ["failed", "# Spec\n", 2]];
    for (const [i, [says, text, n]] of cases.entries()) {
      const folder = await drafted({ n: i + 1, commit: String(i).repeat(40) });
      outcome(record(folder), says);
      for (const id of ["a", "b"]) await command("read", folder, id);
      await command("post", folder, "a");
      await command("wait", folder, "a");
      await command("wait", folder, "b");
      for (const id of ["a", "b"]) await command("redraft", folder, id);
      await takes(/^draft 2 posted/, "post", drafting(folder, { "commit.md": "Again\n", "files/1-spec/spec.md": text }), "secretary");
      assert.deepEqual(assigned(folder), [record(folder, n)], says);
    }
  });

  it("stop when the list of a draft's or a review's records is gone", async () => {
    const folder = await drafted(), review = open(2);
    rmSync(join(folder, "checks", `${basename(copyOf(folder, 1))}.json`));
    reads(folder, "a", 5);
    await refuses(/cannot read .*checks\/1-.*\.json: missing/, "confirm", folder, "a");
    rmSync(join(review, "checks/commit.json"));
    await refuses(/cannot read .*commit\.json: missing/, "post", review, "a");
  });
  it("stop on a malformed record, naming it", () => {
    const folder = open(1), path = join(record(folder), "check.json");
    for (const [text, reason] of [["{", /not valid JSON/], ["{}", /missing guardrail/], [JSON.stringify({ guardrail: "tests", text: "x", commit: "abc" }), /commit: must be/]]) {
      put(path, text);
      assert.throws(() => checksOf(folder), (error) => error instanceof RpError && error.message.startsWith(path) && reason.test(error.message));
    }
  });
});
