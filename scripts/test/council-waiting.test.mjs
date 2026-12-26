/**
 * The hooks that keep a council's seat inside its turn while it waits: the
 * opencode plugin's (opencode/waiting.mjs) and the Claude Code plugin's
 * (hooks/). What a wait gives is council.mjs's, tested in
 * rp/council.test.mjs; here, that each hook holds a real one's result.
 */

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

import { openRound } from "../../skills/radical-pipelines/scripts/council.mjs";
import { setup } from "../../opencode/plugin.mjs";
import { createFakeCtx, isolatedDeps } from "./opencode/fixture.mjs";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const RP = join(REPO, "skills/radical-pipelines/scripts/rp.mjs");
const HOOK = JSON.parse(readFileSync(join(REPO, "hooks/hooks.json"), "utf8")).hooks.PostToolUse[0];

let base, folder;
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "rp-waiting-"));
  folder = join(base, "1");
  mkdirSync(base, { recursive: true });
  openRound(folder, { role: "spec-producer", pipeline: join(base, "pipeline"), commit: "1".repeat(40), members: ["a", "b"], frontier: {}, guardrails: [] });
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

function council(verb, id, message, ...options) {
  const out = spawnSync("node", [RP, "council", verb, folder, "--role", `spec-producer-${id}`, ...(message ? ["--body", "-"] : []), ...options], { encoding: "utf8", input: message ?? "" });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout;
}
/** Both positions in but `b`'s end: the secretary's wait holds until `finish()`. */
function secretaryWaits() {
  for (const id of ["a", "b"]) {
    council("post", id, `Position of ${id}.\n`);
  }
  council("wait", "a");
  const finish = () => council("wait", "b");
  return { stdout: council("wait", "secretary"), finish };
}
/** `a` has finished its review of a draft, and `finish()` opens `b`'s objection to it. */
function memberWaits() {
  secretaryWaits().finish();
  mkdirSync(join(folder, "draft"));
  writeFileSync(join(folder, "draft/commit.md"), "Write the spec\n");
  writeFileSync(join(folder, "map.md"), "# Map\n");
  council("post", "secretary", "The draft.\n", "--open");
  const stdout = council("wait", "a", null, "--read", "5");
  const finish = () => {
    council("post", "b", "An objection.\n", "--read", "5");
    council("wait", "b", null, "--read", "5");
  };
  return { stdout, finish };
}
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(condition) {
  for (let i = 0; !condition(); i++) {
    assert.ok(i < 200, "timed out");
    await pause(25);
  }
}
const held = (stdout) => { const { seat, token } = JSON.parse(stdout.match(/\[rp-council-wait (\{.*?\})\]/)[1]); return existsSync(join(folder, "waits", seat, token)); };

describe("the opencode plugin's hook", () => {
  const eventOf = (text, fields = {}) => ({ tool: "shell", sessionID: "ses_1", status: "completed", result: { content: [{ type: "text", text }] }, ...fields });
  async function plugin() {
    const fake = createFakeCtx();
    const cleanup = await setup(fake.ctx, isolatedDeps({ env: {} }));
    return { fake, cleanup, after: fake.hooks.get("execute.after") };
  }

  test("holds a waiting command's result until there is something for the seat, and puts it there", async () => {
    const { after, cleanup } = await plugin();
    const { stdout, finish } = secretaryWaits();
    const event = eventOf(stdout);
    let done = false;
    const result = after(event).then(() => {
      done = true;
    });
    await until(() => held(stdout));
    assert.equal(done, false);
    finish();
    await result;
    assert.match(event.result.content[0].text, /^Your step: Merge/);
    await cleanup();
  });

  test("leaves every other result as it is", async () => {
    const { after, cleanup } = await plugin();
    const { stdout } = secretaryWaits();
    for (const event of [eventOf("Some output.\n"), eventOf(stdout, { tool: "read" }), eventOf(stdout, { status: "error" }), { tool: "shell", status: "completed", sessionID: "ses_1" }]) {
      const before = structuredClone(event);
      await after(event);
      assert.deepEqual(event, before);
    }
    await cleanup();
  });

  test("ends the wait of an interrupted session alone, and every wait with the location", async () => {
    const { fake, after, cleanup } = await plugin();
    const { stdout } = secretaryWaits();
    const event = eventOf(stdout), result = after(event);
    await until(() => held(stdout));
    await after(eventOf("Some output.\n"));
    fake.emit({ type: "session.execution.interrupted", data: { sessionID: "ses_2" } });
    await pause(1200);
    assert.ok(held(stdout));
    fake.emit({ type: "session.execution.interrupted", data: { sessionID: "ses_1" } });
    await result;
    assert.equal(event.result.content[0].text, stdout);

    const again = council("wait", "secretary"), second = after(eventOf(again));
    await until(() => held(again));
    await cleanup();
    await second;
  });
});

describe("the Claude Code plugin's hook", () => {
  const start = (event) => {
    const child = spawn("sh", ["-c", HOOK.hooks[0].command], { env: { ...process.env, CLAUDE_PLUGIN_ROOT: REPO } });
    const out = { stdout: "", stderr: "" };
    for (const name of ["stdout", "stderr"]) {
      child[name].on("data", (chunk) => {
        out[name] += chunk;
      });
    }
    child.stdin.end(JSON.stringify(event));
    return { child, ended: new Promise((resolve) => child.on("close", (status) => resolve({ status, ...out }))) };
  };
  const eventOf = (stdout) => ({ hook_event_name: "PostToolUse", tool_name: "Bash", tool_response: { stdout, stderr: "", interrupted: false } });

  test("runs after shell commands, for longer than a wait is held", () => {
    assert.equal(HOOK.matcher, "Bash");
    assert.ok(HOOK.hooks[0].timeout > 3.5 * 3600);
  });

  test("holds a waiting command's result until there is something for the seat, and replaces it", async () => {
    const { stdout, finish } = secretaryWaits(), { ended } = start(eventOf(stdout));
    await until(() => held(stdout));
    finish();
    const { status, stdout: printed, stderr } = await ended;
    assert.equal(status, 0, stderr);
    const { hookSpecificOutput: output } = JSON.parse(printed);
    assert.equal(output.hookEventName, "PostToolUse");
    assert.match(output.updatedToolOutput.stdout, /^Your step: Merge/);
    assert.equal(output.updatedToolOutput.interrupted, false);
  });

  test("prints nothing for any other result", async () => {
    for (const event of [eventOf("Some output.\n"), eventOf('[rp-council-wait {"folder":"/none","seat":"a","token":"00"}]'), { tool_response: "[rp-council-wait x" }]) {
      assert.deepEqual(await start(event).ended, { status: 0, stdout: "", stderr: "" });
    }
  });

  test("ends once the process that waits for it is killed, and the member's next command gives it what came", async () => {
    const { stdout, finish } = memberWaits(), { child } = start(eventOf(stdout));
    await until(() => held(stdout));
    child.kill("SIGKILL");
    await until(() => !held(stdout));
    finish();
    assert.match(council("wait", "a"), /An objection\./);
  });
});
