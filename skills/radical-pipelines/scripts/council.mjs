// council — the conversation of a council of several members, kept in its council folder. It owns that folder: its files,
// the commands `council post`, `council confirm`, and `council redraft`, and what comes next in a round. It runs no Git
// and holds no pipeline state: rp.mjs imports it, plans and lands with it, and passes in what depends on the pipeline.
// Zero dependencies.
//
// WORDS
//
//   council's role   `spec-producer`, `design-doc-producer`, or `reviewer`: the role whose turn the council takes.
//   seat             a member or the secretary, always named by its role name: `<council's role>-<member id>` or
//                    `<council's role>-secretary` (§ roleNameOf).
//   round            one turn of the council's role: a sequence of steps, numbered from 1.
//   step             in it each of its seats answers once, and nobody sees an answer until every one is in. Its kind:
//                      Position   every member, with `post`: the first step
//                      Merge      the secretary, with `post`: draft 1, once every position is in
//                      Respond    every member: after each draft, and again while a member posts. With `post`, or without
//                                 a message: with `confirm` in the first one on a draft without open blocks, which
//                                 confirms it when every member does, and with `redraft` in any other. The eighth draft
//                                 gets no other than its first
//                      Revise     the secretary, with `post`: the next draft, once every member answers `redraft` after
//                                 messages
//                      Settle     the secretary, with `post`: the next draft, deciding what is still open, once every member
//                                 answers `redraft` on open blocks nobody posted about, or after nine Respond steps on
//                                 one draft
//   runner           the first member: it runs the guardrails that run once.
//
// THE FOLDER
//
//   A round's council folder is `<rounds>/<n>/`, `<n>` from 1. `<rounds>` is the council's own folder, which rp.mjs chooses:
//   `<worktree folder root>/.council/<pipeline branch>/<council's role>/`. Every path below is in `<rounds>/<n>/`.
//
//   round.json            openRound, applyStep, endTurn, continueRound: the commands rp.mjs runs. A JSON object:
//     role                  the council's role
//     pipeline              the absolute path of the pipeline folder in the pipeline worktree
//     commit                the round's commit, its full hash; in a review, the review head
//     members               the member ids, in the configured order, two or more
//     frontier              the frontier entry the round opened on, an object kept as rp.mjs gives it and never read here
//     steps                 a list, step 1 first, each:
//       kind                  the step's kind
//       seats                 the seats that answer it
//       woken                 its seats that a plan woke and whose turn has not ended since
//       unanswered            by seat, how many turns in a row it ended without answering this step; a seat with none is absent
//       checks                the folders of the check records its runner answers for, new or reused, absolute paths
//   answers/<step>/<seat>   the commands. A first line `post`, `open` (a secretary's post with --open), `confirm`, or
//                         `redraft`, whichever its step takes (§ takenBy), then a post's message. A secretary's `post` or
//                         `open` is followed, after a space, by the digest (§ digestOf) of the copy it made in `drafts/`.
//   thread.md             applyStep. Every answer of the finished steps, in order, written whole from answers/ each time.
//   members/<id>/         the member: its position, its evidence, its scratch. Never read here.
//   draft/                the secretary's working draft: `commit.md`, `files/`, `messages/`.
//   map.md                the secretary's merge map.
//   drafts/<n>/           council post, from the secretary: `draft/`'s contents and `map.md` as the post found them, links
//                         followed. `<n>` counts the secretary's posts of the round, from 1. The members read this copy
//                         and rp.mjs publishes it. Nobody is given it, confirms it, or publishes it unless it gives the
//                         digest its post recorded (§ requirePosted).
//   checks/<n>/           the record of one run of a guardrail that runs once. `<n>` counts the round's records, from 1.
//     check.json            applyStep. A JSON object: `guardrail`, its name; `text`, as the runner is given it; `commit`, the
//                         round's; and in a producer council `files`, the digest of the draft's `files/` it runs on.
//     outcome.md            the runner, last, after the output it saves beside it. Its first line, `passed`, `failed`, or
//                         `blocked`, is the record's outcome; the record has none until that line is there.
//
//   Every file and folder written here appears whole or not at all, under a name beginning with a dot until it is whole:
//   an interrupted command is run again. The answer is a command's last write: a draft copied by a post that was
//   interrupted before it is no posted draft, and the next post replaces it.
//
// WHAT RP.MJS KEEPS
//
//   The turn record names the council folder of the open round, and that alone makes a round open. The command that ends a
//   round (a landing, `superseded`, `over` below, a `continueRound` that returns false) removes that name; the folder stays.
//   To open a round, rp.mjs records the folder `newRoundFolder` gives and then calls `openRound`: interrupted in between,
//   the record names a missing folder, which is a round that is over, and the next plan opens that same number.
//
// PLANNING: these write nothing.
//
//   firstStep(role, members)
//     The step a new round starts with, in the form of nextStep's `wake`.
//   nextStep(folder, members)
//     What comes next in the open round at `folder`, `members` the configured member ids in order. One of:
//       { action: "over" }                              the folder is missing, or the configured members are not the round's:
//                                                       plan from the frontier
//       { action: "wake", step, kind, seats, draft }    wake `seats`, those that have not answered step `step`, of kind `kind`;
//                                                       `draft` is the folder of the last posted draft, null before the first
//       { action: "land", draft }                       every member confirmed the draft at `draft`: publish that folder
//       { action: "stalled", reason }                   `<seat> ended three turns without answering` or `eight drafts without
//                                                       agreement`: wake nobody
//     `rp land --role <council's role>` publishes only on `land`.
//   readRound(folder)
//     The data of round.json, or null when the folder is missing.
//   newDraft(folder, step)
//     How the secretary posted the draft that the Respond step `step`, once applied, is the first to answer: `post`, when
//     that step can confirm it, or `open`; null for any other step.
//   requirePosted(folder, round, stop)
//     Stops, through `stop(reason)`, which throws, when the copy the last post of `round` (§ readRound) made is gone or no
//     longer gives the digest it recorded, saying what the orchestrator does.
//   newRoundFolder(rounds)
//     The path of the council's next round: one past the highest number in `rounds`, which need not exist.
//   earlierRounds(folder)
//     The council folders of the council's rounds before this one, the first round first.
//   pathsOf(folder)
//     { thread, draft, map, member(id) }: the paths an assignment gives. `draft` is the secretary's working draft; what the
//     members read is nextStep's `draft`.
//   roleNameOf(role, id)
//     The role name of the council's member `id`, or of its secretary for the id SECRETARY, which no member may have.
//   runnerOf(members)
//     The id of the runner.
//   digestOf(folder)
//     The digest of the files under a folder: each one's path, mode as Git keeps it (§ modeOf), and bytes.
//   modeOf(path)
//     The mode Git keeps of the file at `path`: `100755` when it can be executed, else `100644`.
//
// APPLYING: these write. Each but openRound, run again, changes nothing the first run did not.
//
//   openRound(folder, { role, pipeline, commit, members, frontier })
//     Creates the round, with no step yet, at a folder `newRoundFolder` gave. A folder that exists stops it.
//   applyStep(folder, next, { guardrails, sameFiles })
//     Applies any plan of an open round: `next` as firstStep or nextStep gave it, `over` aside. Writes thread.md; on `wake`
//     also opens the step when it is new, marks `seats` woken, and assigns the runner its checks, before rp.mjs writes the
//     assignments. A Respond step stops on a draft that is no longer as posted (§ requirePosted). Returns
//     { assigned, checks, texts }:
//       assigned              whether this is a step that gives the runner checks: a review's Position, or in a producer
//                             council the first Respond on a draft posted without --open that holds files, when
//                             `guardrails` holds any
//       checks                a list of { guardrail, folder, stands }: the records of this step, or in any step of a review
//                             those of its Position. `stands`: its outcome is passed, so nobody runs it again
//     A record is reused when a check of the same guardrail, by the same text, on the same files passed, in any round of the
//     council; otherwise the runner gets a new one, or this round's own that still has no outcome. Checks are assigned while
//     the runner is among `seats`; once it answered, the step keeps them, and the rest of the round the text each holds.
//       texts                 by guardrail name, the text the round keeps, where it is no longer the one `guardrails` gives
//       guardrails            the profile's guardrails marked `once`, each { name, text }, `text` expanded for the runner
//       sameFiles(a, b)       for a review: whether two commits hold the same files but for the council's own threads; false
//                             when the clone lacks one. A producer council compares commit ids and drafts, and never calls it
//   endTurn(folder, seat)
//     For `rp land --role <seat>` after a turn a step woke: clears the seat's `woken` mark, and counts the turn when it was
//     marked and has not answered. Without the mark, or without the folder, it does nothing.
//   continueRound(folder)
//     For `rp start --apply` on an open round: clears the counts of unanswered turns. Returns whether the round goes on;
//     false when it is out of drafts or its folder is missing: the round is over.
//
// COMMANDS
//
//   COUNCIL_COMMANDS, by name, `council post`, `council confirm`, and `council redraft`, each { usage, options, run } as
//   rp.mjs's COMMANDS holds them.
//   `run(args, publishable)` takes parseArgs's result, with `step`, a value, and `open`, a flag, beside `_`, `role` and `body`.
//   It records the seat's one answer, prints a line, and may return a promise.
//     publishable(folder, draft)   for the secretary's post without --open: builds the publication of the draft folder
//                             `draft` of the round at `folder` without moving any branch, and returns null, or the reason
//                             it cannot be made, naming files by their path in the draft folder. `draft` also holds `map.md`, which is
//                             not published. What no correction of the draft mends, as a round that is over, it throws as
//                             RpError. May return a promise.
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
import { copyFileSync, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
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

// --- seats and steps --------------------------------------------------------------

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

// The kinds of step the secretary answers, each with the next draft, and those every member answers.
const DRAFTING = ["Merge", "Revise", "Settle"], TALKING = ["Position", "Respond"];
const drafts = (step) => DRAFTING.includes(step.kind);
const seatsOf = (role, members, kind) => (DRAFTING.includes(kind) ? [SECRETARY] : members).map((id) => roleNameOf(role, id));
// The Respond steps on one draft before it is settled, the drafts of a round, and the turns in a row a seat may end
// without answering a step. A stall's reason spells the last two out.
const MAX_RESPONDS = 9, MAX_DRAFTS = 8, MAX_UNANSWERED = 3;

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

export const pathsOf = (folder) => ({ thread: join(folder, "thread.md"), draft: join(folder, "draft"), map: join(folder, "map.md"), member: (id) => join(folder, "members", id) });
const postedDraft = (folder, n) => join(folder, "drafts", String(n));
const checksIn = (folder) => join(folder, "checks");
const roundPath = (folder) => join(folder, "round.json");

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
  const { role, pipeline, commit, members, frontier, steps } = holding(data, "round", ["role", "pipeline", "commit", "members", "frontier", "steps"], malformed);
  if (!COUNCIL_ROLES.includes(role)) malformed(`role: must be one of ${COUNCIL_ROLES.join(", ")}`);
  if (typeof pipeline !== "string" || !isAbsolute(pipeline)) malformed("pipeline: must be an absolute path");
  if (!isHash(commit)) malformed("commit: must be a full commit hash");
  if (rosterOf(members, "members", malformed).length < 2) malformed("members: must be two or more members");
  if (!isObject(frontier)) malformed("frontier: must be a JSON object");
  if (!Array.isArray(steps)) malformed("steps: must be a list");
  for (const [i, step] of steps.entries()) {
    const at = `steps.${i + 1}`;
    holding(step, at, ["kind", "seats", "woken", "unanswered", "checks"], malformed);
    if (![...DRAFTING, ...TALKING].includes(step.kind)) malformed(`${at}.kind: must be one of ${[...TALKING, ...DRAFTING].join(", ")}`);
    if (!isDeepStrictEqual(step.seats, seatsOf(role, members, step.kind))) malformed(`${at}.seats: must be ${seatsOf(role, members, step.kind).join(", ")}`);
    if (!Array.isArray(step.woken) || !step.woken.every((seat) => step.seats.includes(seat))) malformed(`${at}.woken: must be a list of the step's seats`);
    if (!isObject(step.unanswered) || !Object.entries(step.unanswered).every(([seat, count]) => step.seats.includes(seat) && Number.isInteger(count) && count > 0))
      malformed(`${at}.unanswered: must give seats of the step a count above 0`);
    if (!Array.isArray(step.checks) || !step.checks.every((record) => typeof record === "string" && isAbsolute(record))) malformed(`${at}.checks: must be a list of absolute paths`);
  }
  return data;
}
export function readRound(folder) {
  const path = roundPath(folder), text = textOf(path);
  if (text === null) return existsSync(folder) ? fail(`cannot read ${path}: missing`) : null;
  const malformed = (reason) => fail(`${path}: ${reason}`);
  return roundOf(jsonOf(text, malformed), malformed);
}
const writeRound = (folder, round) => writeWhole(roundPath(folder), (scratch) => writeFileSync(scratch, jsonText(round)));

// The kinds of answer step `n` takes: those its seats' commands give, and the only ones read back.
function takenBy(folder, round, n) {
  const step = round.steps[n - 1];
  if (drafts(step)) return ["post", "open"];
  return step.kind === "Position" ? ["post"] : ["post", canConfirm(folder, round, n) ? "confirm" : "redraft"];
}
// A seat's answer to step `n`: how it answered, the digest of the draft it posted, and its message. In the last step alone
// it may be missing, null.
const answerPath = (folder, n, seat) => join(folder, "answers", String(n), seat);
function answerOf(folder, round, n, seat) {
  const path = answerPath(folder, n, seat), text = textOf(path);
  if (text === null) return n < round.steps.length ? fail(`cannot read ${path}: missing, and step ${n} is over`) : null;
  const [first] = text.split("\n", 1), [kind, digest] = first.split(" "), taken = takenBy(folder, round, n);
  if (!taken.includes(kind) || (digest !== undefined && !isDigest(digest))) fail(`${path}: its first line must be ${taken.join(" or ")}, as step ${n} takes, and after a posted draft's, the digest of its copy`);
  return { kind, digest, message: text.slice(first.length + 1) };
}
// Each step's answers, in the order of its seats.
const answersOf = (folder, round) => round.steps.map((step, i) => step.seats.map((seat) => answerOf(folder, round, i + 1, seat)));

// The thread: every answer of the finished steps, in order, one without a message by what it says.
const SAYS = { confirm: "confirms the draft", redraft: "asks for the next draft" };
function threadOf(folder, round) {
  const answers = answersOf(folder, round);
  return round.steps.flatMap((step, i) => {
    if (!answers[i].every(Boolean)) return [];
    const draft = drafts(step) ? `: draft ${round.steps.slice(0, i + 1).filter(drafts).length}` : "";
    return [`# Step ${i + 1}: ${step.kind}\n`, ...step.seats.map((seat, at) => {
      const { kind, message } = answers[i][at], heading = `## Step ${i + 1}, ${seat.slice(round.role.length + 1)}${draft}`;
      return SAYS[kind] ? `${heading}: ${SAYS[kind]}\n` : `${heading}${kind === "open" ? ", with open blocks" : ""}\n\n${message.trimEnd()}\n`;
    })];
  }).join("\n");
}

// --- what comes next --------------------------------------------------------------

export const firstStep = (role, members) => ({ action: "wake", step: 1, kind: "Position", seats: seatsOf(role, members, "Position"), draft: null });

// How the draft that step `n` is the first to answer was posted, `post` or `open`; null for a step that is no such one.
function newDraftOf(folder, round, n) {
  const before = round.steps[n - 2];
  return round.steps[n - 1].kind === "Respond" && drafts(before) ? answerOf(folder, round, n - 1, before.seats[0]).kind : null;
}
export const newDraft = (folder, n) => newDraftOf(folder, readRound(folder), n);
// Whether step `n` confirms the draft when every member does: the first on a draft posted without --open.
const canConfirm = (folder, round, n) => newDraftOf(folder, round, n) === "post";

// What is wrong with the copy the round's last post made, or null while it gives the digest that post recorded.
function draftFault(folder, round) {
  const { steps } = round, at = steps.findLastIndex(drafts), [seat] = steps[at].seats, path = postedDraft(folder, steps.filter(drafts).length);
  return digestOf(path) === answerOf(folder, round, at + 1, seat).digest ? null : `${path} is gone or no longer what ${seat} posted`;
}
export function requirePosted(folder, round, stop = fail) {
  const fault = draftFault(folder, round);
  if (fault) stop(`${fault}: remove ${folder} and run rp next: this costs the round, its positions included, and the council holds it again`);
}

// What comes next in `round`, whoever is configured.
function stepAfter(folder, round) {
  const { role, members, steps } = round, n = steps.length, last = steps.at(-1);
  if (!last) return firstStep(role, members);
  const answers = answersOf(folder, round), missing = last.seats.filter((_, at) => !answers[n - 1][at]);
  const posted = steps.filter(drafts).length - (drafts(last) && missing.length ? 1 : 0), draft = posted ? postedDraft(folder, posted) : null;
  const wake = (step, kind, seats = seatsOf(role, members, kind)) => ({ action: "wake", step, kind, seats, draft });
  const silent = missing.find((seat) => last.unanswered[seat] >= MAX_UNANSWERED);
  if (silent) return { action: "stalled", reason: `${silent} ended three turns without answering` };
  if (missing.length) return wake(n, last.kind, missing);
  if (last.kind === "Position") return wake(n + 1, "Merge");
  if (drafts(last)) return wake(n + 1, "Respond");
  // The Respond steps on the last draft.
  const responds = n - 1 - steps.findLastIndex(drafts), talking = answers[n - 1].some((answer) => answer.kind === "post");
  if (!talking && canConfirm(folder, round, n)) return { action: "land", draft };
  if (posted >= MAX_DRAFTS) return { action: "stalled", reason: "eight drafts without agreement" };
  if (talking && responds < MAX_RESPONDS) return wake(n + 1, "Respond");
  return wake(n + 1, responds > 1 && responds < MAX_RESPONDS ? "Revise" : "Settle");
}
export function nextStep(folder, members) {
  const round = readRound(folder);
  return round && isDeepStrictEqual(members, round.members) ? stepAfter(folder, round) : { action: "over" };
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

// The number of the draft step `n` gives the runner to check, 0 for a review, whose Position checks the round's commit;
// null when the step gives it no check. A producer council's checks run in the step that can confirm a draft that holds
// files.
function checkedDraft(folder, round, n) {
  if (round.role === REVIEWER) return round.steps[n - 1].kind === "Position" ? 0 : null;
  if (!canConfirm(folder, round, n)) return null;
  const draft = round.steps.slice(0, n).filter(drafts).length;
  return filesIn(join(postedDraft(folder, draft), "files")).length ? draft : null;
}

// The guardrails as `steps` leave them: each keeps the text of its first record there.
const keptIn = (steps, guardrails) => {
  const held = steps.flatMap(({ checks }) => checks).map(checkOf);
  return guardrails.map(({ name, text }) => ({ name, text: held.find(({ guardrail }) => guardrail === name)?.text ?? text }));
};

// The record that answers for the guardrail in a step that checks `draft` (§ checkedDraft): of those of the same guardrail
// and text on the same files, one that stands in any round, else one of this round still without an outcome, else a new one.
function recordFor(folder, round, draft, { name, text }, sameFiles) {
  const files = draft ? digestOf(join(postedDraft(folder, draft), "files")) : undefined;
  const same = (check) => check.guardrail === name && check.text === text && check.files === files && (check.commit === round.commit || (!draft && sameFiles(check.commit, round.commit)));
  const records = [folder, ...earlierRounds(folder).reverse()].flatMap((at) => numbersIn(checksIn(at)).reverse().map((n) => ({ at, record: join(checksIn(at), String(n)) })))
    .filter(({ record }) => same(checkOf(record)));
  const kept = records.find(({ record }) => stands(record)) ?? records.find(({ at, record }) => at === folder && !outcomeOf(record));
  if (kept) return kept.record;
  const record = nextIn(checksIn(folder));
  writeWhole(record, (scratch) => {
    mkdirSync(scratch);
    writeFileSync(join(scratch, "check.json"), jsonText({ guardrail: name, text, commit: round.commit, files }));
  });
  return record;
}

// --- applying ---------------------------------------------------------------------

export function openRound(folder, { role, pipeline, commit, members, frontier }) {
  const round = roundOf({ role, pipeline, commit, members, frontier, steps: [] }, (reason) => fail(`cannot open the round ${folder}: ${reason}`));
  if (existsSync(folder)) fail(`cannot open the round ${folder}: it exists`);
  writeWhole(folder, (scratch) => { mkdirSync(scratch); writeFileSync(roundPath(scratch), jsonText(round)); });
}

export function applyStep(folder, next, { guardrails = [], sameFiles } = {}) {
  const round = readRound(folder) ?? fail(`cannot read ${folder}: missing`);
  if (next.kind === "Respond") requirePosted(folder, round);
  writeWhole(pathsOf(folder).thread, (scratch) => writeFileSync(scratch, threadOf(folder, round)));
  if (next.action !== "wake") return { assigned: false, checks: [], texts: {} };
  if (next.step > round.steps.length) round.steps.push({ kind: next.kind, seats: next.seats, woken: [], unanswered: {}, checks: [] });
  const step = round.steps[next.step - 1], draft = checkedDraft(folder, round, next.step);
  step.woken = step.seats.filter((seat) => step.woken.includes(seat) || next.seats.includes(seat));
  if (draft !== null && next.seats.includes(roleNameOf(round.role, runnerOf(round.members))))
    step.checks = keptIn(round.steps.slice(0, next.step - 1), guardrails).map((guardrail) => recordFor(folder, round, draft, guardrail, sameFiles));
  writeRound(folder, round);
  const { checks } = round.role === REVIEWER ? round.steps[0] : step;
  return { assigned: step.checks.length > 0, checks: checks.map((record) => ({ guardrail: checkOf(record).guardrail, folder: record, stands: stands(record) })),
    texts: Object.fromEntries(keptIn(round.steps, guardrails).filter(({ text }, i) => text !== guardrails[i].text).map(({ name, text }) => [name, text])) };
}

export function endTurn(folder, seat) {
  const round = readRound(folder), last = round?.steps.at(-1);
  if (!last?.woken.includes(seat)) return;
  last.woken = last.woken.filter((each) => each !== seat);
  if (!answerOf(folder, round, round.steps.length, seat)) last.unanswered[seat] = (last.unanswered[seat] ?? 0) + 1;
  writeRound(folder, round);
}

export function continueRound(folder) {
  const round = readRound(folder), last = round?.steps.at(-1);
  if (!round) return false;
  if (last) last.unanswered = {};
  if (stepAfter(folder, round).action === "stalled") return false;
  writeRound(folder, round);
  return true;
}

// --- commands ---------------------------------------------------------------------

// Refuses a second answer to a step, saying what the recorded one does.
function requireUnanswered({ folder, round, n, step, seat }, command) {
  const answer = answerOf(folder, round, n, seat);
  if (!answer) return;
  const does = SAYS[answer.kind] ?? (step.kind === "Respond" ? `is a message: it does not ${canConfirm(folder, round, n) ? "confirm the draft" : "ask for the next draft"}` : "is a message");
  wrong(command, `step ${n} takes one answer, and yours ${does}. This command recorded nothing`, "end your turn");
}
// The turn a command answers: the round, the step `--step` names, which is the round's last, and the seat `--role` names,
// which has not answered it.
function turnOf(args, command) {
  const given = args._[0] ?? misused(command, "missing <council folder>"), seat = args.role ?? misused(command, "missing --role <seat>");
  if (!/^[1-9]\d*$/.test(args.step ?? misused(command, "missing --step <n>"))) misused(command, `--step names a step by its number: ${args.step}`);
  const folder = resolve(process.cwd(), given), n = Number(args.step);
  const round = readRound(folder) ?? wrong(command, `no council folder: ${given}`, "give the council folder your assignment names");
  const { role, members, steps } = round, seats = [...members, SECRETARY].map((id) => roleNameOf(role, id)), step = steps[n - 1];
  if (!seats.includes(seat)) wrong(command, `${seat} has no seat in this council`, `give --role your own role name: ${seats.join(", ")}`);
  if (n > steps.length) wrong(command, `step ${n} has not begun`, "give --step the number your assignment states");
  if (n < steps.length) wrong(command, `step ${n} is over`, "end your turn");
  if (!step.seats.includes(seat)) wrong(command, `${seat} has no turn in step ${n}, ${step.kind}`, "end your turn");
  const turn = { folder, round, n, step, seat };
  requireUnanswered(turn, command);
  return turn;
}
// Records a seat's answer, its last write: only one is ever recorded. `more` is a line to print before the last, which ends the turn.
function record(turn, command, first, message = "", more = "") {
  const { folder, n, seat } = turn, path = answerPath(folder, n, seat);
  writeWhole(path, (scratch) => writeFileSync(scratch, Buffer.concat([Buffer.from(`${first}\n`), Buffer.from(message)])), (scratch) => {
    try { linkSync(scratch, path); } catch (error) { if (error.code === "EEXIST") requireUnanswered(turn, command); throw error; }
  });
  process.stdout.write(`step ${n} answered: ${more}end your turn\n`);
}
// The message `--body` gives: the bytes of the file it names, against the process directory, or of standard input for `-`.
function messageOf(args, command) {
  const given = args.body ?? misused(command, "missing --body <file | ->"), where = given === "-" ? "standard input" : given;
  let message;
  try { message = readFileSync(given === "-" ? 0 : resolve(process.cwd(), given)); } catch (error) { fail(`cannot read ${where}: ${error.message}`); }
  return /\S/.test(message.toString("utf8")) ? message : wrong(command, `the message ${given === "-" ? "on standard input" : `in ${given}`} is empty`,
    "write it on standard input, or in the file --body names, and run the command again");
}
// Refuses the runner's answer while a check of its step has none of the outcomes `accepted`, saying all there is to do
// next, the running as `run` states it for that step.
function requireChecks({ round, step, seat }, command, accepted, run) {
  const record = seat === roleNameOf(round.role, runnerOf(round.members)) && step.checks.find((each) => !accepted.includes(outcomeOf(each)));
  if (!record) return;
  const { guardrail } = checkOf(record), outcome = outcomeOf(record), path = join(record, "outcome.md"), blocker = "report it as a blocker, and stop";
  if (outcome) wrong(command, `${guardrail} has not passed: ${path} says ${outcome}`, outcome === "failed" ? `post its result with council post; when the council cannot correct the failure, ${blocker}` : blocker);
  wrong(command, `${guardrail} has no outcome: ${path} has no first line ${OUTCOMES.join(", ")}`,
    `you run this check for the whole council, and you alone write its record: ${run} the check that ${join(record, "check.json")} states, save its full output in that folder, then write outcome.md there, last: ` +
    "a first line passed, failed, or, when its environment kept the check from running or cut it off, blocked, then the commands you ran. Then run this command again");
}
// Freezes the secretary's draft and map as the round's next posted draft, once `accept` lets the copy through, and returns
// the copy's digest. A copy already at its path is of a post interrupted before its answer, which nobody has read.
async function freeze(turn, command, accept) {
  const { folder, round } = turn, { draft, map } = pathsOf(folder), posted = postedDraft(folder, round.steps.filter(drafts).length), scratch = scratchOf(posted);
  for (const [what, path] of [["draft", draft], ["map", map]]) if (!existsSync(path)) wrong(command, `no ${what} at ${path}`, "write it there, and run the command again");
  const copying = (action) => { try { action(); } catch (error) { if (error instanceof RpError) throw error; fail(`cannot copy ${draft} to ${posted}: ${error.message}`); } };
  try {
    copying(() => { mkdirSync(dirname(posted), { recursive: true }); copyWhole(draft, scratch); copyWhole(map, join(scratch, "map.md")); });
    await accept(scratch);
    requireUnanswered(turn, command);
    const digest = digestOf(scratch);
    copying(() => { rmSync(posted, { recursive: true, force: true }); renameSync(scratch, posted); });
    return digest;
  } finally { rmSync(scratch, { recursive: true, force: true }); }
}

async function cmdPost(args, publishable) {
  const command = "council post", turn = turnOf(args, command);
  if (args.open && !takenBy(turn.folder, turn.round, turn.n).includes("open")) wrong(command, "--open is the secretary's, for a draft that holds an open block", "run the command again without --open");
  // A review's checks are assigned in its Position alone, whatever their outcome the members' to judge.
  if (turn.step.kind === "Position") requireChecks(turn, command, OUTCOMES, "run in your worktree");
  const message = messageOf(args, command);
  if (!drafts(turn.step)) return record(turn, command, "post", message, turn.step.kind === "Respond" && !canConfirm(turn.folder, turn.round, turn.n)
    ? "your post asks for discussion. To ask for the next draft, run `council redraft` when you next answer this draft.\n" : "");
  const digest = await freeze(turn, command, async (draft) => {
    const reason = args.open ? null : await publishable(turn.folder, draft);
    if (reason) wrong(command, `the draft cannot be published: ${reason}`, `correct it in ${pathsOf(turn.folder).draft}, and run the command again`);
  });
  record(turn, command, `${args.open ? "open" : "post"} ${digest}`, message);
}

// The turn of a member that answers a draft without a message: with `council confirm` in a step that can confirm it, and
// with `council redraft` in any other Respond step.
function agreeingTurnOf(args, command) {
  const turn = turnOf(args, command), { folder, round, n, step } = turn, taken = takenBy(folder, round, n);
  if (taken.includes(command.slice("council ".length))) return turn;
  if (step.kind !== "Respond") wrong(command, `${step.kind} is answered with a message`, `run node rp.mjs ${COUNCIL_COMMANDS["council post"].usage}`);
  return taken.includes("redraft") ? wrong(command, "this draft cannot be confirmed", "run council redraft once the thread holds every change you want, or post what it still lacks")
    : wrong(command, "this draft can be confirmed", "in this step, confirm the draft as written or post the changes you want");
}
function cmdConfirm(args) {
  const command = "council confirm", turn = agreeingTurnOf(args, command), { folder, round } = turn, fault = draftFault(folder, round);
  if (fault) wrong(command, fault, "report it as a blocker, and stop");
  requireChecks(turn, command, ["passed"], `in the pipeline folder of your worktree, replace the artifact and its supporting folder with a copy of what ${join(postedDraft(folder, round.steps.filter(drafts).length), "files")} holds, then run`);
  record(turn, command, "confirm");
}
function cmdRedraft(args) {
  const command = "council redraft";
  record(agreeingTurnOf(args, command), command, "redraft");
}

export const COUNCIL_COMMANDS = {
  "council post": { run: cmdPost, usage: "council post <council folder> --role <seat> --step <n> --body <file | -> [--open]",
    options: { "--role": "value", "--step": "value", "--body": "value", "--open": "flag" } },
  "council confirm": { run: cmdConfirm, usage: "council confirm <council folder> --role <seat> --step <n>", options: { "--role": "value", "--step": "value" } },
  "council redraft": { run: cmdRedraft, usage: "council redraft <council folder> --role <seat> --step <n>", options: { "--role": "value", "--step": "value" } },
};
