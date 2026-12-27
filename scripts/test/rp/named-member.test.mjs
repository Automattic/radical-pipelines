// A producer council with one named member takes the place of v4's one declared production lane, which wrote a candidate
// that a second session consolidated. The two run differently, so no byte comparison covers them: this drives both to the
// same artifacts and compares what each role was given and what each artifact rests on.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { DESIGN, PIPELINE, RP, SPEC, TO_OWNER, commitAll, configure, later, pipeline, root, thread, useRepo, wakeOf, write } from "./fixture.mjs";
import { gitIn, put } from "./seats.mjs";

const V4 = fileURLToPath(new URL("v4/scripts/rp.mjs", import.meta.url));
const BRIEFS = { "spec-producer": "Look at what it omits.", "design-doc-producer": "Look for the direct way." };
const MODELS = Object.fromEntries(Object.keys(BRIEFS).flatMap((profile) => [[profile, { model: "merger", "subagent-model": "helper" }], [`${profile}-solo`, { model: "large", "subagent-model": "small" }]]));
const CANDIDATE = { [SPEC]: "1-spec/lanes/solo/spec.md", [DESIGN]: "2-design-doc/lanes/solo/design-doc.md" };

// A repository's pipeline, driven by one version's `rp`.
function driver(at, script) {
  const folder = join(at, PIPELINE);
  const rp = (command, ...args) => { const out = spawnSync(process.execPath, [script, command, folder, ...args], { cwd: tmpdir(), encoding: "utf8" }); assert.equal(out.status, 0, out.stderr); return out.stdout; };
  // The one role the next step wakes, `name`: its plan's fields, and its assignment's text.
  const next = (name) => { const wake = wakeOf(rp("next", "--apply").trimEnd().split("\n"), name); assert.ok(wake.assignment, `the plan wakes no ${name}`); return { ...wake, text: readFileSync(wake.assignment, "utf8") }; };
  const commit = (worktree, rel, contents) => { put(join(worktree, PIPELINE, rel), contents); gitIn(worktree, "add", "-A"); gitIn(worktree, "commit", "--quiet", "--allow-empty", "-m", rel); };
  return {
    at, next, commit,
    turn(name, rel, contents) { const wake = next(name); commit(wake.worktree, rel, contents); rp("land", "--role", name); return wake; },
    pins: (rel) => JSON.parse(readFileSync(join(folder, "certification", `${rel}.json`), "utf8")).inputs,
    // Each artifact's state and changed inputs, and what the pipeline does next.
    state() { const { frontier, phases } = JSON.parse(rp("check", "--json")); return { frontier: frontier.map(({ action, target }) => [action, target]), phases: phases.map(({ artifact, state, stale }) => [artifact, state, stale]) }; },
    // The files of the pipeline an assignment names, but for the candidates and what it writes.
    inputs: (text, wrote) => [...new Set([...text.matchAll(new RegExp(`${folder}/((?:0-intent|1-spec|2-design-doc|threads)/[^\\s\`]*\\.md)`, "g"))].map(([, rel]) => rel))].filter((rel) => !rel.includes("/lanes/") && rel !== wrote).sort(),
  };
}

describe("a producer council of one named member, beside v4's one declared production lane", () => {
  useRepo("origin");

  it("gets the lane's brief and models and every input the consolidator got, and for the same artifact pins the same inputs, stale after the same change", () => {
    pipeline(0, { models: MODELS });
    write("0-intent/constraint-1.md", later("spec", "A constraint.\n"));
    write("0-intent/proposal-1.md", later("design-doc", "A proposal.\n"));
    thread({ ...TO_OWNER, status: "answered", messages: [["spec-producer", "abc1234"], ["owner", "abc1234"]] });
    thread({ n: 2, ...TO_OWNER, opener: "design-doc-producer", status: "answered", messages: [["design-doc-producer", "abc1234"], ["owner", "abc1234"]] });
    commitAll("inputs");
    const lane = join(root, "../lane");
    cpSync(root, lane, { recursive: true });
    const real = (path) => gitIn(path, "rev-parse", "--show-toplevel").trim();
    configure({ models: MODELS, councils: Object.fromEntries(Object.entries(BRIEFS).map(([profile, brief]) => [profile, [{ id: "solo", brief }]])) });
    commitAll("this version's configuration");
    const v5 = driver(real(root), RP), v4 = driver(real(lane), V4);
    const config = JSON.parse(readFileSync(join(lane, PIPELINE, "config.json"), "utf8"));
    v4.commit(v4.at, "config.json", JSON.stringify({ ...config, lanes: Object.fromEntries(Object.entries(BRIEFS).map(([profile, brief]) => [profile, { solo: { brief } }])) }));

    for (const [profile, artifact] of [["spec-producer", SPEC], ["design-doc-producer", DESIGN]]) {
      const body = `# ${artifact}\n\nThe one way.\n`;
      const candidate = v4.turn(`${profile}-solo`, CANDIDATE[artifact], body), consolidator = v4.turn(profile, artifact, body), member = v5.turn(profile, artifact, body);
      assert.equal(member.model, candidate.model);
      for (const { text } of [candidate, member]) assert.ok(text.includes(BRIEFS[profile]) && text.includes("small") && !text.includes("helper"));
      assert.deepEqual(v5.inputs(member.text, artifact), v4.inputs(consolidator.text, artifact));
      assert.ok(v5.inputs(member.text, artifact).length > 2);
      assert.deepEqual(v5.pins(artifact), v4.pins(artifact));
      assert.deepEqual(v5.state(), v4.state());
    }

    for (const each of [v4, v5]) each.commit(each.at, "0-intent/constraint-2.md", later("spec", "Another.\n"));
    assert.deepEqual(v5.state(), v4.state());
    assert.deepEqual(v5.state().frontier, [["respond", "spec"]]);
    for (const each of [v4, v5]) each.turn("spec-producer", SPEC, "# Spec\n\nThe one way, constrained.\n");
    assert.deepEqual(v5.pins(SPEC), v4.pins(SPEC));
    assert.deepEqual(v5.state(), v4.state());
    assert.deepEqual(v5.state().frontier, [["respond", "design-doc"]]);
  });
});
