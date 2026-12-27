// council — the conversation of a council of several members, kept in its council folder. It owns that folder: its files,
// the commands `council post`, `read`, `wait`, `confirm`, and `redraft`, what comes next in a round, and the waiting. It
// runs no Git and holds no pipeline state: rp.mjs imports it, plans and lands with it, and passes in what depends on the
// pipeline. The plugins' hooks import `hold`. Zero dependencies.
//
// WORDS
//
//   council's role   `spec-producer`, `design-doc-producer`, or `reviewer`: the role whose turn the council takes.
//   seat             a member or the secretary, named by its role name in commands: `<council's role>-<member id>` or
//                    `<council's role>-secretary` (§ roleNameOf); in the thread, by its id.
//   round            one turn of the council's role: one conversation, from the members' positions to a confirmed draft.
//   thread           the round's entries, numbered from 1. Everything about the conversation is computed from them (§ talkOf).
//   read             what a member has read is what it names, never what was sent to it: every delivery ends with the number of
//                    its last entry, and the member's commands give that number back with `--read`, nothing being 0. A
//                    command whose member may read a later entry records nothing, and gives it every one after that number.
//   finished         a member has finished its review of the last draft, or its position, once it waits or answers after it.
//   sealed           until every member has finished, no member reads what another wrote since the last draft; and before the
//                    first draft, none reads another's position.
//   answer           `confirm`, which publishes the draft as it stands once every member confirms it, or `redraft`, which asks
//                    for the next one. It stands while its member has written nothing after it and had read, when it gave it,
//                    every message the others have written on the draft.
//   due              what the thread asks of the secretary once every member's answer stands, or every position is in:
//                      Merge       the first draft
//                      Revise      the next draft
//                      Settle      the next draft, deciding what is still open: on open blocks nobody wrote about, or once a
//                                  member has written all the messages one draft takes
//                      Confirmed   nothing: every member confirms the draft
//                      Stalled     nothing: the eighth draft is not confirmed
//                    While something is due, no member writes.
//   runner           the first member: it runs the guardrails that run once.
//
// THE FOLDER
//
//   A round's council folder is `<rounds>/<n>/`, `<n>` from 1. `<rounds>` is the council's own folder, which rp.mjs chooses:
//   `<worktree folder root>/.council/<pipeline branch>/<council's role>/`. Every path below is in `<rounds>/<n>/`.
//
//   round.json            the commands rp.mjs runs. A JSON object:
//     role                  the council's role
//     pipeline              the absolute path of the pipeline folder in the pipeline worktree
//     commit                the round's commit, its full hash; in a review, the review head
//     members               the member ids, in the configured order, two or more
//     frontier              the frontier entry the round opened on, an object kept as rp.mjs gives it and never read here
//     guardrails            the guardrails that run once, a list of { name, text }, as the runner is given them
//     secretary             `woken`, whether a plan woke it and its turn has not ended since; `ended`, how many turns in a row
//                           it ended with nothing new in the thread; and `entries`, how many the thread held at the last
//   thread/<n>.md         one entry. Its first line is `<seat's id> <kind>`, and a message follows. Its kind: a member's
//                         `post`, a message; `wait`; `confirm`; or `redraft`; the secretary's `draft`, or `open` for one that
//                         holds an open block, followed on that line by the digest (§ digestOf) of its copy in `drafts/`.
//   waits/<id>/<token>.json   a wait of the seat, while nothing has ended it: `at`, its time; and `read`, the number its
//                         command named. The hook that holds the wait touches it at every look, and removes no other.
//   waits/<id>/<token>    made by the one hook that holds that wait.
//   ended/<id>            the member ended its turn, and the secretary has not been told.
//   members/<id>/         the member: its position, its evidence, its scratch.
//   draft/                the secretary's working draft: `commit.md`, `files/`, `messages/`.
//   map.md                the secretary's merge map.
//   drafts/<n>-<digest>/  council post, from the secretary: `draft/`'s contents and `map.md` as the post found them, links
//                         followed. `<n>` counts the round's drafts, from 1, and `<digest>` is the first 12 characters of the
//                         copy's. The members read this copy and rp.mjs publishes it. Nobody confirms or publishes it unless
//                         it gives the digest its post recorded (§ requirePosted).
//   checks/<n>/           the record of one run of a guardrail that runs once. `<n>` counts the round's records, from 1.
//     check.json            A JSON object: `guardrail`, its name; `text`, as the runner is given it; `commit`, the round's; and
//                           in a producer council `files`, the digest of the draft's `files/` it runs on.
//     outcome.md            the runner, last, after the output it saves beside it. Its first line, `passed`, `failed`, or
//                         `blocked`, is the record's outcome; the record has none until that line is there.
//   checks/<name>.json    a list of the records, absolute paths, that answer for what `<name>` names: `commit`, in a review,
//                         assigned when the round opens; or a draft's copy, `<n>-<digest>`, in a producer council, assigned to
//                         each draft without open blocks that holds files.
//
//   Every file and folder written here appears whole or not at all, under a name beginning with a dot until it is whole:
//   an interrupted command, or one whose result was lost, is run again, but for a `post`, whose entry may be written. An entry is a command's last write, and takes the number after the last one it
//   read, or, when another took it meanwhile, is decided again on the thread as it then stands: so no command writes on
//   what it has not read, and none needs a lock.
//
// WAITING
//
//   A seat with nothing to do runs `council wait`; `confirm` and `redraft` wait too. When there is something for it, the
//   command prints it. Otherwise it prints a line that ends in a mark, and the hook a plugin runs after every shell command
//   finds the mark and calls `hold`, which keeps that result back until there is something, so the seat waits inside its
//   turn. A mark is held once, within a minute of its wait. A seat that reads the line itself waits again, and has no hook when it
//   then reads it again.
//
//   The hooks also call `memberTurn` when a session's turn begins and ends, so a waiting secretary learns at once that a
//   member ended its own. It also hears how the members are when nothing else has come for long.
//
// WHAT RP.MJS KEEPS
//
//   The turn record names the council folder of the open round, and that alone makes a round open. The command that ends a
//   round (a landing, `superseded`, `over` below, a `continueRound` that returns false) removes that name; the folder stays.
//   To open a round, rp.mjs records the folder `newRoundFolder` gives and then calls `openRound`: interrupted in between,
//   the record names a missing folder, which is a round that is over, and the next plan opens that same number.
//
// FOR RP.MJS
//
//   nextStep(folder, members), which writes nothing
//     What comes next in the open round at `folder`, `members` the configured member ids in order. One of:
//       { action: "over" }              the folder is missing, or the configured members are not the round's: plan from the
//                                       frontier
//       { action: "wake" }              wake the secretary, who holds the round with its members
//       { action: "land", draft }       every member confirmed the draft at `draft`: publish that folder
//       { action: "stalled", reason }   `the secretary ended three turns with nothing new in the thread` or `eight drafts
//                                       without agreement`: wake nobody
//     `rp land --role <council's role>` publishes only on `land`.
//   openRound(folder, { role, pipeline, commit, members, frontier, guardrails }, sameFiles)
//     Creates the round at a folder `newRoundFolder` gave. A folder that exists stops it. `sameFiles(a, b)`, for a review:
//     whether two commits hold the same files but for the council's own threads; false when the clone lacks one.
//   wakeSecretary(folder), endTurn(folder), continueRound(folder)
//     For `rp next --apply`, for `rp land --role <the secretary>`, which counts a turn once, and for `rp start --apply`,
//     which clears the count and returns whether the round goes on: false when it is out of drafts or its folder is missing.
//   checksOf(folder)
//     The records of a review, none in a producer council, a list of { guardrail, folder, stands }: `stands`, its outcome is passed, so nobody runs it
//     again. A record is reused when a check of the same guardrail, by the same text, on the same files passed, in any round
//     of the council; otherwise the runner gets a new one, or this round's own that still has no outcome.
//   requirePosted(folder, stop)
//     Stops, through `stop(reason)`, which throws, when the copy of the last draft is gone or no longer gives the digest its
//     post recorded, saying what the orchestrator does.
//   readRound, newRoundFolder(rounds), earlierRounds(folder), pathsOf(folder), roleNameOf(role, id), runnerOf(members),
//   digestOf(folder), modeOf(path)
//     The data of round.json, null when the folder is missing; the path of the council's next round; the folders of those
//     before; the paths an assignment gives; a seat's role name; the runner's id; the digest of the files under a folder,
//     each one's path, mode as Git keeps it, and bytes; and that mode.
//
// COMMANDS
//
//   COUNCIL_COMMANDS, by name, each { usage, options, run } as rp.mjs's COMMANDS holds them. `run(args, publishable)` takes
//   parseArgs's result and may return a promise.
//     publishable(folder, draft)   for the secretary's post without --open: builds the publication of the draft folder
//                             `draft` of the round at `folder` without moving any branch, and returns null, or the reason
//                             it cannot be made, naming files by their path in the draft folder. `draft` also holds `map.md`,
//                             which is not published. What no correction of the draft mends, as a round that is over, it
//                             throws as RpError. May return a promise.
//
// SHARED CRITERIA, which rp.mjs reads its own files and commands by
//
//   COUNCIL_ROLES, MEMBER_ID, SECRETARY
//     The roles a council takes the turn of, the pattern of a member's id, and the secretary's.
//   rosterOf(entries, at, malformed, idIn)
//     The member ids of a council, in order, from a list wherever it is recorded: one or more, each an id, none the
//     secretary's, none twice. `at` names the list. `idIn(entry, where)` gives an entry's id and the name of its place, when
//     the entry is more than the id. What is malformed goes to `malformed(reason)`, which throws.
//   isObject(value), isHash(value)
//     Whether a value is a JSON object, or a full commit hash.
//
// ERRORS
//
//   `fail`, `wrong` (a wrong use of a command), and `misuse` (a command line it does not take) throw them.
//   RpError is the one class thrown on purpose, for what cannot be read, is malformed, or is refused, and nothing is written
//   then. rp.mjs imports it as its own, so one `catch` serves both files.

import { createHash } from "node:crypto";
import { closeSync, copyFileSync, existsSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import process from "node:process";
import { isDeepStrictEqual } from "node:util";

// What cannot be read, or a command used wrongly: stops the command.
export class RpError extends Error {}
export const fail = (message) => { throw new RpError(message); };
// A wrong use of `command`: what was wrong, then, on a line of its own, what to run instead.
export const wrong = (command, what, instead) => fail(`${command}: ${what}\n${instead}`);
// A command line `command`, whose form is `usage`, does not take: what was wrong, then that form.
export const misuse = ({ usage }, command, what) => wrong(command, what, `usage: node rp.mjs ${usage}`);
const misused = (command, what) => misuse(COUNCIL_COMMANDS[command], command, what);

export const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
export const isHash = (value) => typeof value === "string" && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value);

// --- seats ------------------------------------------------------------------------

const REVIEWER = "reviewer";
export const COUNCIL_ROLES = ["spec-producer", "design-doc-producer", REVIEWER];
export const MEMBER_ID = /^[a-z0-9][a-z0-9-]*$/;
export const SECRETARY = "secretary";
export function rosterOf(entries, at, malformed, idIn = (entry, where) => [entry, where]) {
  if (!Array.isArray(entries) || !entries.length) malformed(`${at}: must be a non-empty list of members`);
  const ids = [];
  for (const [i, entry] of entries.entries()) {
    const [id, where] = idIn(entry, `${at}[${i}]`);
    if (typeof id !== "string" || !MEMBER_ID.test(id)) malformed(`${where}: must match ${MEMBER_ID.source}`);
    if (id === SECRETARY) malformed(`${where}: ${SECRETARY} is the council's secretary, and no member's id`);
    if (ids.includes(id)) malformed(`${where}: names a member twice: ${id}`);
    ids.push(id);
  }
  return ids;
}
export const roleNameOf = (role, id) => `${role}-${id}`;
export const runnerOf = (members) => members[0];

// The messages a member writes on one draft, the drafts of a round, and the turns in a row the secretary may end with
// nothing new in the thread. A stall's reason spells the last two out.
const MAX_MESSAGES = 9, MAX_DRAFTS = 8, MAX_ENDED = 3;

// --- files ------------------------------------------------------------------------

// The text of a file, or null when no file is at its path.
function textOf(path) {
  try { return readFileSync(path, "utf8"); }
  catch (error) { if (error.code === "ENOENT" || error.code === "ENOTDIR") return null; fail(`cannot read ${path}: ${error.message}`); }
}
// The entries of a folder named by a number, ascending; none when the folder is missing.
function numbersIn(folder) {
  let names;
  try { names = readdirSync(folder); }
  catch (error) { if (error.code === "ENOENT") return []; fail(`cannot read ${folder}: ${error.message}`); }
  return names.filter((name) => /^[1-9]\d*$/.test(name)).map(Number).sort((a, b) => a - b);
}
const nextIn = (folder) => join(folder, String((numbersIn(folder).at(-1) ?? 0) + 1));
// The files under a folder, by their paths inside it, in one order; none when the folder is missing.
function filesIn(folder, inner = "") {
  if (!existsSync(join(folder, inner))) return [];
  return readdirSync(join(folder, inner)).sort().flatMap((name) => {
    const rel = join(inner, name);
    return statSync(join(folder, rel)).isDirectory() ? filesIn(folder, rel) : [rel];
  });
}
export const modeOf = (path) => statSync(path).mode & 0o111 ? "100755" : "100644";
export function digestOf(folder) {
  const digest = createHash("sha256");
  for (const rel of filesIn(folder)) {
    const path = join(folder, rel), bytes = readFileSync(path);
    digest.update(`${rel}\0${modeOf(path)}\0${bytes.length}\0`).update(bytes);
  }
  return digest.digest("hex");
}
const isDigest = (value) => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
// Copies a file or a folder, following its links, so nothing outside the copy can change it.
function copyWhole(from, to, open = []) {
  const stat = statSync(from), real = realpathSync(from);
  if (stat.isFile()) return copyFileSync(from, to);
  if (!stat.isDirectory()) fail(`${from} is no file or folder`);
  if (open.includes(real)) fail(`${from} links back into itself`);
  mkdirSync(to);
  for (const name of readdirSync(from)) copyWhole(join(from, name), join(to, name), [...open, real]);
}

// A path beside `path` to make its contents at before they take its place.
const scratchOf = (path) => join(dirname(path), `.${basename(path)}-${process.pid}-${Math.random().toString(36).slice(2)}.tmp`);
// Writes the file or folder at `path` whole or not at all: `make` makes it at a scratch path, and `place` moves it.
function writeWhole(path, make, place = renameSync) {
  const scratch = scratchOf(path);
  try {
    mkdirSync(dirname(path), { recursive: true });
    make(scratch);
    place(scratch, path);
  } catch (error) {
    if (error instanceof RpError) throw error;
    fail(`cannot write ${path}: ${error.message}`);
  } finally { rmSync(scratch, { recursive: true, force: true }); }
}
const jsonText = (data) => `${JSON.stringify(data, null, 2)}\n`;

// --- the council folder -----------------------------------------------------------

export const pathsOf = (folder) => ({ thread: join(folder, "thread"), draft: join(folder, "draft"), map: join(folder, "map.md"), member: (id) => join(folder, "members", id) });
const copyPath = (folder, n, digest) => join(folder, "drafts", `${n}-${digest.slice(0, 12)}`);
const checksIn = (folder) => join(folder, "checks"), assignedPath = (folder, name) => join(checksIn(folder), `${name}.json`);
const roundPath = (folder) => join(folder, "round.json");
const entryPath = (folder, n) => join(pathsOf(folder).thread, `${n}.md`);
const waitPath = (folder, id, token) => join(folder, "waits", id, `${token}.json`);

export const newRoundFolder = (rounds) => nextIn(rounds);
export const earlierRounds = (folder) => numbersIn(dirname(folder)).filter((n) => n < Number(basename(folder))).map((n) => join(dirname(folder), String(n)));

// An object holding every one of `keys`, any of `optional`, and no other.
function holding(value, at, keys, malformed, optional = []) {
  if (!isObject(value)) malformed(`${at}: must be a JSON object`);
  for (const key of keys) if (!Object.hasOwn(value, key)) malformed(`${at}: missing ${key}`);
  for (const key of Object.keys(value)) if (![...keys, ...optional].includes(key)) malformed(`${at}: unexpected key: ${key}`);
  return value;
}
const jsonOf = (text, malformed) => { try { return JSON.parse(text); } catch (error) { return malformed(`not valid JSON: ${error.message}`); } };

// The data of a round, each check naming what is malformed through `malformed(reason)`, which throws.
function roundOf(data, malformed) {
  const { role, pipeline, commit, members, frontier, guardrails, secretary } = holding(data, "round", ["role", "pipeline", "commit", "members", "frontier", "guardrails", "secretary"], malformed);
  if (!COUNCIL_ROLES.includes(role)) malformed(`role: must be one of ${COUNCIL_ROLES.join(", ")}`);
  if (typeof pipeline !== "string" || !isAbsolute(pipeline)) malformed("pipeline: must be an absolute path");
  if (!isHash(commit)) malformed("commit: must be a full commit hash");
  if (rosterOf(members, "members", malformed).length < 2) malformed("members: must be two or more members");
  if (!isObject(frontier)) malformed("frontier: must be a JSON object");
  if (!Array.isArray(guardrails)) malformed("guardrails: must be a list");
  for (const [i, each] of guardrails.entries())
    if (Object.values(holding(each, `guardrails[${i}]`, ["name", "text"], malformed)).some((value) => typeof value !== "string")) malformed(`guardrails[${i}]: must hold strings`);
  const { woken, ended, entries } = holding(secretary, "secretary", ["woken", "ended", "entries"], malformed);
  if (typeof woken !== "boolean" || ![ended, entries].every((count) => Number.isInteger(count) && count >= 0)) malformed("secretary: must hold woken, true or false, and the counts ended and entries");
  return data;
}
export function readRound(folder) {
  const path = roundPath(folder), text = textOf(path);
  if (text === null) return existsSync(folder) ? fail(`cannot read ${path}: missing`) : null;
  const malformed = (reason) => fail(`${path}: ${reason}`);
  return roundOf(jsonOf(text, malformed), malformed);
}
const writeRound = (folder, round) => writeWhole(roundPath(folder), (scratch) => writeFileSync(scratch, jsonText(round)));

// --- the thread -------------------------------------------------------------------

const isDraft = ({ kind }) => kind === "draft" || kind === "open", isPost = ({ kind }) => kind === "post";
const ENTRY = /^(\S+) (?:(post|wait|confirm|redraft)|(draft|open) ([0-9a-f]{64}))$/;
// The entries of the thread, in order: each its number `n`, its path, its seat's id, its kind, and its `message`; a draft's
// also its `digest`, `draft`, which one of the round's it is, and `copy`, the folder of its copy.
function entriesOf(folder, { members }) {
  let names;
  try { names = readdirSync(pathsOf(folder).thread); }
  catch (error) { if (error.code === "ENOENT") return []; fail(`cannot read ${pathsOf(folder).thread}: ${error.message}`); }
  let drafts = 0, last = null;
  return names.filter((name) => /^[1-9]\d*\.md$/.test(name)).map((_, i) => {
    const n = i + 1, path = entryPath(folder, n), text = textOf(path) ?? fail(`cannot read ${path}: missing, and the thread holds a later entry`);
    const [first] = text.split("\n", 1), [, seat, said, drafted, digest] = first.match(ENTRY) ?? [];
    if (!(drafted ? seat === SECRETARY : members.includes(seat))) fail(`${path}: its first line names no entry of this council: ${first}`);
    if ((said === "confirm" || said === "redraft") && !last) fail(`${path}: it answers a draft, and the thread holds none before it`);
    if (said === "confirm" && last === "open") fail(`${path}: it confirms a draft with open blocks`);
    last = drafted ?? last;
    return { n, path, seat, kind: said ?? drafted, message: text.slice(first.length + 1), ...(drafted ? { digest, draft: ++drafts, copy: copyPath(folder, drafts, digest) } : {}) };
  });
}

// Where the conversation stands (§ WORDS), from the thread alone.
function talkOf({ members }, entries) {
  const at = entries.findLastIndex(isDraft), draft = entries[at] ?? null, drafts = draft?.draft ?? 0, since = entries.slice(at + 1), posts = since.filter(isPost);
  const by = (id) => since.filter(({ seat }) => seat === id);
  const finishes = members.map((id) => by(id).find((entry) => !isPost(entry))?.n ?? Infinity), opened = Math.max(...finishes);
  // Whether the member, at entry `n`, its own, had read every message the others have written on the draft.
  const heard = (id, n) => posts.every((post) => post.seat === id || (post.n < n && opened < n));
  const idle = (id) => { const last = by(id).at(-1); return Boolean(last) && !isPost(last) && heard(id, last.n); };
  const answerOf = (id) => { const last = by(id).findLast(({ kind }) => kind !== "wait"); return last && !isPost(last) && heard(id, last.n) ? last.kind : null; };
  const written = (id) => by(id).filter(isPost).length;
  const answers = draft ? members.map(answerOf) : [];
  const next = () => {
    if (!draft) return opened < Infinity ? "Merge" : null;
    if (!answers.every(Boolean)) return null;
    if (answers.every((answer) => answer === "confirm")) return "Confirmed";
    if (drafts >= MAX_DRAFTS) return "Stalled";
    return !posts.length || members.some((id) => written(id) >= MAX_MESSAGES) ? "Settle" : "Revise";
  };
  // What a seat may read of what the others wrote: the secretary all of it.
  const open = (id) => entries.filter((entry) => (isPost(entry) || isDraft(entry)) && entry.seat !== id
    && (id === SECRETARY || (draft && (entry.n <= draft.n || opened < Infinity))));
  return {
    draft, drafts, posts, idle, answerOf, written, due: next(), sealed: opened === Infinity, finished: (id) => finishes[members.indexOf(id)] < Infinity,
    open, unread: (id, read) => open(id).filter(({ n }) => n > read), known: (id) => entries.filter((entry) => (isPost(entry) && entry.seat === id) || open(id).includes(entry)),
  };
}
const talkIn = (folder, round) => talkOf(round, entriesOf(folder, round));

export function requirePosted(folder, stop = fail) {
  const { draft } = talkIn(folder, readRound(folder));
  if (digestOf(draft.copy) !== draft.digest)
    stop(`${draft.copy} is gone or no longer what the secretary posted: remove ${folder} and run rp next: this costs the round, its positions included, and the council holds it again`);
}

// --- what comes next --------------------------------------------------------------

const NO_DRAFTS = "eight drafts without agreement";
export function nextStep(folder, members) {
  const round = readRound(folder);
  if (!round || !isDeepStrictEqual(members, round.members)) return { action: "over" };
  const entries = entriesOf(folder, round), { due, draft } = talkOf(round, entries), { ended, entries: at } = round.secretary;
  if (due === "Confirmed") return { action: "land", draft: draft.copy };
  if (due === "Stalled") return { action: "stalled", reason: NO_DRAFTS };
  if (ended >= MAX_ENDED && at === entries.length) return { action: "stalled", reason: "the secretary ended three turns with nothing new in the thread" };
  return { action: "wake" };
}
export function wakeSecretary(folder) {
  const round = readRound(folder);
  if (!round.secretary.woken) writeRound(folder, { ...round, secretary: { ...round.secretary, woken: true } });
}
export function endTurn(folder) {
  const round = readRound(folder);
  if (!round?.secretary.woken) return;
  const { ended, entries: before } = round.secretary, entries = entriesOf(folder, round).length;
  writeRound(folder, { ...round, secretary: { woken: false, ended: before === entries ? ended + 1 : 0, entries } });
}
export function continueRound(folder) {
  const round = readRound(folder);
  if (!round || talkIn(folder, round).due === "Stalled") return false;
  writeRound(folder, { ...round, secretary: { ...round.secretary, ended: 0 } });
  return true;
}

// --- checks -----------------------------------------------------------------------

// The check a record is of, and its outcome, or null when it has none.
function checkOf(record) {
  const path = join(record, "check.json"), malformed = (reason) => fail(`${path}: ${reason}`);
  const check = holding(jsonOf(textOf(path) ?? fail(`cannot read ${path}: missing`), malformed), "check", ["guardrail", "text", "commit"], malformed, ["files"]);
  for (const key of ["guardrail", "text"]) if (typeof check[key] !== "string") malformed(`${key}: must be a string`);
  if (!isHash(check.commit)) malformed("commit: must be a full commit hash");
  if ("files" in check && !isDigest(check.files)) malformed("files: must be the digest of a draft's files");
  return check;
}
const OUTCOMES = ["passed", "failed", "blocked"];
const outcomeOf = (record) => { const line = textOf(join(record, "outcome.md"))?.split("\n", 1)[0].trim(); return OUTCOMES.includes(line) ? line : null; };
// A record whose check nobody runs again on the same files. A check that failed may have failed for what is not in them.
const stands = (record) => outcomeOf(record) === "passed";

// The records, by guardrail, that answer for the files `files` digests, or in a review, without it, for the round's commit:
// of those of the same guardrail and text on the same files, one that stands in any round, else one of this round still
// without an outcome, else a new one, which `make(record, check)` writes.
function recordsFor(folder, round, files, sameFiles, make) {
  let last = numbersIn(checksIn(folder)).at(-1) ?? 0;
  return round.guardrails.map(({ name, text }) => {
    const same = (check) => check.guardrail === name && check.text === text && check.files === files && (check.commit === round.commit || (!files && sameFiles(check.commit, round.commit)));
    const records = [folder, ...earlierRounds(folder).reverse()].flatMap((at) => numbersIn(checksIn(at)).reverse().map((n) => ({ at, record: join(checksIn(at), String(n)) })))
      .filter(({ record }) => same(checkOf(record)));
    const kept = records.find(({ record }) => stands(record)) ?? records.find(({ at, record }) => at === folder && !outcomeOf(record));
    if (kept) return kept.record;
    const record = join(checksIn(folder), String(++last));
    make(record, jsonText({ guardrail: name, text, commit: round.commit, files }));
    return record;
  });
}
// The records assigned to a draft, by its copy's name, or to a review's `commit`.
const COMMIT = "commit";
function assignedTo(folder, name) {
  const path = assignedPath(folder, name), malformed = (reason) => fail(`${path}: ${reason}`), records = jsonOf(textOf(path) ?? fail(`cannot read ${path}: missing`), malformed);
  return Array.isArray(records) && records.every((record) => typeof record === "string" && isAbsolute(record)) ? records : malformed("must be a list of absolute paths");
}
// Whether a producer council's draft has checks: it can be confirmed and holds files.
const checked = (round, { kind, copy }) => kind !== "open" && round.guardrails.length > 0 && filesIn(join(copy, "files")).length > 0;
// The records that answer for the draft the members have, or for a review's commit.
const currentChecks = (folder, round, { draft }) => round.role === REVIEWER ? assignedTo(folder, COMMIT) : checked(round, draft) ? assignedTo(folder, basename(draft.copy)) : [];
export const checksOf = (folder) => (readRound(folder).role === REVIEWER ? assignedTo(folder, COMMIT) : []).map((record) => ({ guardrail: checkOf(record).guardrail, folder: record, stands: stands(record) }));

// --- opening ----------------------------------------------------------------------

export function openRound(folder, { role, pipeline, commit, members, frontier, guardrails }, sameFiles) {
  const round = roundOf({ role, pipeline, commit, members, frontier, guardrails, secretary: { woken: false, ended: 0, entries: 0 } }, (reason) => fail(`cannot open the round ${folder}: ${reason}`));
  if (existsSync(folder)) fail(`cannot open the round ${folder}: it exists`);
  writeWhole(folder, (scratch) => {
    mkdirSync(scratch);
    writeFileSync(roundPath(scratch), jsonText(round));
    if (role !== REVIEWER) return;
    mkdirSync(checksIn(scratch));
    const records = recordsFor(folder, round, undefined, sameFiles, (record, check) => {
      const made = join(checksIn(scratch), basename(record));
      mkdirSync(made);
      writeFileSync(join(made, "check.json"), check);
    });
    writeFileSync(assignedPath(scratch, COMMIT), jsonText(records));
  });
}

// --- what a seat is told ----------------------------------------------------------

const ENDED = "The council's round is over: end your turn.", CONFIRMED = "Every member confirmed the draft: end your turn.", STALLED = "The council is paused until its owner decides how it goes on: end your turn.";
const QUIET = "Every member waits, and nobody has anything left to read: the council needs your answer to this draft. Post what is still open for you; or run council confirm when the draft is right as it stands; or run council redraft when the thread holds every change you want.";
const AGAIN = "Nothing new yet: run council wait again.";
// The longest text of messages given whole; longer ones are given by their paths. How long the secretary's news of a
// confirmed draft waits for the members to end their turns, and how long it waits before it hears how the members are.
const MAX_TEXT = 20000, GRACE = 20e3, REPORT = 50 * 60e3;

// Messages as text: each headed by who wrote it, a draft by its copy.
function messagesText(entries) {
  const heads = entries.map((entry) => isDraft(entry) ? `=== Message ${entry.n}, secretary: draft ${entry.draft}${entry.kind === "open" ? ", with open blocks" : ""}, in ${entry.copy} ===` : `=== Message ${entry.n}, ${entry.seat} ===`);
  const whole = entries.map(({ message }, i) => `${heads[i]}\n${message.trim()}`).join("\n\n");
  return whole.length <= MAX_TEXT ? whole : `Read each file whole:\n${entries.map(({ path }, i) => `${heads[i]}\n${path}`).join("\n")}`;
}
// `entries` as a member is given them, with the number to name once it has read them. A draft among them brings its checks.
function given(folder, round, id, talk, entries) {
  const checks = round.role !== REVIEWER && entries.includes(talk.draft) ? currentChecks(folder, round, talk).map((record) => ({ record, name: checkOf(record).guardrail, stands: stands(record) })) : [];
  const running = id === runnerOf(round.members) ? checks.filter((check) => !check.stands) : [], read = checks.filter((check) => !running.includes(check));
  const named = (list) => list.map(({ name, record }) => `${name} — ${record}`).join("\n");
  const last = talk.open(id).at(-1)?.n ?? 0;
  return [messagesText(entries), running.length && `Guardrails you run on this draft for the whole council, before you confirm it:\n${named(running)}`,
    read.length && `${id === runnerOf(round.members) ? "Guardrails that already passed on the same files, which you do not run again" : "Guardrails that run once"}, and the record of each:\n${named(read)}`,
    `Once you have read this, give --read ${last} in each command, until another number comes.`].filter(Boolean).join("\n\n");
}
// What there is for a seat now, a member having read up to entry `read`, as text, or null when it has to wait. `late`: the
// secretary has waited long.
function newsFor(folder, id, read, late = false) {
  const round = readRound(folder);
  if (!round) return ENDED;
  const entries = entriesOf(folder, round), talk = talkOf(round, entries), { due } = talk;
  if (due === "Stalled") return STALLED;
  if (id !== SECRETARY) {
    if (due === "Confirmed") return CONFIRMED;
    const unread = talk.unread(id, read);
    if (unread.length) return given(folder, round, id, talk, unread);
    return talk.draft && !due && round.members.every(talk.idle) && !talk.answerOf(id) ? QUIET : null;
  }
  if (due === "Confirmed") return Date.now() - statSync(entries.at(-1).path).mtimeMs < GRACE ? null : CONFIRMED;
  if (!due) return late || endedIn(folder, round).length ? reportOf(folder, round, entries) : null;
  const answers = talk.draft ? `\n\nAnswers: ${round.members.map((each) => `${each} ${talk.answerOf(each)}`).join(", ")}.` : "";
  return `Your step: ${due}. The next draft is draft ${talk.drafts + 1}.${answers}\n\n${talk.posts.length ? messagesText(talk.posts) : "No member wrote about this draft."}`;
}
// The members' state, for a secretary one of whose members ended its turn, which it is told once, or that has waited long:
// who ended its turn, whose wait a hook holds, and how long since each other last wrote a file.
function reportOf(folder, round, entries) {
  const ended = endedIn(folder, round);
  for (const id of ended) rmSync(endedPath(folder, id), { force: true });
  const lines = round.members.map((id) => {
    if (ended.includes(id)) return `${id} has ended its turn`;
    if (waitsOf(folder, id).some((path) => Date.now() - statSync(path, { throwIfNoEntry: false })?.mtimeMs <= MARK_LIFE)) return `${id} waits`;
    const own = pathsOf(folder).member(id), files = [...entries.filter(({ seat }) => seat === id).map(({ path }) => path), ...filesIn(own).map((rel) => join(own, rel))].filter((path) => existsSync(path));
    return `${id} does not wait${files.length ? `, and last wrote ${Math.round((Date.now() - Math.max(...files.map((path) => statSync(path).mtimeMs))) / 60e3)} minutes ago` : ", and has written nothing"}`;
  });
  return `Nothing for you yet. ${lines.join("; ")}. See to the members as your profile says, then run council wait again.`;
}

// --- the members' turns -------------------------------------------------------------

const endedPath = (folder, id) => join(folder, "ended", id);
const endedIn = (folder, { members }) => members.filter((id) => existsSync(endedPath(folder, id)));

// Records that a session's turn `ended`, or began, when the session is a member of an open round: `message`, the one that
// started the session, names its assignment, and that names its folder in the council's. For the hooks.
export function memberTurn(message, ended) {
  const assignment = message.match(/^Read your assignment: (\/[^\n]*?\/rp\/[a-z-]+\.md)\./)?.[1];
  const [, folder, id] = (assignment && textOf(assignment))?.match(/^- Your folder: (\/.*)\/members\/([^/\n]+)$/m) ?? [];
  if (!folder || !readRound(folder)?.members.includes(id)) return;
  if (ended) writeWhole(endedPath(folder, id), (scratch) => writeFileSync(scratch, ""));
  else rmSync(endedPath(folder, id), { force: true });
}

// --- waiting ----------------------------------------------------------------------

// The seconds a mark can be held after its wait, how long a hook holds one, below the limit the plugins give it, and how
// often it looks.
const MARK_LIFE = 60e3, HOLD = 3.5 * 3600e3, POLL = 1000;
const MARK = "[rp-council-wait ", MARKED = /^.*\[rp-council-wait (\{[^\n]*?\})\]/m;
const UNHELD = "There is nothing for you yet, and this wait was not held, or was cut off. Run council wait again, as you last ran it. When this line comes back at once, this session lacks the hook of the Radical Pipelines plugin: report that as a blocker, and stop.";
const waitAt = (path) => { const text = textOf(path); return text === null ? null : jsonOf(text, (reason) => fail(`${path}: ${reason}`)); };
const touch = (path) => { try { utimesSync(path, new Date(), new Date()); } catch (error) { if (error.code !== "ENOENT") throw error; } };
const endWait = (path) => rmSync(path, { force: true });
const waitsOf = (folder, id) => { const at = join(folder, "waits", id); return existsSync(at) ? readdirSync(at).filter((name) => name.endsWith(".json")).map((name) => join(at, name)) : []; };
const endWaits = (folder, id) => waitsOf(folder, id).forEach(endWait);

// What `text`, a shell command's output, becomes: when it holds the mark of a wait nobody holds yet, the promise of the
// text with what came for the seat in the mark's place; else null. Null too when `gone()` says that nobody waits for the
// result any more, or when the seat has run another command: what comes is given to its next command. For the hooks.
export async function hold(text, { gone = () => false, limit = HOLD, report = REPORT, poll = POLL } = {}) {
  const mark = text.includes(MARK) && text.match(MARKED);
  if (!mark) return null;
  let folder, seat, token;
  try { ({ folder, seat, token } = JSON.parse(mark[1])); } catch { return null; }
  if (![folder, seat, token].every((value) => typeof value === "string") || !isAbsolute(folder) || !MEMBER_ID.test(seat) || !/^[0-9a-f]+$/.test(token)) return null;
  const path = waitPath(folder, seat, token), claim = join(dirname(path), token), replaced = (news) => text.replace(mark[0], () => news);
  const since = Date.now();
  let held = false;
  try {
    if (!(since - waitAt(path)?.at <= MARK_LIFE)) return null;
    try { closeSync(openSync(claim, "wx")); held = true; } catch (error) { if (error.code === "EEXIST") return null; throw error; }
    for (;;) {
      if (!existsSync(folder)) return replaced(ENDED);
      const wait = waitAt(path);
      if (!wait) return null;
      if (gone()) { endWait(path); return null; }
      touch(path);
      const waited = Date.now() - since, news = newsFor(folder, seat, wait.read, waited >= report) ?? (waited >= limit ? AGAIN : null);
      if (news) { endWait(path); return replaced(news); }
      await new Promise((done) => { setTimeout(done, poll); });
    }
  } catch (error) { return replaced(`rp: ${error.message}`); }
  finally { if (held) rmSync(claim, { force: true }); }
}

// --- commands ---------------------------------------------------------------------

// The seat a command is run as: the round and its folder, and the seat's id. It ends the seat's wait, if a hook that nobody
// listens to still holds one.
function turnOf(args, command) {
  const given = args._[0] ?? misused(command, "missing <council folder>"), seat = args.role ?? misused(command, "missing --role <seat>");
  const folder = resolve(process.cwd(), given), round = readRound(folder) ?? wrong(command, `no council folder: ${given}`, "give the council folder your assignment names; when it is gone, the round is over: end your turn");
  const seats = [...round.members, SECRETARY], id = seats.find((each) => roleNameOf(round.role, each) === seat);
  if (!id) wrong(command, `${seat} has no seat in this council`, `give --role your own role name: ${seats.map((each) => roleNameOf(round.role, each)).join(", ")}`);
  endWaits(folder, id);
  return { folder, round, id, read: readOf(args, command, id, talkIn(folder, round)) };
}
// The number of the last entry a member says it has read: 0, or that of one it was given, which its own is not.
function readOf({ read: given = null }, command, id, talk) {
  if (given === null) return 0;
  if (id === SECRETARY) wrong(command, "--read is a member's", "run the command again without --read");
  const read = /^\d+$/.test(given) ? Number(given) : NaN;
  return read === 0 || talk.open(id).some(({ n }) => n === read) ? read
    : wrong(command, `--read ${given} is no message this round gave you`, "give the number your last messages of this round ended with, or 0 when it gave you none");
}
function memberTurnOf(args, command) {
  const turn = turnOf(args, command);
  return turn.id === SECRETARY ? wrong(command, "it is a member's", "answer with council post, or run council wait") : turn;
}
// Writes the seat's entry as the thread's next one, `decide(talk)` giving its first line after the seat's id, or null to
// write none. Another entry that came first makes it decide again.
function enter({ folder, round, id }, message, decide) {
  for (;;) {
    const entries = entriesOf(folder, round), first = decide(talkOf(round, entries)), path = entryPath(folder, entries.length + 1);
    if (first === null) return null;
    let taken = false;
    writeWhole(path, (scratch) => writeFileSync(scratch, Buffer.concat([Buffer.from(`${id} ${first}\n`), Buffer.from(message)])), (scratch) => {
      try { linkSync(scratch, path); } catch (error) { if (error.code !== "EEXIST") throw error; taken = true; }
    });
    if (!taken) return entries.length + 1;
  }
}
// Refuses what a member writes when the thread holds what it has not read, and gives it that.
function requireRead({ folder, round, id, read }, command, talk) {
  const unread = talk.unread(id, read), count = unread.length;
  if (count) wrong(command, `the thread holds ${count} ${count === 1 ? "message" : "messages"} after the last one you say you have read. This command recorded nothing`, `read ${count === 1 ? "it" : "them"}, and then run what still holds:\n\n${given(folder, round, id, talk, unread)}`);
}
// Refuses what a member writes when the thread is past it.
function requireCurrent(command, talk) {
  if (talk.due === "Confirmed" || talk.due === "Stalled") wrong(command, "the conversation is over. This command recorded nothing", "end your turn");
  if (talk.due) wrong(command, "every member has answered, and the secretary is writing the next draft. This command recorded nothing", "run council wait");
}
// The message `--body` gives: the bytes of the file it names, against the process directory, or of standard input for `-`.
function messageOf(args, command) {
  const given = args.body ?? misused(command, "missing --body <file | ->"), where = given === "-" ? "standard input" : given;
  let message;
  try { message = readFileSync(given === "-" ? 0 : resolve(process.cwd(), given)); } catch (error) { fail(`cannot read ${where}: ${error.message}`); }
  return /\S/.test(message.toString("utf8")) ? message : wrong(command, `the message ${given === "-" ? "on standard input" : `in ${given}`} is empty`,
    "write it on standard input, or in the file --body names, and run the command again");
}
// Refuses the runner's entry while a check of the draft, or of a review, has none of the outcomes `accepted`, saying all there is to do
// next, the running as `run` states it.
function requireChecks({ folder, round, id }, command, talk, accepted, run) {
  const record = id === runnerOf(round.members) && currentChecks(folder, round, talk).find((each) => !accepted.includes(outcomeOf(each)));
  if (!record) return;
  const { guardrail } = checkOf(record), outcome = outcomeOf(record), path = join(record, "outcome.md"), blocker = "report it as a blocker, and stop";
  if (outcome) wrong(command, `${guardrail} has not passed: ${path} says ${outcome}`, outcome === "failed" ? `post its result with council post; when the council cannot correct the failure, ${blocker}` : blocker);
  wrong(command, `${guardrail} has no outcome: ${path} has no first line ${OUTCOMES.join(", ")}`,
    `you run this check for the whole council, and you alone write its record: ${run} the check that ${join(record, "check.json")} states, save its full output in that folder, then write outcome.md there, last: ` +
    "a first line passed, failed, or, when its environment kept the check from running or cut it off, blocked, then the commands you ran. Then run this command again");
}
// Freezes the secretary's draft and map as a copy of the round's next draft, once `accept` lets it through, and returns the
// copy's digest. Its name holds the digest, so a post that runs beside another never touches the other's copy.
async function freeze({ folder, round }, command, { drafts }, accept) {
  const { draft, map } = pathsOf(folder), scratch = scratchOf(join(folder, "drafts", String(drafts + 1)));
  for (const [what, path] of [["draft", draft], ["map", map]]) if (!existsSync(path)) wrong(command, `no ${what} at ${path}`, "write it there, and run the command again");
  const copying = (action) => { try { action(); } catch (error) { if (error instanceof RpError) throw error; fail(`cannot copy ${draft}: ${error.message}`); } };
  try {
    copying(() => { mkdirSync(dirname(scratch), { recursive: true }); copyWhole(draft, scratch); copyWhole(map, join(scratch, "map.md")); });
    const confirmable = await accept(scratch), digest = digestOf(scratch), copy = copyPath(folder, drafts + 1, digest), files = join(scratch, "files");
    if (round.role !== REVIEWER && checked(round, { kind: confirmable ? "draft" : "open", copy: scratch })) {
      const records = recordsFor(folder, round, digestOf(files), null, (record, check) => writeWhole(record, (made) => { mkdirSync(made); writeFileSync(join(made, "check.json"), check); }));
      writeWhole(assignedPath(folder, basename(copy)), (made) => writeFileSync(made, jsonText(records)));
    }
    if (digestOf(copy) !== digest) copying(() => { rmSync(copy, { recursive: true, force: true }); renameSync(scratch, copy); });
    return digest;
  } finally { rmSync(scratch, { recursive: true, force: true }); }
}

const say = (text) => void process.stdout.write(`${text}\n`);
// Says `done`, if anything, then what there is for the seat, or the mark of its wait.
function waiting({ folder, id, read }, done = "") {
  const news = newsFor(folder, id, read), before = done && `${done}\n\n`;
  if (news) return say(`${before}${news}`);
  const token = createHash("sha256").update(`${id} ${process.pid} ${Date.now()} ${Math.random()}`).digest("hex").slice(0, 32);
  writeWhole(waitPath(folder, id, token), (scratch) => writeFileSync(scratch, jsonText({ at: Date.now(), read })));
  say(`${before}${UNHELD} ${MARK}${JSON.stringify({ folder, seat: id, token })}]`);
}

async function cmdPost(args, publishable) {
  const command = "council post", turn = turnOf(args, command), { folder, round, id } = turn;
  if (id === SECRETARY) return postDraft(args, turn, command, publishable);
  if (args.open) wrong(command, "--open is the secretary's, for a draft that holds an open block", "run the command again without --open");
  const message = messageOf(args, command), decide = (talk) => {
    requireRead(turn, command, talk);
    requireCurrent(command, talk);
    if (!talk.draft && round.role === REVIEWER) requireChecks(turn, command, talk, OUTCOMES, "run in your worktree");
    if (talk.draft && talk.written(id) >= MAX_MESSAGES) wrong(command, `you have written ${MAX_MESSAGES} messages on this draft, all it takes. This command recorded nothing`, "run council confirm, or council redraft, after which the secretary settles what is still open");
    return "post";
  };
  const n = enter(turn, message, decide), { draft, finished } = talkIn(folder, round);
  say(`message ${n} posted. ${!draft ? "Run council wait: it gives you the first draft once every position is merged."
    : finished(id) ? "When you have nothing to add, run council confirm, council redraft, or council wait." : "The others read it once every member has finished its review of this draft. When you have finished yours, run council confirm, council redraft, or council wait."}`);
}
async function postDraft(args, turn, command, publishable) {
  const { folder, round } = turn, message = messageOf(args, command);
  const requireDue = (talk) => {
    if (talk.due === "Confirmed" || talk.due === "Stalled") wrong(command, "the conversation is over. This command recorded nothing", "end your turn");
    if (!talk.due) wrong(command, "no draft is due: the members are at work. This command recorded nothing", "run council wait");
    return talk;
  };
  const before = requireDue(talkIn(folder, round)), digest = await freeze(turn, command, before, async (draft) => {
    const reason = args.open ? null : await publishable(folder, draft);
    if (reason) wrong(command, `the draft cannot be published: ${reason}`, `correct it in ${pathsOf(folder).draft}, and run the command again`);
    return !args.open;
  });
  enter(turn, message, (talk) => { requireDue(talk); return `${args.open ? "open" : "draft"} ${digest}`; });
  say(`draft ${before.drafts + 1} posted. Run council wait.`);
}

// Gives a seat every message it wrote or may read, and a member where it stands: all that a seat which lost its context needs.
function cmdRead(args) {
  const { folder, round, id } = turnOf(args, "council read"), talk = talkIn(folder, round), known = talk.known(id);
  if (id === SECRETARY) return say(known.length ? messagesText(known) : "The thread holds nothing yet.");
  const answer = talk.answerOf(id), what = talk.draft ? `your review of draft ${talk.drafts}` : "your position";
  const stands = talk.finished(id) ? `You have finished ${what}${answer ? `, and your answer, ${answer}, stands` : ""}.` : `You have not finished ${what}.`;
  say(`${known.length ? given(folder, round, id, talk, known) : "The thread holds nothing you may read yet."}\n\n${stands}`);
}
function cmdWait(args) {
  const command = "council wait", turn = turnOf(args, command), { folder, round, id } = turn;
  if (id !== SECRETARY) enter(turn, "", (talk) => {
    if (!talk.draft && !talk.written(id)) wrong(command, "your position is not in the thread", "post it with council post, then run council wait");
    if (talk.unread(id, turn.read).length) return null;
    // It finishes the member's review, or says that it has read what came since.
    return !talk.due && (!talk.finished(id) || (talk.draft && !talk.idle(id))) ? "wait" : null;
  });
  waiting(turn);
}

// A member's answer to the draft, `confirm` or `redraft`, once `accept(turn, talk)` lets it through.
function answer(args, command, kind, accept, done) {
  const turn = memberTurnOf(args, command), { id } = turn;
  enter(turn, "", (talk) => {
    if (!talk.draft) wrong(command, "there is no draft yet", "post your position with council post, then run council wait");
    requireRead(turn, command, talk);
    if (talk.answerOf(id) === kind) return null;
    requireCurrent(command, talk);
    accept(turn, talk);
    return kind;
  });
  waiting(turn, done);
}
function cmdConfirm(args) {
  const command = "council confirm";
  answer(args, command, "confirm", (turn, talk) => {
    if (talk.draft.kind === "open") wrong(command, "this draft has open blocks, and cannot be confirmed", "post your version of each, or run council redraft once the thread holds every change you want");
    requirePosted(turn.folder, (reason) => wrong(command, reason, "report this whole message as a blocker, and stop"));
    if (turn.round.role !== REVIEWER)
      requireChecks(turn, command, talk, ["passed"], `in the pipeline folder of your worktree, replace the artifact and its supporting folder with a copy of what ${join(talk.draft.copy, "files")} holds, then run`);
  }, "You confirm the draft as it stands.");
}
function cmdRedraft(args) {
  const command = "council redraft";
  answer(args, command, "redraft", (turn, talk) => {
    if (talk.draft.kind !== "open" && !talk.known(turn.id).some((entry) => talk.posts.includes(entry))) wrong(command, "you have read no change asked for in this draft", "post the change you want, or run council confirm, or council wait");
  }, "You ask for the next draft.");
}

const SEATED = { "--role": "value" }, READING = { ...SEATED, "--read": "value" };
export const COUNCIL_COMMANDS = {
  "council post": { run: cmdPost, usage: "council post <council folder> --role <seat> --body <file | -> [--read <n>] [--open]", options: { ...READING, "--body": "value", "--open": "flag" } },
  "council read": { run: cmdRead, usage: "council read <council folder> --role <seat>", options: SEATED },
  "council wait": { run: cmdWait, usage: "council wait <council folder> --role <seat> [--read <n>]", options: READING },
  "council confirm": { run: cmdConfirm, usage: "council confirm <council folder> --role <seat> [--read <n>]", options: READING },
  "council redraft": { run: cmdRedraft, usage: "council redraft <council folder> --role <seat> [--read <n>]", options: READING },
};
