// Scripted seats of a council of several members: each reads the assignment `rp next --apply` wrote for it, and answers
// with the commands it states.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { RP, apply, landRole, root, wakeOf } from "./fixture.mjs";

// Runs rp with `input` on standard input, from a directory outside the repository.
export function say(input, ...args) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [RP, ...args], { cwd: tmpdir(), encoding: "utf8", input });
  return { status, stdout, stderr };
}
export const member = (id, more = {}) => ({ id, ...more });
// The names a plan wakes, and those of the members the secretary it wakes starts, in its order.
const named = (lines, verb) => lines.map((line) => line.match(new RegExp(`^${verb} (\\S+) profile `))?.[1]).filter(Boolean);
export const woken = (lines) => named(lines, "wake");
export const seated = (lines) => named(lines, "member");
export const assignmentOf = (lines, seat) => readFileSync(wakeOf(lines, seat).assignment, "utf8");
// The council folder and the role name a seat's assignment states in its commands.
export function commandOf(lines, seat) {
  const [, folder, role] = assignmentOf(lines, seat).match(/council post (\S+) --role (\S+)/);
  return { folder, role };
}
export function put(path, contents) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, contents);
}

// A seat runs `rp council <verb>`, with `message` as its body: the command's result. A member names the last number it was given.
const numbers = new Map();
export function council(lines, seat, verb, message = null, ...options) {
  const { folder, role } = commandOf(lines, seat), key = `${folder} ${role}`;
  const read = verb !== "read" && numbers.has(key) ? ["--read", numbers.get(key)] : [];
  const result = say(message ?? "", "council", verb, folder, "--role", role, ...(message === null ? [] : ["--body", "-"]), ...read, ...options);
  const given = result.stdout.match(/ give --read (\d+) /);
  if (given) numbers.set(key, given[1]);
  return result;
}
const accepted = (result, what) => { if (result.status !== 0) throw new Error(`${what}: ${result.stderr}`); return result.stdout; };
// A member posts its position and waits: the round has given it nothing yet, also one held again in the same folder.
export function position(lines, seat, message = `Position of ${seat}.\n`) {
  const { folder, role } = commandOf(lines, seat);
  numbers.delete(`${folder} ${role}`);
  accepted(council(lines, seat, "post", message), seat);
  accepted(council(lines, seat, "wait"), seat);
}
export const positions = (lines) => { for (const seat of seated(lines)) position(lines, seat); return lines; };
// The plan of a round whose every position is in: its secretary's to merge.
export const toMerge = () => positions(apply());
// The secretary writes `draft`, contents by path in the draft folder, over what it held, with its map, and posts it.
export function draftIn(folder, draft) {
  rmSync(join(folder, "draft"), { recursive: true, force: true });
  mkdirSync(join(folder, "draft"), { recursive: true });
  for (const [path, contents] of Object.entries(draft)) put(join(folder, "draft", path), contents);
  if (!existsSync(join(folder, "map.md"))) writeFileSync(join(folder, "map.md"), "# Map\n");
}
export function postDraft(lines, seat, draft, { open = false } = {}) {
  draftIn(commandOf(lines, seat).folder, draft);
  return council(lines, seat, "post", "The draft.\n", ...(open ? ["--open"] : []));
}
const secretaryOf = (lines) => woken(lines).find((seat) => seat.endsWith("-secretary"));

// The members answer the last draft: each reads it, posts what `answers(seat)` gives, if anything, and finishes its review;
// each then confirms it when nobody posted, and otherwise reads the rest and asks for the next. Whether they confirmed it.
export function review(lines, answers = () => undefined, blocks = false) {
  const seats = seated(lines), given = seats.map((seat) => answers(seat));
  for (const [i, seat] of seats.entries()) {
    accepted(council(lines, seat, "read"), seat);
    if (given[i]) accepted(council(lines, seat, "post", given[i]), seat);
    if (given.some(Boolean)) accepted(council(lines, seat, "wait"), seat);
  }
  const confirms = !blocks && !given.some(Boolean);
  for (const seat of seats) { accepted(council(lines, seat, "read"), seat); accepted(council(lines, seat, confirms ? "confirm" : "redraft"), seat); }
  return confirms;
}
// Holds the open round, or the one the next plan opens, until its members confirm a draft, its secretary's turn landed:
// each member not heard yet posts a position, the secretary posts `draft`, or what `draft(n)` gives for the round's `n`th,
// and the members answer it as `review` says, with `answers(seat, n)`. Returns the next plan's lines.
export function converse(draft, answers = () => undefined) {
  let lines = apply();
  const seat = secretaryOf(lines);
  if (!seat || !seated(lines).length) return lines;
  const thread = join(commandOf(lines, seat).folder, "thread"), heard = existsSync(thread) ? readdirSync(thread).map((name) => readFileSync(join(thread, name), "utf8").split(" ", 1)[0]) : [];
  for (const each of seated(lines)) if (!heard.includes(wakeOf(lines, each).member)) position(lines, each);
  for (let n = 1; n <= 8; n++) {
    accepted(postDraft(lines, seat, typeof draft === "function" ? draft(n) : draft), seat);
    if (review(lines, (each) => answers(each, n))) break;
  }
  landRole(seat);
  return apply();
}
// Holds a round and lands the draft it confirms. Returns what landing printed.
export function hold(role, draft, answers) {
  const lines = converse(draft, answers);
  if (!lines.includes(`land ${role}`)) throw new Error(`no draft to land:\n${lines.join("\n")}`);
  return landRole(role);
}
export const gitIn = (at, ...args) => execFileSync("git", args, { cwd: at, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
export const councilFolder = (role, n = 1) => join(realpathSync(root), ".worktrees/.council/demo", role, String(n));
// The copy of the `n`th draft of a council folder.
export const copyOf = (folder, n = 1) => join(folder, "drafts", readdirSync(join(folder, "drafts")).find((name) => name.startsWith(`${n}-`)));
