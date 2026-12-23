// Scripted seats of a council of several members: each reads the assignment `rp next --apply` wrote for it, and answers
// with the commands it states.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { RP, landRole, plan, root, wakeOf } from "./fixture.mjs";

// Runs rp with `input` on standard input, from a directory outside the repository.
export function say(input, ...args) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [RP, ...args], { cwd: tmpdir(), encoding: "utf8", input });
  return { status, stdout, stderr };
}
export const member = (id, more = {}) => ({ id, ...more });
// The names a plan wakes, in its order.
export const woken = (lines) => lines.map((line) => line.match(/^wake (\S+) profile /)?.[1]).filter(Boolean);
export const assignmentOf = (lines, seat) => readFileSync(wakeOf(lines, seat).assignment, "utf8");
// The council command a seat's assignment states: its council folder and its step.
export function commandOf(lines, seat) {
  const [, folder, role, step] = assignmentOf(lines, seat).match(/council post (\S+) --role (\S+) --step (\d+)/);
  return { folder, role, step: Number(step) };
}
export function put(path, contents) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, contents);
}

// A seat answers its step: with a message, `open` with a secretary's `--open`, or with none, null, by the other command its
// assignment states. The command's result.
export function answer(lines, seat, message, { open = false } = {}) {
  const { folder, role, step } = commandOf(lines, seat), to = [folder, "--role", role, "--step", String(step)];
  return message === null ? say("", "council", assignmentOf(lines, seat).match(/ council (confirm|redraft) /)[1], ...to) : say(message, "council", "post", ...to, "--body", "-", ...(open ? ["--open"] : []));
}
// The secretary writes `draft`, contents by path in the draft folder, over what it held, with its map, and posts it.
export function draftIn(folder, draft) {
  rmSync(join(folder, "draft"), { recursive: true, force: true });
  mkdirSync(join(folder, "draft"), { recursive: true });
  for (const [path, contents] of Object.entries(draft)) put(join(folder, "draft", path), contents);
  if (!existsSync(join(folder, "map.md"))) writeFileSync(join(folder, "map.md"), "# Map\n");
}
export function postDraft(lines, seat, draft, options) {
  draftIn(commandOf(lines, seat).folder, draft);
  return answer(lines, seat, "The draft.\n", options);
}
const accepted = (result, what) => { if (result.status !== 0) throw new Error(`${what}: ${result.stderr}`); };

// Plays the steps of the open round, or of the one the next plan opens, until a plan wakes no member of a council: every
// member posts a position and then answers without a message, or what `answers(seat, step)` gives, and the secretary posts
// `draft`, or what `draft(step)` gives. Each seat's turn is landed. Returns the last plan's lines.
export function converse(draft, answers = () => undefined) {
  for (let i = 0; i < 40; i++) {
    const lines = plan("--apply"), seats = woken(lines);
    if (!seats.length || !seats.every((seat) => /council post/.test(assignmentOf(lines, seat)))) return lines;
    for (const seat of seats) {
      const { step } = commandOf(lines, seat);
      const given = answers(seat, step);
      if (seat.endsWith("-secretary")) accepted(postDraft(lines, seat, typeof draft === "function" ? draft(step) : draft, given), seat);
      else accepted(answer(lines, seat, given ?? (step === 1 ? `Position of ${seat}.\n` : null)), seat);
      landRole(seat);
    }
  }
  throw new Error("the council never ended its round");
}
// Holds a round and lands the draft it confirms. Returns what landing printed.
export function hold(role, draft, answers) {
  const lines = converse(draft, answers);
  if (!lines.includes(`land ${role}`)) throw new Error(`no draft to land:\n${lines.join("\n")}`);
  return landRole(role);
}
export const gitIn = (at, ...args) => execFileSync("git", args, { cwd: at, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
export const councilFolder = (role, n = 1) => join(realpathSync(root), ".worktrees/.council/demo", role, String(n));
