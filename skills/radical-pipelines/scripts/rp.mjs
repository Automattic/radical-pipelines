#!/usr/bin/env node
// rp — state tooling for Radical Pipelines. Zero dependencies: everything it computes can be done with bare git.
// Commands: check, pipelines, start, next, land, close, council, thread, validate. README.md beside this file is the contract.

import { execFileSync, spawn } from "node:child_process";
import { chmodSync, closeSync, constants as fsConstants, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import process from "node:process";

// The conversation of a council of several members, in its council folder (council.mjs).
import {
  COUNCIL_COMMANDS, COUNCIL_ROLES, MEMBER_ID, RpError, SECRETARY, checksOf, continueRound, earlierRounds, endTurn, fail, isHash, isObject, misuse, modeOf, newRoundFolder, nextStep,
  openRound, pathsOf, readRound, requirePosted, roleNameOf, rosterOf, runnerOf, wakeSecretary, wrong,
} from "./council.mjs";

// A malformed pipeline file: the frontier names it and nothing is computed from it.
export class Invalid extends Error {}
const invalid = (reason) => { throw new Invalid(reason); };

// --- git ----------------------------------------------------------------------

// Git reads its input from a file: a synchronous child can stall reading piped input to its end. `env` replaces the
// process environment.
function gitBytes(root, args, input, env = process.env) {
  const run = (stdin) => execFileSync("git", args, { cwd: root, env, maxBuffer: Infinity, stdio: [stdin, "pipe", "pipe"] });
  try {
    if (input === undefined) return run("ignore");
    const directory = mkdtempSync(join(tmpdir(), "rp-input-"));
    try {
      const path = join(directory, "input");
      writeFileSync(path, input);
      const fd = openSync(path, "r");
      try { return run(fd); } finally { closeSync(fd); }
    } finally { rmSync(directory, { recursive: true, force: true }); }
  } catch (error) {
    fail(`git ${args.join(" ")}: ${error.stderr?.toString("utf8").trim() || error.message}`);
  }
}
const gitText = (root, args, input, env) => gitBytes(root, args, input, env).toString("utf8").trim();

// The commit a revision names, or null when it names none.
function commitOf(root, revision) {
  try {
    return execFileSync("git", ["rev-parse", "--verify", "--quiet", "--end-of-options", `${revision}^{commit}`], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || null;
  } catch { return null; }
}
function requireCommit(root, revision, what) {
  return commitOf(root, revision) ?? fail(`${what} does not resolve to a commit: ${revision}`);
}

function gitStream(root, args, input) {
  const child = spawn("git", args, { cwd: root, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"] });
  const errors = [];
  child.stderr.on("data", (chunk) => errors.push(chunk));
  let failure;
  const finished = new Promise((done) => {
    child.on("error", (error) => { failure = error; });
    child.on("close", (code, signal) => done(failure ?? (code === 0 ? null : new Error(`git ${args[0]} exited ${signal ?? code}: ${Buffer.concat(errors).toString("utf8").trim()}`))));
  });
  if (input !== undefined) {
    child.stdin.on("error", (error) => { failure = error; });
    child.stdin.end(input);
  }
  return { child, finished };
}

// Object contents through one streamed `git cat-file --batch`: a Buffer per name, or null when the name is missing.
// A name is an object id or `<tree-ish>:<path>`; an object of a type outside `types` stops the command.
async function readObjects(root, names, types = ["blob"]) {
  if (!names.length) return [];
  for (const name of names) if (/[\n\r]/.test(name)) fail(`cannot read object with a newline in its name: ${JSON.stringify(name)}`);
  const batch = gitStream(root, ["cat-file", "--batch"], names.map((name) => `${name}\n`).join(""));
  const stream = batch.child.stdout[Symbol.asyncIterator]();
  let chunk = Buffer.alloc(0), offset = 0;
  const available = async () => {
    if (offset < chunk.length) return true;
    const next = await stream.next();
    chunk = next.value ?? Buffer.alloc(0);
    offset = 0;
    return !next.done;
  };
  const line = async () => {
    const parts = [];
    while (await available()) {
      const end = chunk.indexOf(10, offset);
      parts.push(chunk.subarray(offset, end === -1 ? chunk.length : end));
      offset = end === -1 ? chunk.length : end + 1;
      if (end !== -1) return Buffer.concat(parts).toString("utf8");
    }
    throw new Error("unexpected end of batch header");
  };
  const bytes = async (length) => {
    const result = Buffer.allocUnsafe(length);
    let copied = 0;
    while (copied < length) {
      if (!await available()) throw new Error("unexpected end of batch object");
      const count = Math.min(length - copied, chunk.length - offset);
      chunk.copy(result, copied, offset, offset + count);
      copied += count;
      offset += count;
    }
    return result;
  };
  const contents = [];
  let reading = names[0];
  try {
    for (const name of names) {
      reading = name;
      const header = await line();
      if (header === `${name} missing`) { contents.push(null); continue; }
      const metadata = header.match(/^([0-9a-f]{40}|[0-9a-f]{64}) ([a-z]+) (\d+)$/);
      if (!metadata) throw new Error(`invalid batch response: ${header}`);
      const content = await bytes(Number(metadata[3]));
      if ((await bytes(1))[0] !== 10) throw new Error("invalid batch object terminator");
      if (!types.includes(metadata[2])) throw new Error(`not a ${types.join(" or ")}: ${metadata[2]}`);
      contents.push(content);
    }
    if (await available()) throw new Error("unexpected trailing batch output");
    const failure = await batch.finished;
    if (failure) throw failure;
  } catch (error) {
    batch.child.kill();
    batch.child.stdout.destroy();
    batch.child.stdin?.destroy();
    await batch.finished;
    fail(`cannot read ${reading}: ${error.message}`);
  }
  return contents;
}

// A raw tree object's entries: mode, name, and object id; `hexLength` is the repository's object id length.
function treeEntries(bytes, hexLength) {
  const entries = [];
  for (let at = 0; at < bytes.length;) {
    const space = bytes.indexOf(32, at), nul = bytes.indexOf(0, space);
    if (space === -1 || nul === -1 || nul + 1 + hexLength / 2 > bytes.length) fail("cannot read a tree object: truncated entry");
    entries.push({ mode: bytes.subarray(at, space).toString("ascii").padStart(6, "0"), name: bytes.subarray(space + 1, nul).toString("utf8"),
      oid: bytes.subarray(nul + 1, nul + 1 + hexLength / 2).toString("hex") });
    at = nul + 1 + hexLength / 2;
  }
  return entries;
}
// Each tree's entries by name, read through one batch; a missing tree has none.
async function readTrees(root, oids) {
  const distinct = [...new Set(oids)];
  const contents = await readObjects(root, distinct, ["tree"]);
  return new Map(distinct.map((oid, i) => [oid, new Map(contents[i] ? treeEntries(contents[i], oid.length).map((entry) => [entry.name, entry]) : [])]));
}
const REGULAR = ["100644", "100755"];

// `git ls-tree -z` entries under a tree-ish, with their mode, type, object id, and path.
function lsTree(root, treeish, path, recursive) {
  const output = gitBytes(root, ["ls-tree", ...(recursive ? ["-r"] : []), "-z", treeish, "--", path]).toString("utf8");
  return output.split("\0").filter(Boolean).map((entry) => {
    const match = entry.match(/^(\d{6}) (blob|tree|commit) ([0-9a-f]{40}|[0-9a-f]{64})\t(.+)$/s);
    if (!match) fail(`cannot read ${treeish}:${path}: invalid ls-tree entry`);
    return { mode: match[1], type: match[2], oid: match[3], path: match[4] };
  });
}

// --- repository -----------------------------------------------------------------

const posix = (path) => path.split(sep).join("/");

// The real absolute path of a path argument, which need not exist, against the process directory: its longest
// existing part's real path, `found`, and the rest.
function realOf(argument) {
  let existing = resolve(process.cwd(), argument);
  const missing = [];
  while (!existsSync(existing)) {
    missing.unshift(basename(existing));
    const parent = dirname(existing);
    if (parent === existing) fail(`cannot locate a git repository for: ${argument}`);
    existing = parent;
  }
  const found = realpathSync(existing);
  return { found, real: join(found, ...missing) };
}

// The repository and the repository-relative path of a command argument, which need not exist.
function locate(argument) {
  const { found, real } = realOf(argument);
  let root;
  try { root = realpathSync(execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd: statSync(found).isDirectory() ? found : dirname(found), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim()); }
  catch { fail(`cannot locate a git repository for: ${argument}`); }
  const rel = posix(relative(root, real));
  if (rel.startsWith("..") || resolve(root, rel) !== real) fail(`outside the repository ${root}: ${argument}`);
  return { root, rel };
}

// The repository's worktrees, its main checkout first: each one's path and the branch it has checked out, or null.
function worktreesOf(root) {
  return gitText(root, ["worktree", "list", "--porcelain"]).split("\n\n").map((record) => record.split("\n")).map((lines) => ({
    path: lines.find((line) => line.startsWith("worktree "))?.slice("worktree ".length) ?? null,
    branch: lines.find((line) => line.startsWith("branch refs/heads/"))?.slice("branch refs/heads/".length) ?? null,
  }));
}
// The pipeline branch: the branch checked out in the worktree `root` that holds the pipeline folder. A detached HEAD
// there stops `command`.
function pipelineBranchOf(root, command) {
  let branch = "";
  try { branch = execFileSync("git", ["symbolic-ref", "-q", "HEAD"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); }
  catch { /* detached */ }
  return branch.startsWith("refs/heads/") ? branch.slice("refs/heads/".length) : fail(`${command}: ${root} has no branch checked out: the pipeline folder is read from the pipeline branch's worktree`);
}

// A pipeline folder is `<pipelines folder root>/<pipeline slug>`: its parent is the pipelines folder root.
function pipelineFolder(folder, command) {
  const at = folder.lastIndexOf("/");
  if (at <= 0) fail(`${command}: a pipeline folder is <pipelines folder root>/<pipeline slug>: ${folder || "."}`);
  return { folder, pipelinesRoot: folder.slice(0, at) };
}

// --- frontmatter and identity ---------------------------------------------------

// The frontmatter is the text between a first line `---` and the next line `---`, the bytes from `start` to `end`; the
// body is every byte after it. The delimiter lines alone tolerate a trailing `\r`; the closing one may end the file.
export function splitFrontmatter(bytes) {
  const raw = bytes.toString("latin1");
  const open = raw.match(/^---\r?\n/);
  if (!open) return { text: null, body: bytes };
  const close = raw.slice(open[0].length).match(/(?:^|\n)---\r?(?:\n|$)/);
  if (!close) return { text: null, body: bytes, error: "frontmatter has no closing --- line" };
  const start = open[0].length, end = start + close.index;
  return { text: bytes.subarray(start, end).toString("utf8"), body: bytes.subarray(end + close[0].length), start, end };
}

// The constructs a plain YAML value can open with that YAML reads as something other than its text.
const PLAIN_FIRST = [[/^#/, "a comment"], [/^[[{]/, "a flow collection"], [/^&/, "an anchor"], [/^\*/, "an alias"], [/^!/, "a tag"],
  [/^[|>]/, "a block scalar"], [/^(?:[-?:](?:[ \t]|$)|[%@`,\]}])/, "a plain value YAML rejects"]];

// A frontmatter value: a plain value as written, without surrounding whitespace, or a quoted one without its quotes.
// Whatever YAML would read as other text, or as structure, is Invalid, naming the key and the construct.
function frontmatterValue(key, raw) {
  const value = raw.replace(/^[ \t]+|[ \t]+$/g, "");
  const reject = (construct) => invalid(`frontmatter ${key}: ${construct}`);
  const quote = value[0];
  if (quote === '"' || quote === "'") {
    const close = value.indexOf(quote, 1);
    if (close === -1) reject("an unclosed quote");
    const text = value.slice(1, close), rest = value.slice(close + 1);
    if ((quote === '"' && text.includes("\\")) || (quote === "'" && rest.startsWith("'"))) reject("a quoted value with an escape");
    if (rest.trim()) reject("text after the closing quote");
    return text;
  }
  for (const [pattern, construct] of PLAIN_FIRST) if (pattern.test(value)) reject(construct);
  if (/[ \t]#/.test(value)) reject("a comment");
  if (/:(?:[ \t]|$)/.test(value)) reject("a plain value YAML rejects");
  return value;
}

// A file's frontmatter, the YAML subset that is a flat map of single-line text values, by key in the order written
// (empty when it has none), and its body; or Invalid, naming the key or the construct outside the subset.
export function frontmatterOf(bytes) {
  const { text, body, error } = splitFrontmatter(Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes, "utf8"));
  if (error) invalid(error);
  const values = new Map();
  if (text === null) return { values, body, present: false };
  let key = null;
  for (const [at, raw] of text.split("\n").entries()) {
    const line = raw.replace(/\r$/, "");
    const where = key ? `frontmatter ${key}` : `frontmatter line ${at + 2}`;
    if (!line.trim()) continue;
    if (/^[ \t]/.test(line)) invalid(`${where}: a nested map or a multi-line value`);
    if (/^-(?:[ \t]|$)/.test(line)) invalid(`${where}: a list`);
    if (line.startsWith("#")) invalid(`frontmatter line ${at + 2}: a comment`);
    const match = line.match(/^([A-Za-z0-9][\w.-]*):((?:[ \t].*)?)$/);
    if (!match) invalid(`frontmatter line ${at + 2} is not <key>: <value>`);
    key = match[1];
    if (values.has(key)) invalid(`frontmatter ${key}: given twice`);
    values.set(key, frontmatterValue(key, match[2]));
  }
  return { values, body, present: true };
}

function onlyKeys(keys, allowed) {
  for (const key of keys) if (!allowed.includes(key)) invalid(`unexpected frontmatter key: ${key}`);
}

// Identity: the first 12 hexadecimal characters of the git blob id of the whole file.
const identityOf = (oid) => oid.slice(0, 12);

// The blob ids `git add` would store for working-tree files at their repository-relative paths in `folder`: after the
// clean filters and line-ending conversion their attributes, configuration, and index entries select, as when an entry
// already holding CRLF keeps it. Git computes them on a copy of the worktree's index, keeping its timestamps so stat
// data is trusted as Git trusts it; no object is written and the index itself is untouched.
function hashWorktree(root, folder, paths) {
  if (!paths.length) return [];
  const real = gitText(root, ["rev-parse", "--path-format=absolute", "--git-path", "index"]);
  const directory = mkdtempSync(join(tmpdir(), "rp-index-"));
  try {
    const index = join(directory, "index");
    if (existsSync(real)) {
      copyFileSync(real, index);
      const { atime, mtime } = statSync(real);
      utimesSync(index, atime, mtime);
    }
    gitWithIndex(root, index, ["-c", "core.splitIndex=false", "update-index", "--add", "--info-only", "-z", "--stdin"], paths.map((path) => `${path}\0`).join(""));
    const staged = new Map(gitWithIndex(root, index, ["ls-files", "--stage", "-z", "--", `:(top,literal)${folder}/`]).split("\0").filter(Boolean)
      .map((entry) => entry.match(/^\d{6} ([0-9a-f]{40}|[0-9a-f]{64}) 0\t(.+)$/s)).filter(Boolean).map((match) => [match[2], match[1]]));
    return paths.map((path) => staged.get(path) ?? fail(`git update-index: no blob id for ${path}`));
  } finally { rmSync(directory, { recursive: true, force: true }); }
}

// --- pipeline files -------------------------------------------------------------

// The pipeline configuration.
const CONFIG = "config.json";
const INTENT = "0-intent/intent.md";
// The phases with an artifact, in order: its artifact's path, the name later inputs, threads, and the frontier give it,
// the noun a commit names it by, its owner, and its upstream artifacts.
export const PHASES = [
  { n: 1, folder: "1-spec", path: "1-spec/spec.md", name: "spec", noun: "spec", owner: "spec-producer", upstream: [INTENT] },
  { n: 2, folder: "2-design-doc", path: "2-design-doc/design-doc.md", name: "design-doc", noun: "design doc", owner: "design-doc-producer", upstream: ["1-spec/spec.md"] },
  { n: 3, folder: "3-implementation", path: "3-implementation/notes.md", name: "implementation", noun: "implementation notes", owner: "implementer", upstream: ["1-spec/spec.md", "2-design-doc/design-doc.md"] },
];
const IMPLEMENTATION = PHASES[2];
const REVIEW_PHASE = 4;
// What a thread is about, by name, each with the profile of the role that owns it; `owner` is the person.
const OWNERS = { intent: "owner", ...Object.fromEntries(PHASES.map((phase) => [phase.name, phase.owner])) };
const LATER_INPUT = /^0-intent\/(?:constraint|proposal|failure)-[1-9]\d*\.md$/;
const THREAD = /^threads\/[^/]+\.md$/;

// What a pipeline-relative path is: the pipeline configuration, the intent, a later input, an artifact, a thread, or
// nothing.
export function kindOf(rel) {
  if (rel === CONFIG) return { kind: "config" };
  if (rel === INTENT) return { kind: "intent" };
  if (LATER_INPUT.test(rel)) return { kind: "later" };
  if (THREAD.test(rel)) return { kind: "thread" };
  const phase = PHASES.find((each) => rel === each.path);
  return phase ? { kind: "artifact", phase } : null;
}
// The folders that can hold pipeline files.
const holdsFiles = (rel) => rel === "" || rel === "threads" || rel === "0-intent" || PHASES.some((phase) => rel === phase.folder);
// What a pin may name: the intent, a later input, an artifact, or a thread.
const pinnable = (rel) => ["intent", "later", "artifact", "thread"].includes(kindOf(rel)?.kind);

// The certification of a landed file: `certification/<its pipeline-relative path>.json`, written by `rp land` alone.
const CERTIFICATION = "certification";
const certificationPath = (rel) => `${CERTIFICATION}/${rel}.json`;

const lstatOf = (path) => { try { return lstatSync(path); } catch (error) { if (error.code === "ENOENT" || error.code === "ENOTDIR") return null; throw error; } };

// The bytes certifying the landed file at `rel` in the working tree of the pipeline folder `folder`, found at `base`,
// or null when it has none. A certification path of the wrong kind stops the command.
function worktreeCertification(base, folder, rel) {
  const parts = certificationPath(rel).split("/");
  for (let length = 1; length < parts.length; length++) {
    const stat = lstatOf(join(base, ...parts.slice(0, length)));
    if (!stat) return null;
    if (!stat.isDirectory()) fail(`cannot read ${folder}/${parts.slice(0, length).join("/")}: a file where a folder belongs`);
  }
  const stat = lstatOf(join(base, ...parts));
  if (!stat) return null;
  if (stat.isDirectory()) fail(`cannot read ${folder}/${parts.join("/")}: a folder where a certification belongs`);
  if (!stat.isFile()) fail(`cannot read ${folder}/${parts.join("/")}: not a regular file`);
  return readFileSync(join(base, ...parts));
}

// A pipeline, as read from the working tree or a commit: its files by pipeline-relative path, the identity of each
// pinnable one, and `certification(rel)`, the certification of the landed file at `rel` (§ worktreeCertification).
// This one is the working tree's. `reads`, when given, narrows it to the paths an operation reads, the pipeline files it
// selects and the folders that hold them: only those are validated.
function readWorktree(root, folder, reads = null) {
  const base = join(root, folder);
  if (!existsSync(base) || !lstatSync(base).isDirectory()) fail(`cannot read ${folder}: not a folder in the working tree`);
  const files = new Map();
  const visit = (rel) => {
    for (const name of readdirSync(join(base, rel)).sort()) {
      const child = rel ? `${rel}/${name}` : name;
      if (reads && !reads(child)) continue;
      const stat = lstatSync(join(base, child));
      if (holdsFiles(child)) {
        if (!stat.isDirectory()) fail(`cannot read ${folder}/${child}: a file where a folder belongs`);
        visit(child);
      } else if (kindOf(child)) {
        if (stat.isDirectory()) fail(`cannot read ${folder}/${child}: a folder where a pipeline file belongs`);
        if (!stat.isFile()) fail(`cannot read ${folder}/${child}: not a regular file`);
        files.set(child, readFileSync(join(base, child)));
      }
    }
  };
  visit("");
  const hashed = [...files.keys()].filter(pinnable);
  const oids = hashWorktree(root, folder, hashed.map((rel) => `${folder}/${rel}`));
  return { files, identities: new Map(hashed.map((rel, i) => [rel, identityOf(oids[i])])), certification: (rel) => worktreeCertification(base, folder, rel) };
}

// The pipeline from a commit. `reads`, when given, narrows it to the files an operation reads, without
// certifications: only those files, and the paths that hold them, are validated.
async function readCommit(root, commit, folder, reads = null) {
  const entries = lsTree(root, commit, `${folder}/`, true);
  if (!entries.length) fail(`cannot read ${commit}:${folder}: no such folder`);
  const wanted = [], certifications = new Map();
  for (const entry of entries) {
    const rel = entry.path.slice(folder.length + 1);
    if (!reads && (rel === CERTIFICATION || rel.startsWith(`${CERTIFICATION}/`))) { certifications.set(rel, entry); continue; }
    const read = (path) => Boolean(kindOf(path)) && (!reads || reads(path));
    if (!reads && holdsFiles(rel)) fail(`cannot read ${commit}:${entry.path}: a file where a folder belongs`);
    const parts = rel.split("/");
    for (let length = 1; length < parts.length; length++)
      if (read(parts.slice(0, length).join("/"))) fail(`cannot read ${commit}:${folder}/${parts.slice(0, length).join("/")}: a folder where a pipeline file belongs`);
    if (!read(rel)) continue;
    if (!REGULAR.includes(entry.mode)) fail(`cannot read ${commit}:${entry.path}: not a regular file`);
    wanted.push({ rel, oid: entry.oid });
  }
  const regular = [...certifications.values()].filter((entry) => REGULAR.includes(entry.mode));
  const contents = await readObjects(root, [...wanted, ...regular].map((entry) => entry.oid));
  const bytes = new Map(regular.map((entry, i) => [entry.oid, contents[wanted.length + i]]));
  const certification = (rel) => {
    const path = certificationPath(rel), parts = path.split("/");
    for (let length = 1; length < parts.length; length++)
      if (certifications.has(parts.slice(0, length).join("/"))) fail(`cannot read ${commit}:${folder}/${parts.slice(0, length).join("/")}: a file where a folder belongs`);
    const entry = certifications.get(path);
    if (!entry) {
      if ([...certifications.keys()].some((other) => other.startsWith(`${path}/`))) fail(`cannot read ${commit}:${folder}/${path}: a folder where a certification belongs`);
      return null;
    }
    if (!REGULAR.includes(entry.mode)) fail(`cannot read ${commit}:${folder}/${path}: not a regular file`);
    return bytes.get(entry.oid);
  };
  return { files: new Map(wanted.map((entry, i) => [entry.rel, contents[i]])), identities: new Map(wanted.map((entry) => [entry.rel, identityOf(entry.oid)])), certification };
}

// --- parsing ----------------------------------------------------------------------

// The data of a JSON file `rp` reads: the pipeline configuration, a certification, and the turn record. Each check
// names what is malformed through `malformed(reason)`, which throws; `at` names the entry, as `<key>.<name>…`, or is
// empty for the whole file.
const entryName = (at, name) => `${at}.${MEMBER_ID.test(name) ? name : JSON.stringify(name)}`;
// A JSON object, holding only `keys` when given.
function objectAt(value, at, malformed, keys = null) {
  const where = at ? `${at}: ` : "";
  if (!isObject(value)) malformed(`${where}must be a JSON object`);
  if (keys) for (const key of Object.keys(value)) if (!keys.includes(key)) malformed(`${where}unexpected key: ${key}`);
  return value;
}
// A file holding one JSON object, holding only `keys` when given: its data.
function jsonObjectOf(bytes, malformed, keys = null) {
  let data;
  try { data = JSON.parse(bytes.toString("utf8")); } catch (error) { malformed(`not valid JSON: ${error.message}`); }
  return objectAt(data, "", malformed, keys);
}
// A text: a string holding more than whitespace, its lines separated by newlines.
function textAt(value, at, malformed) {
  if (typeof value !== "string" || !/\S/.test(value)) malformed(`${at}: must be a text, a string holding more than whitespace`);
  return value;
}
// A model name, as the project or the owner writes it.
function modelAt(value, at, malformed) {
  if (typeof value !== "string" || !value.trim()) malformed(`${at}: must be a model name, a non-empty string`);
  return value;
}

// The profiles a role is an instance of.
export const PROFILES = ["spec-producer", "design-doc-producer", "implementer", "reviewer"];
const MODELS = ["model", "subagent-model"];
// config.json's `councils`: by `spec-producer`, `design-doc-producer`, or `reviewer`, the council's members in order, each
// `{ id[, brief] }`.
function parseCouncils(value, malformed) {
  return Object.fromEntries(Object.entries(objectAt(value, "councils", malformed, COUNCIL_ROLES)).map(([profile, members]) => {
    const at = `councils.${profile}`, ids = rosterOf(members, at, malformed, (member, where) => [objectAt(member, where, malformed, ["id", "brief"]).id, `${where}.id`]);
    return [profile, members.map((member, i) => ({ id: ids[i], ...("brief" in member ? { brief: textAt(member.brief, `${at}[${i}].brief`, malformed) } : {}) }))];
  }));
}
// config.json's `models`: by profile; by the name `<profile>-<member id>` of a member of the pipeline configuration `config`
// (§ membersOf); by `secretary`; or by `<profile>-secretary` for a council of several members: the model and subagent
// model it gives, each optional, and a secretary's model alone.
function parseModels(value, config, malformed) {
  const secretaries = [SECRETARY, ...COUNCIL_ROLES.filter((profile) => isCouncil(config, profile)).map((profile) => roleNameOf(profile, SECRETARY))];
  const keys = [...PROFILES, ...COUNCIL_ROLES.flatMap((profile) => idsOf(config, profile).filter(Boolean).map((id) => roleNameOf(profile, id))), ...secretaries];
  const models = {};
  for (const [key, entry] of Object.entries(objectAt(value, "models", malformed))) {
    const at = entryName("models", key);
    if (!keys.includes(key)) malformed(`${at}: names no profile and no member the run has: ${keys.join(", ")}`);
    objectAt(entry, at, malformed, secretaries.includes(key) ? ["model"] : MODELS);
    models[key] = Object.fromEntries(MODELS.filter((field) => field in entry).map((field) => [field, modelAt(entry[field], `${at}.${field}`, malformed)]));
  }
  return models;
}

// The pipeline facts a placeholder may name, each valued for a role and its turn.
export const FACTS = ["pipeline-slug", "role", "profile", "member", "worktree", "branch", "merge-base"];
// A placeholder: a name in single braces, in a guardrail's, a resource's, or the commit format's text, or a member's brief.
const PLACEHOLDER = /(?<!\{)\{([a-z][a-z0-9-]*)\}(?!\})/g;
const VARIABLE = /^[a-z][a-z0-9-]*$/;
// The guardrails and the resources, and the label an assignment gives each one's text.
const CARRIED = [["guardrails", "rule"], ["resources", "resource"]];
// The conventions the pipeline configuration records.
const CONVENTIONS = ["worktree-folder-root", "landing-commit-format", "commit-format", ...CARRIED.map(([key]) => key), "variables"];

// The conventions `data` holds, each one it holds: the worktree folder root, the landing commit format, the commit
// format, the guardrails and resources by name, each with its text and profiles, and a guardrail's mark `once`, and the
// variables by name, each with its template.
function conventionsOf(data, malformed) {
  const conventions = {};
  if ("worktree-folder-root" in data) {
    const folder = data["worktree-folder-root"];
    if (typeof folder !== "string" || !folder.trim()) malformed("worktree-folder-root: must be a folder, a non-empty string");
    conventions.worktreeFolderRoot = folder;
  }
  if ("landing-commit-format" in data) {
    const template = data["landing-commit-format"];
    if (typeof template !== "string" || !template.trim()) malformed("landing-commit-format: must be a template, a non-empty string");
    const names = [...template.matchAll(PLACEHOLDER)].map(([, name]) => name);
    const other = names.find((name) => name !== "subject");
    if (other) malformed(`landing-commit-format: {${other}} names no part of a landing commit: {subject}`);
    if (!names.length) malformed("landing-commit-format: must hold {subject}");
    conventions.landingCommitFormat = template;
  }
  if ("commit-format" in data) conventions.commitFormat = textAt(data["commit-format"], "commit-format", malformed);
  for (const [key] of CARRIED) {
    if (!(key in data)) continue;
    conventions[key] = {};
    for (const [name, entry] of Object.entries(objectAt(data[key], key, malformed))) {
      const at = entryName(key, name);
      objectAt(entry, at, malformed, ["text", "profiles", ...(key === "guardrails" ? ["once"] : [])]);
      const text = textAt(entry.text, `${at}.text`, malformed);
      if (!Array.isArray(entry.profiles) || !entry.profiles.length) malformed(`${at}.profiles: must be a non-empty list of profiles`);
      const other = entry.profiles.find((profile) => !PROFILES.includes(profile));
      if (other !== undefined) malformed(`${at}.profiles: ${JSON.stringify(other)} is no profile: ${PROFILES.join(", ")}`);
      if ("once" in entry && typeof entry.once !== "boolean") malformed(`${at}.once: must be true or false`);
      conventions[key][name] = { text, profiles: entry.profiles, ...(entry.once ? { once: true } : {}) };
    }
  }
  if ("variables" in data) {
    conventions.variables = {};
    for (const [name, template] of Object.entries(objectAt(data.variables, "variables", malformed))) {
      const at = entryName("variables", name);
      if (!VARIABLE.test(name)) malformed(`${at}: a variable name must match ${VARIABLE.source}`);
      if (FACTS.includes(name)) malformed(`${at}: a pipeline fact is not declared: ${FACTS.join(", ")}`);
      if (typeof template !== "string" || !template.trim()) malformed(`${at}: must be a template, a non-empty string`);
      for (const [placeholder, fact] of template.matchAll(PLACEHOLDER))
        if (!FACTS.includes(fact)) malformed(`${at}: ${placeholder} names no pipeline fact: ${FACTS.join(", ")}`);
      conventions.variables[name] = template;
    }
  }
  return conventions;
}

// config.json: the target phase, the base branch, and the worktree folder root, each required; every other convention
// it records, the councils, the models, and the owner's directions to the orchestrator, each optional. Only the
// orchestrator reads the directions.
export function parseConfig(bytes, malformed) {
  const data = jsonObjectOf(bytes, malformed);
  for (const key of ["lanes", "consolidation-briefs"]) if (key in data) malformed(`${key}: councils replace it: migrate the pipeline as entry 9 of reference/conventions/changelog.md says`);
  objectAt(data, "", malformed, ["target-phase", "base-branch", ...CONVENTIONS, "councils", "models", "orchestrator-directions"]);
  for (const key of ["target-phase", "base-branch", "worktree-folder-root"]) if (!(key in data)) malformed(`${key}: missing`);
  const targetPhase = data["target-phase"];
  if (!Number.isInteger(targetPhase) || targetPhase < 1 || targetPhase > REVIEW_PHASE) malformed("target-phase: must be an integer from 1 to 4");
  const baseBranch = data["base-branch"];
  if (typeof baseBranch !== "string" || !baseBranch.trim()) malformed("base-branch: must be a revision, a non-empty string");
  const directions = data["orchestrator-directions"];
  if ("orchestrator-directions" in data && !(Array.isArray(directions) && directions.every((direction) => typeof direction === "string"))) malformed("orchestrator-directions: must be a list of strings");
  const config = { targetPhase, baseBranch, councils: "councils" in data ? parseCouncils(data.councils, malformed) : {}, landingCommitFormat: null, commitFormat: null,
    guardrails: {}, resources: {}, variables: {}, ...conventionsOf(data, malformed) };
  config.models = "models" in data ? parseModels(data.models, config, malformed) : {};
  return config;
}

// The members who take a profile's turns, in order: those its council names, or one without an id, which counts as
// `default` for the review. Every profile has one, the implementer's without an id too.
export const membersOf = (config, profile) => config.councils[profile] ?? [{ id: profile === "reviewer" ? "default" : null }];
export const idsOf = (config, profile) => membersOf(config, profile).map(({ id }) => id);
// Whether several members take a profile's turns, as a council that converses in rounds (council.mjs).
const isCouncil = (config, profile) => membersOf(config, profile).length > 1;
// The models of a profile's member `id`, or of its secretary: for each of its model and subagent model, the entry of
// `<profile>-<id>` in `models`, else its profile's, or `secretary`'s; null where neither gives one.
export function modelsOf(config, profile, id) {
  const entries = [config.models[roleNameOf(profile, id)], config.models[id === SECRETARY ? SECRETARY : profile]];
  return Object.fromEntries(MODELS.map((key) => [key, entries.map((entry) => entry?.[key]).find(Boolean) ?? null]));
}

// A certification: a JSON object holding `inputs`, a list of `<path>@<identity>`, one per pinned file, and on an
// approval `approved-commit`, its full hash, and `members`, the ids of the council that gave it, absent for the one
// member `default`. One that is malformed stops the command, naming `path`.
function parseCertification(bytes, path, approval) {
  const malformed = (reason) => fail(`${path}: ${reason}`);
  const keys = approval ? ["inputs", "approved-commit"] : ["inputs"];
  const data = jsonObjectOf(bytes, malformed, approval ? [...keys, "members"] : keys);
  for (const key of keys) if (!Object.hasOwn(data, key)) malformed(`missing ${key}`);
  if (!Array.isArray(data.inputs)) malformed("inputs must be a list");
  const inputs = new Map();
  for (const entry of data.inputs) {
    const match = typeof entry === "string" && entry.match(/^(.+)@([0-9a-f]{12})$/);
    if (!match) malformed(`inputs entry must be <path>@<identity>: ${JSON.stringify(entry)}`);
    if (!pinnable(match[1])) malformed(`inputs entry names no pipeline input: ${match[1]}`);
    if (inputs.has(match[1])) malformed(`inputs pins ${match[1]} twice`);
    inputs.set(match[1], match[2]);
  }
  const approved = data["approved-commit"];
  if (approval && !isHash(approved)) malformed("approved-commit must be a full commit hash");
  if ("members" in data) rosterOf(data.members, "members", malformed);
  return { inputs, approvedCommit: approval ? approved : null, members: approval ? data.members ?? ["default"] : null };
}

// A later input's `target`: the names of the artifacts it targets.
export function parseTargets(value) {
  const targets = value.split(",").map((item) => item.trim().replace(/#.*$/, ""));
  for (const target of targets)
    if (!PHASES.some((phase) => phase.name === target)) invalid(`target must name ${PHASES.map((phase) => phase.name).join(", ")}: ${target || "(empty)"}`);
  return [...new Set(targets)];
}

const STATUSES = ["open", "approved", "resolved", "withdrawn", "escalated", "answered"];
// The statuses of a thread to the person: opened `escalated`, closed `answered`.
const OWNER_STATUSES = ["escalated", "answered"];
const MESSAGE = /^## (\S+) — ([0-9a-f]{7,64})$/, NAMED_COMMIT = /^[0-9a-f]{7,64}$/;

// A role's name: a profile, or `<council's role>-<id>` for a seat of its council: its profile and the seat's id, null for a
// profile; or null when the grammar does not hold.
export function parseRole(name) {
  if (name === "owner" || PROFILES.includes(name)) return { profile: name, seat: null };
  const profile = COUNCIL_ROLES.find((role) => name.startsWith(`${role}-`)), seat = profile && name.slice(profile.length + 1);
  return seat && MEMBER_ID.test(seat) ? { profile, seat } : null;
}

// A review thread: one the review council opens to the implementer.
export const isReview = (thread) => parseRole(thread.opener).profile === "reviewer" && thread.recipient === IMPLEMENTATION.owner;
// The status that closes a thread whose findings are resolved: `approved` for a review thread, `resolved` for any other.
const closingStatus = (thread) => isReview(thread) ? "approved" : "resolved";
// An approval: an approved review thread.
const isApproval = (thread) => isReview(thread) && thread.status === "approved";
// A thread's folder, by its pipeline-relative path: the thread's path without `.md`. It holds the files its messages
// attach, each message's in `<folder>/<its number>/`.
const threadFolderOf = (thread) => thread.slice(0, -".md".length);
// The thread whose folder holds the pipeline-relative path `rel`, or null.
const threadHolding = (rel) => { const match = rel.match(/^(threads\/[^/]+)\//); return match ? `${match[1]}.md` : null; };
// A thread of the review council, by its pipeline-relative path: `threads/<n>-reviewer-implementer-implementation.md`, a
// review thread, or `threads/<n>-reviewer-owner-intent.md`. Its number and whether it is a review thread, or null.
function reviewerThreadOf(rel) {
  const match = rel.match(/^threads\/([1-9]\d*)-reviewer-(implementer-implementation|owner-intent)\.md$/);
  return match && { number: Number(match[1]), review: match[2] === "implementer-implementation" };
}
// The council's review thread: the highest-numbered of its review threads among `paths`; undefined when it has none.
const reviewThreadOf = (paths) => paths.filter((rel) => reviewerThreadOf(rel)?.review).sort((a, b) => reviewerThreadOf(b).number - reviewerThreadOf(a).number)[0];

// The frontmatter keys of a thread: each required, and `cites` on a thread to owner only.
const THREAD_KEYS = ["status", "opener", "recipient", "about"];

// A thread, from its file's contents: the values of its frontmatter and the messages of its body, or Invalid.
export function parseThread(name, contents) {
  const number = name.match(/^([1-9]\d*)-.+\.md$/)?.[1];
  if (!number) invalid("thread file name must be <n>-<opener>-<recipient>-<about>.md");
  const { values, body } = frontmatterOf(contents);
  onlyKeys(values.keys(), [...THREAD_KEYS, "cites"]);
  for (const key of THREAD_KEYS) if (!values.has(key)) invalid(`frontmatter has no ${key}`);
  const thread = { number: Number(number), ...Object.fromEntries(THREAD_KEYS.map((key) => [key, values.get(key)])) };
  if (thread.recipient === "owner") {
    if (!values.get("cites")) invalid("a thread to owner names in cites the thread or evidence it comes from");
    thread.cites = values.get("cites");
  } else if (values.has("cites")) invalid("cites is only on a thread to owner");
  if (!STATUSES.includes(thread.status)) invalid(`status must be one of ${STATUSES.join(" | ")}`);
  if (!Object.hasOwn(OWNERS, thread.about)) invalid(`about must be one of ${Object.keys(OWNERS).join(", ")}`);
  for (const key of ["opener", "recipient"]) if (!parseRole(thread[key])) invalid(`${key} must be a role: ${thread[key]}`);
  if (parseRole(thread.recipient).profile !== OWNERS[thread.about]) invalid(`a thread about ${thread.about} is to ${OWNERS[thread.about]}`);
  if (thread.opener === "owner") invalid("owner opens no thread");
  if (thread.opener === thread.recipient) invalid("opener and recipient must differ");
  if ((thread.recipient === "owner") !== OWNER_STATUSES.includes(thread.status))
    invalid(`${OWNER_STATUSES.join(" and ")} are the statuses of a thread to owner, and only of it`);
  // The review council is `reviewer`: a thread `reviewer-<id>` opened is read once it is closed, as history.
  const seats = [thread.opener, thread.recipient].filter((name) => parseRole(name).seat !== null);
  if (seats.some((name) => parseRole(name).profile !== "reviewer")) invalid(`a council's seat opens no thread, and gets none: ${seats.join(", ")}`);
  if (seats.length && thread.status === "open") invalid(`${seats[0]} is no role; close the thread withdrawn`);
  if (parseRole(thread.opener).profile === "reviewer" && !["implementation", "intent"].includes(thread.about)) invalid("a reviewer opens threads about implementation and intent alone");
  if (["approved", "resolved"].includes(thread.status) && thread.status !== closingStatus(thread))
    invalid(`${isReview(thread) ? "a review thread" : "a thread other than a review thread"} closes ${closingStatus(thread)}, not ${thread.status}`);
  if (name !== `${number}-${thread.opener}-${thread.recipient}-${thread.about}.md`) invalid(`thread file name must be ${number}-${thread.opener}-${thread.recipient}-${thread.about}.md`);
  thread.messages = [];
  let fence = null;
  for (const line of body.toString("utf8").split("\n").map((text) => text.replace(/\r$/, ""))) {
    const marker = line.match(/^(`{3,}|~{3,})/)?.[1];
    if (marker && (!fence || (marker[0] === fence[0] && marker.length >= fence.length))) { fence = fence ? null : marker; continue; }
    if (fence || !line.startsWith("## ")) continue;
    const match = line.match(MESSAGE);
    if (!match) invalid(`message heading must be ## <role> — <commit>: ${line}`);
    if (![thread.opener, thread.recipient, "owner"].includes(match[1])) invalid(`message author must be the opener, the recipient, or owner: ${match[1]}`);
    thread.messages.push({ author: match[1], commit: match[2] });
  }
  if (!thread.messages.length) invalid("thread has no message");
  if (thread.messages[0].author !== thread.opener) invalid("the first message must be the opener's");
  return thread;
}

// The intent's origins: the issue it addresses, the branch it starts from, the pipeline it re-attempts.
const ORIGIN_KEYS = ["issue", "starts-from", "re-attempts"];
// The frontmatter keys a pipeline file other than the pipeline configuration and a thread (§ THREAD_KEYS) carries: none on
// the spec and the design doc.
function frontmatterKeys(kind) {
  if (kind.kind === "intent") return ORIGIN_KEYS;
  if (kind.kind === "later") return ["target", "origin"];
  return kind.phase === IMPLEMENTATION ? ["status"] : [];
}

// A pipeline file other than the pipeline configuration, or Invalid: the file grammar, every check of a file, reads the
// file alone.
function parseFile(path, kind, bytes) {
  if (kind.kind === "thread") return { path, kind: "thread", ...parseThread(path.slice("threads/".length), bytes), approvedCommit: null };
  const { values, present } = frontmatterOf(bytes);
  const keys = frontmatterKeys(kind);
  if (present && !keys.length) invalid("carries no frontmatter");
  onlyKeys(values.keys(), keys);
  if (kind.kind === "later" && !values.has("target")) invalid("frontmatter has no target");
  return { ...kind, path, values, targets: kind.kind === "later" ? parseTargets(values.get("target")) : [] };
}

// A pipeline's files, parsed, with each file's identity, and its pipeline configuration `config`, or null. A malformed file
// is collected as invalid, never computed from. With `certified`, each artifact and approval
// carries its certification: its pins as `inputs` and an approval's approved commit and members, none (and no pins) when it
// has none; a certification that cannot be read or is malformed stops the command. `where` names the pipeline folder in messages.
function parseFiles(pipeline, where, config, certified) {
  const state = { config, docs: new Map(), threads: [], invalid: [] };
  for (const [path, bytes] of [...pipeline.files].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) {
    const kind = kindOf(path);
    if (kind.kind === "config") continue;
    try {
      const file = parseFile(path, kind, bytes);
      if (file.kind === "thread") state.threads.push({ ...file, identity: pipeline.identities.get(path) });
      else state.docs.set(path, { ...file, identity: pipeline.identities.get(path) });
    } catch (error) {
      if (!(error instanceof Invalid)) throw error;
      state.invalid.push({ path, reason: error.message });
    }
  }
  if (certified)
    for (const subject of [...[...state.docs.values()].filter((doc) => doc.kind === "artifact"), ...state.threads.filter(isApproval)]) {
      const bytes = pipeline.certification(subject.path);
      Object.assign(subject, bytes ? parseCertification(bytes, `${where}/${certificationPath(subject.path)}`, subject.kind === "thread") : { inputs: new Map(), approvedCommit: null, members: null });
    }
  return state;
}

// A pipeline, parsed and certified. A missing or malformed pipeline configuration, or a missing intent, stops the command.
export function readState(pipeline, where) {
  const { files } = pipeline;
  for (const path of [CONFIG, INTENT]) if (!files.has(path)) fail(`cannot read ${where}/${path}: missing`);
  const config = parseConfig(files.get(CONFIG), (reason) => fail(`${where}/${CONFIG}: ${reason}`));
  return parseFiles(pipeline, where, config, true);
}

// --- state ------------------------------------------------------------------------

// The required inputs of what is certified. An artifact: its phase's upstream artifacts, every later input that
// targets it, and every `answered` thread its owner opened. An approval: the intent and every later input.
export function requiredInputs(state, subject) {
  const artifact = subject.kind === "artifact";
  const later = [...state.docs.values()].filter((doc) => doc.kind === "later" && (!artifact || doc.targets.includes(subject.phase.name)));
  const answers = artifact ? state.threads.filter((thread) => thread.status === "answered" && thread.opener === subject.phase.owner) : [];
  return [...upstreamOf(subject), ...later.map((doc) => doc.path), ...answers.map((thread) => thread.path)];
}
// The identity of a required input in `state`, or undefined when the file is absent.
const identityIn = (state, path) => (state.docs.get(path) ?? state.threads.find((thread) => thread.path === path))?.identity;
// What a subject pins before later inputs: the intent for an approval; its phase's upstream artifacts for an artifact.
const upstreamOf = (subject) => subject.kind === "thread" ? [INTENT] : subject.phase.upstream;

// The required inputs of a subject that its certification leaves unpinned, or pins at an identity that differs from the
// current one.
export function staleInputs(state, subject) {
  return requiredInputs(state, subject).filter((input) => !subject.inputs.has(input) || subject.inputs.get(input) !== identityIn(state, input));
}

// The implementation is done when `notes.md`'s frontmatter `status` is `done`.
const implementationDone = (state) => state.docs.get(IMPLEMENTATION.path)?.values.get("status") === "done";

// A file's status: missing, stale (with the changed inputs), or fresh. `notes.md` is missing until it is done, and
// stale also, once the target reaches the implementation, while merging the base branch into the tip conflicts, with
// the paths that conflict.
function statusOf(state, path) {
  if (!state.docs.has(path) || (path === IMPLEMENTATION.path && !implementationDone(state))) return { state: "missing" };
  const stale = staleInputs(state, state.docs.get(path));
  const conflicts = path === IMPLEMENTATION.path && state.config.targetPhase >= IMPLEMENTATION.n ? state.baseConflicts() : [];
  return stale.length || conflicts.length ? { state: "stale", stale, ...(conflicts.length ? { "base-conflicts": conflicts } : {}) } : { state: "fresh" };
}

// The role an `open` thread awaits: its opener when its recipient wrote the last message, its recipient otherwise.
export function awaitedRole(thread) {
  if (thread.status !== "open") return null;
  return thread.messages.at(-1).author === thread.recipient ? thread.opener : thread.recipient;
}
const awaiting = (state, role) => state.threads.filter((thread) => awaitedRole(thread) === role).map((thread) => thread.path);

// The commit the last review of a review thread names: the one in its opener's last message.
const reviewedCommitOf = (thread) => thread.messages.findLast((message) => message.author === thread.opener).commit;
// The review council's review thread in `state`, or undefined when it has none.
const reviewOf = (state) => { const path = reviewThreadOf(state.threads.map((thread) => thread.path)); return state.threads.find((thread) => thread.path === path); };

// The review council's approval: its review thread, approved when it is an approval and fresh. An approval is
// stale on a changed required input, when the tip's code is not the approved commit's plus clean merges of the merge-base,
// or while a configured member is `absent` from its certification.
// One without certification has no code judged; one whose approved commit the clone lacks is no approval.
function approvalOf(state) {
  const latest = reviewOf(state);
  if (!latest || !isApproval(latest)) return { approved: false };
  const codeChanged = latest.approvedCommit !== null && state.codeChanged(latest.approvedCommit);
  if (codeChanged === null) return { approved: false };
  const stale = staleInputs(state, latest), absent = latest.members ? idsOf(state.config, "reviewer").filter((id) => !latest.members.includes(id)) : [];
  return { approved: !stale.length && !codeChanged && !absent.length, ...(stale.length ? { stale } : {}), ...(codeChanged ? { "code-changed": true } : {}),
    ...(absent.length ? { "new-members": absent } : {}) };
}

// The merge-base: of the tip with the pipeline configuration's base branch, the latest of the base branch the tip holds.
export function mergeBaseOf(root, baseBranch, tip) {
  const baseCommit = requireCommit(root, baseBranch, "base-branch");
  return gitText(root, ["merge-base", baseCommit, tip]) || fail(`no merge-base between ${baseBranch} and ${tip}`);
}

// The tree of merging the commit `theirs` into `ours`, as Git merges them, and the paths that conflict: the files Git
// leaves unmerged and the paths its `CONFLICT` messages name, which alone report a conflict that leaves no file
// unmerged. The tree holds conflict markers where files conflict. Only objects are written.
function mergeTree(root, ours, theirs) {
  let merged;
  try { merged = execFileSync("git", ["merge-tree", "--write-tree", "--name-only", "-z", ours, theirs], { cwd: root, encoding: "utf8", maxBuffer: Infinity, stdio: ["ignore", "pipe", "pipe"] }); }
  catch (error) {
    if (error.status !== 1 || !/^[0-9a-f]{40,64}\0/.test(error.stdout ?? "")) fail(`git merge-tree --write-tree (Git 2.38 or later) ${ours} ${theirs}: ${error.stderr?.toString().trim() || error.message}`);
    merged = error.stdout;
  }
  // `<tree>`, each unmerged file, an empty field, then each message as its path count, its paths, its type, and its text.
  const fields = merged.split("\0"), tree = fields[0], conflicts = new Set();
  let at = 1;
  for (; at < fields.length && fields[at] !== ""; at++) conflicts.add(fields[at]);
  for (at++; /^\d+$/.test(fields[at] ?? ""); at += Number(fields[at]) + 3)
    if (fields[at + Number(fields[at]) + 1].startsWith("CONFLICT")) for (const path of fields.slice(at + 1, at + 1 + Number(fields[at]))) conflicts.add(path);
  return { tree, conflicts: [...conflicts].sort() };
}
// Whether two tree-ishes differ outside the pipelines folder root.
function codeDiffers(root, a, b, pipelinesRoot) {
  try { execFileSync("git", ["diff", "--quiet", "--no-ext-diff", a, b, "--", ".", `:(top,exclude,literal)${pipelinesRoot}`], { cwd: root, stdio: ["ignore", "ignore", "pipe"] }); }
  catch (error) {
    if (error.status === 1) return true;
    fail(`git diff ${a} ${b}: ${error.stderr?.toString().trim() || error.message}`);
  }
  return false;
}

// `commit` merged with `base`, the merge-base or the base branch's tip: the merged tree, and the paths that conflict
// outside the pipelines folder root; conflicts inside it are ignored.
function mergedWithBase(root, commit, base, pipelinesRoot) {
  const { tree, conflicts } = mergeTree(root, commit, base);
  return { tree, conflicts: conflicts.filter((path) => !path.startsWith(`${pipelinesRoot}/`)) };
}
// The paths outside the pipelines folder root that conflict when the base branch is merged into the tip.
export function baseConflicts(root, baseBranch, tip, pipelinesRoot) {
  return mergedWithBase(root, tip, requireCommit(root, baseBranch, "base-branch"), pipelinesRoot).conflicts;
}
// Whether the tip's code outside the pipelines folder root differs from the approved commit's merged with the merge-base:
// a conflict outside the root, or any difference from the merged tree outside it. Null when the clone lacks the commit.
export function codeChanged(root, approved, mergeBase, tip, pipelinesRoot) {
  const commit = commitOf(root, approved);
  if (!commit) return null;
  if (commit === tip) return false;
  const { tree, conflicts } = mergedWithBase(root, commit, mergeBase, pipelinesRoot);
  return conflicts.length > 0 || codeDiffers(root, tree, tip, pipelinesRoot);
}

// The action for a phase whose owner has work, or null. Threads awaiting the owner are work in any phase; a missing or stale
// artifact only through the target.
function phaseAction(state, phase) {
  const inTarget = phase.n <= state.config.targetPhase, status = statusOf(state, phase.path), threads = awaiting(state, phase.owner);
  if (inTarget && status.state === "missing") return { action: "produce", target: phase.name, threads };
  if (!(inTarget && status.state === "stale") && !threads.length) return null;
  return { action: "respond", target: phase.name, threads, ...(inTarget && status.stale ? { changed: status.stale } : {}),
    ...(inTarget && status["base-conflicts"] ? { "base-conflicts": status["base-conflicts"] } : {}) };
}

// The review's action when it has work, or null: at target phase 4, no fresh approval; in any phase, a thread that awaits
// the reviewer.
function reviewAction(state) {
  const { approved, stale, ...reasons } = state.config.targetPhase === REVIEW_PHASE ? approvalOf(state) : { approved: true }, threads = awaiting(state, "reviewer");
  if (approved && !threads.length) return null;
  return { action: "review", threads, ...(stale ? { changed: stale } : {}), ...reasons };
}

// The phases from 1 through the target that are complete, ascending: each with every phase below it complete and its
// work done. Phases 1 to 3: the artifact fresh (`notes.md` done) and no thread awaiting its owner. Phase 4: the review
// approved and no thread awaiting the reviewer. None on a frontier naming a malformed file.
export function completePhases(state, entries) {
  if (entries[0].action === "malformed") return [];
  const done = (n) => {
    const phase = PHASES.find((each) => each.n === n);
    if (phase) return statusOf(state, phase.path).state === "fresh" && !awaiting(state, phase.owner).length;
    return approvalOf(state).approved && !awaiting(state, "reviewer").length;
  };
  const complete = [];
  for (let n = 1; n <= state.config.targetPhase && done(n); n++) complete.push(n);
  return complete;
}

// The frontier: every action of the first rule that holds.
export function frontier(state) {
  if (state.invalid.length) return state.invalid.map(({ path, reason }) => ({ action: "malformed", target: path, reason }));
  const escalations = state.threads.filter((thread) => thread.status === "escalated");
  if (escalations.length) return escalations.map((thread) => ({ action: "escalate", target: thread.path }));
  for (const phase of PHASES) {
    const action = phaseAction(state, phase);
    if (action) return [action];
  }
  return [reviewAction(state) ?? { action: "complete" }];
}

// --- check ------------------------------------------------------------------------

// A frontier entry as `rp check` prints it after `frontier `: `<action>[ <target>][: <reason>]`.
const frontierText = (entry) => `${[entry.action, entry.target].filter(Boolean).join(" ")}${entry.reason ? `: ${entry.reason}` : ""}`;

// A pipeline as `check` reads it, from the working tree or the commit `ref`: its files, its state, the tip, the merge-base
// at target phase 4, and the frontier.
async function inspect(root, folder, pipelinesRoot, ref) {
  const tip = ref ? requireCommit(root, ref, "--ref") : requireCommit(root, "HEAD", "HEAD");
  const where = ref ? `${ref}:${folder}` : folder;
  const pipeline = ref ? await readCommit(root, tip, folder) : readWorktree(root, folder);
  const state = readState(pipeline, where);
  const mergeBase = state.config.targetPhase === REVIEW_PHASE ? mergeBaseOf(root, state.config.baseBranch, tip) : null;
  const judged = new Map();
  state.codeChanged = (approved) => {
    if (!judged.has(approved)) judged.set(approved, codeChanged(root, approved, mergeBase, tip, pipelinesRoot));
    return judged.get(approved);
  };
  let conflicts;
  state.baseConflicts = () => conflicts ??= baseConflicts(root, state.config.baseBranch, tip, pipelinesRoot);
  return { pipeline, state, tip, mergeBase, frontier: frontier(state) };
}

async function cmdCheck(args) {
  const { root, rel } = locate(args._[0] ?? misused("check", "missing <pipeline folder>"));
  const { folder, pipelinesRoot } = pipelineFolder(rel, "check");
  const { state, tip, mergeBase, frontier: entries } = await inspect(root, folder, pipelinesRoot, args.ref);
  const target = state.config.targetPhase;
  const report = { pipeline: folder, tip, "target-phase": target, frontier: entries };
  if (!state.invalid.length) {
    report.phases = PHASES.filter((phase) => phase.n <= target).map((phase) => ({
      phase: phase.n,
      artifact: phase.name,
      path: phase.path,
      ...statusOf(state, phase.path),
    }));
    report.complete = completePhases(state, entries);
    if (target === REVIEW_PHASE) {
      report["net-change"] = `${mergeBase}..${tip}`;
      report.review = approvalOf(state);
    }
    report.threads = state.threads.map((thread) => ({ path: thread.path, status: thread.status, opener: thread.opener, recipient: thread.recipient,
      about: thread.about, awaits: awaitedRole(thread), "approved-commit": thread.approvedCommit }));
  }
  if (args.json) return process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  const lines = report.frontier.map((entry) => `frontier ${frontierText(entry)}`);
  const status = (entry) => entry.state === "stale" ? ["stale", ...entry.stale, ...(entry["base-conflicts"] ? ["base"] : [])].join(" ") : entry.state;
  for (const phase of report.phases ?? []) lines.push(`artifact ${phase.artifact} ${status(phase)}`);
  if (report["net-change"]) lines.push(`net-change ${report["net-change"]}`);
  const reasons = (review) => [...(review.stale ?? []), ...(review["code-changed"] ? ["code"] : []), ...(review["new-members"] ? ["members"] : [])];
  const approval = (review) => review.approved ? "approved" : reasons(review).length ? ["stale", ...reasons(review)].join(" ") : "unapproved";
  if (report.review) lines.push(`review ${approval(report.review)}`);
  for (const thread of report.threads ?? []) lines.push(`thread ${thread.path} ${thread.status}${thread.awaits ? ` awaits ${thread.awaits}` : ""}`);
  process.stdout.write(`${lines.join("\n")}\n`);
}

// --- certification ----------------------------------------------------------------

// The certification of `subject`, a landed artifact or approval parsed under `config`: its required inputs
// at their identities in the tree of the turn's commit `at`, and on an approval its approved commit and `members`. Only
// what it reads at `at` is validated: the intent, every later input (its `target` says whether it applies), the threads
// an artifact's owner opened to the person (their `status` says whether they apply), and what the subject pins before
// later inputs. One of those malformed, or a required input missing, stops it; a malformed thread yields null.
async function certificationOf(root, folder, config, subject, at, approvedCommit = null, members = null) {
  const upstream = upstreamOf(subject);
  const answers = subject.kind === "artifact" ? new RegExp(`^threads/\\d+-${subject.phase.owner}-${OWNERS.intent}-intent\\.md$`) : null;
  const reads = (path) => path === INTENT || kindOf(path).kind === "later" || upstream.includes(path) || Boolean(answers?.test(path));
  const state = parseFiles(await readCommit(root, at, folder, reads), `${at}:${folder}`, config, false);
  // With a thread malformed at `at`, the subject's required inputs are not known: it is not certified, and the turn
  // that follows the thread's repair certifies it.
  const invalid = state.invalid.filter((entry) => kindOf(entry.path).kind !== "thread");
  if (invalid.length) fail(`${at}:${folder}/${invalid[0].path}: ${invalid[0].reason}`);
  if (state.invalid.length) return null;
  const inputs = requiredInputs(state, subject).map((path) => `${path}@${identityIn(state, path) ?? fail(`cannot pin ${at}:${folder}/${path}: missing`)}`).sort();
  return Buffer.from(`${JSON.stringify({ inputs, ...(approvedCommit ? { "approved-commit": approvedCommit, ...(isDefault(members) ? {} : { members }) } : {}) }, null, 2)}\n`);
}

// Whether member ids are the one member `default`, which a certification leaves out.
const isDefault = (ids) => ids.length === 1 && ids[0] === "default";

// --- pipelines --------------------------------------------------------------------

// The origins an intent names, read through the file grammar (§ parseFile): each key of its frontmatter as
// `<key> <value>`, in the order written. An intent the grammar rejects is Invalid.
export function originsOf(bytes) {
  return [...parseFile(INTENT, kindOf(INTENT), bytes).values].map(([key, value]) => `${key} ${value}`);
}

// A pipeline folder is a folder of the pipelines folder root that holds the pipeline configuration. Any other content of the
// root, such as a project's pipeline tooling, is not a pipeline.
async function pipelineFoldersIn(root, entries) {
  const folders = entries.filter((entry) => entry.mode === "040000");
  const trees = await readTrees(root, folders.map((folder) => folder.oid));
  return folders.filter((folder) => trees.get(folder.oid).has(CONFIG));
}

// What discovery reads of a pipeline folder tree: its intent's origins. A pipeline whose intent is missing, not a regular
// file, or rejected by the file grammar stops the command, naming the intent and the reason; no other file is read.
async function discoverFolders(root, folders, where) {
  const trees = await readTrees(root, folders.map((folder) => folder.tree));
  const intentFolders = await readTrees(root, [...trees.values()].map((entries) => entries.get("0-intent")).filter((entry) => entry?.mode === "040000").map((entry) => entry.oid));
  const intents = folders.map((folder) => {
    const intentFolder = trees.get(folder.tree).get("0-intent");
    const intent = intentFolder?.mode === "040000" ? intentFolders.get(intentFolder.oid).get("intent.md") : null;
    if (!intent) fail(`pipelines: cannot read ${where(folder)}/${INTENT}: missing`);
    return REGULAR.includes(intent.mode) ? intent.oid : fail(`pipelines: cannot read ${where(folder)}/${INTENT}: not a regular file`);
  });
  const wanted = [...new Set(intents)];
  const blobs = new Map((await readObjects(root, wanted)).map((content, i) => [wanted[i], content]));
  return folders.map((folder, i) => {
    try { return { ...folder, origins: originsOf(blobs.get(intents[i])) }; }
    catch (error) { if (error instanceof Invalid) fail(`pipelines: ${where(folder)}/${INTENT}: ${error.message}`); throw error; }
  });
}

// Every live pipeline folder at a branch tip, and every merged one in the artifact base branch's tree, optionally filtered
// by issue.
async function cmdPipelines(args) {
  // The pipelines folder root: a folder inside a repository, which need not exist in its working tree.
  const given = args._[0] ?? misused("pipelines", "missing <pipelines folder root>");
  const { root, rel: pipelinesRoot } = locate(given);
  if (!pipelinesRoot) fail(`pipelines: the pipelines folder root is a folder inside the repository, not its root: ${given}`);
  if (existsSync(join(root, pipelinesRoot)) && !statSync(join(root, pipelinesRoot)).isDirectory()) fail(`pipelines: not a folder: ${given}`);
  const baseCommit = requireCommit(root, args.base ?? misused("pipelines", "--base <artifact base branch> is required"), "--base");
  // Every branch tip but a recorded branch's.
  const recorded = recordedBranchesOf(root);
  const refs = gitText(root, ["for-each-ref", "--format=%(objectname) %(objecttype) %(symref) %(refname)", "refs/heads", "refs/remotes"])
    .split("\n").filter(Boolean).map((line) => line.split(" ")).filter(([, type, symref, refname]) => type === "commit" && !symref && !(refname.startsWith("refs/heads/") && recorded.has(refname.slice("refs/heads/".length))))
    .map(([commit, , , refname]) => ({ commit, name: refname.replace(/^refs\/(?:heads|remotes)\//, "") }));
  // The pipelines folder root's tree at a list of commits, through one batch; a commit without it has none.
  const rootTrees = async (commits) => {
    const listing = gitText(root, ["cat-file", "--batch-check"], commits.map((commit) => `${commit}:${pipelinesRoot}\n`).join("")).split("\n");
    return commits.map((_, i) => listing[i]?.match(/^([0-9a-f]{40}|[0-9a-f]{64}) tree /)?.[1] ?? null);
  };
  // The folders under each root tree, every one or only the pipeline folders.
  const foldersOf = async (trees, pipelinesOnly = true) => {
    const read = await readTrees(root, trees.filter(Boolean));
    const all = trees.map((tree) => tree ? [...read.get(tree).values()].filter((entry) => entry.mode === "040000") : []);
    return pipelinesOnly ? Promise.all(all.map((entries) => pipelineFoldersIn(root, entries))) : all;
  };
  // Every tree id each folder had in the artifact base branch's history.
  const history = gitText(root, ["log", "--full-history", "--format=%H", baseCommit, "--", `:(top,literal)${pipelinesRoot}`]).split("\n").filter(Boolean);
  const seen = new Set((await foldersOf(await rootTrees([baseCommit, ...history]), false)).flat().map((entry) => `${entry.name}\0${entry.oid}`));
  const live = [];
  const tipFolders = await foldersOf(await rootTrees(refs.map((ref) => ref.commit)));
  for (const [i, ref] of refs.entries())
    for (const entry of tipFolders[i])
      if (!seen.has(`${entry.name}\0${entry.oid}`)) live.push({ state: "live", ref: ref.name, commit: ref.commit, folder: `${pipelinesRoot}/${entry.name}`, tree: entry.oid });
  const [baseFolders] = await foldersOf(await rootTrees([baseCommit]));
  const merged = baseFolders.map((entry) => ({ state: "merged", ref: args.base, commit: baseCommit, folder: `${pipelinesRoot}/${entry.name}`, tree: entry.oid }));
  const pipelines = await discoverFolders(root, [...live, ...merged], (pipeline) => `${pipeline.ref}:${pipeline.folder}`);
  const result = pipelines.filter((pipeline) => args.issue === null || pipeline.origins.includes(`issue ${args.issue}`))
    .map(({ state, ref, commit, folder, origins }) => ({ state, ref, commit, folder, origins }))
    .sort((a, b) => a.folder.localeCompare(b.folder) || a.state.localeCompare(b.state) || a.ref.localeCompare(b.ref));
  if (args.json) return process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  if (result.length) process.stdout.write(`${result.map((pipeline) => `${pipeline.state} ${pipeline.ref} ${pipeline.folder}`).join("\n")}\n`);
}

// --- the review head ----------------------------------------------------------------

// The messages of a review base and of a review head, which the review branch's are recognized by.
const REVIEW_BASE = "rp review base", REVIEW_HEAD = "rp review head";
const subjectOf = (root, commit) => gitText(root, ["log", "-1", "--format=%s", commit]);
const treeOf = (root, commit) => gitText(root, ["rev-parse", "--verify", "--quiet", `${commit}^{tree}`]);

// Runs git plumbing with its own index file, which never consults a working tree: building a tree depends on no
// worktree's index, HEAD, or files.
function gitWithIndex(root, index, args, input) {
  try { return execFileSync("git", args, { cwd: root, input, encoding: "utf8", env: { ...process.env, GIT_INDEX_FILE: index }, maxBuffer: Infinity, stdio: ["pipe", "pipe", "pipe"] }).trim(); }
  catch (error) { fail(`git ${args.join(" ")}: ${error.stderr?.toString().trim() || error.message}`); }
}
// `update-index -z --index-info` records: each entry at its path, or removed with mode 0, each ended by NUL so a path
// may hold any character.
const indexInfo = (entries, remove = false) => entries.map((entry) => `${remove ? "0" : entry.mode} ${remove ? "0".repeat(entry.oid.length) : entry.oid}\t${entry.path}\0`).join("");

// The tree of `commit` with the pipelines folder root replaced by `rootEntries`, every file it holds.
function treeWithRoot(root, index, commit, pipelinesRoot, rootEntries) {
  gitWithIndex(root, index, ["read-tree", commit]);
  const removed = lsTree(root, commit, `${pipelinesRoot}/`, true);
  const input = indexInfo(removed, true) + indexInfo(rootEntries);
  if (input) gitWithIndex(root, index, ["update-index", "-z", "--index-info"], input);
  return gitWithIndex(root, index, ["write-tree"]);
}

// The review base and the review head built from the pipeline tip: their trees, and `mergeBase`, the commit the review base
// sits on. The review base holds the merge-base's tree and the review head the tip's, each with the pipelines folder root
// replaced by the review's root: the tip's root without its pipeline folders, plus the review's view, the pipeline's
// `0-intent/` and the review council's threads with their folders. `git diff` between them is the net change, the root's
// tooling stays, and the review sees no pipeline but its own view. Built from commits alone; only tree objects are written.
async function reviewBuildOf(root, folder, pipelinesRoot, tip, mergeBase) {
  const view = lsTree(root, tip, `${folder}/`, true).filter((entry) => {
    const rel = entry.path.slice(folder.length + 1);
    return entry.type === "blob" && (rel.startsWith("0-intent/") || reviewerThreadOf(rel) || reviewerThreadOf(threadHolding(rel) ?? ""));
  });
  const rootEntries = lsTree(root, tip, `${pipelinesRoot}/`, false).map((entry) => ({ ...entry, name: entry.path.slice(pipelinesRoot.length + 1) }));
  const pipelines = new Set((await pipelineFoldersIn(root, rootEntries)).map((entry) => `${entry.path}/`));
  const kept = [...lsTree(root, tip, `${pipelinesRoot}/`, true).filter((entry) => ![...pipelines].some((prefix) => entry.path.startsWith(prefix))), ...view];
  const directory = mkdtempSync(join(tmpdir(), "rp-review-"));
  try {
    const index = join(directory, "index");
    return { mergeBase, reviewBase: treeWithRoot(root, index, mergeBase, pipelinesRoot, kept), reviewHead: treeWithRoot(root, index, tip, pipelinesRoot, kept) };
  } finally { rmSync(directory, { recursive: true, force: true }); }
}
// Whether `branchTip` is the review head `build` describes: on a review base, each holding its tree, on its merge-base.
function isBuilt(root, branchTip, build) {
  const reviewBase = commitOf(root, `${branchTip}^`);
  return subjectOf(root, branchTip) === REVIEW_HEAD && Boolean(reviewBase) && subjectOf(root, reviewBase) === REVIEW_BASE
    && treeOf(root, branchTip) === build.reviewHead && treeOf(root, reviewBase) === build.reviewBase && commitOf(root, `${reviewBase}^`) === build.mergeBase;
}
// The commit of a head, what a plan seats a role at: `{ commit }`, or a review head, `{ review: true, commit, ...build }`,
// whose commit is null until it is made from what `build` describes: its review base on the merge-base, and the review
// head on it.
function commitOfHead(root, head) {
  if (head.commit) return head.commit;
  const reviewBase = gitText(root, ["commit-tree", head.reviewBase, "-p", head.mergeBase, "-m", REVIEW_BASE]);
  return head.commit = gitText(root, ["commit-tree", head.reviewHead, "-p", reviewBase, "-m", REVIEW_HEAD]);
}
// A head as a plan's line names it.
const headText = (head) => head.review ? "review-head" : head.commit;
// The review head the review branch holds at `branchTip` or below it, on its first-parent line, or null when it holds none.
function reviewHeadOf(root, branchTip) {
  const head = gitText(root, ["rev-list", "--first-parent", "-n", "1", `--grep=^${REVIEW_HEAD}$`, branchTip]);
  const reviewBase = head && commitOf(root, `${head}^`);
  return reviewBase && subjectOf(root, reviewBase) === REVIEW_BASE ? head : null;
}
// The unlanded commits of a branch at `branchTip`: those that landing has not brought onto the tip `tip`. The review lands
// by cherry-pick: each commit `git cherry <tip> <branch tip>` marks `+`, other than a review base or a review head, and
// each merge commit the tip does not reach, which `git cherry` leaves out.
function unlandedOf(root, tip, branchTip) {
  const list = (args) => gitText(root, args).split("\n").filter(Boolean);
  return [...list(["rev-list", "--merges", branchTip, `^${tip}`]), ...list(["cherry", tip, branchTip]).filter((line) => line.startsWith("+ ")).map((line) => line.slice(2))
    .filter((commit) => ![REVIEW_BASE, REVIEW_HEAD].includes(subjectOf(root, commit)))];
}

// --- conventions --------------------------------------------------------------------

// The guardrails or resources of the pipeline configuration `config` a profile's assignment carries, each as
// `### <name>` over `- <field>: <text>`, with the text's later lines indented under its first and its placeholders
// expanded by `expand`.
function carriedOf(config, key, profile, expand) {
  const field = CARRIED.find(([name]) => name === key)[1];
  return Object.entries(config[key]).filter(([, entry]) => entry.profiles.includes(profile))
    .map(([name, entry]) => entryOf(name, field, expand(entry.text)));
}
const entryOf = (name, field, text) => `### ${name}\n\n- ${field}: ${text.split("\n").map((line, i) => i && line ? `  ${line}` : line).join("\n")}`;

// A text with each placeholder that names a pipeline fact or a declared variable replaced by its value in `values`, in
// one pass; each placeholder it keeps is added to `kept`.
const expandText = (text, values, kept) => text.replace(PLACEHOLDER, (placeholder, name) => {
  if (Object.hasOwn(values, name)) return values[name];
  kept.add(placeholder);
  return placeholder;
});

// --- templates ----------------------------------------------------------------------

// The assignment templates, in the skill folder beside this script.
const TEMPLATES = fileURLToPath(new URL("../templates/", import.meta.url));
// A path as one POSIX shell word: as written when every character in it is one a shell takes literally, else in single
// quotes, each quote in it closed, escaped, and reopened.
const shellWord = (path) => /^[A-Za-z0-9_.\/,:@%+-]+$/.test(path) ? path : `'${path.replaceAll("'", "'\\''")}'`;
// The command that runs this script, which a role's assignment states.
const RP = `node ${shellWord(fileURLToPath(import.meta.url))}`;
const SLOT = /\{\{([#^/]?)([^{}]*)\}\}/g;
const MARKER = /^\{\{([#^/])([a-z][a-z0-9-]*)\}\}$/;

// A value has something: a true flag, a non-empty text, or a list with an item.
const hasSomething = (value) => Array.isArray(value) ? value.length > 0 : Boolean(value);

// A template filled with `values`, each a text, a list of texts, or a flag (templates/README.md). Values are inserted
// as written and never read as template syntax. A template line that breaks the syntax, or a name without a value,
// stops the command, naming `where` and the line.
export function fill(template, values, where) {
  const lines = template.endsWith("\n") ? template.slice(0, -1).split("\n") : template.split("\n");
  const output = [], open = [];
  for (const [index, line] of lines.entries()) {
    const malformed = (reason) => fail(`${where}:${index + 1}: ${reason}`);
    const valueOf = (name) => Object.hasOwn(values, name) ? values[name] : malformed(`{{${name}}} has no value`);
    const marker = line.match(MARKER);
    if (marker) {
      const [, kind, name] = marker;
      if (kind !== "/") open.push({ name, kept: hasSomething(valueOf(name)) === (kind === "#") });
      else if (open.at(-1)?.name === name) open.pop();
      else malformed(`{{/${name}}} closes no open part`);
      continue;
    }
    let filled = "", last = 0;
    for (const slot of line.matchAll(SLOT)) {
      const [token, kind, name] = slot;
      if (kind) malformed(`${token} marks a part, which stands alone on its line`);
      if (!/^[a-z][a-z0-9-]*$/.test(name)) malformed(`${token} is no slot`);
      const value = valueOf(name), before = line.slice(last, slot.index);
      last = slot.index + token.length;
      if (typeof value === "string") { filled += before + value; continue; }
      if (!Array.isArray(value)) malformed(`{{${name}}} is a flag, which only a part tests`);
      if (last !== line.length) malformed(`{{${name}}} is a list, which ends its line`);
      const items = value.length ? value : ["none"];
      if (!`${filled}${before}`.trim()) filled += before + items.join(items.some((item) => item.includes("\n")) ? "\n\n" : "\n");
      else if (items.length === 1) filled += before + items[0];
      else filled = `${`${filled}${before}`.trimEnd()}\n${items.map((item) => `  - ${item.split("\n").join("\n    ")}`).join("\n")}`;
    }
    if (open.every((part) => part.kept)) output.push(filled + line.slice(last));
  }
  if (open.length) fail(`${where}: {{${open.at(-1).name}}} opens a part that is never closed`);
  return `${output.join("\n")}\n`;
}

// --- roles and assignments ----------------------------------------------------------

// The roles a thread file name names: both parties of each reading of `<n>-<opener>-<recipient>-<about>.md`.
function partiesOf(path) {
  const middle = basename(path).match(new RegExp(`^[1-9]\\d*-(.+)-(?:${Object.keys(OWNERS).join("|")})\\.md$`))?.[1] ?? "";
  const parties = new Set();
  for (let at = middle.indexOf("-"); at !== -1; at = middle.indexOf("-", at + 1))
    if (parseRole(middle.slice(0, at)) && parseRole(middle.slice(at + 1))) [middle.slice(0, at), middle.slice(at + 1)].forEach((party) => parties.add(party));
  return parties;
}
// A role's artifact: its phase and its path; null for the reviewer.
function artifactOf(role) {
  const phase = PHASES.find((each) => each.owner === role.profile);
  return phase ? { phase, path: phase.path } : null;
}
// The pipeline files a role writes: its artifact, and every thread whose file name names it.
const writes = (role, path) => path === artifactOf(role)?.path || (kindOf(path)?.kind === "thread" && partiesOf(path).has(role.name));
// The paths that lead to `rel`: the path itself and each folder that holds it.
const toward = (rel) => (path) => rel === path || rel.startsWith(`${path}/`);
// The paths that lead to the files a role writes: each such file and each folder that holds one.
const towardWrites = (role) => (path) => writes(role, path) || [artifactOf(role)?.path ?? "", "threads/"].some((rel) => rel.startsWith(`${path}/`));

// A role: its name and its profile, which are one, and its phase, its artifact's or review's.
const roleFor = (profile) => ({ name: profile, profile, phase: artifactOf({ profile })?.phase.n ?? REVIEW_PHASE });
// The roles of a run, and the one of a name, or undefined.
const ROLES = PROFILES.map(roleFor);
const roleNamed = (name) => ROLES.find((role) => role.name === name);
// Whether a role sits on a branch of its own, the review branch, and not on the pipeline branch.
const reviews = (role) => role.profile === "reviewer";
const branchOfRole = (pipelineBranch, role) => reviews(role) ? `${pipelineBranch}-review` : pipelineBranch;
// A role's supporting folder, from the pipeline folder.
const supportingOf = (artifact) => artifact.path.slice(0, -".md".length);
// The name of the role a frontier entry wakes: the reviewer, or the owner of the artifact it names; null for one that wakes
// nobody, or that names a malformed file, whose repair is of each role that writes it (§ repairOf).
function roleWoken({ action, target }) {
  if (action === "review") return "reviewer";
  return ["produce", "respond"].includes(action) ? PHASES.find((phase) => phase.name === target).owner : null;
}
// The turn a frontier entry gives the role it wakes: a producer's or the implementer's mode, the threads awaiting it, and
// the changed inputs of its artifact or of the review.
function turnOf(role, { action, threads, changed = [] }) {
  const mode = reviews(role) ? null : action === "respond" ? "Respond" : role.phase === IMPLEMENTATION.n ? "Implement" : "Produce";
  return { mode, threads, changed, malformed: [] };
}
// The turn that repairs the malformed files whose frontier entries are `malformed`.
const repairOf = (malformed) => ({ mode: "Respond", threads: [], changed: [], malformed });

// The ids of the members who gave the last review of the review thread `thread`: those its certification names, or else those
// the turn record holds for the commit that review names. When neither says, a council of one is taken to have given it,
// and of a council of several it is not known: null.
function giversOf(config, record, thread) {
  const { members, reviewed } = record.turns.reviewer ?? {}, ids = idsOf(config, "reviewer");
  return thread.members ?? (members && reviewed === reviewedCommitOf(thread) ? members : ids.length === 1 ? ids : null);
}
// The review council's later turn on its review thread, `open` or an approval: the thread, the commit whose code it last
// reviewed, an approval's approved commit or else the one its last review names, null when the clone lacks it; whether the
// thread's certification pins the inputs it read; and `covered`, whether every configured member gave that review. Null on
// a first turn: the council has no review thread, withdrew it, or the clone lacks the commit its approval last reviewed.
function laterTurnOf(root, state, record) {
  const latest = reviewOf(state);
  if (!latest || latest.status === "withdrawn") return null;
  const last = commitOf(root, latest.approvedCommit ?? reviewedCommitOf(latest));
  if (isApproval(latest) && !last) return null;
  const gave = giversOf(state.config, record, latest);
  return { thread: latest.path, last, certified: Boolean(latest.approvedCommit), covered: gave !== null && idsOf(state.config, "reviewer").every((id) => gave.includes(id)) };
}
// What the reviewer reads on its later turn `later` at the turn commit `tip`: its `diff`, outside the pipelines folder
// root, and the template values that say what the diff is. What the council has not reviewed: the turn commit against the
// commit it last reviewed merged with the merge-base, as an approval's freshness is judged (§ codeChanged), so a
// conflict's markers give way to its resolution; the paths that conflict are code that changed, whatever the diff shows of
// them. Without that commit in the clone, or with a member that did not give the last review, the whole change, from the
// review base.
function changeOf({ root, folder, pipelinesRoot, state }, turn, later, tip, reviewBase, mergeBase) {
  const whole = !later.last || !later.covered, { tree, conflicts } = whole ? { tree: reviewBase, conflicts: [] } : mergedWithBase(root, later.last, mergeBase, pipelinesRoot);
  const diff = gitBytes(root, ["diff", "--no-ext-diff", tree, tip, "--", ".", `:(top,exclude,literal)${pipelinesRoot}`]);
  // The inputs that changed since the council read them: those its approval's certification pins otherwise, or else those
  // that differ from the commit its last message names.
  const inputs = () => later.certified ? turn.changed : [...changedFiles(root, folder, later.last, tip)].filter((path) => path === INTENT || state.docs.get(path)?.kind === "later").sort();
  return { diff, changed: whole ? [] : inputs(), values: { "code-changed": diff.length > 0 || conflicts.length > 0, conflicts, "whole-change": whole, "new-member": whole && Boolean(later.last) } };
}

// The commit a changed input names: the latest commit of the role's branch at its turn commit `tip` at which the input
// has the identity `pinned`, its artifact's certification's pin, or at which it is absent when there is no pin. The diff
// from it to the turn commit shows what changed since the artifact last landed, whether or not that landing changed it.
function changedSince(root, folder, tip, input, pinned) {
  const commits = gitText(root, ["rev-list", tip]).split("\n");
  const objects = gitText(root, ["cat-file", "--batch-check=%(objectname)"], commits.map((commit) => `${commit}:${folder}/${input}\n`).join("")).split("\n");
  const at = objects.findIndex((object) => pinned === undefined ? object.endsWith(" missing") : /^[0-9a-f]{40,64}$/.test(object) && identityOf(object) === pinned);
  return at === -1 ? fail(`no commit of ${tip} holds ${folder}/${input} as its artifact's certification pins it`) : commits[at];
}

// The pipeline facts of a wake at its turn commit `tip`, and `expand(key)`, which expands the text carried as `key` for it,
// or by the values it is given instead; each placeholder that text keeps is in `keeps[key]`. A secretary's are its
// council's role's.
function factsOf({ root, folder, state: { config } }, wake, tip) {
  const { name, role, profile, member, worktree, branch } = wake;
  // The merge-base is that of the turn commit with the base branch.
  const facts = { "pipeline-slug": basename(folder), role: profile === SECRETARY ? role.name : name, profile: role.profile, member: member?.id ?? "", worktree, branch, "merge-base": mergeBaseOf(root, config.baseBranch, tip) };
  const variables = Object.fromEntries(Object.entries(config.variables).map(([variable, template]) => [variable, template.replace(PLACEHOLDER, (_, fact) => facts[fact])]));
  const keeps = {};
  return { facts, keeps, expand: (key) => (text, values = { ...facts, ...variables }) => expandText(text, values, keeps[key] ??= new Set()) };
}

// The files of a wake's assignment (templates/README.md), each as [path, contents]: the assignment, at
// `rp/<the wake's profile>.md` in its worktree's private git directory, and on the review's later turn the diff it reads
// beside it. `tip` is the turn commit, `reviewHead` the review council's review head, and `round` the round the wake is a
// seat of (§ applyPlan), or null. Everything is read and checked before anything is returned.
function assignmentOf(ctx, wake, tip, reviewHead, round = null) {
  const { root, folder, state, record } = ctx, { config } = state;
  const { role, member, turn, worktree, gitDir } = wake, secretary = wake.profile === SECRETARY;
  const at = (path) => join(worktree, folder, path);

  // The carried texts, expanded for the role; the round holds its own guardrails' expanded.
  const { facts, keeps, expand } = factsOf(ctx, wake, tip);
  // In a round, each guardrail it holds runs once, whatever the configuration says of it since, and a member applies the others.
  const shared = round && !secretary ? round.guardrails : [];
  const applied = Object.fromEntries(Object.entries(config.guardrails).filter(([name]) => !shared.some((each) => each.name === name)));
  const carried = {
    guardrails: carriedOf({ guardrails: applied }, "guardrails", role.profile, expand("guardrails")),
    resources: carriedOf(config, "resources", role.profile, expand("resources")),
    "commit-format": config.commitFormat === null ? "An imperative subject line." : expand("commit-format")(config.commitFormat),
    brief: member?.brief ? expand("brief")(member.brief) : "",
  };
  // A secretary's assignment and a reviewer's repair carry the commit format alone; every other, every carried text.
  const artifact = artifactOf(role);
  const repair = (secretary || !artifact) && turn.malformed.length > 0;
  const carries = secretary || repair ? ["commit-format"] : Object.keys(carried);
  const laterInputs = [...state.docs.values()].filter((doc) => doc.kind === "later" && (!artifact || doc.targets.includes(artifact.phase.name))).map((doc) => at(doc.path));
  // A member of a council of several writes in its own folder of the council folder.
  const own = round && !secretary ? pathsOf(round.folder).member(member.id) : null;
  const checks = own ? memberChecksOf(member, round) : null;
  const values = {
    ...facts, ...carried, council: Boolean(own), "once-rules": shared.filter(({ name }) => !(checks?.runner && checks.read.some(({ guardrail }) => guardrail === name))).map(({ name, text }) => entryOf(name, "rule", expand("guardrails")(text, {}))),
    facts: carries.some((key) => keeps[key]?.size) ? FACTS.map((name) => `- \`{${name}}\`: ${facts[name]}`.trimEnd()) : [],
    "turn-commit": tip,
    rp: RP,
    "base-branch": config.baseBranch,
    "subagent-model": modelsOf(config, role.profile, secretary ? SECRETARY : member.id)["subagent-model"] ?? "",
    "pipeline-folder": at(""), "pipeline-folder-arg": shellWord(at("")), intent: at(INTENT), spec: at(PHASES[0].path), "design-doc": at(PHASES[1].path),
    "later-inputs": laterInputs,
    "owner-answers": artifact ? requiredInputs(state, { kind: "artifact", phase: artifact.phase }).filter((path) => kindOf(path).kind === "thread").map(at) : [],
    "malformed-files": turn.malformed.map(frontierText),
  };
  const files = [];
  let templateName, later = null;
  if (artifact) {
    templateName = role.profile;
    const pins = state.docs.get(artifact.path)?.inputs ?? new Map();
    Object.assign(values, {
      mode: turn.mode,
      ...Object.fromEntries(["produce", "respond", "implement"].map((mode) => [mode, turn.mode.toLowerCase() === mode])),
      "supporting-folder": `${own ? join(own, basename(supportingOf(artifact))) : at(supportingOf(artifact))}/`,
      "changed-inputs": turn.changed.map((input) => `${at(input)} — changed since ${changedSince(root, folder, tip, input, pins.get(input))}`),
      threads: turn.threads.map(at),
      "base-conflicts": artifact.phase === IMPLEMENTATION ? state.baseConflicts() : [],
      "write-to": own ? join(own, basename(artifact.path)) : at(artifact.path),
    });
  } else {
    // The review head sits on its review base; the turn commit is the review head, or above it on a repair in
    // place.
    values["review-base"] = requireCommit(root, `${reviewHead}^`, `the review base of ${reviewHead}`);
    later = repair ? null : laterTurnOf(root, state, record);
    templateName = repair ? "reviewer-repair" : later ? "reviewer-later" : "reviewer-first";
    if (later) {
      const diff = join(gitDir, "rp", "reviewer.diff");
      const change = changeOf(ctx, turn, later, tip, values["review-base"], facts["merge-base"]);
      files.push([diff, change.diff]);
      Object.assign(values, { thread: at(later.thread), "thread-arg": shellWord(at(later.thread)), diff, "changed-inputs": change.changed.map(at), ...change.values });
    }
  }
  const filled = (name, given) => {
    const path = join(TEMPLATES, `${name}.md`);
    let template;
    try { template = readFileSync(path, "utf8"); } catch (error) { fail(`cannot read ${path}: ${error.message}`); }
    return fill(template, given, path);
  };
  const seated = round || secretary ? { ...seatValuesOf(wake, round, { artifact, at, later }), ...values } : values;
  const text = secretary ? filled(SECRETARY, { ...seated, ...secretaryValuesOf(wake, round, artifact) }) : own ? `${filled(templateName, seated)}\n${filled("council-member", { ...seated, ...memberValuesOf(wake, round, artifact, checks) })}` : artifact && artifact.phase !== IMPLEMENTATION ? `${filled(templateName, values)}\n${filled("producer-alone", values)}` : filled(templateName, values);
  files.unshift([join(gitDir, "rp", `${wake.profile}.md`), text]);
  return files;
}
// The values every seat of a council of several gets beside its role's: its round's, empty on a Repair, which belongs to
// none, and the kind of turn its council takes. Its role's values replace those of the same name.
function seatValuesOf({ name, role, turn }, round, { artifact, at, later }) {
  const none = { produce: false, respond: false, threads: [], thread: "", diff: "", "write-to": "" };
  return {
    ...none, seat: name,
    "council-thread": round ? pathsOf(round.folder).thread : "", "council-folder-arg": round ? shellWord(round.folder) : "",
    "earlier-rounds": round ? earlierRounds(round.folder) : [],
    artifact: round && turn.mode === "Respond" ? at(artifact.path) : "",
    review: reviews(role), "review-first": Boolean(round) && reviews(role) && !later, "review-later": Boolean(later),
  };
}
// What a member does with each guardrail that runs once: whether it is the first member, the `runner`; the records of those
// it is to `run`, which do not stand; and of those it is to `read`, all the others. A review's are known when the round
// opens; a producer council's come with each draft (council.mjs).
function memberChecksOf({ id }, { folder, members }) {
  const runner = id === runnerOf(members), checks = checksOf(folder), toRun = ({ stands }) => runner && !stands;
  return { runner, run: checks.filter(toRun), read: checks.filter((check) => !toRun(check)) };
}
// A member's own, with what `memberChecksOf` gives.
function memberValuesOf({ member }, { folder, members, guardrails }, artifact, { runner, run, read }) {
  const named = ({ guardrail, folder: record }) => `${guardrail} — ${record}`;
  return {
    "other-members": members.filter((id) => id !== member.id).join(", "),
    "member-folder": pathsOf(folder).member(member.id),
    "published-supporting-folder": artifact ? supportingOf(artifact) : "",
    runner, "once-run": run.map(named), "once-read": read.map(named),
    "once-drafts": artifact ? guardrails.map(({ name }) => name) : [],
  };
}
// A secretary's own: of each member, all it takes to start it.
function secretaryValuesOf({ role }, round, artifact) {
  const paths = round && pathsOf(round.folder);
  return {
    members: round ? round.seats.map(({ name, member, profile, model, subagentModel, worktree, assignment }) => [`### ${member.id}`, "", `- Instance name: ${round.pipeline} ${profile} ${member.id}`, `- Profile: ${profile}`,
      `- Model: ${model ?? "the orchestrator's"}`, ...(subagentModel ? [`- Subagent model: ${subagentModel}`] : []), `- Worktree: ${worktree}`, `- Assignment: ${assignment}`, `- Folder: ${paths.member(member.id)}`].join("\n")) : [],
    mechanics: round?.mechanics ?? "",
    "council-folder": round?.folder ?? "", draft: paths?.draft ?? "", map: paths?.map ?? "",
    documents: artifact ? [artifact.path, `${supportingOf(artifact)}/`] : [],
  };
}
// How a secretary starts and wakes its members in the agentic coding tool `tool`: the sections of the skill's file
// for that tool that say how the orchestrator does it with its roles.
const TOOLS = fileURLToPath(new URL("../tools/", import.meta.url)), MECHANICS = ["Spawn", "Resume", "Find a role after a compaction", "Turn end"];
function mechanicsOf(tool) {
  const known = readdirSync(TOOLS).filter((name) => name.endsWith(".md")).map((name) => name.slice(0, -".md".length)).sort();
  if (!known.includes(tool)) misused("next", `${tool ? `--tool names no tool: ${tool}` : "--tool <tool> is required while a council of several members takes its turn"}: one of ${known.join(", ")}`);
  const path = join(TOOLS, `${tool}.md`), sections = readFileSync(path, "utf8").split(/^(?=## )/m);
  return MECHANICS.map((name) => `#${(sections.find((section) => section.startsWith(`## ${name}\n`)) ?? fail(`cannot read ${path}: it has no section ${name}`)).trimEnd()}`).join("\n\n");
}
// The profile's guardrails that a council runs `once`, each `{ name, text }`.
const onceOf = (config, profile) => Object.entries(config.guardrails).filter(([, entry]) => entry.once && entry.profiles.includes(profile)).map(([name, { text }]) => ({ name, text }));

// --- turn record ------------------------------------------------------------------

// The turn record of a pipeline branch, in the repository's common git directory, so it outlives the pipeline
// worktree: `folder`, the pipeline folder; `turns`, by name, the latest turn of each woken role and of each seat of a
// council of several; `woke`, the phases of the roles the last applied step woke; `complete`, the
// phases complete when it was applied; `reported`, the phases its landings reported; `round`, the open round of a
// council of several, or null; and `councils`, the folder of the councils' folders, or null. `start` creates it and
// `close` removes it: while it exists, the pipeline is this machine's.
//
// A turn holds its `worktree` and its turn `commit`. A turn that lands commits also holds their `branch`, and the review's
// its `review-head`; without a `branch` it is a seat's in a round, a member's worktree being on no branch. The turn of a
// council's role taken in a round names its council folder as `round`. The reviewer's also holds `member`, the id of the
// one member that takes it alone, and `members`, the ids of those who gave the last review that landed, with `reviewed`,
// the commit that review names.
//
// The open round holds its council's `role`, its council `folder`, `tip`, the pipeline tip it opened on, and `landing`, the
// tip its landing is moving the pipeline branch to. While it is open, `woke` holds its phase, and `complete` and `reported`
// are those of the step that opened it.
const recordsFolderOf = (root) => join(realpathSync(gitText(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"])), "rp-turns");
const recordPath = (root, pipelineBranch) => join(recordsFolderOf(root), `${pipelineBranch}.json`);
const NO_RECORD = { folder: null, turns: {}, woke: [], complete: [], reported: [], round: null, councils: null };
// The turn record of `pipelineBranch`, or an empty one, its `folder` null, when no file is at its path. One that cannot be read or
// is malformed stops the command, naming it.
function readRecord(root, pipelineBranch) {
  const path = recordPath(root, pipelineBranch);
  let bytes;
  try { bytes = readFileSync(path); }
  catch (error) { if (error.code === "ENOENT" && !lstatOf(path)) return structuredClone(NO_RECORD); fail(`cannot read ${path}: ${error.message}`); }
  const malformed = (reason) => fail(`${path}: ${reason}`);
  let data;
  try { data = JSON.parse(bytes.toString("utf8")); } catch (error) { malformed(`not valid JSON: ${error.message}`); }
  objectAt(data, "turn record", malformed, Object.keys(NO_RECORD));
  const text = (value, at) => { if (typeof value !== "string" || !value) malformed(`${at}: must be a non-empty string`); };
  const phases = (value, at) => { if (!Array.isArray(value) || !value.every((n) => Number.isInteger(n) && n >= 1 && n <= REVIEW_PHASE)) malformed(`${at}: must be a list of phases`); };
  text(data.folder, "folder");
  for (const key of ["woke", "complete", "reported"]) phases(data[key], key);
  for (const [name, turn] of Object.entries(objectAt(data.turns, "turns", malformed))) {
    const at = entryName("turns", name), role = parseRole(name);
    if (!role || role.profile === "owner") malformed(`${at}: names no role`);
    objectAt(turn, at, malformed, ["worktree", "branch", "commit", "review-head", "round", "member", "members", "reviewed"]);
    for (const key of ["worktree", ...(role.seat === null || "branch" in turn ? ["branch"] : []), ...["round", "member"].filter((each) => each in turn)]) text(turn[key], `${at}.${key}`);
    if (!isHash(turn.commit)) malformed(`${at}.commit: must be a full commit hash`);
    const lands = role.profile === "reviewer" && "branch" in turn;
    if (lands ? !isHash(turn["review-head"]) : "review-head" in turn) malformed(`${at}.review-head: ${lands ? "must be a full commit hash" : "is only on a reviewer's turn"}`);
    if ("members" in turn) {
      rosterOf(turn.members, `${at}.members`, malformed);
      if (!NAMED_COMMIT.test(turn.reviewed)) malformed(`${at}.reviewed: must be the commit a message names`);
    }
  }
  if (data.councils) text(data.councils, "councils");
  if (data.round) {
    const { role, folder, tip, landing } = objectAt(data.round, "round", malformed, ["role", "folder", "tip", "landing"]);
    if (!COUNCIL_ROLES.includes(role)) malformed(`round.role: must be one of ${COUNCIL_ROLES.join(", ")}`);
    text(folder, "round.folder");
    for (const [key, value] of [["tip", tip], ...(landing === undefined ? [] : [["landing", landing]])]) if (!isHash(value)) malformed(`round.${key}: must be a full commit hash`);
  }
  return { ...structuredClone(NO_RECORD), ...data };
}
// The turn record of the pipeline branch `pipelineBranch` read for the pipeline folder `folder`. One that names another
// pipeline folder stops `command`.
function recordOf(root, pipelineBranch, folder, command) {
  const record = readRecord(root, pipelineBranch);
  if (record.folder !== null && record.folder !== folder) fail(`${command}: ${pipelineBranch} is the pipeline branch of ${record.folder}, not ${folder}`);
  return record;
}
function writeRecord(root, pipelineBranch, record) {
  const path = recordPath(root, pipelineBranch);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`);
}

// The turn the record holds under a role's name, with the tip of its branch, null when the branch is gone, and `holds`,
// whether it holds the turn commit: only then is the turn, and a branch other than the pipeline branch, the pipeline's.
// Null when the record holds no such turn, or a seat's in a round, on no branch.
function recordedTurnOf(root, record, name) {
  const turn = record.turns[name];
  if (!turn?.branch) return null;
  const tip = commitOf(root, `refs/heads/${turn.branch}`);
  return { turn, tip, holds: Boolean(tip && commitOf(root, turn.commit) && isAncestor(root, turn.commit, tip)) };
}

// The mark of the worktree made for the member `name` of a council of several: a file of its private git directory, which
// goes when the worktree goes, naming the pipeline branch and the member.
const markPath = (gitDir) => join(gitDir, "rp-member"), markOf = (pipelineBranch, name) => `${pipelineBranch} ${name}\n`;
// The worktree of the member `name` of a council of several: the one the turn record gives it, while it carries its mark;
// null when none is there, or someone else's. It is moved and removed with whatever it holds, so one whose folder is
// missing, that is no worktree of its own, or that has a branch checked out stops `command`.
function memberWorktreeOf(root, pipelineBranch, record, name, command) {
  const path = record.turns[name]?.worktree, held = path && worktreesOf(root).find((each) => each.path && realOf(each.path).real === path);
  if (!held) return null;
  if (!existsSync(path)) fail(`the worktree of ${name} is missing: ${path}: restore it, or run git worktree prune`);
  if (!lstatOf(join(path, ".git"))) fail(`${command}: ${path}, the worktree of ${name}, holds no .git: remove it and run git worktree prune, then plan again`);
  const mark = markPath(gitDirOf(path));
  if (!lstatOf(mark)?.isFile() || readFileSync(mark, "utf8") !== markOf(pipelineBranch, name)) return null;
  if (held.branch) fail(`${command}: ${path}, the worktree of ${name}, has ${held.branch} checked out, and a member's is on no branch: remove that worktree, then plan again`);
  return path;
}

// The branches the repository's pipelines have beside their pipeline branches: each one a turn record holds a turn on, as
// `recordedTurnOf` takes it.
function recordedBranchesOf(root) {
  const folder = recordsFolderOf(root), branches = new Set();
  let names;
  try { names = readdirSync(folder, { recursive: true }); }
  catch (error) { if (error.code === "ENOENT") return branches; fail(`cannot read ${folder}: ${error.message}`); }
  // A record is read as `readRecord` reads it, whatever its file type; a folder holds the records of branches under it.
  for (const name of names.map(posix).filter((each) => each.endsWith(".json") && !lstatSync(join(folder, each)).isDirectory())) {
    const pipelineBranch = name.slice(0, -".json".length), record = readRecord(root, pipelineBranch);
    for (const [role, { branch }] of Object.entries(record.turns)) if (branch && branch !== pipelineBranch && recordedTurnOf(root, record, role).holds) branches.add(branch);
  }
  return branches;
}

// --- landing ------------------------------------------------------------------------

// The message of a commit `rp land` makes: its subject in the landing commit format of the pipeline configuration
// `config`, or the subject alone.
const landingMessage = (config, subject) => config.landingCommitFormat === null ? subject
  : config.landingCommitFormat.replace(PLACEHOLDER, (placeholder, name) => name === "subject" ? subject : placeholder);
// What a commit names a certified file by.
const nounOf = (subject) => subject.kind === "thread" ? "review approval" : subject.phase.noun;

// The pipeline files that differ between two commits, by pipeline-relative path.
const changedFiles = (root, folder, from, to) => new Set(gitBytes(root, ["diff", "--name-only", "--no-renames", "-z", from, to, "--", `:(top,literal)${folder}/`])
  .toString("utf8").split("\0").filter(Boolean).map((path) => path.slice(folder.length + 1)).filter((rel) => kindOf(rel)));

// `commit` picked onto `onto` as `git cherry-pick` picks it, from commits alone: its change from its first parent merged
// into `onto`'s tree, with its author and message. The paths that conflict, when they do.
function pick(root, onto, commit) {
  const parent = requireCommit(root, `${commit}^`, `the parent of ${commit}`);
  // A commit of `onto`'s tree on that parent: merging `commit` into it merges the change alone.
  const ours = gitText(root, ["commit-tree", treeOf(root, onto), "-p", parent, "-m", "rp pick"]);
  const { tree, conflicts } = mergeTree(root, ours, commit);
  if (conflicts.length) return { conflicts };
  const [name, email, date] = gitText(root, ["log", "-1", "--format=%an%x00%ae%x00%ad", "--date=raw", commit]).split("\0");
  const raw = gitBytes(root, ["cat-file", "commit", commit]);
  const env = { ...process.env, GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_AUTHOR_DATE: date };
  return { commit: gitText(root, ["commit-tree", tree, "-p", onto], raw.subarray(raw.indexOf("\n\n") + 2), env) };
}

// A commit on `parent` whose tree is the parent's with each [path, bytes, mode] of `files` written, or removed when its
// bytes are null, with `message`: a regular file without a mode, its bytes as they are, or with `filtered` as `git add`
// would store them.
function commitFiles(root, parent, files, message, { filtered = false } = {}) {
  const directory = mkdtempSync(join(tmpdir(), "rp-land-"));
  try {
    const index = join(directory, "index");
    gitWithIndex(root, index, ["read-tree", parent]);
    gitWithIndex(root, index, ["update-index", "-z", "--index-info"], files.map(([path, bytes, mode = "100644"]) => bytes === null ? `0 ${"0".repeat(parent.length)}\t${path}\0`
      : `${mode} ${gitText(root, ["hash-object", "-w", filtered ? `--path=${path}` : "--no-filters", "--stdin"], bytes)}\t${path}\0`).join(""));
    return gitText(root, ["commit-tree", gitWithIndex(root, index, ["write-tree"]), "-p", parent, "-m", message]);
  } finally { rmSync(directory, { recursive: true, force: true }); }
}

// What landing a role's turn brings onto the pipeline tip, built from commits alone: `landed`, the commit the pipeline
// branch would reach, and `changed`, the pipeline files the turn's unlanded commits change; or `refused`, why it cannot
// land: the paths that conflict, or a merge commit, which a pick cannot bring. The unlanded commits of the review branch
// after its review head `since` are picked one by one, and none of the commits that built the review head. A role in the
// pipeline worktree brings nothing: its commits after its turn commit `since` are on the tip already.
function bringOf(ctx, role, branch, branchTip, since) {
  const { root, folder, tip } = ctx;
  if (!reviews(role)) return { landed: tip, changed: changedFiles(root, folder, since, tip) };
  const unlanded = new Set(unlandedOf(root, tip, branchTip));
  if (!unlanded.size) return { landed: tip, changed: new Set() };
  let landed = tip;
  for (const commit of gitText(root, ["rev-list", "--reverse", `${since}..${branchTip}`]).split("\n").filter((each) => unlanded.has(each))) {
    if (gitText(root, ["rev-list", "--parents", "-n", "1", commit]).split(" ").length > 2) return { refused: `${branch} holds the merge commit ${commit}, which landing cannot pick: take it out of the branch` };
    const picked = pick(root, landed, commit);
    if (picked.conflicts) return { refused: `landing ${branch} conflicts on ${picked.conflicts.join(", ")}` };
    landed = picked.commit;
  }
  return { landed, changed: changedFiles(root, folder, since, branchTip) };
}
// The pipeline as the pipeline branch would hold it after `bring`, and the malformed files it brings there, as frontier
// entries.
async function landingOf(ctx, bring) {
  const where = `${bring.landed}:${ctx.folder}`;
  const pipeline = await readCommit(ctx.root, bring.landed, ctx.folder);
  const state = readState(pipeline, where);
  return { pipeline, state, rejected: state.invalid.filter((entry) => bring.changed.has(entry.path)).map(({ path, reason }) => ({ action: "malformed", target: path, reason })) };
}

// --- next and land ------------------------------------------------------------------

// Where `next` and `land` work: the pipeline worktree `root`, its pipeline branch, the main checkout's root, against which
// a relative worktree folder root resolves, and the turn record; and with it the pipeline as `check` reads it from the
// working tree.
function placeOf(args, command) {
  const { root, rel } = locate(args._[0] ?? misused(command, "missing <pipeline folder>"));
  const { folder, pipelinesRoot } = pipelineFolder(rel, command);
  const pipelineBranch = pipelineBranchOf(root, command);
  return { root, folder, pipelinesRoot, pipelineBranch, main: mainOf(root, command), record: recordOf(root, pipelineBranch, folder, command) };
}
const contextOf = async (place) => ({ ...place, ...(await inspect(place.root, place.folder, place.pipelinesRoot, null)) });
// The main checkout's root: the first worktree `git worktree list` records.
const mainOf = (root, command) => realpathSync(worktreesOf(root)[0].path ?? fail(`${command}: the repository has no main checkout`));
// The worktree that has `branch` checked out, or null.
function worktreeOf(root, branch) {
  const path = worktreesOf(root).find((each) => each.branch === branch)?.path;
  if (path && !existsSync(path)) fail(`the worktree of ${branch} is missing: ${path}: restore it, or run git worktree prune`);
  return path ? realpathSync(path) : null;
}
// The path of the worktree `rp` creates for `branch`: `<worktree folder root>/<branch>`, a relative root against the
// main checkout's.
const worktreePathOf = (main, config, branch) => join(resolve(main, config.worktreeFolderRoot), branch);
// What a worktree or a branch is for when it is the pipeline's, where the review's names its role.
const PIPELINE_SEAT = { name: "pipeline" };
// A worktree's private git directory, which holds its assignment folder, `rp/`.
const gitDirOf = (worktree) => realpathSync(gitText(worktree, ["rev-parse", "--path-format=absolute", "--git-dir"]));
// The private git directory `git worktree add` gives a new worktree at `path`: `worktrees/<its folder name>` in the
// common git directory, the name numbered from 1 while it is taken, or `reserved` for another worktree of the plan.
function newGitDirOf(root, path, reserved) {
  const common = realpathSync(gitText(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"]));
  let gitDir = join(common, "worktrees", basename(path));
  for (let n = 1; existsSync(gitDir) || reserved.has(gitDir); n++) gitDir = join(common, "worktrees", `${basename(path)}${n}`);
  reserved.add(gitDir);
  return gitDir;
}

// The path of the worktree `rp` creates for a member of a council of several.
const MEMBER_WORKTREE = { "spec-producer": "spec", "design-doc-producer": "design-doc", reviewer: "review" };
const memberPathOf = (main, config, pipelineBranch, role, id) => realOf(worktreePathOf(main, config, `${pipelineBranch}-${MEMBER_WORKTREE[role.profile]}-${id}`)).real;
// The folder of the pipeline's councils: the one the turn record holds, or the one its first round creates.
const COUNCILS_FOLDER = ".council";
const councilsFolderOf = ({ main, record, pipelineBranch }, config) => record.councils ?? realOf(join(resolve(main, config.worktreeFolderRoot), COUNCILS_FOLDER, pipelineBranch)).real;

// The round the turn record holds open, and what comes next in it (council.mjs § nextStep): null when it holds none, or
// one that is over.
function openRoundOf(record, config) {
  if (!record.round) return null;
  const role = roleNamed(record.round.role), members = idsOf(config, role.profile), next = nextStep(record.round.folder, members);
  return next.action === "over" ? null : { ...readRound(record.round.folder), ...record.round, role, members, next, opening: false };
}

// The step's plan (README.md § `next`), its frontier lines in `entries`: a review that ended its turn without landing, or
// a council's confirmed draft, to land first; a council that is `stalled`; or the worktrees, branches, assignments, and
// woken roles the frontier dispatches, a review under repair's beside them, or the secretary of the open round, whatever the
// frontier. `seats` are the members a woken secretary starts, `round` is their round, and `held` says that the open one goes
// on behind the plan.
async function planOf(ctx) {
  const { root, folder, pipelinesRoot, tip, state, frontier: entries, pipelineBranch, record, main } = ctx, { config } = state;
  const plan = { ...noActions(), entries, land: [], stalled: null, fix: [], seats: [], wakes: [], started: [], round: null, held: false };

  // The review branch holding unlanded commits is never moved back or rebuilt: its turn lands, or its author repairs what
  // its landing would reject. A round's turn on it holds no commit.
  const reviewer = roleFor("reviewer"), reviewBranch = branchOfRole(pipelineBranch, reviewer), reviewTip = commitOf(root, `refs/heads/${reviewBranch}`);
  let rejected = [];
  if (reviewTip && unlandedOf(root, tip, reviewTip).length) {
    const author = [roleNameOf(reviewer.name, SECRETARY), reviewer.name].find((name) => {
      const recorded = recordedTurnOf(root, record, name);
      return recorded?.holds && recorded.turn.branch === reviewBranch && !recorded.turn.round;
    }) ?? fail(`next: ${reviewBranch} holds commits the pipeline branch lacks, and no turn of ${reviewer.name} on it is recorded: bring them onto the pipeline branch, or delete the branch`);
    const bring = bringOf(ctx, reviewer, reviewBranch, reviewTip, reviewHeadOf(root, reviewTip) ?? fail(`next: ${reviewBranch} holds commits the pipeline branch lacks, and no review head`));
    if (!bring.refused) ({ rejected } = await landingOf(ctx, bring));
    if (!rejected.length) return { ...plan, land: [author] };
  }

  const malformed = entries[0].action === "malformed", open = malformed ? null : openRoundOf(record, config);
  plan.held = malformed || Boolean(open);
  if (open) {
    plan.entries = [open.frontier];
    if (open.next.action === "land") return { ...plan, round: open, land: [open.role.name] };
    if (open.next.action === "stalled") return { ...plan, round: open, stalled: `${open.role.name} ${open.folder}: ${open.next.reason}` };
  }

  // A role's seat, for `name`, who sits in it: the pipeline worktree; or for the review its worktree on the review branch,
  // left as it stands without a `head` and otherwise at it.
  const reserved = new Set();
  const seat = (role, name, head) => {
    if (!reviews(role)) return { worktree: root, branch: pipelineBranch, gitDir: gitDirOf(root) };
    const branch = reviewBranch, worktree = worktreeOf(root, branch);
    if (head && !(reviewTip && head.commit === reviewTip)) plan.branches.push({ branch, action: reviewTip ? "move" : "create", head, worktree, from: reviewTip });
    if (worktree) return { worktree, branch, gitDir: gitDirOf(worktree) };
    const path = worktreePathOf(main, config, branch), gitDir = newGitDirOf(root, path, reserved);
    plan.creations.push({ role: { name }, branch, path, gitDir });
    return { worktree: path, branch, gitDir };
  };
  // A member's seat: its worktree at the round's commit, on no branch, returned to it when the round opens. What is
  // at its path and is not the member's (§ memberWorktreeOf) stops the plan, before anything is recorded.
  const memberSeat = (role, name, id, { head, opening }) => {
    const branch = branchOfRole(pipelineBranch, role), held = memberWorktreeOf(root, pipelineBranch, record, name, "next");
    if (held && opening) plan.moves.push({ role: { name }, path: held, head });
    if (held) return { worktree: held, branch, gitDir: gitDirOf(held) };
    const path = memberPathOf(main, config, pipelineBranch, role, id);
    if (lstatOf(path)) fail(`next: something is at ${path}, where the worktree of ${name} goes: move or remove it, then plan again`);
    const gitDir = newGitDirOf(root, path, reserved);
    plan.creations.push({ role: { name }, path, gitDir, head });
    return { worktree: path, branch, gitDir };
  };
  // The review head built from the pipeline tip, which the review branch may hold already.
  const reviewHead = async () => {
    const build = await reviewBuildOf(root, folder, pipelinesRoot, tip, ctx.mergeBase ?? mergeBaseOf(root, config.baseBranch, tip));
    return { review: true, ...build, commit: reviewTip && isBuilt(root, reviewTip, build) ? reviewTip : null };
  };
  const wake = (fields, carriesResources, among = plan.wakes) => among.push({ ...fields, assignment: join(fields.gitDir, "rp", `${fields.profile}.md`),
    ...(({ model, "subagent-model": subagentModel }) => ({ model, subagentModel }))(modelsOf(config, fields.role.profile, fields.profile === SECRETARY ? SECRETARY : fields.member.id)),
    resources: carriesResources ? Object.entries(config.resources).filter(([, entry]) => entry.profiles.includes(fields.role.profile)).map(([name]) => name) : [] });
  // A role's turn outside any round: its one member's; or for a council of several, whose files alone bring it here, a
  // Repair by its secretary. Two secretaries never share a worktree: the lower phase's comes first.
  const alone = async (role, turn, inPlace = false) => {
    const secretary = isCouncil(config, role.profile), profile = secretary ? SECRETARY : role.profile, name = secretary ? roleNameOf(role.name, SECRETARY) : role.name;
    if (secretary && !reviews(role) && plan.wakes.some((each) => each.profile === SECRETARY && each.worktree === root)) return;
    const place = seat(role, name, reviews(role) && !inPlace ? await reviewHead() : null);
    const [member] = secretary ? [null] : membersOf(config, role.profile);
    wake({ name, profile, role, member, turn, inPlace, ...place }, !secretary && !(reviews(role) && turn.malformed.length));
  };
  // A round: its secretary, woken, and the members it starts.
  const convene = (round) => {
    const { role, members, head } = round, turn = turnOf(role, round.frontier), held = { role, turn, inPlace: false, seated: true };
    for (const id of members) {
      const name = roleNameOf(role.name, id);
      wake({ ...held, name, profile: role.profile, member: membersOf(config, role.profile).find((member) => member.id === id), ...memberSeat(role, name, id, round) }, true, plan.seats);
    }
    const name = roleNameOf(role.name, SECRETARY);
    wake({ ...held, name, profile: SECRETARY, member: null, ...seat(role, name, reviews(role) ? head : null) }, false);
    plan.round = round;
  };

  if (rejected.length && entries[0].action !== "escalate") await alone(reviewer, repairOf(rejected), true);
  const role = open ? open.role : roleNamed(roleWoken(entries[0])), free = (each) => !(rejected.length && reviews(each));
  if (malformed) {
    for (const writer of ROLES.filter(free)) {
      const files = entries.filter((entry) => writes(writer, entry.target));
      if (files.length) await alone(writer, repairOf(files));
    }
    plan.fix = entries.filter((entry) => !ROLES.some((writer) => writes(writer, entry.target)));
  } else if (role && free(role)) {
    if (open) convene({ ...open, head: { review: reviews(role), commit: open.commit } });
    else if (!isCouncil(config, role.profile)) await alone(role, turnOf(role, entries[0]));
    else {
      const members = idsOf(config, role.profile);
      convene({ role, members, frontier: entries[0], tip, folder: newRoundFolder(join(councilsFolderOf(ctx, config), role.name)), opening: true,
        head: reviews(role) ? await reviewHead() : { review: false, commit: tip } });
    }
  }
  plan.started = phasesOf(plan.wakes).filter((n) => !record.woke.includes(n));
  return plan;
}
// The phases of the woken roles, ascending.
const phasesOf = (wakes) => [...new Set(wakes.map((wake) => wake.role.phase))].sort((a, b) => a - b);

// What a plan does to worktrees and branches (§ actionLines), nothing yet: `next`, `start`, and `close` each fill in theirs.
const noActions = () => ({ removals: [], branches: [], creations: [], moves: [], councils: null, closing: [] });
// The lines of what a plan does to worktrees and branches: the hooks to fire before applying it, its actions in the
// order applying carries them out, and the hooks to fire after. A branch names its hooks only with the role it is for.
// The `closing` removals come after every other action. A member's worktree is on no branch: its line names the commit it
// is at.
function actionLines(plan) {
  const removals = [...plan.removals, ...plan.closing];
  const hooks = (moment) => [...removals.map(({ role, path }) => `hook ${moment}-removing-worktree ${role.name} ${path}`),
    ...plan.branches.filter((branch) => branch.role).map(({ role }) => `hook ${moment}-creating-branch ${role.name}`),
    ...plan.creations.map(({ role, path }) => `hook ${moment}-creating-worktree ${role.name} ${path}`)];
  const remove = ({ role, path }) => `remove-worktree ${role.name} ${path}`;
  return { before: hooks("before"), after: hooks("after"), actions: [...plan.removals.map(remove),
    ...plan.branches.map((branch) => branch.action === "delete" ? `delete-branch ${branch.branch}` : `${branch.action}-branch ${branch.branch} ${branch.head ? headText(branch.head) : branch.target}`),
    ...plan.creations.map(({ role, branch, path, head }) => `create-worktree ${role.name} ${branch ?? headText(head)} ${path}`),
    ...plan.moves.map(({ role, path, head }) => `move-worktree ${role.name} ${headText(head)} ${path}`),
    ...(plan.councils ? [`remove-council ${plan.councils}`] : []), ...plan.closing.map(remove)] };
}

// A plan's lines, in the order the orchestrator acts on them (README.md § `next`).
function planLines(plan) {
  const lines = plan.entries.map((entry) => `frontier ${frontierText(entry)}`);
  // The hooks around the landing of the review council's turn.
  const landing = (name) => name === "reviewer" ? [`hook before-landing-review ${name}`, `hook after-landing-review ${name}`] : [];
  if (plan.land.length) return [...lines, ...plan.land.flatMap((name) => { const [before, after] = landing(name); return [before, `land ${name}`, after].filter(Boolean); })];
  if (plan.stalled) return [...lines, `stalled ${plan.stalled}`];
  lines.push(...plan.fix.map((entry) => `fix ${frontierText(entry)}`));
  for (const wake of plan.wakes) lines.push(...(wake.inPlace ? wake.turn.malformed : []).map((entry) => `repair ${wake.name} ${frontierText(entry)}`));
  const { before, actions, after } = actionLines(plan);
  lines.push(...before, ...actions, ...after, ...plan.started.map((n) => `hook phase-started ${n}`));
  const facts = (verb, { name, profile, role, member, seated, model, subagentModel, worktree, assignment, resources }) => Object.entries({
    profile, member: seated && member?.id, model, "subagent-model": verb === "member" && subagentModel, phase: role.phase, worktree, assignment })
    .filter(([, value]) => value).map(([key, value]) => `${verb} ${name} ${key} ${value}`).concat(resources.map((resource) => `${verb} ${name} resource ${resource}`));
  // The hooks around a secretary's spawning go around its members' too, as it starts them.
  const spawning = (moment, seats) => seats.map(({ name }) => `hook ${moment}-spawning-agent ${name}`);
  for (const wake of plan.wakes) {
    const seats = wake.seated ? plan.seats : [];
    lines.push(...spawning("before", [wake, ...seats]), ...facts("wake", wake), ...seats.flatMap((seat) => facts("member", seat)), ...spawning("after", [wake, ...seats]), ...landing(wake.name));
  }
  return lines;
}

// Carries out one action of applying `command`'s plan. A failed action stops the command, naming the action and its
// reason; the actions before it stay done, and a plan computed again holds only what remains.
const actOf = (command) => async (what, action) => {
  try { return await action(); }
  catch (error) { if (error instanceof RpError) fail(`${command} --apply: ${what}: ${error.message}`); throw error; }
};
// The files a worktree holds that its branch lacks, modified or untracked, whatever the repository's status
// configuration shows; files Git ignores aside.
const strayFilesOf = (worktree) => gitBytes(worktree, ["status", "--porcelain", "--untracked-files=all", "--no-renames", "-z"]).toString("utf8").split("\0").filter(Boolean).map((entry) => entry.slice(3));
// A plan never removes a worktree that holds stray files, but for a member's, which is disposable: they stop `command`
// while it plans, before any hook fires, naming each such worktree with its files.
function refuseStrayRemovals(command, plan) {
  const held = [...plan.removals, ...plan.closing].filter(({ disposable }) => !disposable).map(({ path }) => [path, strayFilesOf(path)]).filter(([, files]) => files.length);
  if (held.length) fail(`${command}: worktrees to remove hold files their branches lack: commit or delete them, then plan again:\n${held.map(([path, files]) => `${path}: ${files.join(", ")}`).join("\n")}`);
}
// Removes a worktree, unless it holds stray files and is not `disposable`.
function removeWorktree(root, { path, disposable }) {
  const stray = disposable ? [] : strayFilesOf(path);
  if (stray.length) fail(`it holds files its branch does not: ${stray.join(", ")}`);
  gitText(root, ["worktree", "remove", ...(disposable ? ["--force"] : []), path]);
}
// Carries out what a plan does to worktrees and branches, from the worktree `root`, in order: worktree removals, branch
// deletions, creations, and moves, worktree creations, the return of members' worktrees to a round's commit, the removal of
// the councils' folder, and the closing removals. Each turn on a branch it deletes leaves
// the turn record of `pipelineBranch` as the branch goes, so no later branch of that name is taken for the pipeline's.
async function applyActions(root, plan, act, pipelineBranch) {
  for (const removal of plan.removals) await act(`remove-worktree ${removal.path}`, () => removeWorktree(root, removal));
  for (const { branch } of plan.branches.filter((each) => each.action === "delete")) await act(`delete-branch ${branch}`, () => {
    gitText(root, ["branch", "--quiet", "-D", branch]);
    const record = readRecord(root, pipelineBranch), turns = Object.entries(record.turns);
    if (!turns.some(([, turn]) => turn.branch === branch)) return;
    try { writeRecord(root, pipelineBranch, { ...record, turns: Object.fromEntries(turns.filter(([, turn]) => turn.branch !== branch)) }); }
    catch (error) { fail(`the branch is deleted, and its turn stays in the turn record: ${error.message}`); }
  });
  for (const branch of plan.branches.filter((each) => each.action !== "delete"))
    await act(`${branch.action}-branch ${branch.branch}`, () => {
      const target = branch.head ? commitOfHead(root, branch.head) : branch.target;
      if (branch.action === "create") gitText(root, ["branch", "--quiet", ...(branch.upstream ? ["--track", branch.branch, branch.upstream] : ["--no-track", branch.branch, target])]);
      else if (branch.worktree) gitText(branch.worktree, ["reset", "--quiet", "--keep", target]);
      else gitText(root, ["update-ref", `refs/heads/${branch.branch}`, target, branch.from]);
    });
  for (const { role, path, branch, gitDir, head } of plan.creations)
    await act(`create-worktree ${path}`, () => {
      gitText(root, ["worktree", "add", "--quiet", ...(branch ? [path, branch] : ["--detach", path, commitOfHead(root, head)])]);
      if (gitDirOf(path) !== gitDir) fail(`its private git directory is ${gitDirOf(path)}, not ${gitDir}`);
      if (branch) return;
      // A member's is the pipeline's once Git has made it and it is marked and recorded: what is at its path before is not.
      writeFileSync(markPath(gitDir), markOf(pipelineBranch, role.name));
      const record = readRecord(root, pipelineBranch);
      writeRecord(root, pipelineBranch, { ...record, turns: { ...record.turns, [role.name]: { worktree: path, commit: plan.round.commit, round: plan.round.folder } } });
    });
  // What a member left in its worktree goes, but for the files Git ignores.
  for (const { path, head } of plan.moves)
    await act(`move-worktree ${path}`, () => {
      gitText(path, ["checkout", "--quiet", "--force", "--detach", commitOfHead(root, head)]);
      gitText(path, ["clean", "--quiet", "-ffd"]);
    });
  if (plan.councils) await act(`remove-council ${plan.councils}`, () => rmSync(plan.councils, { recursive: true, force: true }));
  for (const removal of plan.closing) await act(`remove-worktree ${removal.path}`, () => removeWorktree(root, removal));
}
// What the reviewer's recorded turn holds of the last review that landed, which each of its later turns keeps.
const lastReviewIn = ({ members, reviewed } = {}) => members ? { members, reviewed } : {};
// Carries out a step's plan: what it does to worktrees and branches, the round it opens, each woken role's assignment and
// that of each member a woken secretary starts, with the tool `tool`, and the turn record. A plan that names a turn to land
// or a stalled council changes nothing.
async function applyPlan(ctx, plan, tool) {
  const { root, folder, state, frontier: entries, pipelineBranch, record } = ctx, { config } = state, { round } = plan;
  const act = actOf("next"), save = (data) => act("write the turn record", () => writeRecord(root, pipelineBranch, data));
  if (plan.land.length || plan.stalled) return;
  const mechanics = round && mechanicsOf(tool);
  // Every assignment of a round is written from the pipeline its commit holds, under today's configuration.
  const opened = round && parseFiles(await readCommit(root, round.tip, folder), `${round.tip}:${folder}`, config, true);
  if (opened?.invalid.length) fail(`next --apply: the round reads the pipeline at ${round.tip}, whose ${opened.invalid[0].path} is malformed: ${opened.invalid[0].reason}: commit its repair, then plan again`);
  if (round?.opening) {
    // The members' worktrees the record holds already are this round's before they move, and the round is recorded before its
    // folder is made: a round without its folder is over.
    round.commit = await act("build the review head", () => commitOfHead(root, round.head));
    const places = plan.moves.map(({ role, path }) => [role.name, { worktree: path, commit: round.commit, round: round.folder }]);
    await save({ ...record, folder, turns: { ...record.turns, ...Object.fromEntries(places) } });
  }
  await applyActions(root, plan, act, pipelineBranch);
  if (round?.opening) {
    const { role, tip, commit } = round, { turns } = readRecord(root, pipelineBranch);
    const worktree = reviews(role) ? worktreeOf(root, branchOfRole(pipelineBranch, role)) : root;
    turns[role.name] = { worktree, branch: branchOfRole(pipelineBranch, role), commit, ...(reviews(role) ? { "review-head": commit } : {}), round: round.folder, ...lastReviewIn(turns[role.name]) };
    await save({ ...record, folder, turns, complete: completePhases(state, entries), reported: [], round: { role: role.name, folder: round.folder, tip }, councils: councilsFolderOf(ctx, config) });
  }
  // The seats' round, as their assignments are written from it.
  let seated = null;
  if (round) {
    ctx = { ...ctx, state: opened };
    // The guardrails that run once, as the runner is given them. The round keeps the texts it opened with.
    const { role, members, commit } = round, id = runnerOf(members), runner = plan.seats.find(({ member }) => member.id === id);
    const { expand } = factsOf(ctx, runner, commit), guardrails = onceOf(config, role.profile).map((each) => ({ ...each, text: expand("guardrails")(each.text) }));
    if (round.opening) {
      const own = `${folder}/threads`, sameFiles = (a, b) => Boolean(commitOf(root, a)) && !gitBytes(root, ["diff", "--name-only", a, b, "--", ".", `:(top,exclude,literal)${own}`]).length;
      await act(`open the round ${round.folder}`, () => openRound(round.folder, { role: role.name, pipeline: join(root, folder), commit, members, frontier: round.frontier, guardrails }, sameFiles));
    }
    seated = { folder: round.folder, members, guardrails: readRound(round.folder).guardrails, seats: plan.seats, mechanics, pipeline: basename(folder) };
    await act(`wake the secretary of ${round.folder}`, () => wakeSecretary(round.folder));
  }
  const current = readRecord(root, pipelineBranch), turns = { ...current.turns };
  for (const wake of [...plan.seats, ...plan.wakes])
    await act(`write ${wake.assignment}`, () => {
      const { name, role, member, turn, worktree, branch, inPlace } = wake;
      const tip = wake.seated ? round.commit : requireCommit(worktree, "HEAD", "HEAD");
      const reviewHead = !reviews(role) ? null : wake.seated ? tip : reviewHeadOf(root, tip) ?? fail(`${worktree} is at ${tip}, which holds no review head`);
      for (const [path, contents] of assignmentOf(ctx, wake, tip, reviewHead, wake.seated ? seated : null)) {
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, contents);
      }
      if (wake.seated) { turns[name] = { worktree, commit: tip, round: round.folder }; return; }
      // Who gives the review: the member that takes the turn, not one that repairs a file.
      const last = current.turns[name] ?? {}, gives = !turn.malformed.length ? member?.id : inPlace ? last.member : null;
      turns[name] = { worktree, branch, commit: tip, ...(reviewHead ? { "review-head": reviewHead, ...(gives ? { member: gives } : {}), ...lastReviewIn(last) } : {}) };
    });
  const kept = round || plan.held ? current.round : null;
  await save({ ...current, folder, turns, round: kept, woke: phasesOf([...plan.wakes, ...(kept ? [{ role: roleNamed(kept.role) }] : [])]),
    ...(kept ? {} : { complete: completePhases(state, entries), reported: [] }) });
}

// Prints the step's plan, changing nothing (README.md § `next`); with `--apply`, also carries it out, unless it names
// turns to land first.
async function cmdNext(args) {
  const ctx = await contextOf(placeOf(args, "next"));
  const plan = await planOf(ctx);
  process.stdout.write(`${planLines(plan).join("\n")}\n`);
  if (args.apply) await applyPlan(ctx, plan, args.tool);
}

// --- start and close -----------------------------------------------------------------

// The bytes of the file `--config` names, against the process directory, or of standard input for `-`.
function configBytesOf(args) {
  const given = args.config ?? misused("start", "--config <file | -> is required");
  try { return readFileSync(given === "-" ? 0 : resolve(process.cwd(), given)); }
  catch (error) { fail(`start: cannot read ${given === "-" ? "standard input" : given}: ${error.message}`); }
}

// The remote-tracking ref of each remote that holds `branch`: the first that resolves of those the remote's fetch
// refspecs map `refs/heads/<branch>` to, none for a remote whose negative refspec excludes it.
function remoteRefsOf(root, branch) {
  const source = `refs/heads/${branch}`, remotes = new Map();
  let specs = "";
  try { specs = gitText(root, ["config", "--get-regexp", "^remote\\..*\\.fetch$"]); } catch (error) { if (!(error instanceof RpError)) throw error; }
  // What a refspec side with at most one `*` matches of `ref`: the text the `*` stands for, "" without one, else null.
  const matched = (pattern, ref) => {
    const [before, after] = pattern.split("*");
    if (after === undefined) return pattern === ref ? "" : null;
    return ref.length >= before.length + after.length && ref.startsWith(before) && ref.endsWith(after) ? ref.slice(before.length, ref.length - after.length) : null;
  };
  for (const line of specs.split("\n").filter(Boolean)) {
    const at = line.indexOf(" "), remote = line.slice("remote.".length, at - ".fetch".length), spec = line.slice(at + 1);
    const held = remotes.get(remote) ?? remotes.set(remote, { refs: [], excluded: false }).get(remote);
    if (spec.startsWith("^")) { if (matched(spec.slice(1), source) !== null) held.excluded = true; continue; }
    const [from, to] = spec.replace(/^\+/, "").split(":"), star = matched(from, source);
    if (to && star !== null) held.refs.push(to.replace("*", () => star));
  }
  return [...remotes.values()].filter((held) => !held.excluded).map((held) => held.refs.find((ref) => commitOf(root, ref))).filter(Boolean);
}
// `config.json` in the pipeline folder of the pipeline worktree: a regular file, or absent, under folders, or absent
// ones, of the worktree itself, so writing it writes nothing outside the worktree.
function configPathOf(worktree, folder) {
  let at = worktree;
  for (const part of folder.split("/")) {
    at = join(at, part);
    if (lstatOf(at) && !lstatOf(at).isDirectory()) fail(`cannot write ${join(worktree, folder, CONFIG)}: ${at} is not a folder`);
  }
  const path = join(at, CONFIG);
  return !lstatOf(path) || lstatOf(path).isFile() ? path : fail(`cannot write ${path}: not a regular file`);
}

// Starts a run (README.md § `start`): prints the plan that gives the pipeline its branch, its worktree, and the pipeline
// configuration `--config` holds, then the pipeline folder in that worktree; with `--apply`, also carries it out.
async function cmdStart(args) {
  const { root, rel } = locate(args._[0] ?? misused("start", "missing <pipeline folder>"));
  const { folder } = pipelineFolder(rel, "start");
  const branch = args.branch ?? misused("start", "--branch <pipeline branch> is required");
  try { gitText(root, ["check-ref-format", "--branch", branch]); } catch (error) { if (error instanceof RpError) fail(`start: --branch names no branch: ${branch}`); throw error; }
  const bytes = configBytesOf(args);
  const config = parseConfig(bytes, (reason) => fail(`start: --config: ${reason}`));
  const record = recordOf(root, branch, folder, "start");
  const plan = noActions();
  // The branch starts where a remote holds it, else at the base branch.
  if (!commitOf(root, `refs/heads/${branch}`)) {
    const held = remoteRefsOf(root, branch);
    if (!held.length && commitOf(root, `refs/remotes/${branch}`)) fail(`start: --branch names a remote-tracking branch: ${branch}: pass the branch's own name, without its remote's`);
    if (held.length > 1) fail(`start: several remotes hold ${branch}: ${held.join(", ")}: create the branch from the one the pipeline lives in`);
    plan.branches.push({ branch, action: "create", role: PIPELINE_SEAT, upstream: held[0] ?? null, target: held.length ? commitOf(root, held[0]) : requireCommit(root, config.baseBranch, "base-branch") });
  }
  let worktree = worktreeOf(root, branch);
  // What the pipeline worktree holds as config.json: its file, or the blob the commit it is created at holds.
  let current = null;
  if (!worktree) {
    worktree = worktreePathOf(mainOf(root, "start"), config, branch);
    plan.creations.push({ role: PIPELINE_SEAT, branch, path: worktree, gitDir: newGitDirOf(root, worktree, new Set()) });
    try { current = gitBytes(root, ["cat-file", "blob", `${plan.branches[0]?.target ?? commitOf(root, `refs/heads/${branch}`)}:${folder}/${CONFIG}`]); }
    catch (error) { if (!(error instanceof RpError)) throw error; }
  }
  let path;
  try { path = configPathOf(worktree, folder); } catch (error) { if (error instanceof RpError) fail(`start: ${error.message}`); throw error; }
  if (lstatOf(path)) current = readFileSync(path);
  const written = Boolean(current?.equals(bytes));
  const { before, actions, after } = actionLines(plan);
  process.stdout.write(`${[...before, ...actions, ...(written ? [] : [`write-config ${path}`]), ...after, `pipeline-folder ${join(worktree, folder)}`].join("\n")}\n`);
  if (!args.apply) return;
  const act = actOf("start");
  await applyActions(root, plan, act, branch);
  if (record.folder === null) await act("write the turn record", () => { try { writeRecord(root, branch, { ...NO_RECORD, folder }); } catch (error) { fail(error.message); } });
  if (!written) await act(`write-config ${path}`, () => {
    configPathOf(worktree, folder);
    try { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, bytes); }
    catch (error) { fail(error.message); }
  });
  // A stalled council goes on: its secretary is woken again, or its round is over (council.mjs § continueRound).
  if (record.round) await act(`continue the round ${record.round.folder}`, () => { if (!continueRound(record.round.folder)) writeRecord(root, branch, { ...record, round: null }); });
}

// Whether every commit of a recorded turn's branch, at `branchTip`, has landed on the tip `tip`. The review's land by
// cherry-pick (§ unlandedOf); any other's, only when the pipeline branch reaches them.
const allLanded = (root, tip, turn, branchTip) => turn["review-head"] ? !unlandedOf(root, tip, branchTip).length : isAncestor(root, branchTip, tip);
// What `close` removes (README.md § `close`): nothing while the pipeline branch has no turn record, as this machine then
// holds nothing `rp start` made for it. A recorded turn on a branch other than the pipeline branch is the pipeline's while
// its branch holds its commit (§ recordedTurnOf). Closing removes each such turn's worktree, deletes each such branch whose
// commits have landed (§ allLanded), then each member's worktree and the councils' folder, and last removes the pipeline worktree
// unless that is the main checkout. `gone` names each such turn whose branch no longer exists.
function closingOf(args) {
  const { root, rel } = locate(args._[0] ?? misused("close", "missing <pipeline folder>"));
  const { folder } = pipelineFolder(rel, "close");
  const pipelineBranch = args.branch ?? misused("close", "--branch <pipeline branch> is required");
  const main = mainOf(root, "close"), record = recordOf(root, pipelineBranch, folder, "close");
  const plan = noActions(), gone = [];
  if (record.folder === null) return { main, pipelineBranch, plan, record, gone };
  const tip = commitOf(root, `refs/heads/${pipelineBranch}`) ?? fail(`close: the pipeline branch ${pipelineBranch} does not exist`);
  const seat = worktreeOf(root, pipelineBranch);
  const registered = worktreesOf(root).map((each) => each.path).filter((path) => path && existsSync(path)).map((path) => realpathSync(path));
  for (const [name, turn] of Object.entries(record.turns).filter(([, { branch }]) => branch && branch !== pipelineBranch)) {
    const recorded = recordedTurnOf(root, record, name), worktree = worktreeOf(root, turn.branch);
    if (!recorded.tip) gone.push(name);
    if (!recorded.holds) continue;
    if (worktree !== turn.worktree && registered.includes(turn.worktree)) fail(`close: ${turn.worktree} no longer has ${turn.branch} checked out: check it out there, or remove that worktree`);
    // A round's turn and a Repair can sit on the one review branch, where the secretary sits.
    if (worktree && !plan.removals.some(({ path }) => path === worktree)) plan.removals.push({ role: { name: turn.round ? roleNameOf(name, SECRETARY) : name }, path: worktree });
    if (!plan.branches.some(({ branch }) => branch === turn.branch) && allLanded(root, tip, turn, recorded.tip)) plan.branches.push({ branch: turn.branch, action: "delete" });
  }
  for (const name of Object.keys(record.turns).filter((each) => !record.turns[each].branch && parseRole(each).seat !== SECRETARY)) {
    const path = memberWorktreeOf(root, pipelineBranch, record, name, "close");
    if (path) plan.removals.push({ role: { name }, path, disposable: true });
  }
  if (record.councils && existsSync(record.councils))
    plan.councils = record.councils.endsWith(join(sep, COUNCILS_FOLDER, pipelineBranch)) ? record.councils : fail(`close: the turn record gives ${record.councils} as the councils' folder of ${pipelineBranch}: correct it in ${recordPath(root, pipelineBranch)}`);
  if (seat && seat !== main) plan.closing.push({ role: PIPELINE_SEAT, path: seat });
  return { main, pipelineBranch, plan, record, gone };
}
// Prints what closing the pipeline removes; with `--apply`, first takes out of the turn record each turn
// whose branch is gone, so no branch made later under its name is taken for it, then removes what it printed,
// from the main checkout, and last keeps in the turn record only the turns whose branches it keeps,
// removing the record when none remain.
async function cmdClose(args) {
  const { main, pipelineBranch, plan, record, gone } = closingOf(args);
  refuseStrayRemovals("close", plan);
  const { before, actions, after } = actionLines(plan);
  process.stdout.write([...before, ...actions, ...after].map((line) => `${line}\n`).join(""));
  if (!args.apply) return;
  const act = actOf("close"), recording = (what, action) => act(what, () => { try { action(); } catch (error) { if (error instanceof RpError) throw error; fail(error.message); } });
  if (gone.length) await recording("write the turn record", () => writeRecord(main, pipelineBranch, { ...record, turns: Object.fromEntries(Object.entries(record.turns).filter(([name]) => !gone.includes(name))) }));
  await applyActions(main, plan, act, pipelineBranch);
  const left = readRecord(main, pipelineBranch);
  if (left.folder === null) return;
  const kept = Object.entries(left.turns).filter(([name, { branch }]) => branch !== pipelineBranch && recordedTurnOf(main, left, name)?.holds);
  if (kept.length) await recording("write the turn record", () => writeRecord(main, pipelineBranch, { ...left, turns: Object.fromEntries(kept), round: null, councils: null }));
  else await recording("remove the turn record", () => rmSync(recordPath(main, pipelineBranch), { force: true }));
}

// Lands a role's recorded turn (README.md § `land`): verifies it, brings its commits onto the pipeline branch, certifies
// what it landed, and commits, then prints the phases its landing made complete. Every check comes before the pipeline
// branch moves, so a stop lands nothing. A secretary's turn in a round lands nothing: it ends.
async function cmdLand(args) {
  const place = placeOf(args, "land"), { root, record } = place;
  const name = args.role ?? misused("land", "--role <role> is required"), { profile, seat } = parseRole(name) ?? {}, turn = record.turns[name];
  const role = roleNamed(profile) ?? misused("land", `--role names no role: ${name}`);
  if (seat !== null && turn && !turn.branch) return seat === SECRETARY ? endTurn(turn.round) : misused("land", `--role names a member, whose turns its secretary sees to: ${name}`);
  const ctx = await contextOf(place);
  if (turn?.round) return landRound(ctx, role);
  const recorded = recordedTurnOf(root, record, name) ?? fail(`land: no turn of ${name} is recorded: rp next --apply records each role it wakes`);
  // A turn on a branch is the role's own, or the Repair of its council's secretary.
  if (seat !== null && seat !== SECRETARY) misused("land", `--role names no role: ${name}`);
  const { tip: branchTip } = recorded, { branch } = turn;
  if (!branchTip) fail(`land: ${turn.worktree}: its branch ${branch} does not exist`);
  if (!recorded.holds) fail(`land: ${turn.worktree}: ${branch} does not hold the turn commit ${turn.commit}`);
  const bring = bringOf(ctx, role, branch, branchTip, reviews(role) ? turn["review-head"] : turn.commit);
  if (bring.refused) fail(`land: ${turn.worktree}: ${bring.refused}`);
  // A turn that repairs a file leaves the review with the members who gave it, and a secretary's, which read no input,
  // leaves the artifact's certification as it was.
  const landed = await certifiedLanding(ctx, { role, where: turn.worktree, bring, read: seat === null ? turn.commit : null, givers: (thread) => turn.member ? [turn.member] : giversOf(ctx.state.config, record, thread) });
  await finishLanding(ctx, landed, bringsReview(bring.changed) && turn.member ? { reviewers: [turn.member] } : {});
}
// Whether pipeline files a landing brings hold a message of the review council in its review thread.
const bringsReview = (changed) => [...changed].some((rel) => reviewerThreadOf(rel)?.review);

// The commit the pipeline branch would reach with what the turn of `role` brings, `bring`, certified: its artifact at
// `read`, the commit its turn read, left out when `read` is null; and each approval it brings at the review head its
// reviewer read, with the pipeline commit that holds it as its approved commit and `givers(thread)` as the members who
// gave it. An approval whose review head does not resolve, whose code there is not that commit's, or whose givers are
// not known lands uncertified, any certification its path held removed, as is that of a review thread the turn brings
// open or withdrawn. `where` names the turn in messages.
async function certifiedLanding(ctx, { role, where, bring, read, givers }) {
  const { root, folder, pipelinesRoot } = ctx;
  const { pipeline, state, rejected } = await landingOf(ctx, bring);
  if (rejected.length) fail(`land: ${where}: the turn brings malformed files:\n${rejected.map(frontierText).join("\n")}`);
  const subjects = [], uncertified = [];
  const artifact = artifactOf(role), doc = read && artifact && state.docs.get(artifact.path);
  const certificate = doc && await certificationOf(root, folder, state.config, doc, read);
  if (certificate) subjects.push([doc, certificate]);
  for (const thread of state.threads.filter((each) => isReview(each) && bring.changed.has(each.path))) {
    const head = isApproval(thread) && commitOf(root, reviewedCommitOf(thread)), members = givers(thread);
    if (head && members && !codeDiffers(root, head, bring.landed, pipelinesRoot)) subjects.push([thread, await certificationOf(root, folder, state.config, thread, head, bring.landed, members)]);
    else if (pipeline.certification(thread.path)) uncertified.push(thread);
  }
  const certified = subjects.filter(([subject, bytes]) => !pipeline.certification(subject.path)?.equals(bytes));
  const files = [...certified, ...uncertified.map((subject) => [subject, null])].map(([subject, bytes]) => [`${folder}/${certificationPath(subject.path)}`, bytes]);
  const subject = [certified.length && `certify ${certified.map(([each]) => nounOf(each)).join(" and ")}`,
    uncertified.length && `remove the certification of ${uncertified.map(nounOf).join(" and ")}`].filter(Boolean).join(", and ");
  return files.length ? commitFiles(root, bring.landed, files, landingMessage(ctx.state.config, `${subject[0].toUpperCase()}${subject.slice(1)}`)) : bring.landed;
}
// Moves the pipeline branch to `landed`, unless it holds it, and prints the phases complete there that were not when the
// step was applied and that no earlier landing of it reported. The pipeline as `rp check` will read it is read before the
// branch moves. `reviewers` are the members who gave the review it lands. With `round`, it is the open round's landing:
// the record names it before the branch moves, so one interrupted after that is finished and not made again, and holds
// no round after.
async function finishLanding(ctx, landed, { reviewers = null, round = false } = {}) {
  const { root, folder, pipelinesRoot, pipelineBranch, tip, record } = ctx;
  const after = await inspect(root, folder, pipelinesRoot, landed);
  const reported = completePhases(after.state, after.frontier).filter((n) => !record.complete.includes(n) && !record.reported.includes(n));
  if (!isAncestor(root, landed, tip)) {
    if (round) writeRecord(root, pipelineBranch, { ...record, round: { ...record.round, landing: landed } });
    try { gitText(root, ["merge", "--ff-only", "--quiet", landed]); }
    catch (error) { if (error instanceof RpError) fail(`land: ${root}: the pipeline branch cannot move to the landing: ${error.message}`); throw error; }
  }
  const review = reviewers && reviewOf(after.state);
  if (reported.length || review || round) writeRecord(root, pipelineBranch, { ...record, reported: [...record.reported, ...reported], ...(round ? { round: null } : {}),
    turns: { ...record.turns, ...(review ? { reviewer: { ...record.turns.reviewer, members: reviewers, reviewed: reviewedCommitOf(review) } } : {}) } });
  process.stdout.write(reported.map((n) => `hook phase-completed ${n}\n`).join(""));
}

// --- publication ----------------------------------------------------------------------

// Lands the open round of a council of several: publishes the draft its members confirmed as the council's role, or, when
// something the draft writes has changed on the pipeline branch since the round opened, prints it and ends the round. A
// draft that is no longer the one posted stops it.
async function landRound(ctx, role) {
  const { root, folder, pipelineBranch, tip, record, state: { config } } = ctx, open = record.round;
  const next = open?.role === role.name ? nextStep(open.folder, idsOf(config, role.profile)) : null;
  if (next?.action !== "land") fail(`land: no draft of ${role.name} is confirmed: run rp next, which plans what comes next`);
  const round = readRound(open.folder), { commit, members, frontier: entry } = round;
  const finish = (landed, changed) => finishLanding(ctx, landed, { round: true, ...(bringsReview(changed) ? { reviewers: members } : {}) });
  if (open.landing && commitOf(root, open.landing) && isAncestor(root, open.landing, tip)) return finish(open.landing, changedFiles(root, folder, open.tip, open.landing));

  requirePosted(open.folder, (reason) => fail(`land: ${reason}`));
  const artifact = artifactOf(role), draft = draftOf(role, next.draft, entry);
  // Of the files it writes, and of the threads with the folders their evidence goes in, those that differ since.
  const changedSinceOpen = (files, threads) => [...files, ...threads.flatMap((thread) => [thread, threadFolderOf(thread)])]
    .filter((path) => gitBytes(root, ["diff", "--name-only", open.tip, tip, "--", `:(top,literal)${folder}/${path}`]).length);
  let bring = null, superseded = changedSinceOpen(artifact ? [artifact.path, supportingOf(artifact)] : [], draft.threads);
  if (!superseded.length) {
    bring = await publicationOf(ctx, role, draft, { tip, commit });
    superseded = changedSinceOpen([], bring.threads);
  }
  if (superseded.length) {
    writeRecord(root, pipelineBranch, { ...record, round: null });
    return process.stdout.write(superseded.map((path) => `superseded ${role.name} ${path}\n`).join(""));
  }
  await finish(await certifiedLanding(ctx, { role, where: next.draft, bring, read: commit, givers: () => members }), bring.changed);
}
// What `council post` runs on a draft its secretary posts to be confirmed (council.mjs § COMMANDS): it builds the
// publication as the landing would on the pipeline the round opened on, moves no branch, and returns why it cannot be
// made, or null. `council` is the folder of the round it is posted in.
async function publishable(council, path) {
  const command = "council post", round = readRound(council), { root, rel } = locate(round.pipeline), { folder } = pipelineFolder(rel, command);
  const { round: open } = recordOf(root, pipelineBranchOf(root, command), folder, command), role = roleNamed(round.role);
  if (open?.folder !== realOf(council).real) wrong(command, "its round is over", "end your turn");
  try {
    const ctx = { root, folder }, bring = await publicationOf(ctx, role, draftOf(role, path, round.frontier), { tip: open.tip, commit: round.commit });
    const { rejected } = await landingOf(ctx, bring);
    return rejected.map((entry) => `${entry.target === artifactOf(role)?.path ? `files/${entry.target}` : entry.target}: ${entry.reason}`).join("; ") || null;
  } catch (error) { if (error instanceof RpError) return error.message; throw error; }
}

// A draft folder a secretary posted (README.md § Publication), read for its council's `role`: `files`, each [path from
// the pipeline folder, bytes, mode]; `messages`, in order, each with its command, its body or null, and the paths of its
// evidence; `threads`, the pipeline's threads they write in; and `message`, the commit message. `entry` is the frontier
// entry the round opened on. What it cannot hold, or lacks, stops the command, naming the file by its path in the draft.
function draftOf(role, draft, entry) {
  const inside = (rel) => {
    const path = join(draft, rel), stat = lstatOf(path);
    return !stat ? [] : stat.isDirectory() ? readdirSync(path).sort().flatMap((name) => inside(join(rel, name))) : [posix(rel)];
  };
  const read = (rel) => readFileSync(join(draft, rel));
  const other = inside("").find((rel) => !/^(?:commit\.md$|map\.md$|files\/|messages\/)/.test(rel));
  if (other) fail(`${other}: a draft holds commit.md, files/, and messages/ alone`);

  const artifact = artifactOf(role), files = inside("files").map((rel) => [rel.slice("files/".length), read(rel), modeOf(join(draft, rel))]);
  const stranger = files.find(([rel]) => rel !== artifact?.path && !(artifact && rel.startsWith(`${supportingOf(artifact)}/`)));
  if (stranger) fail(`files/${stranger[0]}: ${artifact ? `files/ holds ${artifact.path} and files in ${supportingOf(artifact)}/ alone` : "a review is published in messages alone"}`);
  if (files.some(([rel]) => rel.split("/").some((part) => /^\.git$/i.test(part)))) fail("files/ holds a Git repository");
  if (files.length && !files.some(([rel]) => rel === artifact.path)) fail(`files/${artifact.path}: missing: files/ holds the whole artifact with its evidence, or is left out`);

  const names = inside("messages").map((rel) => rel.slice("messages/".length)), numbers = [...new Set(names.map((name) => name.match(/^([1-9]\d*)(?:\.md$|\/)/)?.[1] ?? fail(`messages/${name}: a message is messages/<n>.md, and its evidence is in messages/<n>/`)))];
  const messages = numbers.map(Number).sort((a, b) => a - b).map((n) => {
    const path = `messages/${n}.md`, malformed = (reason) => fail(`${path}: ${reason}`);
    if (!names.includes(`${n}.md`)) malformed("missing");
    const [, first, rest] = read(path).toString("latin1").match(/^([^\n]*)\n?([^]*)$/), line = Buffer.from(first, "latin1").toString("utf8").trim();
    const [, verb, object] = line.match(/^(open|reply|close|escalate) +(.+)$/) ?? malformed(`its first line must be open <about>, reply <thread>, close <thread> <status>, or escalate <cites>: ${line}`);
    const [thread, status] = verb === "close" ? object.match(/^(\S+) +(\S+)$/)?.slice(1) ?? malformed(`its first line must be close <thread> <status>: ${line}`) : [object];
    const body = Buffer.from(rest.replace(/^(?:[ \t\r]*\n)+/, ""), "latin1"), folder = join(draft, "messages", String(n));
    const evidence = lstatOf(folder) ? readdirSync(folder).sort() : [];
    if (evidence.length && !/\S/.test(body.toString("utf8"))) malformed(`messages/${n}/ holds files, and the message has no body to cite them in`);
    return { path, verb, object: thread, status, body: /\S/.test(body.toString("utf8")) ? body : null, evidence, folder };
  });
  const message = names.length || files.length ? (lstatOf(join(draft, "commit.md")) ? read("commit.md").toString("utf8").trim() : "") || fail("commit.md: missing or empty: it holds the commit message") : "";
  // A Respond that changes nothing lands, as the artifact stands, and is certified again.
  if (!files.length && !messages.length && entry.action !== "respond") fail("the draft holds no file and no message, so it would publish nothing");
  return { files, messages, message, threads: messages.filter(({ verb, object }) => ["reply", "close"].includes(verb) && object !== "new").map(({ object }) => `threads/${object}.md`) };
}

// What a draft writes for the commit its messages name, which none exists of yet.
const THIS_COMMIT = "<this-commit>";
// What a draft of `role` publishes, built from commits alone on the pipeline commit `tip` for a round at `commit`: its
// files in one commit, the artifact and its supporting folder exactly as the draft holds them, then its messages in
// another, each written as `rp thread` writes it, both commits with the draft's message. A message names the files'
// commit, or the round's when they change nothing, in its heading and wherever its body holds THIS_COMMIT. The review
// council's threads are those its review head shows.
// Returns `landed` and `changed`, as a landing brings them, and `threads`, those it wrote.
async function publicationOf({ root, folder }, role, draft, { tip, commit }) {
  const artifact = artifactOf(role), changed = new Set(), at = (rel) => `${folder}/${rel}`;
  let landed = tip;
  if (draft.files.length) {
    const dropped = lsTree(root, tip, at(supportingOf(artifact)), true).filter(({ path }) => !draft.files.some(([rel]) => at(rel) === path)).map(({ path }) => [path, null]);
    const made = commitFiles(root, tip, [...dropped, ...draft.files.map(([rel, bytes, mode]) => [at(rel), bytes, mode])], draft.message, { filtered: true });
    if (treeOf(root, made) !== treeOf(root, tip)) { landed = made; changed.add(artifact.path); }
  }
  const named = landed === tip ? commit : landed, seen = reviews(role) ? commit : landed;
  const threads = publishedThreads(await readCommit(root, seen, folder, (path) => kindOf(path)?.kind === "thread"), lsTree(root, seen, at("threads/"), true).map(({ path }) => path.slice(folder.length + 1)), named);
  const seat = { root, folder, role, threads };
  let opened = null;
  for (const { path, verb, object, status, body, evidence, folder: from } of draft.messages) {
    const command = `thread ${verb}`, stop = (reason) => fail(`${path}: ${reason}`);
    const text = body && Buffer.from(body.toString("latin1").replaceAll(THIS_COMMIT, named), "latin1");
    const said = { body: (required) => text ?? (required ? stop("holds no message after its first line") : null), evidence, from };
    const target = () => { const rel = object === "new" ? opened ?? stop("no message before it opens a thread") : `threads/${object}.md`; return threadAt(seat, command, rel, rel); };
    try {
      if (verb === "open") {
        // The council goes on in its open review thread: a second would hide the findings the first still holds.
        const review = reviews(role) && object === IMPLEMENTATION.name ? reviewThreadIn(threads) : undefined;
        if (review && threadAt(seat, command, review, review).thread.status === "open") stop(`${review} is open, and holds the review: reply to it, or close it`);
        openAbout(seat, command, object, said);
      }
      else if (verb === "escalate") escalate(seat, command, object, said);
      else if (verb === "reply") replyIn(seat, command, target(), said);
      else closeThread(seat, command, target, status, said);
    } catch (error) {
      // What `rp thread` says to run instead is no use here: the reason alone, for the message's file.
      if (!(error instanceof RpError)) throw error;
      stop(error.message.split("\n")[0].replace(`${command}: `, "").replace(`${path}: `, ""));
    }
    if (verb === "open") opened = threads.last();
  }
  if (threads.written.size) landed = commitFiles(root, landed, [...threads.written].map(([rel, { bytes, mode }]) => [at(rel), bytes, mode]), draft.message, { filtered: true });
  const wrote = [...threads.written.keys()].filter((rel) => kindOf(rel)?.kind === "thread");
  for (const rel of wrote) changed.add(rel);
  return { landed, changed, threads: wrote };
}
// The threads of a publication (§ threads): the ones a commit holds, `pipeline`, with `paths`, every path in its
// `threads/`, and what is written over them, `written`, each path's bytes and mode. `last()` is the thread last written.
function publishedThreads(pipeline, paths, commit) {
  const written = new Map(), held = () => [...paths, ...written.keys()];
  let last = null;
  return {
    written, last: () => last, commit: () => commit,
    names: () => [...new Set(held().filter((path) => path.split("/").length === 2).map((path) => path.slice("threads/".length)))],
    read: (rel) => written.get(rel)?.bytes ?? pipeline.files.get(rel),
    claim(command, at) { if (held().some((path) => path === at || path.startsWith(`${at}/`) || at.startsWith(`${path}/`))) wrong(command, `${at} exists`, "remove it"); },
    write(command, rel, contents, exclusive, evidence) {
      written.set(rel, { bytes: contents, mode: "100644" });
      for (const { target, files } of evidence.items) for (const [source, inner] of files) written.set(inner ? `${target}/${inner}` : target, { bytes: readFileSync(source), mode: modeOf(source) });
      last = rel;
    },
  };
}
// Whether `ancestor` is an ancestor of `commit`, or the commit itself.
function isAncestor(root, ancestor, commit) {
  try { execFileSync("git", ["merge-base", "--is-ancestor", ancestor, commit], { cwd: root, stdio: ["ignore", "ignore", "pipe"] }); return true; }
  catch (error) { if (error.status === 1) return false; fail(`git merge-base --is-ancestor ${ancestor} ${commit}: ${error.stderr?.toString().trim() || error.message}`); }
}

// --- role commands ------------------------------------------------------------------

// A command line `command` does not take: what was wrong, then the command's form.
const misused = (command, what) => misuse(COMMANDS[command], command, what);

// What a role command acts on: the worktree `root` holding the pipeline folder it is given, the folder, its path `base`
// in the working tree, and the role `--role` names, which the command acts as. It reads no other pipeline file.
function seatOf(args, command) {
  const { root, rel } = locate(args._[0] ?? misused(command, "missing <pipeline folder>"));
  const { folder } = pipelineFolder(rel, command);
  const base = join(root, folder);
  if (!lstatOf(base)?.isDirectory()) fail(`cannot read ${folder}: not a folder in the working tree`);
  const name = args.role ?? misused(command, "missing --role <role>");
  if (parseRole(name)?.seat) wrong(command, `${name} is a seat of a council, which writes in no thread and in no pipeline file`, "members speak in their council, with rp council post, and what they confirm is written as the council's role");
  return { root, folder, base, role: roleNamed(name) ?? misused(command, `--role names no role: ${name}`), threads: worktreeThreads(root, folder, base) };
}
// The pipeline-relative path of the file a path option names against the process directory, or null when it lies
// outside the pipeline folder at `base`.
function inFolder(given, base) {
  const { real } = realOf(given);
  return real.startsWith(`${base}${sep}`) ? posix(relative(base, real)) : null;
}

// --- threads ------------------------------------------------------------------------

// A seat's `threads` is where it writes them: a role's in the working tree of its worktree (§ worktreeThreads), a
// council's in its publication, from commits alone (§ publishedThreads). Each holds:
//   commit()                   the commit a message names in its heading
//   names()                    the names in `threads/`
//   read(rel)                  the contents of the thread file at `rel`, or undefined
//   claim(command, folder)     refuses a message's folder that is taken, or that something is in the way of
//   write(command, rel, contents, exclusive, evidence)
//                              writes the thread with what its message attaches, `exclusive` only where no file is
// What a role says is `{ body(required), evidence, from }`: its message's body, null when it gives none and it is not
// required; the paths of what it attaches; and the folder they, and what an escalation cites, are given against.

// A thread header: its frontmatter, each value written in a form the frontmatter grammar reads back as the value; null
// when no form is.
function headerOf(values) {
  const readsAs = (key, form) => { try { return frontmatterValue(key, form); } catch (error) { if (error instanceof Invalid) return null; throw error; } };
  const lines = [];
  for (const [key, value] of Object.entries(values)) {
    const form = /[\r\n]/.test(value) ? undefined : [value, `"${value}"`, `'${value}'`].find((each) => readsAs(key, each) === value);
    if (form === undefined) return null;
    lines.push(`${key}: ${form}`);
  }
  return Buffer.from(`---\n${lines.join("\n")}\n---\n`);
}
// `contents` followed by a message: a blank line, its heading `## <author> — <commit>` on a line of its own, a blank
// line, and its body as given.
const withMessage = (contents, author, commit, body) =>
  Buffer.concat([contents, Buffer.from(`${contents.at(-1) === 0x0a ? "" : "\n"}\n## ${author} — ${commit}\n\n`), body]);
// A thread file's contents with its frontmatter's `status` set to `status`, every other byte as it was.
function withStatus(contents, status) {
  const { start, end } = splitFrontmatter(contents);
  const line = contents.toString("latin1").slice(start, end).match(/(?:^|\n)status:([^\r\n]*)/);
  const at = start + line.index + line[0].length - line[1].length;
  return Buffer.concat([contents.subarray(0, at), Buffer.from(` ${status}`), contents.subarray(at + line[1].length)]);
}

// What a thread command says.
const saidOf = (args, command) => ({ body: (required) => bodyOf(args, command, required), evidence: args.evidence, from: process.cwd() });
// A message body: the bytes of the file `--body` names, against the process directory, or of standard input for `-`;
// null when the command is given none. A body of whitespace alone is a wrong use.
function bodyOf(args, command, required) {
  if (args.body === null) return required ? misused(command, "missing --body <file | ->") : null;
  let body;
  try { body = readFileSync(args.body === "-" ? 0 : resolve(process.cwd(), args.body)); }
  catch (error) { fail(`cannot read ${args.body === "-" ? "standard input" : args.body}: ${error.message}`); }
  return /\S/.test(body.toString("utf8")) ? body : wrong(command, `the body ${args.body === "-" ? "on standard input" : `in ${args.body}`} is empty`,
    "write the message on standard input, or in the file --body names, and run the command again");
}
// The thread file `--thread` names, by its pipeline-relative path, its contents in the working tree, and the thread the
// file grammar reads in it. A path that names no thread file of the pipeline folder, or a file the grammar rejects, is
// a wrong use.
function threadOf(args, seat, command) {
  const given = args.thread ?? misused(command, "missing --thread <thread file>");
  const rel = inFolder(given, seat.base);
  return threadAt(seat, command, rel, given);
}
function threadAt(seat, command, rel, given) {
  const contents = kindOf(rel ?? "")?.kind === "thread" ? seat.threads.read(rel) : undefined;
  if (!contents) wrong(command, `no thread file of ${seat.folder}: ${given}`, `give --thread a thread file in ${seat.folder}/threads, as rp thread open prints it`);
  try { return { rel, contents, thread: parseFile(rel, kindOf(rel), contents) }; }
  catch (error) {
    if (!(error instanceof Invalid)) throw error;
    return wrong(command, `malformed ${rel}: ${error.message}`, "repair the file, check it with rp validate, and run the command again");
  }
}
// The refusal of writing in a thread that is not open.
function notOpen(command, rel, thread) {
  if (thread.status === "escalated") wrong(command, `${rel} awaits the owner's answer`, "write nothing in it: it is closed answered with the owner's answer");
  wrong(command, `${rel} is ${thread.status}, and a closed thread is history`, "open a new thread with rp thread open");
}

// What a message attaches, `--evidence` once per file or folder, against the folder `said.from`: `folder`, the message's
// folder in the thread's folder, `<thread folder>/<n>`, `n` the message's number in the thread; and each attachment's
// source, its path there, `<folder>/<its name>`, and the files it copies, each regular file it reaches through links as
// [source, path inside the attachment]. Everything is validated before anything is written: every source reaches files
// alone, a folder holds at least one, no repository, and no link back into itself; names are unique and hold no backtick
// or line break; and the message's folder can be written.
function evidenceOf(said, body, seat, command, rel, n) {
  if (said.evidence.length && body === null) misused(command, "--evidence attaches files to a message: give --body <file | ->");
  const folder = `${threadFolderOf(rel)}/${n}`, names = new Set();
  if (!said.evidence.length) return { folder, items: [] };
  const items = said.evidence.map((given) => {
    const source = resolve(said.from, given), name = basename(source), files = [], open = new Set();
    const statOf = (path) => { try { return statSync(path); } catch (error) { if (error.code === "ENOENT" || error.code === "ENOTDIR") return null; fail(`cannot read ${path}: ${error.message}`); } };
    const walk = (path, inner) => {
      if (/^\.git$/i.test(basename(path))) wrong(command, `${given} ${inner ? `holds a Git repository at ${inner}` : "is a Git repository's folder"}`, "attach the files you cite from it");
      const stat = statOf(path);
      if (!stat?.isFile() && !stat?.isDirectory())
        return inner ? wrong(command, `${given} holds ${inner}, which is no file or folder`, "attach the files you cite without it") : wrong(command, `--evidence names no file or folder: ${given}`, "attach a file or a folder");
      if (stat.isFile()) return files.push([path, inner]);
      const real = realpathSync(path);
      if (open.has(real)) wrong(command, `${given} links back into itself at ${inner}`, "attach the files you cite without that link");
      open.add(real);
      for (const entry of readdirSync(path).sort()) walk(join(path, entry), inner ? `${inner}/${entry}` : entry);
      open.delete(real);
    };
    walk(source, "");
    if (!files.length) wrong(command, `${given} holds no file`, "attach the files you cite");
    if (names.has(name)) wrong(command, `two files attached as ${name}`, "give each file you attach a name of its own");
    if (/[`\r\n]/.test(name)) wrong(command, `the name of ${given} holds a backtick or a line break`, "rename it, and attach it again");
    names.add(name);
    return { source, target: `${folder}/${name}`, files };
  });
  seat.threads.claim(command, folder);
  return { folder, items };
}
// A message's body with the paths of what it attaches listed after it, from the pipeline folder.
const withEvidence = (body, evidence) => evidence.items.length
  ? Buffer.concat([body, Buffer.from(`${body.at(-1) === 0x0a ? "" : "\n"}\nEvidence:\n\n${evidence.items.map(({ target }) => `- \`${target}\``).join("\n")}\n`)]) : body;
// Copies the files a message attaches into its folder, as regular files, and stages them, whatever the repository's
// ignore rules, so the commit that carries the message carries them. Returns `undo`, which removes the files this call
// wrote and each folder it created that is left empty, and unstages those files, where the index held nothing before;
// `undo` returns a note when the index still holds them. A failure undoes it.
function attach({ root, folder, base }, evidence) {
  if (!evidence.items.length) return () => "";
  const written = [], created = [];
  let staged = false;
  const undo = () => {
    for (const path of written) rmSync(path, { force: true });
    for (const path of created.reverse())
      try { rmdirSync(path); } catch (error) { if (!["ENOTEMPTY", "EEXIST", "ENOENT"].includes(error.code)) throw error; }
    if (!staged) return "";
    try { own(["rm", "--cached", "--quiet", "--ignore-unmatch"]); return ""; }
    catch (error) { if (error instanceof RpError) return `; the index still holds files of ${folder}/${evidence.folder}: unstage them with git rm --cached`; throw error; }
  };
  // Git reads the paths this call wrote from standard input, NUL-delimited, however many they are.
  const own = (args) => gitText(root, [...args, "--pathspec-from-file=-", "--pathspec-file-nul"], written.map((path) => `:(top,literal)${posix(relative(root, path))}\0`).join(""));
  // Creates each missing folder down to `path`, recording those this call created.
  const folderTo = (path) => {
    const missing = [];
    for (let at = path; !lstatOf(at); at = dirname(at)) missing.unshift(at);
    for (const at of missing)
      try { mkdirSync(at); created.push(at); } catch (error) { if (error.code !== "EEXIST") throw error; }
  };
  try {
    for (const { target, files } of evidence.items)
      for (const [source, inner] of files) {
        const path = join(base, target, ...(inner ? inner.split("/") : []));
        folderTo(dirname(path));
        try { copyFileSync(source, path, fsConstants.COPYFILE_EXCL); }
        catch (error) { if (error.code !== "EEXIST") rmSync(path, { force: true }); throw error; }
        written.push(path);
      }
    own(["add", "--force"]);
    staged = true;
  } catch (error) {
    const note = undo();
    fail(`cannot attach ${folder}/${evidence.folder}: ${error.message}${note}`);
  }
  return undo;
}
// Writes a thread file whole or not at all: a new thread only where no file is, removed when its write fails; a thread
// that exists replaced at once by a complete copy with its permissions.
function publishThread(path, contents, exclusive) {
  if (exclusive) {
    try { writeFileSync(path, contents, { flag: "wx" }); }
    catch (error) { if (error.code !== "EEXIST") rmSync(path, { force: true }); throw error; }
    return;
  }
  const temporary = join(dirname(path), `.rp-${process.pid}-${Math.random().toString(36).slice(2)}.tmp`), mode = statSync(path).mode & 0o7777;
  writeFileSync(temporary, contents.subarray(0, 0), { flag: "wx", mode });
  try { chmodSync(temporary, mode); writeFileSync(temporary, contents); renameSync(temporary, path); }
  finally { rmSync(temporary, { force: true }); }
}
// The threads of the pipeline folder at `base`, in the working tree of `root`. Writing prints the thread's path.
const worktreeThreads = (root, folder, base) => ({
  commit: () => requireCommit(root, "HEAD", "HEAD"),
  names() {
    const threads = join(base, "threads"), stat = lstatOf(threads);
    if (stat && !stat.isDirectory()) fail(`cannot read ${folder}/threads: a file where a folder belongs`);
    return stat ? readdirSync(threads) : [];
  },
  read: (rel) => readWorktree(root, folder, toward(rel)).files.get(rel),
  // Every folder on the way to the message's folder from the worktree is a real folder, and the index holds nothing there.
  claim(command, at) {
    const parts = `${folder}/${at}`.split("/"), ancestors = parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join("/"));
    for (const ancestor of ancestors) {
      const stat = lstatOf(join(root, ancestor));
      if (stat && !stat.isDirectory()) fail(`cannot write ${ancestor}: not a folder`);
    }
    const indexed = gitBytes(root, ["ls-files", "-z", "--", ...[...ancestors, parts.join("/")].map((path) => `:(top,literal)${path}`)]).toString("utf8").split("\0").filter(Boolean);
    const file = indexed.find((path) => ancestors.includes(path));
    if (file) fail(`cannot write ${parts.join("/")}: the index holds a file at ${file}`);
    if (lstatOf(join(base, at)) || indexed.some((path) => path === parts.join("/") || path.startsWith(`${parts.join("/")}/`)))
      wrong(command, `${folder}/${at} exists`, "remove it, and run the command again");
  },
  write(command, rel, contents, exclusive, evidence) {
    const path = join(base, rel), taken = () => wrong(command, `${rel} exists`, "run the command again, which takes the next number");
    if (exclusive && lstatOf(path)) taken();
    const undo = attach({ root, folder, base }, evidence);
    try {
      mkdirSync(dirname(path), { recursive: true });
      publishThread(path, contents, exclusive);
    } catch (error) {
      const note = undo();
      if (exclusive && error.code === "EEXIST") taken();
      fail(`cannot write ${folder}/${rel}: ${error.message}${note}`);
    }
    process.stdout.write(`${path}\n`);
  },
});
// Writes the thread file `contents` at the pipeline-relative path `rel` with what its message attaches, once the file
// grammar accepts it and reads in it `messages`, the messages the command means. `message`, the role's message when the
// command writes one, must leave the file open to a message after it. Otherwise `command` is refused and nothing is
// written.
function writeThread(seat, command, rel, contents, messages, message, exclusive, evidence) {
  const read = (bytes) => {
    try { return parseFile(rel, kindOf(rel), bytes); }
    catch (error) {
      if (!(error instanceof Invalid)) throw error;
      return wrong(command, `the thread grammar rejects what it would write: ${error.message}`, "change what it names, and run the command again");
    }
  };
  const heading = (each) => `## ${each.author} — ${each.commit}`;
  const found = read(contents).messages;
  if (found.length !== messages.length || found.some((each, i) => heading(each) !== heading(messages[i]))) {
    if (found.length > messages.length && messages.every((each, i) => heading(each) === heading(found[i])))
      wrong(command, `the body holds a line the thread grammar reads as a message heading: ${heading(found[messages.length])}`, "change that line, and run the command again");
    wrong(command, `the thread grammar does not read the message ${heading(messages.at(-1))}: fenced code an earlier message leaves open hides it`, "close that fenced code, check the file with rp validate, and run the command again");
  }
  if (message && read(withMessage(contents, message.author, message.commit, Buffer.alloc(0))).messages.length !== messages.length + 1)
    wrong(command, "the body leaves fenced code open, which hides every message heading after it", "close it, and run the command again");
  seat.threads.write(command, rel, contents, exclusive, evidence);
}

// Opens a thread with `values` as its header and the role's message, at `threads/<n>-<opener>-<recipient>-<about>.md`:
// `<n>` is one past the highest number among the names `threads/<n>-….md` the seat's threads hold, or 1 when there is
// none. An escalation whose `cites` names a source the message attaches, or a path inside one, cites its copy's path
// instead.
function openThread(seat, command, values, said) {
  const body = said.body(true);
  const numbers = seat.threads.names().map((name) => Number(name.match(/^([1-9]\d*)-.+\.md$/)?.[1] ?? 0));
  const rel = `threads/${Math.max(0, ...numbers) + 1}-${values.opener}-${values.recipient}-${values.about}.md`;
  const message = { author: seat.role.name, commit: seat.threads.commit() };
  const evidence = evidenceOf(said, body, seat, command, rel, 1);
  // The copy of the path `given` names when it is an attached source or a path inside one that the attachment carries.
  const copyOf = (given) => {
    for (const { source, target, files } of evidence.items) {
      const inner = relative(source, resolve(said.from, given));
      if (isAbsolute(inner) || inner.split(sep)[0] === "..") continue;
      if (!inner) return target;
      const at = posix(inner);
      if (!files.some(([, each]) => each === at || each.startsWith(`${at}/`))) wrong(command, `--cites names ${given}, which the attachment does not carry`, "cite a file the message attaches, or a folder of them");
      return `${target}/${at}`;
    }
    return given;
  };
  const header = headerOf(values.cites === undefined ? values : { ...values, cites: copyOf(values.cites) })
    ?? wrong(command, `--cites cannot be written as a frontmatter value: ${JSON.stringify(values.cites)}`, "cite the thread or the evidence by its path");
  writeThread(seat, command, rel, withMessage(header, message.author, message.commit, withEvidence(body, evidence)), [message], message, true, evidence);
}
// What to run instead of a thread about the intent.
const ESCALATION = "raise a disagreement on what the intent means or demands with rp thread escalate --cites <thread path | evidence path> --body <file | ->";

// `thread open`: the role's thread to the owner of the artifact it questions, with its first message.
function cmdThreadOpen(args) {
  const command = "thread open", seat = seatOf(args, command);
  openAbout(seat, command, args.about ?? misused(command, "missing --about <spec | design-doc | implementation>"), saidOf(args, command));
}
function openAbout(seat, command, about, said) {
  const { role } = seat, artifacts = PHASES.map((phase) => phase.name);
  if (about === "intent") wrong(command, "the intent is the owner's", ESCALATION);
  if (!artifacts.includes(about)) misused(command, `--about names spec, design-doc, or implementation: ${about}`);
  if (role.profile === "reviewer" && about !== "implementation") wrong(command, `${role.name} opens its review about implementation`, "open it with --about implementation; take what the issue means or demands to the owner with rp thread escalate");
  if (OWNERS[about] === role.profile) {
    // The artifacts the role consumes besides the intent: its phase's upstream ones.
    const consumed = artifactOf(role).phase.upstream.filter((path) => path !== INTENT).map((path) => PHASES.find((phase) => phase.path === path).name);
    if (!consumed.length) wrong(command, `${role.name} owns ${about}, and consumes the intent alone`, ESCALATION);
    wrong(command, `${role.name} owns ${about}`, `open a thread about an artifact you consume: --about ${consumed.join(" or ")}`);
  }
  openThread(seat, command, { status: "open", opener: role.name, recipient: OWNERS[about], about }, said);
}

// `thread escalate`: the role's thread to owner about the intent, citing what the disagreement comes from.
function cmdThreadEscalate(args) {
  const command = "thread escalate";
  escalate(seatOf(args, command), command, args.cites, saidOf(args, command));
}
function escalate(seat, command, cites, said) {
  if (!cites?.trim()) misused(command, "--cites names the thread the disagreement comes from or the path of its evidence");
  openThread(seat, command, { status: "escalated", opener: seat.role.name, recipient: OWNERS.intent, about: "intent", cites }, said);
}

// The review council's review thread among the threads a seat's role writes in, or undefined.
const reviewThreadIn = (threads) => reviewThreadOf(threads.names().map((name) => `threads/${name}`));
// Whether `thread`, at `rel`, is the approval the seat's role writes in again: its review thread, approved.
const ownApproval = (seat, rel, thread) => isApproval(thread) && thread.opener === seat.role.name && reviewThreadIn(seat.threads) === rel;

// `thread reply`: the role's message at the end of an open thread that awaits it, or of its own approval, which it opens.
function cmdThreadReply(args) {
  const command = "thread reply", seat = seatOf(args, command);
  replyIn(seat, command, threadOf(args, seat, command), saidOf(args, command));
}
function replyIn(seat, command, { rel, contents, thread }, said) {
  const { role } = seat, body = said.body(true);
  const approval = ownApproval(seat, rel, thread);
  if (!approval && thread.status !== "open") notOpen(command, rel, thread);
  if (!approval && awaitedRole(thread) !== role.name) wrong(command, `${rel} awaits ${awaitedRole(thread)}`, `only ${awaitedRole(thread)} writes in it now: check --role and --thread`);
  const message = { author: role.name, commit: seat.threads.commit() };
  const evidence = evidenceOf(said, body, seat, command, rel, thread.messages.length + 1);
  writeThread(seat, command, rel, withMessage(approval ? withStatus(contents, "open") : contents, message.author, message.commit, withEvidence(body, evidence)), [...thread.messages, message], message, false, evidence);
}

// `thread close`: an open thread the role opened, closed with its closing status (§ closingStatus) or `withdrawn`, with the
// role's closing message when given one. A review thread is approved without one only when its last message is the
// reviewer's own and names the commit its worktree stands on, the commit the approval is certified at. The role's own
// approval is closed `approved` again.
function cmdThreadClose(args) {
  const command = "thread close", seat = seatOf(args, command);
  closeThread(seat, command, () => threadOf(args, seat, command), args.status ?? misused(command, "missing --status <approved | resolved | withdrawn>"), saidOf(args, command));
}
function closeThread(seat, command, found, status, said) {
  if (!["approved", "resolved", "withdrawn"].includes(status))
    wrong(command, `--status is approved, resolved, or withdrawn: ${status}`, "close a review thread --status approved and any other --status resolved when its findings are resolved, or close it --status withdrawn when you drop them");
  const { role } = seat, { rel, contents, thread } = found(), body = said.body(false);
  if (thread.status !== "open" && !(status === "approved" && ownApproval(seat, rel, thread))) notOpen(command, rel, thread);
  if (thread.opener !== role.name) wrong(command, `only its opener, ${thread.opener}, closes ${rel}`, "answer it with rp thread reply");
  if (status !== "withdrawn" && status !== closingStatus(thread))
    wrong(command, `${rel} closes ${closingStatus(thread)} when its findings are resolved, not ${status}`, `run the same command with --status ${closingStatus(thread)}`);
  const commit = seat.threads.commit(), last = thread.messages.at(-1);
  if (status === "approved" && !body && isReview(thread) && (last.author !== role.name || commitOf(seat.root, last.commit) !== commit))
    wrong(command, `an approval names the commit it approves in its reviewer's last message, and the last message of ${rel} is ${last.author}'s at ${last.commit}`,
      "run the same command with --body <file | ->: your closing message names the commit you approve");
  const closed = withStatus(contents, status), message = body && { author: role.name, commit };
  const evidence = evidenceOf(said, body, seat, command, rel, thread.messages.length + 1);
  writeThread(seat, command, rel, message ? withMessage(closed, role.name, commit, withEvidence(body, evidence)) : closed, message ? [...thread.messages, message] : thread.messages, message, false, evidence);
}

// --- validate -----------------------------------------------------------------------

// `validate`: the `malformed` line `rp check` prints for each of the role's files the file grammar rejects, as they stand
// in the working tree, or a line saying they are accepted. With `--file`, that file alone, which must be one of them.
function cmdValidate(args) {
  const command = "validate", seat = seatOf(args, command), { role } = seat;
  const only = args.file === null ? null : inFolder(args.file, seat.base);
  if (args.file !== null && !only)
    wrong(command, `${args.file} lies outside ${seat.folder}, as --file resolves against the process directory`, `give --file ${seat.base}/<its path in the pipeline folder>`);
  if (args.file !== null && !writes(role, only))
    wrong(command, `${args.file} is no file of ${role.name}, whose files are its artifact and the threads naming it`, "run rp validate without --file to check them all");
  const pipeline = readWorktree(seat.root, seat.folder, only ? toward(only) : towardWrites(role));
  if (only && !pipeline.files.has(only)) fail(`cannot read ${seat.folder}/${only}: missing`);
  const rejected = parseFiles(pipeline, seat.folder, null, false).invalid;
  const lines = rejected.map(({ path, reason }) => frontierText({ action: "malformed", target: path, reason }));
  process.stdout.write(`${(lines.length ? lines : [`accepted: ${only ?? `every file of ${role.name}`}`]).join("\n")}\n`);
}

// --- cli --------------------------------------------------------------------------

// Each command by name, `<group> <subcommand>` for one of a group: what runs it, its form, and its options.
const COMMANDS = {
  check: { run: cmdCheck, usage: "check <pipeline folder> [--ref <commit>] [--json]", options: { "--ref": "value", "--json": "flag" } },
  pipelines: { run: cmdPipelines, usage: "pipelines <pipelines folder root> --base <artifact base branch> [--issue <ref>] [--json]", options: { "--base": "value", "--issue": "value", "--json": "flag" } },
  start: { run: cmdStart, usage: "start <pipeline folder> --branch <pipeline branch> --config <file | -> [--apply]", options: { "--branch": "value", "--config": "value", "--apply": "flag" } },
  next: { run: cmdNext, usage: "next <pipeline folder> [--apply] [--tool <tool>]", options: { "--apply": "flag", "--tool": "value" } },
  land: { run: cmdLand, usage: "land <pipeline folder> --role <role>", options: { "--role": "value" } },
  close: { run: cmdClose, usage: "close <pipeline folder> --branch <pipeline branch> [--apply]", options: { "--branch": "value", "--apply": "flag" } },
  ...COUNCIL_COMMANDS,
  "thread open": { run: cmdThreadOpen, usage: "thread open <pipeline folder> --role <role> --about <spec | design-doc | implementation> --body <file | -> [--evidence <file | folder>]...",
    options: { "--role": "value", "--about": "value", "--body": "value", "--evidence": "list" } },
  "thread reply": { run: cmdThreadReply, usage: "thread reply <pipeline folder> --role <role> --thread <thread file> --body <file | -> [--evidence <file | folder>]...",
    options: { "--role": "value", "--thread": "value", "--body": "value", "--evidence": "list" } },
  "thread close": { run: cmdThreadClose, usage: "thread close <pipeline folder> --role <role> --thread <thread file> --status <approved | resolved | withdrawn> [--body <file | ->] [--evidence <file | folder>]...",
    options: { "--role": "value", "--thread": "value", "--status": "value", "--body": "value", "--evidence": "list" } },
  "thread escalate": { run: cmdThreadEscalate, usage: "thread escalate <pipeline folder> --role <role> --cites <thread path | evidence path> --body <file | -> [--evidence <file | folder>]...",
    options: { "--role": "value", "--cites": "value", "--body": "value", "--evidence": "list" } },
  validate: { run: cmdValidate, usage: "validate <pipeline folder> --role <role> [--file <path>]", options: { "--role": "value", "--file": "value" } },
};
const GROUPS = Object.fromEntries(["council", "thread"].map((group) => [group, Object.keys(COMMANDS).filter((name) => name.startsWith(`${group} `))]));

export function parseArgs(command, argv) {
  const { options } = COMMANDS[command];
  const args = { _: [], json: false, apply: false, open: false, all: false, tool: null, ref: null, issue: null, base: null, role: null, about: null, body: null, thread: null, status: null, cites: null, file: null, branch: null, config: null, evidence: [] };
  const used = new Set();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith("--")) { args._.push(arg); continue; }
    const type = options[arg] ?? misused(command, `unknown option: ${arg}`);
    if (used.has(arg) && type !== "list") misused(command, `${arg} may appear only once`);
    used.add(arg);
    const key = arg.slice(2);
    if (type === "flag") { args[key] = true; continue; }
    if (type === "list") { args[key].push(i + 1 < argv.length ? argv[++i] : misused(command, `${arg} expects a value`)); continue; }
    args[key] = i + 1 < argv.length ? argv[++i] : misused(command, `${arg} expects a value`);
  }
  if (args._.length > 1) misused(command, `unexpected argument: ${args._[1]}`);
  return args;
}

const USAGE = `rp — Radical Pipelines state tooling

Usage:
${Object.values(COMMANDS).map((command) => `  node rp.mjs ${command.usage}`).join("\n")}

--body <file> reads a message body from a file, and --body - from standard input; a quoted heredoc, <<'EOF',
passes the body as written, its backticks and $ included.
See README.md beside this script.
`;

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const [first, ...rest] = process.argv.slice(2);
  try {
    if (!first || first === "--help" || first === "-h") process.stdout.write(USAGE);
    else if (Object.hasOwn(GROUPS, first)) {
      const [subcommand, ...argv] = rest, command = `${first} ${subcommand}`;
      if (!GROUPS[first].includes(command))
        fail(`${first}: ${subcommand ? `unknown subcommand: ${subcommand}` : "missing subcommand"}\nusage:\n${GROUPS[first].map((name) => `  node rp.mjs ${COMMANDS[name].usage}`).join("\n")}`);
      await COMMANDS[command].run(parseArgs(command, argv), publishable);
    } else if (!Object.hasOwn(COMMANDS, first) || Object.values(GROUPS).flat().includes(first)) fail(`unknown command: ${first}\nrun node rp.mjs --help for the commands`);
    else await COMMANDS[first].run(parseArgs(first, rest));
  } catch (error) {
    if (!(error instanceof RpError)) throw error;
    process.stderr.write(`rp: ${error.message}\n`);
    process.exitCode = 1;
  }
}
