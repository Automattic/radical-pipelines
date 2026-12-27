/**
 * The native mechanics `skills/radical-pipelines/tools/opencode.md` relies on,
 * driven against the sandbox's running `serve` process: a child session
 * created for the orchestrator, moved into a worktree, and prompted through
 * the `subagent` tool runs there; a finished child is woken again by
 * `sessionID`; a background run notifies its parent when it ends;
 * interrupting the child stops it and keeps its session, which its parent
 * lists among its children; a council's secretary, and the members it seats
 * as children of its own, two of them of one profile, each keep a session and
 * a Git worktree of their own across wakes, and a member's own subagent runs
 * on the model the member names; the plugin holds the result of a seat's
 * `rp council wait` until there is something for it, and lets it go when the
 * seat is interrupted; and
 * an automation created through Code Mode targets the session that created
 * it, is listed until deleted, and starts a turn there with its prompt.
 */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runCheck } from "../lib/check-runner.mjs";
import {
  createSession,
  driveToolCall,
  getMessages,
  getSession,
  pollMessages,
  pollToolResult,
  request,
  waitForIdle,
} from "../lib/api-client.mjs";
import { nativeToolPrompt, turnRequest } from "../lib/stub-provider.mjs";
import { openRound } from "../../../skills/radical-pipelines/scripts/council.mjs";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/** A profile from `agents/`, as its materialized subagent id. */
const PROFILE = `radical-pipelines/${readdirSync(join(REPO_ROOT, "agents"))
  .find((name) => name.endsWith(".md"))
  .replace(/\.md$/, "")}`;

const MODEL = "stub/stub-model";

/** The model a member names for its own subagent, other than its own. */
const HELPER_MODEL = "stub/stub-helper-model";

/** A unique nonce for one driven tool call. */
const nonce = () => `n${Date.now()}${Math.random().toString(36).slice(2)}`;

/**
 * Run every check in this group.
 *
 * @param {{ server: object, stub: object, sandboxDir: string, projectDir: string, results: Array }} ctx
 * @returns {Promise<void>}
 */
export async function run(ctx) {
  const { server, stub, sandboxDir, projectDir, results } = ctx;
  const worktree = join(projectDir, ".worktrees", "seat");
  mkdirSync(worktree, { recursive: true });
  let orchestrator;
  let childID;

  await runCheck(results, "a child created for the orchestrator and moved into a worktree runs there through subagent", async () => {
    orchestrator = await createOrchestrator(projectDir);
    childID = await seatChild(orchestrator.id, { agent: PROFILE, title: "seated role", directory: worktree });

    const shellNonce = nonce();
    const result = await driveToolCall(server, orchestrator.id, "subagent", {
      agent: PROFILE,
      description: "seated role",
      sessionID: childID,
      model: MODEL,
      prompt: nativeToolPrompt("shell", { command: "pwd" }, shellNonce),
    });
    assert.equal(result.error, undefined, `subagent failed: ${result.error?.message}`);
    const pwd = await pollToolResult(server, childID, shellNonce, { label: "the child's pwd" });
    assert.equal(pwd.text?.trim(), worktree);
    assert.equal((await getSession(server, childID)).parentID, orchestrator.id);
  });

  await runCheck(results, "a finished child is woken by sessionID in the background and its end notifies the parent", async () => {
    await wake(orchestrator.id, { id: childID, agent: PROFILE, title: "seated role" }, "continue");
    assert.equal((await getSession(server, childID)).location?.directory, worktree, "the seat survives a wake");
  });

  await runCheck(results, "interrupting the child stops it and keeps its session", async () => {
    const interrupted = await request(server, "POST", `/api/session/${childID}/interrupt`);
    assert.equal(interrupted.status, 200, `interrupt returned ${interrupted.status}`);
    assert.equal(typeof interrupted.body.interrupted, "boolean");
    assert.ok((await childrenOf(orchestrator.id)).some((session) => session.id === childID), "the parent lists the child");
    const messages = await request(server, "GET", `/api/session/${childID}/message`);
    assert.ok(messages.status === 200 && messages.body.data.length > 0, "the child's transcript remains");
  });

  let council;

  await runCheck(results, "a secretary and two members of one profile, each seated in its own worktree, each answer both wakes by their own sessionID there", async () => {
    council = await seatCouncil(join(sandboxDir, "council-project"));
    // Every seat's first turn before any seat's second: a wake must tell a seat from the others already there.
    for (let turn = 0; turn < 2; turn++)
      for (const seat of council.seats) {
        const readNonce = nonce();
        seat.turns.push(readNonce);
        await wake(seat.parentID, seat, nativeToolPrompt("shell", { command: `pwd && cat "$(git rev-parse --git-path rp/${seat.profile}.md)"` }, readNonce));
        const read = await pollToolResult(server, seat.id, readNonce, { label: `${seat.title}'s assignment` });
        assert.equal(read.text?.trim(), `${seat.directory}\n${seat.title}'s assignment`);
      }
    for (const seat of council.seats) {
      const calls = (await getMessages(server, seat.id, { order: "asc" })).flatMap((message) => message.content ?? []).filter((part) => part.type === "tool" && part.name !== "subagent");
      assert.deepEqual(calls.map((part) => part.id), seat.turns.map((turn) => `call_${turn}`), `${seat.title}'s session holds its own two turns alone`);
      assert.equal((await getSession(server, seat.id)).location?.directory, seat.directory, "the seat survives a wake");
    }
    const [secretary, ...members] = council.seats;
    for (const [parentID, seats] of [[council.orchestrator.id, [secretary]], [secretary.id, members]]) {
      const listed = (await childrenOf(parentID)).map((session) => [session.title, session.id]);
      assert.deepEqual(Object.fromEntries(listed), Object.fromEntries(seats.map((seat) => [seat.title, seat.id])), "each finds the seats it starts by their titles");
    }
  });

  await runCheck(results, "a member's own subagent runs in the member's worktree on the model the member names", async () => {
    const member = council.seats.at(-1);
    const helperNonce = nonce();
    const launchNonce = nonce();
    const task = nativeToolPrompt("shell", { command: "pwd" }, helperNonce);
    const launch = nativeToolPrompt("subagent", { agent: "general", description: "helper", model: HELPER_MODEL, prompt: task }, launchNonce);
    await wake(member.parentID, member, launch);
    const launched = await pollToolResult(server, member.id, launchNonce, { label: "the member's subagent call" });
    assert.equal(launched.error, undefined, `the member's subagent failed: ${launched.error?.message}`);

    const helpers = await childrenOf(member.id);
    assert.equal(helpers.length, 1, "the member has one subagent");
    const pwd = await pollToolResult(server, helpers[0].id, helperNonce, { label: "the helper's pwd" });
    assert.equal(pwd.text?.trim(), member.directory);
    // What the provider was asked for, not what the session says of itself.
    const modelOf = (text) => `stub/${turnRequest(stub.chatRequests(), text)?.model}`;
    assert.deepEqual({ member: modelOf(launch), helper: modelOf(task) }, { member: MODEL, helper: HELPER_MODEL });
  });

  await runCheck(results, "a seat's wait holds its turn until there is something for it, a member's end included, and an interruption ends it", async () => {
    const [secretary, a, b] = council.seats;
    const folder = join(sandboxDir, "council-round");
    openRound(folder, { role: "spec-producer", pipeline: join(sandboxDir, "pipeline"), commit: "1".repeat(40), members: ["a", "b"], frontier: {}, guardrails: [] });
    const rp = join(REPO_ROOT, "skills/radical-pipelines/scripts/rp.mjs");
    const say = (verb, id, message) => execFileSync("node", [rp, "council", verb, folder, "--role", `spec-producer-${id}`, ...(message ? ["--body", "-"] : [])], { encoding: "utf8", input: message ?? "" });
    const holds = (id) => {
      const waits = join(folder, "waits", id), names = existsSync(waits) ? readdirSync(waits) : [];
      return names.some((name) => name.endsWith(".json") && names.includes(name.slice(0, -".json".length)));
    };
    const until = async (condition, label) => {
      for (let i = 0; !condition(); i++) {
        assert.ok(i < 300, `timed out: ${label}`);
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    };
    const start = async (seat, id) => {
      const waitNonce = nonce();
      const prompt = nativeToolPrompt("shell", { command: `node '${rp}' council wait '${folder}' --role spec-producer-${id}` }, waitNonce);
      await waitForIdle(server, seat.parentID);
      const result = await driveToolCall(server, seat.parentID, "subagent", { agent: seat.agent, description: seat.title, sessionID: seat.id, model: MODEL, background: true, prompt });
      assert.equal(result.error, undefined, `subagent failed: ${result.error?.message}`);
      return waitNonce;
    };

    say("post", "a", "Position of a.\n");
    say("post", "b", "Position of b.\n");
    await start(a, "a");
    await until(() => holds("a"), "the plugin holds the member's wait");
    await request(server, "POST", `/api/session/${a.id}/interrupt`);
    await until(() => !holds("a"), "the interruption ends the member's wait");

    const assignment = join(sandboxDir, "rp/spec-producer.md");
    mkdirSync(join(sandboxDir, "rp"), { recursive: true });
    writeFileSync(assignment, `- Your folder: ${folder}/members/b\n`);
    const told = await start(secretary, "secretary");
    await until(() => holds("secretary"), "the plugin holds the secretary's first wait");
    const late = await seatChild(b.parentID, b);
    const text = `Read your assignment: ${assignment}. ${nativeToolPrompt("shell", { command: "pwd" }, nonce())}`;
    await request(server, "POST", `/api/session/${late}/prompt`, { text });
    const report = await pollToolResult(server, secretary.id, told, { label: "the members' state" });
    assert.match(report.text, /^Nothing for you yet\. a does not wait.*; b has ended its turn\./);

    const waiting = await start(secretary, "secretary");
    await until(() => holds("secretary"), "the plugin holds the secretary's wait");
    say("wait", "b");
    const step = await pollToolResult(server, secretary.id, waiting, { label: "the secretary's step" });
    assert.match(step.text, /^Your step: Merge/);
    assert.match(step.text, /Position of a\.[^]*Position of b\./);
  });

  await runCheck(results, "an interval automation created through Code Mode targets the orchestrator, is listed, and deleting it removes it", async () => {
    const created = await runCode(`return await tools.automation.create({ name: "health tick", trigger: { type: "every", every: "1 minute" }, action: { type: "prompt", prompt: "tick" } });`);
    assert.equal(created.action?.to?.session, orchestrator.id, `the automation targets another session: ${JSON.stringify(created)}`);
    const listedIDs = async () => (await runCode(`return await tools.automation.list();`)).automations.map((automation) => automation.id);
    assert.ok((await listedIDs()).includes(created.id), "automation.list lists the automation");
    await runCode(`return await tools.automation.delete({ id: ${JSON.stringify(created.id)} });`);
    assert.ok(!(await listedIDs()).includes(created.id), "automation.list no longer lists the deleted automation");
  });

  await runCheck(results, "an automation's prompt starts a turn in the session that created it", async () => {
    const tickNonce = nonce();
    const tick = nativeToolPrompt("shell", { command: "pwd" }, tickNonce);
    await runCode(`return await tools.automation.create({ name: "one tick", trigger: { type: "at", at: "in 2 seconds" }, action: { type: "prompt", prompt: ${JSON.stringify(tick)} } });`);
    const answered = await pollToolResult(server, orchestrator.id, tickNonce, { label: "the turn the automation's prompt starts in the orchestrator" });
    assert.equal(answered.error, undefined, `the tick's turn failed: ${answered.error?.message}`);
  });

  /**
   * Create the session that stands for the orchestrator.
   *
   * @param {string} directory
   * @returns {Promise<object>} The created `SessionInfo`.
   */
  function createOrchestrator(directory) {
    return createSession(server, { agent: "build", directory, model: { providerID: "stub", id: "stub-model" } });
  }

  /**
   * Create a child of `parentID` and move it into `directory`.
   *
   * @param {string} parentID
   * @param {{ agent: string, title: string, directory: string }} seat
   * @returns {Promise<string>} The child's session ID.
   */
  async function seatChild(parentID, { agent, title, directory }) {
    const created = await request(server, "POST", "/api/session", { parentID, title, agent });
    assert.equal(created.status, 200, `session create returned ${created.status}`);
    const { id } = created.body.data;
    const moved = await request(server, "POST", `/api/session/${id}/move`, { directory });
    assert.ok(moved.status >= 200 && moved.status < 300, `move returned ${moved.status}`);
    return id;
  }

  /**
   * Seat a council in a new Git repository: a secretary in the pipeline's
   * worktree and, as its children, two members of one profile, each in a detached worktree of
   * its own, every worktree holding its seat's assignment in its private Git
   * directory.
   *
   * @param {string} repository The path to create the repository at.
   * @returns {Promise<{ orchestrator: object, seats: Array<{ id: string, parentID: string, agent: string, profile: string, title: string, directory: string, turns: string[] }> }>}
   *   `turns` is for the nonces of the turns a check drives in the seat.
   */
  async function seatCouncil(repository) {
    const git = (directory, ...args) =>
      execFileSync("git", ["-c", "user.name=RP Test", "-c", "user.email=rp-test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: directory, encoding: "utf8" }).trim();
    mkdirSync(repository);
    git(repository, "init", "--quiet", "--initial-branch=main");
    git(repository, "commit", "--quiet", "--allow-empty", "-m", "base");
    const orchestrator = await createOrchestrator(repository);
    const seats = [];
    for (const [profile, title, name, ...checkout] of [
      ["secretary", "demo spec-producer secretary", "demo", "-b", "demo"],
      ["spec-producer", "demo spec-producer a", "demo-spec-a", "--detach"],
      ["spec-producer", "demo spec-producer b", "demo-spec-b", "--detach"],
    ]) {
      const directory = join(repository, ".worktrees", name);
      git(repository, "worktree", "add", "--quiet", ...checkout, directory);
      const assignment = join(git(directory, "rev-parse", "--absolute-git-dir"), "rp", `${profile}.md`);
      mkdirSync(dirname(assignment));
      writeFileSync(assignment, `${title}'s assignment\n`);
      const agent = `radical-pipelines/${profile}`;
      const parentID = seats[0]?.id ?? orchestrator.id;
      seats.push({ id: await seatChild(parentID, { agent, title, directory }), parentID, agent, profile, title, directory, turns: [] });
    }
    return { orchestrator, seats };
  }

  /**
   * Wake a child in the background through its parent's `subagent` tool, and
   * wait for the notification that this run of it completed.
   *
   * @param {string} parentID
   * @param {{ id: string, agent: string, title: string }} seat
   * @param {string} text The message that starts the turn.
   * @returns {Promise<void>}
   */
  async function wake(parentID, { id, agent, title }, text) {
    const notified = (messages) =>
      messages.filter((message) => message.metadata?.source === "subagent" && message.metadata.childID === id && message.metadata.state === "completed").length;
    await waitForIdle(server, parentID);
    const before = notified(await getMessages(server, parentID));
    const result = await driveToolCall(server, parentID, "subagent", { agent, description: title, sessionID: id, model: MODEL, background: true, prompt: text });
    assert.equal(result.error, undefined, `subagent failed: ${result.error?.message}`);
    await pollMessages(server, parentID, (messages) => notified(messages) > before, { label: `the completion notification of ${title} in its parent` });
  }

  /**
   * List a session's children.
   *
   * @param {string} parentID
   * @returns {Promise<Array<object>>}
   */
  async function childrenOf(parentID) {
    const children = await request(server, "GET", `/api/session?parentID=${encodeURIComponent(parentID)}`);
    assert.equal(children.status, 200, `children list returned ${children.status}`);
    return children.body.data;
  }

  /**
   * Run Code Mode `code` in the orchestrator through `execute`.
   *
   * @param {string} code
   * @returns {Promise<*>} The value the code returned.
   */
  async function runCode(code) {
    await waitForIdle(server, orchestrator.id);
    const result = await driveToolCall(server, orchestrator.id, "execute", { code });
    assert.equal(result.error, undefined, `execute failed: ${result.error?.message}`);
    assert.notEqual(result.structuredJSON, undefined, `execute returned no JSON: ${result.text}`);
    return result.structuredJSON;
  }
}
