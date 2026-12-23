import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  DESIGN, INTENT, NOTES, P, REVIEW, SPEC, TO_DESIGN, TO_OWNER, TO_SPEC,
  abs, approve, certify, check, commitAll, configure, frontier, land, later, member, pipeline, read, remove, revise, rp, run, thread, useRepo, withFrontmatter, write, writeFile,
} from "./fixture.mjs";

const replied = (parties, n = 1) => thread({ n, ...parties, messages: [[parties.opener, "aaaaaaa"], [parties.recipient, "bbbbbbb"]] });

describe("frontier", () => {
  useRepo();

  describe("1. malformed", () => {
    it("names every malformed file and precedes every other rule", () => {
      pipeline(0);
      thread(TO_OWNER);
      write(DESIGN, "---\n{\n---\n");
      write("threads/2-x.md", "status: open\n");
      const report = check();
      assert.deepEqual(report.frontier.map((entry) => `${entry.action} ${entry.target}`), [`malformed ${DESIGN}`, "malformed threads/2-x.md"]);
      assert.ok(report.frontier.every((entry) => entry.reason));
      assert.equal(report.phases, undefined);
    });

    it("prints malformed <path>: <reason> as the frontier line", () => {
      pipeline(0);
      write(INTENT, withFrontmatter({ issue: 7, pins: "x" }, "\n# Intent\n"));
      assert.equal(rp("check", abs(P(""))).trim(), `frontier malformed ${INTENT}: unexpected frontmatter key: pins`);
    });

    // [what, how the file is broken, its path, the reason]
    const files = [
      ["unclosed frontmatter", () => write(INTENT, "---\nissue: 7\n"), INTENT, "frontmatter has no closing --- line"],
      ["frontmatter on the spec", () => write(SPEC, "---\n---\n# Spec\n"), SPEC, "carries no frontmatter"],
      ["frontmatter on a design doc", () => write(DESIGN, withFrontmatter({ status: "done" })), DESIGN, "carries no frontmatter"],
      ["an unknown key on notes.md", () => write(NOTES, withFrontmatter({ status: "done", inputs: "x" })), NOTES, "unexpected frontmatter key: inputs"],
      ["a later input whose target is a body line only", () => write("0-intent/constraint-1.md", `# Constraint 1\n\ntarget: ${SPEC}\n`), "0-intent/constraint-1.md", "frontmatter has no target"],
      ["a later input targeting a non-artifact", () => write("0-intent/proposal-1.md", later(INTENT)), "0-intent/proposal-1.md", `target must name spec, design-doc, implementation: ${INTENT}`],
      ["a thread whose values are body lines only", () => write("threads/1-x.md", "status: open\n"), "threads/1-x.md", "frontmatter has no status"],
    ];
    for (const [name, mutate, path, reason] of files)
      it(`holds for ${name}`, () => {
        pipeline(1);
        mutate();
        assert.deepEqual(check().frontier, [{ action: "malformed", target: path, reason }]);
      });

    // A file's frontmatter outside the YAML subset: [what, the frontmatter, the reason naming the key or the construct].
    const subset = [
      ["a nested map", "issue: 7\nstarts-from:\n  branch: main", "frontmatter starts-from: a nested map or a multi-line value"],
      ["a multi-line value", "issue: 7\nstarts-from: a\n  b", "frontmatter starts-from: a nested map or a multi-line value"],
      ["a list", "issue:\n- 7\n- 8", "frontmatter issue: a list"],
      ["a key given twice", "issue: 7\nissue: 8", "frontmatter issue: given twice"],
      ["a comment line", "# origins\nissue: 7", "frontmatter line 2: a comment"],
      ["a line that is no key and value", "issue 7", "frontmatter line 2 is not <key>: <value>"],
      ["an unquoted value that opens with #", "issue: #368", "frontmatter issue: a comment"],
      ["a value followed by a comment", "issue: 368 # the export issue", "frontmatter issue: a comment"],
      ["a flow sequence", "issue: [368]", "frontmatter issue: a flow collection"],
      ["a flow map", "issue: {id: 368}", "frontmatter issue: a flow collection"],
      ["an anchor", "issue: &a 368", "frontmatter issue: an anchor"],
      ["an alias", "issue: *a", "frontmatter issue: an alias"],
      ["a tag", "issue: !!str 368", "frontmatter issue: a tag"],
      ["a block scalar", "issue: |", "frontmatter issue: a block scalar"],
      ["a double-quoted escape", 'issue: "a\\tb"', "frontmatter issue: a quoted value with an escape"],
      ["a single-quoted escape", "issue: 'it''s'", "frontmatter issue: a quoted value with an escape"],
      ["text after a quoted value", "issue: '368' # a comment", "frontmatter issue: text after the closing quote"],
      ["an unclosed quote", 'issue: "368', "frontmatter issue: an unclosed quote"],
      ["a value holding a mapping", "issue: see: 368", "frontmatter issue: a plain value YAML rejects"],
      ["a value opening with a reserved indicator", "issue: @368", "frontmatter issue: a plain value YAML rejects"],
      ["a value that is a sequence entry", "issue: - 368", "frontmatter issue: a plain value YAML rejects"],
    ];
    for (const [what, frontmatter, reason] of subset)
      it(`holds for ${what} in a frontmatter, naming it`, () => {
        pipeline(1);
        write(INTENT, `---\n${frontmatter}\n---\n\n# Intent\n`);
        assert.deepEqual(check().frontier, [{ action: "malformed", target: INTENT, reason }]);
      });

    it("reads a quoted value without its quotes and every plain value as the text written", () => {
      pipeline(1);
      write("0-intent/constraint-1.md", withFrontmatter({ target: `"spec"`, origin: "'#368'" }));
      write("0-intent/proposal-1.md", withFrontmatter({ target: ` design-doc#design-doc-decision-1 \t`, origin: "https://example.com/issues/368#comment-2" }));
      write(INTENT, withFrontmatter({ issue: "0368", "starts-from": "true", "re-attempts": "" }, "\n# Intent\n"));
      assert.deepEqual(frontier(), [`respond spec`]);
      assert.deepEqual(check().phases[0].stale, [INTENT, "0-intent/constraint-1.md"]);
    });
  });

  describe("a configuration that cannot be read stops the command", () => {
    const CONFIG = { "target-phase": 4, "base-branch": "main", "worktree-folder-root": ".worktrees" };
    // A config.json holding CONFIG with `changes` over it, a key given as undefined removed.
    const writeConfig = (changes) => write("config.json", JSON.stringify({ ...CONFIG, ...changes }));
    const configurations = [
      ["a run-config.md in its place", () => { remove("config.json"); write("run-config.md", '---\n{"format": 7, "target-phase": 4, "base-branch": "main"}\n---\n'); },
        /cannot read \.pipelines\/demo\/config\.json: missing/],
      ["config.json that is not JSON", () => write("config.json", '---\n{"target-phase": 4}\n---\n'), /\.pipelines\/demo\/config\.json: not valid JSON: /],
      ["config.json that is not an object", () => write("config.json", "[]\n"), /\.pipelines\/demo\/config\.json: must be a JSON object/],
      ["target-phase out of range", () => configure({ targetPhase: 5 }), /config\.json: target-phase: must be an integer from 1 to 4/],
      ["target-phase not an integer", () => configure({ targetPhase: "4" }), /config\.json: target-phase: must be an integer from 1 to 4/],
      ["an empty base", () => configure({ base: " " }), /config\.json: base-branch: must be a revision/],
      ["the worktree folder root missing", () => writeConfig({ "worktree-folder-root": undefined }), /config\.json: worktree-folder-root: missing/],
      ["an unknown key", () => configure({ workflow: "autonomous" }), /config\.json: unexpected key: workflow/],
      ["orchestrator directions given as null", () => configure({ "orchestrator-directions": null }), /config\.json: orchestrator-directions: must be a list of strings/],
      ["orchestrator directions holding other than strings", () => configure({ "orchestrator-directions": ["Keep it local.", 2] }), /config\.json: orchestrator-directions: must be a list of strings/],
      ["lanes", () => configure({ lanes: { reviewer: { a: {} } } }), /config\.json: lanes: .*entry 9 of reference\/conventions\/changelog\.md/],
      ["consolidation briefs", () => configure({ "consolidation-briefs": { "spec-producer": "Prefer less." } }), /config\.json: consolidation-briefs: .*entry 9 of reference\/conventions\/changelog\.md/],
      ["councils given as a list", () => configure({ councils: [member("a")] }), /config\.json: councils: must be a JSON object/],
      ["a council of an unknown profile", () => configure({ councils: { implementor: [member("a")] } }), /config\.json: councils: unexpected key: implementor/],
      ["an implementer's council", () => configure({ councils: { implementer: [member("a")] } }), /config\.json: councils: unexpected key: implementer/],
      ["an empty council", () => configure({ councils: { reviewer: [] } }), /config\.json: councils\.reviewer: must be a non-empty list of members/],
      ["a council given as an object", () => configure({ councils: { reviewer: { a: {} } } }), /config\.json: councils\.reviewer: must be a non-empty list of members/],
      ["a member given as its id", () => configure({ councils: { reviewer: ["a"] } }), /config\.json: councils\.reviewer\[0\]: must be a JSON object/],
      ["a member without an id", () => configure({ councils: { reviewer: [{ brief: "Look closer." }] } }), /config\.json: councils\.reviewer\[0\]\.id: must match/],
      ["a member with a malformed id", () => configure({ councils: { reviewer: [{ id: "A b" }] } }), /config\.json: councils\.reviewer\[0\]\.id: must match/],
      ["a council naming an id twice", () => configure({ councils: { reviewer: [{ id: "a" }, { id: "a" }] } }), /config\.json: councils\.reviewer\[1\]\.id: names a member twice: a/],
      ["a member named secretary", () => configure({ councils: { reviewer: [{ id: "a" }, { id: "secretary" }] } }), /config\.json: councils\.reviewer\[1\]\.id: secretary is the council's secretary/],
      ["a member with a model", () => configure({ councils: { reviewer: [{ id: "a", model: "opus" }] } }), /config\.json: councils\.reviewer\[0\]: unexpected key: model/],
      ["a member with an empty brief", () => configure({ councils: { reviewer: [{ id: "a", brief: " " }] } }), /config\.json: councils\.reviewer\[0\]\.brief: must be a text/],
      ["a member with a brief given as a list of lines", () => configure({ councils: { "spec-producer": [{ id: "a", brief: ["One.", "Two."] }] } }), /config\.json: councils\.spec-producer\[0\]\.brief: must be a text/],
      ["models given as a list", () => configure({ models: [] }), /config\.json: models: must be a JSON object/],
      ["models for an unknown profile", () => configure({ models: { implementor: { model: "opus" } } }),
        /config\.json: models\.implementor: names no profile and no member the run has: spec-producer, design-doc-producer, implementer, reviewer, reviewer-default, secretary\n/],
      ["models for a member another profile's council names", () => configure({ councils: { "spec-producer": [member("a")], reviewer: [member("b")] }, models: { "design-doc-producer-a": { model: "opus" } } }),
        /config\.json: models\.design-doc-producer-a: names no profile and no member the run has: spec-producer, design-doc-producer, implementer, reviewer, spec-producer-a, reviewer-b, secretary\n/],
      ["models for a member no council names", () => configure({ councils: { reviewer: [member("a")] }, models: { "reviewer-gone": { model: "opus" } } }), /config\.json: models\.reviewer-gone: names no profile and no member the run has/],
      ["models for reviewer-default once a reviewer's council is named", () => configure({ councils: { reviewer: [member("a")] }, models: { "reviewer-default": { model: "opus" } } }),
        /config\.json: models\.reviewer-default: names no profile and no member the run has: spec-producer, design-doc-producer, implementer, reviewer, reviewer-a, secretary\n/],
      ["models for a key outside the role grammar", () => configure({ models: { "Spec producer": { model: "opus" } } }), /config\.json: models\."Spec producer": names no profile and no member the run has/],
      ["a role's models given as a name", () => configure({ models: { implementer: "opus" } }), /config\.json: models\.implementer: must be a JSON object/],
      ["a role's models with an unknown key", () => configure({ models: { implementer: { subagent: "sonnet" } } }), /config\.json: models\.implementer: unexpected key: subagent/],
      ["a model that is no name", () => configure({ models: { reviewer: { model: " " } } }), /config\.json: models\.reviewer\.model: must be a model name/],
      ["a member's subagent model that is no name", () => configure({ councils: { reviewer: [member("a")] }, models: { "reviewer-a": { "subagent-model": 5 } } }),
        /config\.json: models\.reviewer-a\.subagent-model: must be a model name/],
      ["a secretary's subagent model", () => configure({ models: { secretary: { "subagent-model": "luna" } } }), /config\.json: models\.secretary: unexpected key: subagent-model/],
      ["models for the secretary of a council of one", () => configure({ councils: { reviewer: [member("a")] }, models: { "reviewer-secretary": { model: "opus" } } }), /config\.json: models\.reviewer-secretary: names no profile and no member the run has/],
      ["a guardrail's once that is neither true nor false", () => configure({ guardrails: { tests: { text: "Run them.", profiles: ["reviewer"], once: "yes" } } }), /config\.json: guardrails\.tests\.once: must be true or false/],
      ["a resource marked once", () => configure({ resources: { site: { text: "The site.", profiles: ["reviewer"], once: true } } }), /config\.json: resources\.site: unexpected key: once/],
      ["the intent missing", () => remove(INTENT), /cannot read \.pipelines\/demo\/0-intent\/intent.md: missing/],
    ];
    for (const [name, mutate, message] of configurations)
      it(`on ${name}`, () => {
        pipeline(1);
        mutate();
        const out = run("check", abs(P("")));
        assert.equal(out.status, 1);
        assert.match(out.stderr, message);
        assert.doesNotMatch(out.stderr, /format/);
      });

    // [what, the councils and models]
    const accepted = [
      ["councils of a member without a brief", { councils: { "spec-producer": [{ id: "a" }], "design-doc-producer": [{ id: "a" }], reviewer: [{ id: "a" }] } }],
      ["a reviewer's member named default", { councils: { reviewer: [member("default")] } }],
      ["a member with a brief of several lines", { councils: { "spec-producer": [{ id: "a", brief: "One.\n\nTwo." }] } }],
      ["models for every profile and every member, each with either key or none", {
        councils: { "spec-producer": [member("a")], "design-doc-producer": [member("x")], reviewer: [member("b")] },
        models: { "spec-producer": { model: "opus", "subagent-model": "sonnet" }, "design-doc-producer": { model: "opus" }, implementer: { "subagent-model": "sonnet" }, reviewer: {},
          "spec-producer-a": { model: "openai/gpt-6-astra#high" }, "design-doc-producer-x": {}, "reviewer-b": { model: "astra", "subagent-model": "luna" } },
      }],
      ["councils of several members, with models for each member and secretary, and guardrails that run once or not", {
        councils: { "spec-producer": [member("a"), member("b")], reviewer: [member("b"), member("a"), member("c")] },
        models: { secretary: { model: "opus" }, "spec-producer-secretary": { model: "astra" }, "reviewer-secretary": {}, "spec-producer-b": { model: "luna", "subagent-model": "luna" } },
        guardrails: { tests: { text: "Run them.", profiles: ["reviewer", "implementer"], once: true }, prose: { text: "Write plainly.", profiles: ["reviewer"], once: false } },
      }],
      ["models for reviewer-default while no reviewer's council is named", { models: { "reviewer-default": { model: "opus" } } }],
      ["models for reviewer-default when its member is named default", { councils: { reviewer: [member("default")] }, models: { "reviewer-default": { model: "opus" } } }],
    ];
    for (const [what, config] of accepted)
      it(`accepts ${what}`, () => {
        pipeline(0, config);
        assert.deepEqual(frontier(), ["produce spec"]);
        pipeline(3, config);
        assert.deepEqual(frontier(), ["review"]);
      });

    it("accepts the same member id under different profiles", () => {
      pipeline(3, { councils: { "spec-producer": [member("a")], reviewer: [member("a")] } });
      assert.deepEqual(frontier(), ["review"]);
    });
  });

  describe("2. escalate", () => {
    it("holds for every escalated thread, before a missing artifact", () => {
      pipeline(0);
      thread(TO_OWNER);
      thread({ n: 2, ...TO_OWNER, opener: "reviewer" });
      assert.deepEqual(frontier(), ["escalate threads/1-spec-producer-owner-intent.md", "escalate threads/2-reviewer-owner-intent.md"]);
    });

    it("does not hold once the thread is closed answered: its opener's artifact is stale on it until it is pinned", () => {
      pipeline(3, { targetPhase: 3 });
      const answered = thread({ ...TO_OWNER, status: "answered", messages: [["spec-producer", "aaaaaaa"], ["owner", "bbbbbbb"]] });
      assert.deepEqual(check().frontier, [{ action: "respond", target: "spec", threads: [], changed: [answered] }]);
      land(SPEC);
      commitAll("certify");
      assert.deepEqual(frontier(), ["complete"]);
    });
  });

  describe("3. the lowest phase whose role has work", () => {
    for (const [upTo, artifact] of [[0, "spec"], [1, "design-doc"], [2, "implementation"]])
      it(`produces ${artifact} when it is the lowest missing artifact`, () => {
        pipeline(upTo);
        assert.deepEqual(frontier(), [`produce ${artifact}`]);
      });

    it("produces the implementation while notes.md's frontmatter status is not done, whatever its body says", () => {
      pipeline(3);
      write(NOTES, read(NOTES).replace("status: done\n", "status: in-progress\n"));
      assert.deepEqual(frontier(), [`produce implementation`]);
      write(NOTES, "status: done\n\n# Notes\n");
      assert.deepEqual(frontier(), [`produce implementation`]);
      assert.equal(check().phases[2].state, "missing");
      write(NOTES, withFrontmatter({ status: "done" }, "status: in-progress\n"));
      assert.equal(check().phases[2].state, "fresh");
    });

    it("responds on the lowest stale artifact, with its changed inputs", () => {
      pipeline(3);
      write(SPEC, read(SPEC).replace("Requirement.", "Requirement changed."));
      assert.deepEqual(check().frontier, [{ action: "respond", target: "design-doc", threads: [], changed: [SPEC] }]);
    });

    it("responds on an artifact with threads awaiting its owner as their recipient, listing them", () => {
      pipeline(3);
      thread(TO_SPEC);
      thread({ n: 2, opener: "implementer", recipient: "spec-producer", about: "spec" });
      assert.deepEqual(check().frontier, [{ action: "respond", target: "spec", threads: ["threads/1-design-doc-producer-spec-producer-spec.md", "threads/2-implementer-spec-producer-spec.md"] }]);
    });

    it("wakes the opener's role when the recipient wrote last", () => {
      pipeline(3);
      replied(TO_SPEC);
      assert.deepEqual(check().frontier, [{ action: "respond", target: "design-doc", threads: ["threads/1-design-doc-producer-spec-producer-spec.md"] }]);
    });

    it("produces the opener's missing artifact with the threads awaiting it", () => {
      pipeline(2);
      replied(TO_DESIGN);
      assert.deepEqual(check().frontier, [{ action: "produce", target: "implementation", threads: ["threads/1-implementer-design-doc-producer-design-doc.md"] }]);
    });

    it("a role waiting on a thread it opened is not woken for its missing artifact", () => {
      pipeline(1);
      thread(TO_SPEC);
      assert.deepEqual(frontier(), [`respond spec`]);
    });

    it("a missing lower artifact precedes a thread awaiting a higher phase's role", () => {
      pipeline(1);
      thread(REVIEW);
      assert.deepEqual(frontier(), [`produce design-doc`]);
    });

    it("a missing or stale artifact beyond the target is no work", () => {
      pipeline(1, { targetPhase: 1 });
      write(DESIGN, "# Unstamped design\n");
      assert.deepEqual(frontier(), ["complete"]);
    });

    for (const [targetPhase, upTo, parties, expected] of [
      [1, 1, TO_DESIGN, `respond design-doc`],
      [2, 2, REVIEW, `respond implementation`],
      [3, 3, { ...REVIEW, replied: true }, "review"],
    ])
      it(`a thread awaiting a role beyond target phase ${targetPhase} is still its work: ${expected}`, () => {
        pipeline(upTo, { targetPhase });
        const { replied: wasReplied, ...fields } = parties;
        if (wasReplied) replied(fields); else thread(fields);
        assert.deepEqual(frontier(), [expected]);
      });

    it("closed threads await nobody", () => {
      pipeline(3, { targetPhase: 3 });
      thread({ status: "withdrawn", ...TO_SPEC });
      replied({ status: "resolved", ...TO_DESIGN }, 2);
      assert.deepEqual(frontier(), ["complete"]);
    });

    it("a message by owner leaves the thread awaiting its recipient", () => {
      pipeline(3);
      thread({ ...TO_SPEC, messages: [["design-doc-producer", "aaaaaaa"], ["spec-producer", "bbbbbbb"], ["owner", "ccccccc"]] });
      assert.deepEqual(frontier(), [`respond spec`]);
    });
  });

  describe("phase 4: review", () => {
    for (const [what, config] of [["without a council", {}], ["with a council", { councils: { reviewer: [member("security")] } }]])
      it(`wakes the reviewer ${what} until it approves the current net change`, () => {
        pipeline(3, config);
        assert.deepEqual(frontier(), ["review"]);
        approve();
        assert.deepEqual(frontier(), ["complete"]);
      });

    it("wakes an approved review with a thread awaiting the reviewer", () => {
      pipeline(3);
      approve(2);
      replied(REVIEW, 1);
      assert.deepEqual(check().frontier, [{ action: "review", threads: ["threads/1-reviewer-implementer-implementation.md"] }]);
    });

    it("an approval goes stale when the implementer commits code", () => {
      pipeline(3);
      approve();
      commitAll("approval");
      assert.deepEqual(frontier(), ["complete"]);
      writeFile("src/app.js", "export const a = 3;\n");
      commitAll("change");
      assert.deepEqual(frontier(), ["review"]);
      assert.deepEqual(check().review, { approved: false, "code-changed": true });
    });

    it("an approval goes stale when a required input changes or a later input lands", () => {
      pipeline(3);
      approve();
      assert.deepEqual(frontier(), ["complete"]);
      write("0-intent/proposal-1.md", later(NOTES));
      assert.deepEqual(frontier(), [`respond implementation`]);
      revise(NOTES);
      assert.deepEqual(check().frontier, [{ action: "review", threads: [], changed: ["0-intent/proposal-1.md"] }]);
      assert.deepEqual(check().review, { approved: false, stale: ["0-intent/proposal-1.md"] });
      approve(2);
      assert.deepEqual(frontier(), ["complete"]);
    });

    it("an approval whose pins match but whose code changed is not approved", () => {
      pipeline(3);
      approve();
      writeFile("src/app.js", "export const a = 9;\n");
      commitAll("change");
      assert.deepEqual(check().review, { approved: false, "code-changed": true });
    });

    describe("a review whose approval is stale reviews again", () => {
      const code = () => { writeFile("src/app.js", "export const a = 3;\n"); commitAll("change"); };
      const input = () => { write("0-intent/proposal-1.md", later(SPEC)); revise(SPEC); revise(DESIGN); revise(NOTES); };
      const uncertified = () => remove("certification/threads/1-reviewer-implementer-implementation.md.json");
      // The review thread, open, with the implementer's answer or awaiting it.
      const reopen = (answered) => thread({ n: 1, ...REVIEW, messages: [["reviewer", "abc1234"], ...(answered ? [["implementer", "abc1234"]] : [])] });

      for (const [what, stale] of [["the code changed", code], ["an input changed", input], ["it has no certification", uncertified]])
        it(`when ${what}, and while its review thread is open only once it awaits the reviewer`, () => {
          pipeline(3);
          approve();
          assert.deepEqual(frontier(), ["complete"]);
          stale();
          assert.deepEqual(frontier(), ["review"]);
          reopen(false);
          assert.deepEqual(frontier(), ["respond implementation"]);
          reopen(true);
          assert.deepEqual(frontier(), ["review"]);
          assert.equal(check().review.approved, false);
          approve();
          assert.deepEqual(frontier(), ["complete"]);
        });
    });

    it("wakes the reviewer on a withdrawn review thread, and on an approval whose approved commit the clone lacks", () => {
      pipeline(3);
      thread({ status: "withdrawn", ...REVIEW });
      assert.deepEqual(frontier(), ["review"]);
      const path = approve(2);
      write(`certification/${path}.json`, JSON.stringify({ ...JSON.parse(read(`certification/${path}.json`)), "approved-commit": "1".repeat(40) }));
      assert.deepEqual(frontier(), ["review"]);
    });

    it("only the highest-numbered review thread counts", () => {
      pipeline(3);
      approve(1);
      thread({ n: 2, status: "withdrawn", ...REVIEW });
      assert.deepEqual(frontier(), ["review"]);
      approve(3);
      assert.deepEqual(frontier(), ["complete"]);
    });

    it("an approval a reviewer-<id> left, which is history, does not count", () => {
      pipeline(3);
      const path = thread({ status: "approved", ...REVIEW, opener: "reviewer-security" });
      commitAll("history");
      certify(path);
      assert.deepEqual(frontier(), ["review"]);
      approve(2);
      assert.deepEqual(frontier(), ["complete"]);
    });

    it("does not apply below target phase 4", () => {
      pipeline(3, { targetPhase: 3 });
      assert.deepEqual(frontier(), ["complete"]);
      assert.equal(check().review, undefined);
    });
  });

  describe("complete", () => {
    for (const [targetPhase, upTo] of [[1, 1], [2, 2], [3, 3]])
      it(`holds at target phase ${targetPhase} once every artifact through it is fresh`, () => {
        pipeline(upTo, { targetPhase });
        assert.deepEqual(frontier(), ["complete"]);
        assert.deepEqual(check().phases.map((phase) => phase.path), [SPEC, DESIGN, NOTES].slice(0, targetPhase));
      });
  });

  it("prints the frontier, then one line per artifact, review, and thread", () => {
    pipeline(3);
    write(DESIGN, read(DESIGN).replace("Decision.", "Decision changed."));
    thread(REVIEW);
    const id = check()["net-change"];
    assert.equal(rp("check", abs(P(""))), [
      `frontier respond implementation`,
      `artifact spec fresh`,
      `artifact design-doc fresh`,
      `artifact implementation stale ${DESIGN}`,
      `net-change ${id}`,
      "review unapproved",
      "thread threads/1-reviewer-implementer-implementation.md open awaits implementer",
      "",
    ].join("\n"));
  });
});
