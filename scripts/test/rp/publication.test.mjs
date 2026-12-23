import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

import {
  DESIGN, P, PIPELINE, SPEC, abs, apply, certification, check, commitAll, configure, frontier, git, landRole, pipeline, plan, read, remove, root, run, thread, turnRecord, useRepo, wakeOf, write, writeFile,
} from "./fixture.mjs";
import { answer, commandOf, converse, councilFolder, draftIn, gitIn, hold, member, postDraft, say, woken } from "./seats.mjs";

const TWO = [member("a"), member("b")], COUNCILS = { "spec-producer": TWO, "design-doc-producer": TWO, reviewer: TWO };
const COMMIT = { "commit.md": "The council's result\n" }, SPEC_FILE = `files/${SPEC}`;
const SPEC_DRAFT = { ...COMMIT, [SPEC_FILE]: "# Spec\n", "files/1-spec/spec/log.txt": "log\n" };
const FINDING = { "messages/1.md": "open spec\nUnclear.\n" };
const head = (at = root) => gitIn(at, "rev-parse", "HEAD").trim();
const refs = () => [git(root, "for-each-ref"), git(root, "worktree", "list", "--porcelain"), git(root, "status", "--porcelain")];
const record = () => JSON.parse(readFileSync(turnRecord(), "utf8"));
const onTip = (path) => git(root, "show", `demo:${P(path)}`);
const filesOf = (folder) => git(root, "ls-tree", "-r", "--name-only", "demo", "--", P(folder)).trim().split("\n").filter(Boolean).map((path) => path.slice(P("").length));
// The plan that wakes the secretary of `role` for the round's first draft.
function toMerge(role) {
  const lines = apply();
  for (const id of ["a", "b"]) { answer(lines, `${role}-${id}`, `Position of ${id}.\n`); landRole(`${role}-${id}`); }
  return apply();
}
const design = () => pipeline(1, { councils: COUNCILS });
const review = () => { writeFile("src/new.js", "export const n = 1;\n"); commitAll("the change"); pipeline(3, { councils: COUNCILS }); };

describe("what a council publishes", () => {
  useRepo("origin");

  it("is the draft its members confirmed, whatever the secretary's working draft became", () => {
    pipeline(0, { councils: COUNCILS });
    converse(SPEC_DRAFT);
    draftIn(councilFolder("spec-producer"), { ...COMMIT, [SPEC_FILE]: "# Another spec\n", ...FINDING });
    landRole("spec-producer");
    assert.equal(onTip(SPEC), "# Spec\n");
    assert.deepEqual(filesOf("threads"), []);
  });

  it("is the artifact with the whole of its evidence: a file the draft drops is removed, and each keeps its bytes and mode", () => {
    pipeline(1);
    write("1-spec/spec/old.txt", "old\n");
    write("1-spec/spec/kept.txt", "kept\n");
    thread({ opener: "design-doc-producer", recipient: "spec-producer", about: "spec" });
    configure({ councils: COUNCILS });
    commitAll("evidence and a finding");
    // A file of evidence that can be executed, which the secretary's draft holds as a link.
    const script = join(root, "../kept.txt");
    writeFileSync(script, "kept\n");
    chmodSync(script, 0o755);
    const lines = toMerge("spec-producer"), { folder, role, step } = commandOf(lines, "spec-producer-secretary");
    draftIn(folder, { ...COMMIT, [SPEC_FILE]: "# Spec\n", "files/1-spec/spec/bytes": Buffer.from([0, 255, 13, 10]), "messages/1.md": "reply 1-design-doc-producer-spec-producer-spec\nDone.\n" });
    symlinkSync(script, join(folder, "draft/files/1-spec/spec/kept.txt"));
    assert.equal(say("The draft.\n", "council", "post", folder, "--role", role, "--step", String(step), "--body", "-").status, 0);
    landRole(role);
    converse({});
    landRole("spec-producer");
    assert.deepEqual(filesOf("1-spec"), ["1-spec/spec.md", "1-spec/spec/bytes", "1-spec/spec/kept.txt"]);
    assert.deepEqual([...readFileSync(abs(P("1-spec/spec/bytes")))], [0, 255, 13, 10]);
    assert.match(git(root, "ls-tree", "demo", "--", P("1-spec/spec/kept.txt")), /^100755/);
  });

  it("names in each message the commit that carries its files, or the round's when they change nothing", () => {
    design();
    hold("design-doc-producer", { ...COMMIT, [`files/${DESIGN}`]: "# Design doc\n", "messages/1.md": "open spec\n\nSee <this-commit>, and <this-commit> again.\n" });
    const path = "threads/1-design-doc-producer-spec-producer-spec.md", files = git(root, "log", "-1", "--format=%H", "--", P(DESIGN)).trim();
    assert.ok(onTip(path).endsWith(`## design-doc-producer — ${files}\n\nSee ${files}, and ${files} again.\n`));
    const round = head();
    hold("spec-producer", { ...COMMIT, [SPEC_FILE]: read(SPEC), "messages/1.md": "reply 1-design-doc-producer-spec-producer-spec\nIt stands.\n" });
    assert.ok(onTip(path).endsWith(`## spec-producer — ${round}\n\nIt stands.\n`));
  });

  it("is each message word for word, a command or a heading it quotes included", () => {
    review();
    const body = "Finding 1. The usage line should read `rp check <pipeline folder> [--ref <commit>]`, run as\n\n```\ngit show <commit>\n```\n\nand each heading is `## <role> — <commit>`.\n";
    hold("reviewer", { ...COMMIT, "messages/1.md": `open implementation\n\n${body}` });
    assert.ok(onTip("threads/1-reviewer-implementer-implementation.md").endsWith(`\n\n${body}`));
  });

  it("goes to threads numbered as the council sees them: a review's own apart from the others", () => {
    review();
    thread({ n: 4, opener: "design-doc-producer", recipient: "spec-producer", about: "spec", status: "resolved" });
    commitAll("another thread");
    hold("reviewer", { ...COMMIT, "messages/1.md": "open implementation\nFinding 1.\n" });
    assert.ok(filesOf("threads").includes("threads/1-reviewer-implementer-implementation.md"));
  });

  // Each draft the secretary's post refuses, by its contents over a commit message, and the reason it is told.
  const REPLY = "1-implementer-design-doc-producer-design-doc";
  const refusals = {
    "an artifact with frontmatter": [{ [`files/${DESIGN}`]: "---\nstatus: done\n---\n# Design doc\n" }, /files\/2-design-doc\/design-doc\.md: carries no frontmatter/],
    "a file that is not the council's": [{ [`files/${DESIGN}`]: "# Design doc\n", [SPEC_FILE]: "# Spec\n" }, /files\/1-spec\/spec\.md: files\/ holds 2-design-doc\/design-doc\.md and files in 2-design-doc\/design-doc\/ alone/],
    "evidence without its artifact": [{ "files/2-design-doc/design-doc/log.txt": "log\n" }, /files\/2-design-doc\/design-doc\.md: missing/],
    "a file outside its parts": [{ [`files/${DESIGN}`]: "# Design doc\n", "message/1.md": "open spec\nUnclear.\n" }, /message\/1\.md: a draft holds commit\.md, files\/, and messages\/ alone/],
    "nothing to publish": [{}, /holds no file and no message/],
    "no commit message": [{ ...FINDING, "commit.md": " \n" }, /commit\.md: missing or empty/],
    "a message that names no command": [{ "messages/1.md": "Unclear.\n" }, /messages\/1\.md: its first line must be open <about>/],
    "a close without a status": [{ "messages/1.md": `close ${REPLY}\nDone.\n` }, /messages\/1\.md: its first line must be close <thread> <status>/],
    "a message in no file of its number": [{ "messages/one.md": "open spec\nUnclear.\n" }, /messages\/one\.md: a message is messages\/<n>\.md/],
    "evidence without its message": [{ ...FINDING, "messages/2/log.txt": "log\n" }, /messages\/2\.md: missing/],
    "a message without a body": [{ "messages/1.md": "open spec\n\n" }, /messages\/1\.md: holds no message after its first line/],
    "evidence a message cannot cite": [{ "messages/1.md": `close ${REPLY} withdrawn\n`, "messages/1/log.txt": "log\n" }, /messages\/1\/ holds files, and the message has no body/],
    "a thread to itself": [{ "messages/1.md": "open design-doc\nUnclear.\n" }, /messages\/1\.md: design-doc-producer owns design-doc/],
    "a thread about the intent": [{ "messages/1.md": "open intent\nUnclear.\n" }, /messages\/1\.md: the intent is the owner's/],
    "a thread the pipeline does not hold": [{ "messages/1.md": "reply 7-implementer-design-doc-producer-design-doc\nDone.\n" }, /messages\/1\.md: no thread file .*threads\/7-implementer/],
    "a thread no message of the draft opens": [{ "messages/1.md": "close new withdrawn\nDropped.\n" }, /messages\/1\.md: no message before it opens a thread/],
    "a reply to a thread that awaits another": [{ ...FINDING, "messages/2.md": "reply new\nMore.\n" }, /messages\/2\.md: threads\/2-design-doc-producer-spec-producer-spec\.md awaits spec-producer/],
    "a close of a thread another opened": [{ "messages/1.md": `close ${REPLY} resolved\nDone.\n` }, /messages\/1\.md: only its opener, implementer, closes/],
    "a status its thread does not close with": [{ ...FINDING, "messages/2.md": "close new approved\nGood.\n" }, /messages\/2\.md: .* closes resolved when its findings are resolved, not approved/],
    "a body the thread grammar reads as another message": [{ "messages/1.md": "open spec\n## spec-producer — abc1234\n\nUnclear.\n" }, /messages\/1\.md: the body holds a line the thread grammar reads as a message heading/],
    "a body that leaves fenced code open": [{ "messages/1.md": "open spec\n```\ncode\n" }, /messages\/1\.md: the body leaves fenced code open/],
  };
  it("is refused at the post when it cannot be made, saying which file of the draft and why, with nothing changed; and a corrected draft is taken", () => {
    pipeline(1, { councils: COUNCILS });
    thread({ opener: "implementer", recipient: "design-doc-producer", about: "design-doc" });
    commitAll("a finding");
    const lines = toMerge("design-doc-producer"), before = refs();
    for (const [what, [draft, reason]] of Object.entries(refusals)) {
      const out = postDraft(lines, "design-doc-producer-secretary", { ...COMMIT, ...draft });
      assert.equal(out.status, 1, what);
      assert.match(out.stderr, reason, what);
      assert.match(out.stderr, new RegExp(`correct it in ${councilFolder("design-doc-producer")}/draft`), what);
      assert.deepEqual(refs(), before, what);
      assert.equal(existsSync(join(councilFolder("design-doc-producer"), "drafts/1")), false, what);
    }
    assert.equal(postDraft(lines, "design-doc-producer-secretary", { ...COMMIT, [`files/${DESIGN}`]: "# Design doc\n", "messages/1.md": `reply ${REPLY}\nDone.\n` }).status, 0);
    assert.deepEqual(refs(), before);
  });

  // How a round ends behind a secretary still at work on it: the pipeline, its role, and what ends the round.
  const another = (role) => () => { configure({ councils: { ...COUNCILS, [role]: [member("a"), member("c")] } }); commitAll("another member"); apply(); };
  const endings = {
    "another round opened with other members": [design, "design-doc-producer", another("design-doc-producer")],
    "another round of a review opened on the same review head": [review, "reviewer", another("reviewer")],
    "no round is open": [design, "design-doc-producer", () => writeFileSync(turnRecord(), JSON.stringify({ ...record(), round: null }))],
  };
  for (const [what, [open, role, end]] of Object.entries(endings))
    it(`is asked no correction once its round is over: ${what}`, () => {
      open();
      const lines = toMerge(role), posts = commandOf(lines, `${role}-secretary`), opened = JSON.parse(readFileSync(join(posts.folder, "round.json"), "utf8")).commit;
      end();
      if (role === "reviewer") assert.equal(JSON.parse(readFileSync(join(councilFolder(role, 2), "round.json"), "utf8")).commit, opened);
      draftIn(posts.folder, { ...COMMIT, ...(role === "reviewer" ? { "messages/1.md": "open implementation\nFinding 1.\n" } : { [`files/${DESIGN}`]: "# Design doc\n" }) });
      const out = say("The draft.\n", "council", "post", posts.folder, "--role", posts.role, "--step", String(posts.step), "--body", "-");
      assert.deepEqual([out.status, out.stderr], [1, "rp: council post: its round is over\nend your turn\n"]);
      assert.equal(existsSync(join(posts.folder, "drafts/1")), false);
    });

  it("is not looked at in a draft posted with open blocks", () => {
    design();
    assert.equal(postDraft(toMerge("design-doc-producer"), "design-doc-producer-secretary", { "messages/1.md": "OPEN-1\n" }, { open: true }).status, 0);
  });

  it("holds no file for a review", () => {
    review();
    const out = postDraft(toMerge("reviewer"), "reviewer-secretary", { ...COMMIT, [SPEC_FILE]: "# Spec\n" });
    assert.match(out.stderr, /files\/1-spec\/spec\.md: a review is published in messages alone/);
  });
});

describe("landing a confirmed draft", () => {
  useRepo("origin");
  const REPLIED = { ...SPEC_DRAFT, "messages/1.md": "reply 1-design-doc-producer-spec-producer-spec\nDone.\n", "messages/1/log.txt": "log\n" };
  const answering = () => { pipeline(1, { councils: COUNCILS }); thread({ opener: "design-doc-producer", recipient: "spec-producer", about: "spec" }); commitAll("a finding"); };

  // What changes on the pipeline branch under the round, and what the landing names.
  const moves = {
    "the artifact": [() => write(SPEC, "# Spec\n\nBy hand.\n"), [SPEC]],
    "its supporting folder": [() => write("1-spec/spec/by-hand.txt", "x\n"), ["1-spec/spec"]],
    "a thread it writes in": [() => write("threads/1-design-doc-producer-spec-producer-spec.md", `${read("threads/1-design-doc-producer-spec-producer-spec.md")}\n## design-doc-producer — abc1234\n\nMore.\n`), ["threads/1-design-doc-producer-spec-producer-spec.md"]],
    "a file where its message's evidence goes": [() => write("threads/1-design-doc-producer-spec-producer-spec/2/log.txt", "By hand.\n"), ["threads/1-design-doc-producer-spec-producer-spec"]],
    "a file beside its message's evidence": [() => write("threads/1-design-doc-producer-spec-producer-spec/1/notes.txt", "By hand.\n"), ["threads/1-design-doc-producer-spec-producer-spec"]],
  };
  for (const [what, [move, names]] of Object.entries(moves))
    it(`publishes nothing when ${what} changed on the pipeline branch since the round opened, and the next plan opens another round`, () => {
      answering();
      converse(REPLIED);
      move();
      commitAll("moved");
      const before = refs();
      assert.equal(landRole("spec-producer"), names.map((path) => `superseded spec-producer ${path}\n`).join(""));
      assert.deepEqual(refs(), before);
      // A file nobody's message attached goes by hand: where it stands, no message can attach its own.
      remove("threads/1-design-doc-producer-spec-producer-spec");
      commitAll("removed");
      const lines = apply();
      assert.equal(commandOf(lines, "spec-producer-a").folder, councilFolder("spec-producer", 2));
      hold("spec-producer", REPLIED);
      assert.equal(onTip(SPEC), "# Spec\n");
    });

  // The posted copy after its members confirmed it: a file changed, one more, its files moved out, and the copy gone.
  const DRAFT = () => join(councilFolder("reviewer"), "drafts/1");
  const spoils = {
    "a message changed": () => writeFileSync(join(DRAFT(), "messages/1.md"), "open implementation\nFinding 1, softer.\n"),
    "a message more, which approves": () => writeFileSync(join(DRAFT(), "messages/2.md"), "close new approved\n"),
    "another commit message": () => writeFileSync(join(DRAFT(), "commit.md"), "Another\n"),
    "its messages moved out": () => renameSync(join(DRAFT(), "messages"), join(root, "../messages")),
    "the copy gone": () => rmSync(DRAFT(), { recursive: true }),
    "the copy emptied": () => { rmSync(DRAFT(), { recursive: true }); mkdirSync(DRAFT()); },
  };
  for (const [what, spoil] of Object.entries(spoils))
    it(`publishes nothing once the posted draft is no longer what its members confirmed: ${what}`, () => {
      review();
      converse({ ...COMMIT, "messages/1.md": "open implementation\nFinding 1.\n" });
      spoil();
      const before = refs(), round = record().round, out = run("land", abs(PIPELINE), "--role", "reviewer");
      assert.deepEqual([out.status, out.stdout], [1, ""]);
      assert.match(out.stderr, /reviewer\/1\/drafts\/1 is gone or no longer what reviewer-secretary posted: remove .*\/reviewer\/1 and run rp next: this costs the round, its positions included/);
      assert.deepEqual([refs(), record().round], [before, round]);
      rmSync(councilFolder("reviewer"), { recursive: true });
      hold("reviewer", { ...COMMIT, "messages/1.md": "open implementation\nFinding 1.\n" });
      assert.deepEqual(frontier(), ["respond implementation"]);
    });

  it("wakes nobody to answer a draft that is no longer as posted, and holds the round again without its folder", () => {
    pipeline(0, { councils: COUNCILS });
    const lines = toMerge("spec-producer"), folder = councilFolder("spec-producer");
    assert.equal(postDraft(lines, "spec-producer-secretary", SPEC_DRAFT).status, 0);
    landRole("spec-producer-secretary");
    writeFileSync(join(folder, "drafts/1", SPEC_FILE), "# Another spec\n");
    const before = [refs(), record().round, readFileSync(join(folder, "round.json"), "utf8")], out = run("next", abs(PIPELINE), "--apply");
    assert.equal(out.status, 1);
    assert.match(out.stderr, /drafts\/1 is gone or no longer what spec-producer-secretary posted: remove .*\/spec-producer\/1 and run rp next/);
    assert.deepEqual([refs(), record().round, readFileSync(join(folder, "round.json"), "utf8")], before);
    rmSync(folder, { recursive: true });
    assert.deepEqual(woken(apply()), ["spec-producer-a", "spec-producer-b"]);
    assert.equal(hold("spec-producer", SPEC_DRAFT), "hook phase-completed 1\n");
  });

  it("publishes no response that changes nothing in place of a draft that is gone, and holds the round again without its folder", () => {
    pipeline(1, { councils: COUNCILS });
    write("0-intent/constraint-1.md", "---\ntarget: spec\n---\nNew.\n");
    commitAll("a constraint");
    converse(SPEC_DRAFT);
    rmSync(join(councilFolder("spec-producer"), "drafts/1"), { recursive: true });
    assert.match(run("land", abs(PIPELINE), "--role", "spec-producer").stderr, /drafts\/1 is gone or no longer what spec-producer-secretary posted/);
    assert.deepEqual(frontier(), ["respond spec"]);
    rmSync(councilFolder("spec-producer"), { recursive: true });
    hold("spec-producer", SPEC_DRAFT);
    assert.deepEqual([onTip(SPEC), frontier()], ["# Spec\n", ["produce design-doc"]]);
  });

  it("lands over any other commit made since, each input certified as the round read it", () => {
    answering();
    converse(REPLIED);
    writeFile("src/other.js", "export const o = 1;\n");
    write("0-intent/constraint-1.md", "---\ntarget: spec\n---\nNew.\n");
    write("threads/7-another/1/log.txt", "Of another thread.\n");
    commitAll("something else");
    landRole("spec-producer");
    assert.equal(onTip(SPEC), "# Spec\n");
    assert.equal(certification(SPEC).inputs.some((pin) => pin.includes("constraint-1")), false);
    assert.deepEqual(frontier(), ["respond spec"]);
  });

  it("publishes nothing for a review whose own thread changed on the pipeline branch, though its seats read a view of it", () => {
    review();
    converse({ ...COMMIT, "messages/1.md": "open implementation\nFinding 1.\n" });
    thread({ opener: "reviewer", recipient: "implementer", about: "implementation" });
    commitAll("another review");
    assert.equal(landRole("reviewer"), "superseded reviewer threads/1-reviewer-implementer-implementation.md\n");
  });

  it("publishes nothing over a file committed where the evidence of a thread it opens goes, and leaves the file as it is", () => {
    review();
    converse({ ...COMMIT, "messages/1.md": "open implementation\nFinding 1.\n", "messages/1/log.txt": "log\n" });
    write("threads/1-reviewer-implementer-implementation/1/log.txt", "By hand.\n");
    commitAll("a file with no thread");
    const before = refs();
    assert.equal(landRole("reviewer"), "superseded reviewer threads/1-reviewer-implementer-implementation\n");
    assert.deepEqual([refs(), onTip("threads/1-reviewer-implementer-implementation/1/log.txt")], [before, "By hand.\n"]);
  });

  // What a commit made under the round of an approval changes, and whether the approval then stands.
  for (const [what, path, stands] of [["code", "src/new.js", false], ["nothing outside the pipeline", P("notes-of-a-person.txt"), true]])
    it(`of an approval whose pipeline branch moved under its round, changing ${what}, ${stands ? "certifies it" : "leaves it uncertified, and the council reviews what changed"}`, () => {
      review();
      converse({ ...COMMIT, "messages/1.md": "open implementation\nI would merge it.\n", "messages/2.md": "close new approved\n" });
      const reviewed = head();
      writeFile(path, "export const n = 2;\n");
      const moved = commitAll("made while the council reviewed"), approval = "threads/1-reviewer-implementer-implementation.md";
      assert.equal(landRole("reviewer"), stands ? "hook phase-completed 4\n" : "");
      assert.match(onTip(approval), /^status: approved$/m);
      assert.deepEqual([certification(approval)?.members ?? null, frontier()], stands ? [["a", "b"], ["complete"]] : [null, ["review"]]);
      if (stands) return;
      const lines = apply();
      assert.deepEqual(woken(lines), ["reviewer-a", "reviewer-b"]);
      assert.equal(readFileSync(join(wakeOf(lines, "reviewer-a").assignment, "../reviewer.diff"), "utf8"), git(root, "diff", reviewed, moved, "--", ".", ":(exclude).pipelines"));
    });

  it("that stops leaves every branch, worktree, and the round as they were, and runs again", () => {
    answering();
    converse(REPLIED);
    write(SPEC, "# Spec\n\nNot committed.\n");
    const before = refs(), round = record().round;
    const out = run("land", abs(PIPELINE), "--role", "spec-producer");
    assert.equal(out.status, 1);
    assert.match(out.stderr, /the pipeline branch cannot move to the landing/);
    assert.deepEqual(refs(), before);
    assert.equal(record().round.folder, round.folder);
    git(root, "checkout", "--quiet", "--", P(SPEC));
    assert.equal(landRole("spec-producer"), "hook phase-completed 1\n");
    assert.equal(record().round, null);
  });

  it("interrupted after the branch moved, is finished by landing again, which posts no second message and reports the phase", () => {
    design();
    converse({ ...COMMIT, [`files/${DESIGN}`]: "# Design doc\n", "messages/1.md": "open spec\nUnclear.\n", "messages/2.md": "close new withdrawn\n" });
    const before = record();
    assert.equal(landRole("design-doc-producer"), "hook phase-completed 2\n");
    const landing = head();
    // The turn record as the interruption leaves it: the landing named, the round open.
    writeFileSync(turnRecord(), JSON.stringify({ ...before, round: { ...before.round, landing } }));
    writeFile("src/after.js", "export const x = 1;\n");
    const tip = commitAll("later");
    assert.ok(plan().includes("land design-doc-producer"));
    assert.equal(landRole("design-doc-producer"), "hook phase-completed 2\n");
    assert.equal(head(), tip);
    assert.deepEqual([filesOf("threads").length, record().round], [1, null]);
  });

  it("interrupted before the branch moved, is made again", () => {
    design();
    converse({ ...COMMIT, [`files/${DESIGN}`]: "# Design doc\n" });
    const before = record(), unmoved = git(root, "commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "unmoved").trim();
    writeFileSync(turnRecord(), JSON.stringify({ ...before, round: { ...before.round, landing: unmoved } }));
    assert.equal(landRole("design-doc-producer"), "hook phase-completed 2\n");
    assert.equal(onTip(DESIGN), "# Design doc\n");
  });

  it("of a review names the review hooks around it, and no seat's turn does", () => {
    review();
    const lines = converse({ ...COMMIT, "messages/1.md": "open implementation\nGood.\n", "messages/2.md": "close new approved\n" });
    assert.deepEqual(lines, ["frontier review", "hook before-landing-review reviewer", "land reviewer", "hook after-landing-review reviewer"]);
    assert.equal(landRole("reviewer"), "hook phase-completed 4\n");
    assert.deepEqual(certification("threads/1-reviewer-implementer-implementation.md").members, ["a", "b"]);
    assert.deepEqual(check().review, { approved: true });
    assert.deepEqual(woken(plan()), []);
  });
});
