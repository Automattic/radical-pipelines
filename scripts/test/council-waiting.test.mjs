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
const HOOKS = JSON.parse(readFileSync(join(REPO, "hooks/hooks.json"), "utf8")).hooks, HOOK = HOOKS.PostToolUse[0];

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
/** The message that starts `id`'s session, naming an assignment that gives its folder. */
function firstMessage(id) {
  const assignment = join(base, `${id}/rp/spec-producer.md`);
  mkdirSync(join(base, id, "rp"), { recursive: true });
  writeFileSync(assignment, `## Council\n\n- Your folder: ${folder}/members/${id}\n`);
  return `Read your assignment: ${assignment}. Your subagent model \`small\` is \`small\`.`;
}
const ENDED = /^Nothing for you yet\. a waits; b has ended its turn\. See to the members/;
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
  async function plugin(messages = {}, running = {}, unread = new Set()) {
    const fake = createFakeCtx();
    fake.ctx.location = { directory: "/here" };
    const requestFn = async ({ pathname, searchParams }) => {
      if (unread.has(searchParams.has("parentID") ? "children" : pathname)) return { status: 503, body: { error: "unavailable" } };
      if (pathname === "/api/session/active") return { status: 200, body: { data: running } };
      if (searchParams.has("parentID")) return { status: 200, body: { data: [{ id: `child_of_${searchParams.get("parentID")}` }] } };
      const [, , , id, list] = pathname.split("/"), directory = id === "ses_elsewhere" ? "/there" : "/here";
      return { status: 200, body: { data: list ? [{ type: "agent" }, { type: "user", text: messages[id] ?? "Hello." }] : { id, location: { directory } } } };
    };
    const cleanup = await setup(fake.ctx, isolatedDeps({ env: { RP_OPENCODE_SERVER_URL: "http://localhost:1", OPENCODE_PASSWORD: "p" }, requestFn }));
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

  for (const type of ["succeeded", "failed", "interrupted"])
    test(`tells a waiting secretary that a member's turn ${type}, unless the member began another`, async () => {
      const { fake, after, cleanup } = await plugin({ ses_b: firstMessage("b"), ses_elsewhere: firstMessage("a") });
      const { stdout } = secretaryWaits(), event = eventOf(stdout), result = after(event);
      await until(() => held(stdout));
      for (const sessionID of ["ses_other", "ses_elsewhere"]) {
        fake.emit({ type: `session.execution.${type}`, data: { sessionID } });
      }
      fake.emit({ type: `session.execution.${type}`, data: { sessionID: "ses_b" } });
      await result;
      assert.match(event.result.content[0].text, ENDED);
      fake.emit({ type: `session.execution.${type}`, data: { sessionID: "ses_b" } });
      await until(() => existsSync(join(folder, "ended/b")));
      fake.emit({ type: "session.execution.started", data: { sessionID: "ses_b" } });
      await until(() => !existsSync(join(folder, "ended/b")));
      await cleanup();
    });

  test("takes a member that waits for a subagent it started as at work, until its turn ends with none running", async () => {
    const running = { child_of_ses_b: { type: "running" } }, { fake, cleanup } = await plugin({ ses_b: firstMessage("b") }, running);
    fake.emit({ type: "session.execution.succeeded", data: { sessionID: "ses_b" } });
    await pause(200);
    assert.ok(!existsSync(join(folder, "ended/b")));
    fake.emit({ type: "session.execution.failed", data: { sessionID: "ses_b" } });
    await until(() => existsSync(join(folder, "ended/b")));
    fake.emit({ type: "session.execution.started", data: { sessionID: "ses_b" } });
    await until(() => !existsSync(join(folder, "ended/b")));
    delete running.child_of_ses_b;
    fake.emit({ type: "session.execution.succeeded", data: { sessionID: "ses_b" } });
    await until(() => existsSync(join(folder, "ended/b")));
    await cleanup();
  });

  test("records no end of a member while the server does not tell whether a subagent it started is running", async () => {
    const unread = new Set(), { fake, cleanup } = await plugin({ ses_b: firstMessage("b") }, {}, unread);
    for (const path of ["/api/session/active", "children"]) {
      unread.add(path);
      fake.emit({ type: "session.execution.succeeded", data: { sessionID: "ses_b" } });
      await pause(200);
      assert.ok(!existsSync(join(folder, "ended/b")));
      unread.clear();
    }
    fake.emit({ type: "session.execution.succeeded", data: { sessionID: "ses_b" } });
    await until(() => existsSync(join(folder, "ended/b")));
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
  const start = (event, hook = HOOK) => {
    const child = spawn("sh", ["-c", hook.hooks[0].command], { env: { ...process.env, CLAUDE_PLUGIN_ROOT: REPO } });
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

  describe("on a member's turn", () => {
    const transcript = () => join(base, "session.jsonl");
    const agent = (id, content) => {
      mkdirSync(join(base, "session/subagents"), { recursive: true });
      writeFileSync(join(base, `session/subagents/agent-${id}.jsonl`), `${[{ type: "attachment" }, { type: "user", message: { content } }, { type: "user", message: { content: "Go on." } }].map((line) => JSON.stringify(line)).join("\n")}\n{"type":"assis`);
    };
    const run = async (name, fields) => {
      const hook = name === "PostToolUse" ? HOOKS.PostToolUse.find(({ matcher }) => matcher === "TaskStop") : HOOKS[name][0];
      assert.deepEqual(await start({ hook_event_name: name, transcript_path: transcript(), ...fields }, hook).ended, { status: 0, stdout: "", stderr: "" });
    };

    test("runs for the plugin's profiles alone where the event says the agent's type", () => {
      for (const name of ["SubagentStart", "SubagentStop"]) {
        assert.ok(new RegExp(HOOKS[name][0].matcher).test("radical-pipelines:reviewer"));
        assert.ok(!new RegExp(HOOKS[name][0].matcher).test("general-purpose"));
      }
    });

    for (const [name, fields] of [["SubagentStop", { agent_id: "b1" }], ["StopFailure", { agent_id: "b1", error: "rate_limit" }], ["PostToolUse", { agent_id: "other", tool_name: "TaskStop", tool_input: { task_id: "b1" } }]])
      test(`${name} tells a waiting secretary that it ended, unless the member began another`, async () => {
        agent("b1", firstMessage("b"));
        const { stdout } = secretaryWaits(), { ended } = start(eventOf(stdout));
        await until(() => held(stdout));
        await run(name, fields);
        assert.match(JSON.parse((await ended).stdout).hookSpecificOutput.updatedToolOutput.stdout, ENDED);
        await run(name, fields);
        assert.ok(existsSync(join(folder, "ended/b")));
        await run("SubagentStart", { agent_id: "b1" });
        assert.ok(!existsSync(join(folder, "ended/b")));
      });

    test("records nothing of any other agent, of the main session, or of a session it cannot read", async () => {
      agent("c1", [{ type: "text", text: "Read the file." }]);
      agent("c2", `Read your assignment: ${join(base, "none/rp/reviewer.md")}.`);
      for (const agent_id of ["c1", "c2", "c3", undefined]) {
        await run("StopFailure", { agent_id });
      }
      assert.ok(!existsSync(join(folder, "ended")));
    });
  });
});
