// A pipeline whose every council has one member runs as v4 ran it. The same scripted pipelines, every role played by this
// file, run through v4's `rp` and templates, frozen in `v4/`, and through this version's, at the same absolute paths and
// under a fixed clock, so equal behavior gives equal bytes, commit ids included. What is compared: the output and exit
// status of every `rp` command, every assignment and `reviewer.diff`, every ref, worktree, and working tree status after
// each step, and the pipeline branch's log and tree.
//
// A producer's assignment ends with `producer-alone.md`, which holds what v4's profiles said of working alone: it is taken
// out of this version's record.
//
// REPLACEMENTS is the complete list of the intended differences: v4 runs with them applied, and anything else that
// differs fails. v4 also runs as it was, and must differ from the replaced one in names and hashes alone, so no
// replacement changes what v4 does.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";

const V4 = fileURLToPath(new URL("v4", import.meta.url)), SKILL = fileURLToPath(new URL("../../../skills/radical-pipelines", import.meta.url));

// Each replacement in v4's `rp.mjs`, for a review council whose one member is `id`: the text, what replaces it, and the
// number of places it is in.
const REPLACEMENTS = (id) => [
  // The review council is `reviewer`, on `<pipeline branch>-review`.
  ["const match = role.match(/^(spec-producer|design-doc-producer|reviewer)-([a-z0-9][a-z0-9-]*)$/);",
    `if (role === "reviewer") return { profile: role, lane: "${id}" };\n` + '  const match = role.match(/^(spec-producer|design-doc-producer)-([a-z0-9][a-z0-9-]*)$/);', 1],
  ["-reviewer-${laneId}-(implementer", "-reviewer-(implementer", 1],
  ['`${pipelineBranch}-${phase ? phase.name : "review"}-${laneId}`', "phase ? `${pipelineBranch}-${phase.name}-${laneId}` : `${pipelineBranch}-review`", 1],
  ["const roleOf = (profile, laneId) => `${profile}-${laneId}`;", 'const roleOf = (profile, laneId) => profile === "reviewer" ? profile : `${profile}-${laneId}`;', 1],
  ["name: lane ? `${profile}-${lane}` : profile, profile, lane }", 'name: lane && profile !== "reviewer" ? `${profile}-${lane}` : profile, profile, lane }', 1],
  ["`review lane ${parseRole(subject.opener).lane} approval`", '"review approval"', 1],
  // `reviewer-<id>` still names its one member's models, and `secretary` those of every council's secretary.
  ["...rolesOf(config).map((role) => role.name)", '...rolesOf(config).map((role) => role.profile === "reviewer" ? `reviewer-${role.lane}` : role.name), "secretary"', 1],
  ["names no profile and no lane the run has", "names no profile and no member the run has", 1],
  ["config.models[role.name]?.[key]", 'config.models[role.profile === "reviewer" ? `reviewer-${role.lane}` : role.name]?.[key]', 1],
  ["hook before-landing-lane ", "hook before-landing-review ", 1],
  ["hook after-landing-lane ", "hook after-landing-review ", 1],
  // No line names its one member.
  ['...(role.lane ? [field("lane", role.lane)] : []), ', "", 1],
  ["[entry.action, entry.target, entry.lane]", "[entry.action, entry.target]", 1],
  ["frontier: entries };", "frontier: entries.map(({ lane, ...entry }) => entry) };", 1],
  ["      lanes: lanesOpen(state, phase).map((lane) => ({ lane: lane.id, path: candidateOf(phase, lane.id), ...statusOf(state, candidateOf(phase, lane.id)) })),\n", "", 1],
  ["report.reviews = reviewLanes", "[report.review] = reviewLanes", 1],
  ["return { lane: lane.id, ...approval,", "return { ...approval,", 1],
  ["for (const lane of phase.lanes) lines", "for (const lane of []) lines", 1],
  ["for (const review of report.reviews ?? []) lines.push(`review ${review.lane} ${approval(review)}`);", "if (report.review) lines.push(`review ${approval(report.review)}`);", 1],
  // `councils` and `{member}` take the place of `lanes` and `{lane}`.
  ['"lanes", "consolidation-briefs", "models"', '"councils", "models"', 1],
  ['"lanes" in data ? parseLanes(data.lanes, malformed)',
    '"councils" in data ? parseLanes(Object.fromEntries(Object.entries(data.councils).map(([profile, members]) => [profile, Object.fromEntries(members.map(({ id, ...member }) => [id, member]))])), malformed)', 1],
  ['"role", "profile", "lane", "worktree"', '"role", "profile", "member", "worktree"', 1],
  ['lane: role.lane ?? "", worktree', 'member: role.lane ?? "", worktree', 1],
  ["    ...facts, ...carried,\n", "    ...facts, ...carried, lane: facts.member,\n", 1],
  ["whose files are its artifact or candidate and the threads naming it", "whose files are its artifact and the threads naming it", 1],
  // `next` takes the tool a council's secretary starts its members with.
  ['usage: "next <pipeline folder> [--apply]"', 'usage: "next <pipeline folder> [--apply] [--tool <tool>]"', 1],
];
// What a script writes by the names each version gives it: the reviewer's role, the placeholder of a member's id, and the
// configuration of the one member of a council, under its id.
const V5 = { reviewer: "reviewer", member: "{member}", council: (profile, id, member) => ({ councils: { [profile]: [{ id, ...member }] } }) };
const NAMES = (id) => ({
  v4: { reviewer: `reviewer-${id}`, member: "{lane}", council: (profile, id, member) => ({ lanes: { [profile]: { [id]: member } } }) },
  replaced: V5, current: V5,
});
// v4's record with its names as the replacements leave them, the keys `models` takes aside.
const renamed = (text, id) => [
  [new RegExp(`(?<!, reviewer, )reviewer-${id}`, "g"), "reviewer"], [new RegExp(`-review-${id}`, "g"), "-review"], [new RegExp(`^(frontier review|review) ${id}`, "gm"), "$1"], [new RegExp(`review lane ${id} approval`, "g"), "review approval"],
  [/^(hook (?:before|after)-landing)-lane /gm, "$1-review "], [new RegExp(`^wake reviewer lane ${id}\\n`, "gm"), ""], [/`\{lane\}`/g, "`{member}`"], [/artifact or candidate and/g, "artifact and"],
  [new RegExp(`^  "reviews": \\[\\n    \\{\\n      "lane": "${id}",\\n([^]*?)\\n    \\}\\n  \\]`, "gm"), (_, review) => `  "review": {\n${review.replace(/^  /gm, "")}\n  }`],
  [new RegExp(`^      "lane": "${id}",\\n`, "gm"), ""], [/,\n      "lanes": \[\]/g, ""], [/(names no profile and no )lane( the run has: .*)/g, "$1member$2, secretary"],
  [/^(usage: node rp\.mjs next <pipeline folder> \[--apply\])$/gm, "$1 [--tool <tool>]"],
].reduce((result, [pattern, replacement]) => result.replace(pattern, replacement), text);

// --- a scripted pipeline --------------------------------------------------------

const FOLDER = ".pipelines/demo", INTENT = "0-intent/intent.md", SPEC = "1-spec/spec.md", DESIGN = "2-design-doc/design-doc.md", NOTES = "3-implementation/notes.md";
const UPSTREAM = { [SPEC]: [INTENT], [DESIGN]: [SPEC], [NOTES]: [SPEC, DESIGN] };
const DONE = "---\nstatus: done\n---\n\n# Notes\n";
const conventions = ({ member }) => ({
  "commit-format": "Imperative ({role}).", "landing-commit-format": "{subject} (orchestrator)", variables: { agent: "{pipeline-slug}-{role}" },
  guardrails: { tests: { text: "Run `npm test` in {worktree}; {unknown}.", profiles: ["implementer", "reviewer"] }, docs: { text: "Follow\n\n- the glossary.", profiles: ["spec-producer", "reviewer"] } },
  resources: { env: { text: `The site {agent} of ${member}, on {branch} from {merge-base}.`, profiles: ["spec-producer", "design-doc-producer", "implementer", "reviewer"] } },
  models: { "spec-producer": { model: "large", "subagent-model": "small" }, implementer: { "subagent-model": "small" }, reviewer: { model: "large" }, "reviewer-default": { "subagent-model": "small" } },
});

// One run of a scenario at `at`, through the skill copied to `<at>/skill`.
class Run {
  #clock = 1_700_000_000;
  log = [];
  constructor(at, names) {
    Object.assign(this, { at, names, reviewer: names.reviewer, repo: join(at, "repo"), tree: join(at, "repo/.worktrees/demo"), branch: "demo" });
    mkdirSync(this.repo, { recursive: true });
    this.git(this.repo, "init", "-q", "--initial-branch=main");
    this.identify(this.repo);
    this.code("src/app.js", "export const a = 1;\n", this.repo);
    this.commit("base", this.repo);
  }
  identify(repo) {
    for (const [key, value] of [["user.name", "T"], ["user.email", "t@example.com"]]) this.git(repo, "config", key, value);
    writeFileSync(join(repo, ".git/info/exclude"), ".worktrees/\n");
  }
  get folder() { return join(this.tree, FOLDER); }
  get #env() { return { ...process.env, GIT_AUTHOR_DATE: `${this.#clock} +0000`, GIT_COMMITTER_DATE: `${this.#clock} +0000`, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" }; }
  git(dir, ...args) { return execFileSync("git", args, { cwd: dir, encoding: "utf8", env: this.#env, stdio: ["ignore", "pipe", "pipe"] }).trim(); }
  // A Git command that may stop on a conflict.
  tryGit(dir, ...args) { spawnSync("git", args, { cwd: dir, env: this.#env }); }
  head(dir = this.tree) { return this.git(dir, "rev-parse", "HEAD"); }

  // Runs `rp` and records its command line, its exit status, and what it prints; `input` is its standard input.
  rp(args, input = "") {
    this.#clock += 60;
    const out = spawnSync(process.execPath, [join(this.at, "skill/scripts/rp.mjs"), ...args], { cwd: this.at, encoding: "utf8", env: this.#env, input });
    this.log.push(`$ rp ${args.join(" ")}`, `exit ${out.status}`, out.stdout, out.stderr);
    return out.stdout;
  }
  // `rp thread <subcommand>` as `role` on the pipeline folder of `dir`, the thread's path after `--thread` taken there.
  thread(dir, role, subcommand, options, body) {
    const at = options.indexOf("--thread");
    const given = options.map((option, i) => at !== -1 && i === at + 1 ? join(dir, FOLDER, option) : option);
    return this.rp(["thread", subcommand, join(dir, FOLDER), "--role", role, ...given, ...(body === undefined ? [] : ["--body", "-"])], body).trimEnd();
  }

  code(rel, text, dir = this.tree) { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), text); }
  put(rel, text, dir = this.tree) { this.code(`${FOLDER}/${rel}`, text, dir); }
  read(rel, dir = this.tree) { return readFileSync(join(dir, FOLDER, rel), "utf8"); }
  commit(subject, dir = this.tree) { this.#clock += 60; this.git(dir, "add", "-A"); this.git(dir, "commit", "-q", "--allow-empty", "-m", subject); return this.head(dir); }

  // `rp start` with a configuration holding `data` over the required keys.
  start(data = {}) {
    writeFileSync(join(this.at, "config.json"), `${JSON.stringify({ "target-phase": 4, "base-branch": "main", "worktree-folder-root": ".worktrees", ...data }, null, 2)}\n`);
    return this.rp(["start", join(this.repo, FOLDER), "--branch", this.branch, "--config", join(this.at, "config.json"), "--apply"]);
  }
  // A pipeline started and carried through phase `upTo` by Git alone: its artifacts, each certified at the inputs it holds,
  // and with phase 3 a code change.
  through(upTo, data = {}) {
    this.start(data);
    this.put(INTENT, "---\nissue: 7\n---\n\n# Intent\n\n## Goal\n\nExport.\n");
    this.commit("intent");
    for (const [rel, text] of [[SPEC, "# Spec\n\nspec-requirement-1: export\n"], [DESIGN, "# Design doc\n\ndesign-doc-decision-1: a function\n"], [NOTES, DONE]].slice(0, upTo)) {
      this.put(rel, text);
      if (rel === NOTES) this.code("src/app.js", "export const a = 2;\n");
      const inputs = UPSTREAM[rel].map((path) => `${path}@${this.git(this.tree, "hash-object", join(this.folder, path)).slice(0, 12)}`).sort();
      this.put(`certification/${rel}.json`, `${JSON.stringify({ inputs }, null, 2)}\n`);
      this.commit(rel);
    }
  }
  // One step of the loop: the plan, applied; each woken role's assignment; `meanwhile`, what happens on the pipeline branch
  // while the roles work; each role's turn, played by `play` and committed; its landing; and the pipeline after it. With
  // `again`, the plan is printed first and applied twice.
  step(play = () => {}, { meanwhile = () => {}, land = true, again = false } = {}) {
    if (again) this.rp(["next", this.folder]);
    const plan = this.rp(["next", this.folder, "--apply"]);
    if (again) this.rp(["next", this.folder, "--apply"]);
    const wakes = [...plan.matchAll(/^wake (\S+) assignment (.*)$/gm)].map(([, role, path]) => ({ role, path, dir: plan.match(new RegExp(`^wake ${role} worktree (.*)$`, "m"))[1] }));
    for (const { role, path } of wakes)
      for (const name of readdirSync(dirname(path)).sort()) this.log.push(`${role}'s ${name}`, readFileSync(join(dirname(path), name), "utf8"));
    meanwhile();
    for (const { role, dir } of wakes) {
      play(role, dir);
      this.rp(["validate", join(dir, FOLDER), "--role", role]);
      if (this.git(dir, "status", "--porcelain")) this.commit(`Turn of ${role === this.reviewer ? "the reviewer" : role}`, dir);
      if (land) this.rp(["land", this.folder, "--role", role]);
    }
    this.record();
  }
  // The pipeline as `rp check` reports it, every ref, and every worktree with its status.
  record() {
    this.rp(["check", this.folder, "--json"]);
    this.refs();
  }
  refs() {
    this.log.push(this.git(this.repo, "for-each-ref"), this.git(this.repo, "worktree", "list", "--porcelain"));
    for (const [, path] of this.git(this.repo, "worktree", "list", "--porcelain").matchAll(/^worktree (.*)$/gm)) this.log.push(this.git(path, "status", "--porcelain", "--untracked-files=all"));
  }
  close() {
    this.rp(["check", this.folder]);
    this.log.push(this.git(this.repo, "log", "--format=%H %T %an %ae %s%n%b", this.branch), this.git(this.repo, "ls-tree", "-r", this.branch));
    for (const args of [[], ["--apply"], ["--apply"]]) this.rp(["close", join(this.repo, FOLDER), "--branch", this.branch, ...args]);
    this.refs();
  }

  // The reviewer's turns: its review, opened with findings or approved at once; and its answer or approval in its thread.
  get reviewThread() { return this.threadNamed("-implementer-implementation.md"); }
  threadNamed(end) { return `threads/${readdirSync(join(this.folder, "threads")).filter((name) => name.endsWith(end)).sort().at(-1)}`; }
  findings(role, dir, ...options) { return this.thread(dir, role, "open", ["--about", "implementation", ...options], "Finding 1: it is wrong.\n"); }
  approveFirst(role, dir) {
    const path = this.findings(role, dir);
    this.rp(["thread", "close", join(dir, FOLDER), "--role", role, "--thread", path, "--status", "approved"]);
  }
  approve(role, dir) { this.thread(dir, role, "close", ["--thread", this.reviewThread, "--status", "approved"], "I would merge it.\n"); }
  answer(role, dir, ...options) { this.thread(dir, role, "reply", ["--thread", this.reviewThread, ...options], "Finding 1: changed.\n"); }
  // The base branch moves in the main checkout.
  base(files) { for (const [rel, text] of Object.entries(files)) this.code(rel, text, this.repo); this.commit("main moves", this.repo); }
  input(name, target) { this.put(`0-intent/${name}.md`, `---\ntarget: ${target}\norigin: the owner\n---\n\nAlso ${name}.\n`); this.commit(name); }
}

// --- the scenarios --------------------------------------------------------------

const SCENARIOS = {
  "a pipeline from start to close": (run) => {
    run.start(conventions(run.names));
    run.put(INTENT, "---\nissue: 7\n---\n\n# Intent\n\n## Goal\n\nExport.\n");
    run.commit("intent");
    run.step((role, dir) => { run.put(SPEC, "# Spec\n", dir); run.put("1-spec/spec/probe.txt", "output\n", dir); }, { again: true });
    run.step((role, dir) => run.put(DESIGN, "# Design doc\n", dir), { again: true });
    run.step((role, dir) => { run.code("src/app.js", "export const a = 2;\n", dir); run.commit("the code", dir); run.put(NOTES, DONE, dir); }, { again: true });
    run.rp(["check", run.folder]);
    run.step((role, dir) => run.approveFirst(role, dir), { again: true });
    run.step(undefined, { again: true });
    run.rp(["pipelines", join(run.repo, ".pipelines"), "--base", "main"]);
    run.close();
  },
  "a review with findings, an answer, later rounds, and an approval that goes stale": (run) => {
    run.through(3, conventions(run.names));
    run.step((role, dir) => run.findings(role, dir, "--evidence", join(run.at, "config.json")));
    run.step((role, dir) => { run.code("src/app.js", "export const a = 3;\n", dir); run.commit("the fix", dir); run.answer(role, dir); });
    run.step((role, dir) => run.answer(role, dir, "--evidence", join(run.at, "config.json")), { again: true });
    run.step((role, dir) => run.answer(role, dir));
    run.step((role, dir) => run.approve(role, dir));
    run.code("src/app.js", "export const a = 4;\n");
    run.commit("a change after the approval");
    run.step((role, dir) => run.answer(role, dir));
    run.step((role, dir) => run.answer(role, dir));
    run.step((role, dir) => run.approve(role, dir));
    run.close();
  },
  "a later input on each artifact": (run) => {
    run.through(3);
    run.step((role, dir) => run.approveFirst(role, dir));
    run.input("constraint-1", "spec#spec-requirement-1");
    run.step((role, dir) => run.put(SPEC, "# Spec\n\nAlso constraint-1.\n", dir));
    run.step();
    run.step();
    run.step((role, dir) => run.approve(role, dir));
    run.input("proposal-1", "design-doc, implementation");
    run.step((role, dir) => run.put(DESIGN, "# Design doc\n\nAlso proposal-1.\n", dir));
    run.step((role, dir) => run.put(NOTES, `${DONE}Also proposal-1.\n`, dir));
    run.step((role, dir) => run.answer(role, dir));
    run.close();
  },
  "a later input in the middle of each turn": (run) => {
    run.through(0);
    run.step((role, dir) => run.put(SPEC, "# Spec\n", dir), { meanwhile: () => run.input("constraint-1", "spec") });
    run.step((role, dir) => run.put(SPEC, "# Spec\n\nAlso constraint-1.\n", dir));
    run.step((role, dir) => run.put(DESIGN, "# Design doc\n", dir), { meanwhile: () => run.input("proposal-1", "design-doc") });
    run.step();
    run.step((role, dir) => run.put(NOTES, DONE, dir), { meanwhile: () => run.input("failure-1", "implementation") });
    run.step();
    run.step((role, dir) => run.approveFirst(role, dir), { meanwhile: () => run.input("failure-2", "implementation") });
    run.step();
    run.step((role, dir) => run.approve(role, dir), { meanwhile: () => { run.code("src/app.js", "export const a = 5;\n"); run.commit("code in the middle of the review"); } });
    run.step((role, dir) => run.approve(role, dir));
    run.close();
  },
  "threads from the implementer to each producer": (run) => {
    run.through(2);
    run.step((role, dir) => { for (const about of ["spec", "design-doc"]) run.thread(dir, role, "open", ["--about", about], `Finding 1: the ${about} is wrong.\n`); });
    run.step((role, dir) => { run.put(SPEC, "# Spec\n\nCorrected.\n", dir); run.commit("the correction", dir); run.thread(dir, role, "reply", ["--thread", run.threadNamed("-spec.md")], "Finding 1: changed.\n"); });
    run.step((role, dir) => run.thread(dir, role, "reply", ["--thread", run.threadNamed("-design-doc.md")], "Finding 1: stands.\n"));
    run.step((role, dir) => {
      for (const about of ["spec", "design-doc"]) run.thread(dir, role, "close", ["--thread", run.threadNamed(`-${about}.md`), "--status", about === "spec" ? "resolved" : "withdrawn"], about === "spec" ? undefined : "Dropped.\n");
      run.put(NOTES, DONE, dir);
    });
    run.thread(run.tree, "implementer", "open", ["--about", "spec"], "Finding 2: it is still wrong.\n");
    run.commit("a thread on a finished pipeline");
    run.step((role, dir) => run.thread(dir, role, "reply", ["--thread", "threads/3-implementer-spec-producer-spec.md"], "Finding 2: stands.\n"));
    run.step((role, dir) => run.thread(dir, role, "close", ["--thread", "threads/3-implementer-spec-producer-spec.md", "--status", "resolved"]));
    run.close();
  },
  "escalations, whose answers alone make an artifact stale": (run) => {
    const answered = (end) => {
      const path = run.threadNamed(end);
      run.put(path, `${run.read(path).replace("status: escalated", "status: answered")}\n## owner — ${run.head()}\n\nIt does.\n`);
      run.commit("the owner answers");
    };
    run.through(2);
    run.step((role, dir) => run.thread(dir, role, "open", ["--about", "spec"], "Finding 1: the intent says more.\n"));
    run.step((role, dir) => run.thread(dir, role, "escalate", ["--cites", run.threadNamed("-spec.md")], "Does the intent demand it?\n"));
    run.step();
    answered("-owner-intent.md");
    run.step((role, dir) => run.thread(dir, role, "reply", ["--thread", run.threadNamed("-spec.md")], "Finding 1: stands.\n"));
    run.step((role, dir) => { run.thread(dir, role, "close", ["--thread", run.threadNamed("-spec.md"), "--status", "resolved"]); run.put(NOTES, DONE, dir); });
    run.step((role, dir) => run.thread(dir, role, "escalate", ["--cites", "the issue"], "Does the issue demand it?\n"));
    answered(`-${run.reviewer}-owner-intent.md`);
    run.step((role, dir) => run.findings(role, dir));
    run.close();
  },
  "a merge of the base branch, clean and conflicting": (run) => {
    run.through(3);
    run.step((role, dir) => run.approveFirst(role, dir));
    run.base({ "src/other.js": "export const b = 1;\n" });
    run.record();
    run.git(run.tree, "merge", "-q", "--no-edit", "main");
    run.step();
    run.base({ "src/app.js": "export const a = 9;\n", "src/more.js": "export const c = 1;\n" });
    run.step((role, dir) => { run.tryGit(dir, "merge", "main"); run.code("src/app.js", "export const a = 29;\n", dir); run.commit("merge main", dir); });
    run.step((role, dir) => run.approve(role, dir));
    run.close();
  },
  "a squash, continued in the same clone and in one that lacks the approved commit": (run) => {
    run.through(3);
    run.step((role, dir) => run.approveFirst(role, dir));
    run.close();
    run.git(run.repo, "merge", "-q", "--squash", "demo");
    run.commit("squash", run.repo);
    run.git(run.repo, "branch", "-q", "-D", "demo");
    const first = run.repo;
    for (const repo of [first, join(run.at, "clone")]) {
      if (repo !== first) { run.git(run.at, "clone", "-q", "--no-local", "--single-branch", first, repo); run.identify(repo); }
      Object.assign(run, { repo, branch: "again", tree: join(repo, ".worktrees/again") });
      run.start();
      run.record();
      run.input("failure-1", "implementation");
      run.step((role, dir) => { run.code("src/app.js", "export const a = 6;\n", dir); run.put(NOTES, `${DONE}Fixed.\n`, dir); });
      run.step((role, dir) => repo === first ? run.approve(role, dir) : run.approveFirst(role, dir));
      run.close();
    }
  },
  "malformed files and their repair": (run) => {
    run.through(3, conventions(run.names));
    run.put(NOTES, "---\nstatus: done\nowner: me\n---\n");
    run.put(INTENT, "---\nissue: 7\npins: x\n---\n\n# Intent\n");
    run.commit("a malformed notes and a malformed intent");
    run.step((role, dir) => { run.put(NOTES, DONE, dir); run.put(INTENT, "---\nissue: 7\n---\n\n# Intent\n", dir); });
    run.step();
    // The review's landing would bring a malformed file: its reviewer repairs it in place.
    run.step((role, dir) => { const path = run.findings(role, dir); writeFileSync(path, readFileSync(path, "utf8").replace("status: open", "status: pending")); });
    run.step((role, dir) => { const path = `threads/1-${run.reviewer}-implementer-implementation.md`; run.put(path, run.read(path, dir).replace("status: pending", "status: open"), dir); });
    // A review thread malformed on the pipeline branch wakes both its parties.
    run.put(run.reviewThread, run.read(run.reviewThread).replace("status: open", "status: shut"));
    run.commit("a malformed review thread");
    run.step((role, dir) => { if (role !== run.reviewer) run.put(run.reviewThread, run.read(run.reviewThread, dir).replace("status: shut", "status: open"), dir); });
    run.step((role, dir) => run.answer(role, dir));
    run.close();
  },
  "turns that ended without landing, and commands used wrongly": (run) => {
    run.through(3);
    run.input("constraint-1", "spec");
    run.step((role, dir) => run.put(SPEC, "# Spec\n\nAlso constraint-1.\n", dir), { land: false });
    for (let turn = 1; turn <= 3; turn++) run.step();
    run.step((role, dir) => run.findings(role, dir), { land: false });
    run.step(() => {}, { land: false });
    run.rp(["land", run.folder, "--role", run.reviewer]);
    run.rp(["land", run.folder, "--role", run.reviewer]);
    run.record();
    const dir = join(run.repo, `.worktrees/demo-review${run.reviewer.slice("reviewer".length)}`);
    for (const [role, subcommand, options, body] of [
      ["spec-producer", "open", ["--about", "spec"], "Finding.\n"], ["design-doc-producer", "open", ["--about", "design-doc"], "Finding.\n"], ["implementer", "open", ["--about", "intent"], "Finding.\n"],
      [run.reviewer, "open", ["--about", "spec"], "Finding.\n"], [run.reviewer, "open", ["--about", "implementation"], "## Heading\n"],
      [run.reviewer, "reply", ["--thread", run.reviewThread], "Finding.\n"], [run.reviewer, "close", ["--thread", run.reviewThread, "--status", "resolved"], "Done.\n"],
      ["implementer", "close", ["--thread", run.reviewThread, "--status", "withdrawn"]],
    ]) run.thread(dir, role, subcommand, options, body);
    run.rp(["land", run.folder, "--role", "spec-producer"]);
    run.rp(["next", run.folder, "--role", "implementer"]);
    for (const file of [NOTES, SPEC]) run.rp(["validate", run.folder, "--role", "implementer", "--file", join(run.folder, file)]);
    run.start({ models: { "reviewer-other": { model: "large" } } });
    run.refs();
    // Work that never landed keeps its branch when the pipeline closes.
    run.step((role, at) => run.answer(role, at));
    run.step((role, at) => run.answer(role, at), { land: false });
    run.close();
  },
  "a target phase below 4, and a lowered one": (run) => {
    run.start({ "target-phase": 2 });
    run.put(INTENT, "---\nissue: 7\n---\n\n# Intent\n");
    run.commit("intent");
    run.step((role, dir) => run.put(SPEC, "# Spec\n", dir));
    run.step((role, dir) => { run.put(DESIGN, "# Design doc\n", dir); run.thread(dir, role, "open", ["--about", "spec"], "Finding 1: it is wrong.\n"); });
    run.start({ "target-phase": 1 });
    run.commit("a lowered target");
    run.step((role, dir) => run.thread(dir, role, "reply", ["--thread", run.threadNamed("-spec.md")], "Finding 1: stands.\n"));
    run.step((role, dir) => run.thread(dir, role, "close", ["--thread", run.threadNamed("-spec.md"), "--status", "resolved"]));
    run.start({ "target-phase": 3 });
    run.commit("a raised target");
    run.step((role, dir) => run.put(NOTES, DONE, dir));
    run.step();
    run.close();
  },
  "a review council of the member default, with a brief": (run) => {
    run.through(3, run.names.council("reviewer", "default", { brief: `Look for security holes on {branch}.\n\nEvery one, {role}, as ${run.names.member}.` }));
    run.step((role, dir) => run.findings(role, dir));
    run.step((role, dir) => run.answer(role, dir));
    run.step((role, dir) => run.approve(role, dir));
    run.close();
  },
  // It ends before an approval, whose certification names the member that gave it.
  "an open review by a reviewer with a name, continued where nothing records who gave it": (run) => {
    const council = run.names.council("reviewer", "opus", { brief: `Look closer, ${run.names.member}.` }), data = { ...council, models: { reviewer: { model: "large" }, "reviewer-opus": { "subagent-model": "small" } } };
    run.start({ ...council, models: { "reviewer-default": { model: "large" } } });
    run.through(3, data);
    run.code("src/untouched.js", "export const u = 1;\n");
    run.commit("more code");
    run.step((role, dir) => run.findings(role, dir), { again: true });
    run.step((role, dir) => { run.code("src/app.js", "export const a = 3;\n", dir); run.commit("the fix", dir); run.answer(role, dir); });
    // Closing removes the turn record, as another clone lacks it.
    run.close();
    run.start(data);
    run.step((role, dir) => run.answer(role, dir), { again: true });
    run.step((role, dir) => run.answer(role, dir));
    run.step((role, dir) => run.answer(role, dir));
    run.close();
  },
};

// The id of the one member of a scenario's review council, where it is not `default`.
const REVIEWERS = { "an open review by a reviewer with a name, continued where nothing records who gave it": "opus" };

// --- the comparison -------------------------------------------------------------

const ALONE = `\n${readFileSync(join(SKILL, "templates/producer-alone.md"), "utf8")}`;
// Runs a scenario through each version, one after another at the same path: what each prints and leaves, as lines.
function record(name) {
  const temporary = realpathSync(mkdtempSync(join(tmpdir(), "rp-equivalence-"))), at = join(temporary, "run"), id = REVIEWERS[name] ?? "default";
  try {
    return Object.fromEntries(Object.entries({ v4: [V4, []], replaced: [V4, REPLACEMENTS(id)], current: [SKILL, []] }).map(([version, [source, replacements]]) => {
      rmSync(at, { recursive: true, force: true });
      for (const folder of ["scripts", "templates"]) cpSync(join(source, folder), join(at, "skill", folder), { recursive: true });
      for (const [text, replacement, count] of replacements) {
        const path = join(at, "skill/scripts/rp.mjs"), contents = readFileSync(path, "utf8");
        assert.equal(contents.split(text).length - 1, count, `the places of ${JSON.stringify(text)}`);
        writeFileSync(path, contents.replaceAll(text, () => replacement));
      }
      const run = new Run(at, NAMES(id)[version]);
      SCENARIOS[name](run);
      const log = run.log.join("\n");
      return [version, version === "current" ? log.replaceAll(ALONE, "") : log];
    }));
  } finally { rmSync(temporary, { recursive: true, force: true }); }
}
// The first lines at which two records differ, with the command that came before them, or null.
function differenceOf(...records) {
  const [expected, actual] = records.map((record) => record.split("\n"));
  const at = Array.from({ length: Math.max(expected.length, actual.length) }).findIndex((_, i) => expected[i] !== actual[i]);
  const command = (lines) => lines.slice(0, at + 1).findLast((line) => line.startsWith("$ rp "));
  return at === -1 ? null : { command: command(actual), expected: expected.slice(at, at + 5), actual: actual.slice(at, at + 5) };
}
// A record without its hashes: what is left is names and text.
const withoutHashes = (record) => record.replace(/\b(?:[0-9a-f]{40}|[0-9a-f]{12}|[0-9a-f]{7})\b/g, "<hash>");

if (isMainThread)
  describe("a pipeline whose councils have one member each runs as in v4", { concurrency: Math.max(1, availableParallelism() - 1) }, () => {
    for (const name of Object.keys(SCENARIOS))
      it(name, async () => {
        const { v4, replaced, current } = await new Promise((done, failed) => new Worker(new URL(import.meta.url), { workerData: name }).once("message", done).once("error", failed));
        assert.ok(v4.match(/^exit 0$/gm).length > 10);
        assert.deepEqual(differenceOf(renamed(withoutHashes(v4), REVIEWERS[name] ?? "default"), withoutHashes(replaced)), null, "a replacement changes more than names");
        assert.deepEqual(differenceOf(replaced, current), null);
      });
  });
else parentPort.postMessage(record(workerData));
