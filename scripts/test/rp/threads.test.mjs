import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { Invalid, awaitedRole, isReview, parseRole, parseThread } from "../../../skills/radical-pipelines/scripts/rp.mjs";
import { REVIEW, TO_SPEC, check, frontier, member, pipeline, thread as writeThread, useRepo, write } from "./fixture.mjs";

const NAME = "1-implementer-spec-producer-spec.md";
const HEADER = "status: open\nopener: implementer\nrecipient: spec-producer\nabout: spec\n";
const MESSAGE = "## implementer — abc1234\n\nspec-requirement-2 has no observed input.\n";
const thread = (header, body = MESSAGE) => `---\n${header}---\n\n${body}`;
const valid = thread(HEADER);
const parse = (name, contents) => parseThread(name, contents);
const rejects = (name, contents, reason) => assert.throws(() => parse(name, contents), (error) => error instanceof Invalid && reason.test(error.message));

describe("thread parsing", () => {
  it("reads the frontmatter and the messages", () => {
    const contents = thread(HEADER, `# Title\n\n${MESSAGE}\n## spec-producer — 0123456789abcdef0123456789abcdef01234567\n\nStands: observed.\n\n## owner — abcdef0\n`);
    assert.deepEqual(parse(NAME, contents), {
      number: 1, status: "open", opener: "implementer", recipient: "spec-producer", about: "spec",
      messages: [{ author: "implementer", commit: "abc1234" }, { author: "spec-producer", commit: "0123456789abcdef0123456789abcdef01234567" }, { author: "owner", commit: "abcdef0" }],
    });
  });

  it("reads the values from the frontmatter alone, whatever the body says", () => {
    const contents = thread("status: resolved\nopener: implementer\nrecipient: spec-producer\nabout: spec\n", `status: open\nopener: reviewer\n\n${MESSAGE}`);
    assert.deepEqual([parse(NAME, contents).status, parse(NAME, contents).opener], ["resolved", "implementer"]);
  });

  for (const [recipient, about] of [["owner", "intent"], ["spec-producer", "spec"], ["design-doc-producer", "design-doc"], ["implementer", "implementation"]])
    it(`pairs ${recipient} with ${about}`, () => {
      const status = recipient === "owner" ? "escalated" : "open", opener = ["spec", "design-doc"].includes(about) ? "implementer" : "reviewer";
      const name = `1-${opener}-${recipient}-${about}.md`;
      const cites = recipient === "owner" ? "cites: threads/1-reviewer-implementer-implementation.md\n" : "";
      const contents = thread(`status: ${status}\nopener: ${opener}\nrecipient: ${recipient}\nabout: ${about}\n${cites}`, `## ${opener} — abc1234\n`);
      assert.equal(parse(name, contents).about, about);
    });

  it("accepts CRLF line endings and every status of a thread to a role", () => {
    for (const status of ["open", "resolved", "withdrawn"])
      assert.equal(parse(NAME, valid.replace("open", status).replace(/\n/g, "\r\n")).status, status);
    const review = thread("status: open\nopener: reviewer\nrecipient: implementer\nabout: implementation\n", "## reviewer — abc1234\n");
    for (const status of ["open", "approved", "withdrawn"])
      assert.equal(parse("1-reviewer-implementer-implementation.md", review.replace("open", status).replace(/\n/g, "\r\n")).status, status);
  });

  it("ignores ## lines inside fenced code", () => {
    const contents = `${valid}\n\`\`\`md\n## not a message\n\`\`\`\n\n~~~~\n## spec-producer - nope\n~~~~\n`;
    assert.equal(parse(NAME, contents).messages.length, 1);
  });

  const CITES = "cites: threads/1-implementer-spec-producer-spec.md\n";
  const toOwner = (status, cites = CITES) => thread(`status: ${status}\nopener: implementer\nrecipient: owner\nabout: intent\n${cites}`);
  const malformed = [
    ["a file name without number", "implementer-spec-producer-spec.md", valid, /file name/],
    ["a file name not matching the frontmatter", "1-implementer-spec-producer-design-doc.md", valid, /file name must be 1-implementer-spec-producer-spec\.md/],
    ["the values as body lines, without frontmatter", NAME, `${HEADER}\n${MESSAGE}`, /^frontmatter has no status$/],
    ["a missing status", NAME, valid.replace("status: open\n", ""), /^frontmatter has no status$/],
    ["a missing about", NAME, valid.replace("about: spec\n", ""), /^frontmatter has no about$/],
    ["another key", NAME, valid.replace("about: spec\n", "about: spec\npins: x\n"), /^unexpected frontmatter key: pins$/],
    ["an unknown status", NAME, valid.replace("status: open", "status: closed"), /status must be one of/],
    ["an artifact path instead of its name", NAME, valid.replace("about: spec", "about: 1-spec/spec.md"), /about must be one of/],
    ["a recipient that does not own what the thread is about", NAME, valid.replace("about: spec", "about: implementation"), /a thread about implementation is to implementer$/],
    ["an unknown opener", "1-spec-reviewer-spec-producer-spec.md", valid.replace("opener: implementer", "opener: spec-reviewer"), /opener must be a role/],
    ["an implementer with a seat", "1-implementer-a-spec-producer-spec.md", valid.replace(/implementer/g, "implementer-a"), /opener must be a role/],
    ["a malformed seat id", "1-reviewer-A-spec-producer-spec.md", valid.replace(/implementer/g, "reviewer-A"), /opener must be a role/],
    ["an unknown recipient", NAME.replace("spec-producer", "spec-writer"), valid.replace("recipient: spec-producer", "recipient: spec-writer"), /recipient must be a role/],
    ["a seat of another profile as recipient", "1-implementer-design-doc-producer-a-spec.md", valid.replace("recipient: spec-producer", "recipient: design-doc-producer-a"), /a thread about spec is to spec-producer$/],
    ["a reviewer's thread about the spec", "1-reviewer-spec-producer-spec.md", valid.replace(/implementer/g, "reviewer"), /a reviewer opens threads about implementation and intent alone/],
    ["a reviewer's thread about the design doc", "1-reviewer-design-doc-producer-design-doc.md",
      thread("status: open\nopener: reviewer\nrecipient: design-doc-producer\nabout: design-doc\n", "## reviewer — abc1234\n"), /a reviewer opens threads about implementation and intent alone/],
    ["an open thread of a reviewer's seat", "1-reviewer-a-implementer-implementation.md",
      thread("status: open\nopener: reviewer-a\nrecipient: implementer\nabout: implementation\n", "## reviewer-a — abc1234\n"), /^reviewer-a is no role; close the thread withdrawn$/],
    ["a thread a spec-producer's seat opened", "1-spec-producer-a-design-doc-producer-design-doc.md",
      thread("status: open\nopener: spec-producer-a\nrecipient: design-doc-producer\nabout: design-doc\n", "## spec-producer-a — abc1234\n"), /^a council's seat opens no thread, and gets none: spec-producer-a$/],
    ["a thread to a spec-producer's seat", NAME.replace("spec-producer", "spec-producer-a"), valid.replace("recipient: spec-producer", "recipient: spec-producer-a"), /^a council's seat opens no thread, and gets none: spec-producer-a$/],
    ["owner as opener", "1-owner-spec-producer-spec.md", valid.replace(/implementer/g, "owner"), /owner opens no thread/],
    ["opener equal to recipient", "1-spec-producer-spec-producer-spec.md", valid.replace(/implementer/g, "spec-producer"), /must differ/],
    ["escalated on a thread to a role", NAME, valid.replace("open", "escalated"), /statuses of a thread to owner/],
    ["approved on a thread other than a review thread", NAME, valid.replace("open", "approved"), /a thread other than a review thread closes resolved, not approved/],
    ["resolved on a review thread", "1-reviewer-implementer-implementation.md", thread("status: resolved\nopener: reviewer\nrecipient: implementer\nabout: implementation\n", "## reviewer — abc1234\n"), /a review thread closes approved, not resolved/],
    ["answered on a thread to a role", NAME, valid.replace("open", "answered"), /statuses of a thread to owner/],
    ["open on a thread to owner", "1-implementer-owner-intent.md", toOwner("open"), /statuses of a thread to owner/],
    ["withdrawn on a thread to owner", "1-implementer-owner-intent.md", toOwner("withdrawn"), /statuses of a thread to owner/],
    ["a thread to owner without cites", "1-implementer-owner-intent.md", toOwner("escalated", ""), /a thread to owner names in cites/],
    ["a thread to owner with an empty cites", "1-implementer-owner-intent.md", toOwner("escalated", "cites: \n"), /a thread to owner names in cites/],
    ["cites on a thread to a role", NAME, valid.replace("about: spec\n", `about: spec\n${CITES}`), /cites is only on a thread to owner/],
    ["no message", NAME, thread(HEADER, "Findings without heading.\n"), /no message/],
    ["a first message by the recipient", NAME, valid.replace("## implementer", "## spec-producer"), /first message must be the opener's/],
    ["a message by a third role", NAME, `${valid}\n## reviewer — abc1234\n`, /author must be the opener, the recipient, or owner/],
    ["a heading without commit", NAME, `${valid}\n## spec-producer\n`, /message heading must be/],
    ["a heading with a hyphen instead of an em dash", NAME, `${valid}\n## spec-producer - abc1234\n`, /message heading must be/],
    ["a heading with a non-hex commit", NAME, `${valid}\n## spec-producer — main\n`, /message heading must be/],
  ];
  for (const [what, name, body, reason] of malformed) it(`rejects ${what}`, () => rejects(name, body, reason));

  it("accepts escalated and answered on a thread to owner, with what it cites", () => {
    for (const status of ["escalated", "answered"]) {
      const parsed = parse("1-implementer-owner-intent.md", toOwner(status));
      assert.deepEqual([parsed.status, parsed.cites, parsed.messages.length], [status, "threads/1-implementer-spec-producer-spec.md", 1]);
    }
  });
});

describe("thread roles", () => {
  const roles = [
    ["owner", { profile: "owner", seat: null }],
    ["implementer", { profile: "implementer", seat: null }],
    ["spec-producer", { profile: "spec-producer", seat: null }],
    ["design-doc-producer", { profile: "design-doc-producer", seat: null }],
    ["reviewer", { profile: "reviewer", seat: null }],
    ["spec-producer-a", { profile: "spec-producer", seat: "a" }],
    ["design-doc-producer-fast-1", { profile: "design-doc-producer", seat: "fast-1" }],
    ["reviewer-security", { profile: "reviewer", seat: "security" }],
    ["reviewer-", null],
    ["reviewer--x", null],
    ["implementer-a", null],
    ["owner-a", null],
    ["orchestrator", null],
  ];
  for (const [role, parsed] of roles) it(`${role} is ${parsed ? `${parsed.profile}${parsed.seat ? ` seat ${parsed.seat}` : ""}` : "not a role"}`, () => assert.deepEqual(parseRole(role), parsed));

});

describe("awaited role", () => {
  const base = { opener: "implementer", recipient: "spec-producer" };
  const cases = [
    ["open", ["implementer"], "spec-producer"],
    ["open", ["implementer", "spec-producer"], "implementer"],
    ["open", ["implementer", "spec-producer", "implementer"], "spec-producer"],
    ["open", ["implementer", "owner"], "spec-producer"],
    ["approved", ["implementer"], null],
    ["resolved", ["implementer"], null],
    ["withdrawn", ["implementer", "spec-producer"], null],
    ["answered", ["implementer"], null],
    ["escalated", ["implementer"], null],
  ];
  for (const [status, authors, role] of cases)
    it(`${status} after ${authors.join(", ")} awaits ${role ?? "nobody"}`, () => {
      assert.equal(awaitedRole({ ...base, status, messages: authors.map((author) => ({ author, commit: "abc1234" })) }), role);
    });

  it("a review thread is a reviewer's thread to the implementer", () => {
    assert.equal(isReview({ opener: "reviewer", recipient: "implementer" }), true);
    assert.equal(isReview({ opener: "reviewer", recipient: "spec-producer" }), false);
    assert.equal(isReview({ opener: "design-doc-producer", recipient: "implementer" }), false);
  });
});

describe("threads in a pipeline", () => {
  useRepo();
  const invalidPaths = () => frontier().filter((line) => line.startsWith("malformed"));

  it("accepts threads that share a number with different openers", () => {
    pipeline(3);
    writeThread(TO_SPEC);
    writeThread({ opener: "implementer", recipient: "spec-producer", about: "spec" });
    writeThread(REVIEW);
    assert.deepEqual(invalidPaths(), []);
  });

  // A council's seat is no role: a thread it opened or gets is malformed, but for the closed ones of a `reviewer-<id>`,
  // read as history. [what, the thread, the reason or null]
  const between = (opener, recipient, about, status = "open", ownerLast = false) => ({ opener, recipient, about, status, messages: [[opener, "aaaaaaa"], ...(ownerLast ? [[recipient, "bbbbbbb"]] : [])] });
  const review = (opener, status, ownerLast) => between(opener, "implementer", "implementation", status, ownerLast);
  const SEAT = (name) => `a council's seat opens no thread, and gets none: ${name}`;
  const NO_ROLE = (name) => `${name} is no role; close the thread withdrawn`;
  const seats = [
    ["an open thread a design-doc-producer's seat opened", between("design-doc-producer-a", "spec-producer", "spec"), SEAT("design-doc-producer-a")],
    ["an open thread to a design-doc-producer's seat", between("design-doc-producer", "design-doc-producer-a", "design-doc"), SEAT("design-doc-producer-a")],
    ["a disagreement a spec-producer's seat opened", between("spec-producer-a", "owner", "intent", "escalated"), SEAT("spec-producer-a")],
    ["a withdrawn thread a design-doc-producer's seat opened", between("design-doc-producer-gone", "spec-producer", "spec", "withdrawn", true), SEAT("design-doc-producer-gone")],
    ["an approved thread to a spec-producer's seat", between("implementer", "spec-producer-gone", "spec", "approved", true), SEAT("spec-producer-gone")],
    ["an answered thread a spec-producer's seat opened", between("spec-producer-gone", "owner", "intent", "answered"), SEAT("spec-producer-gone")],
    ["an open thread of a reviewer-<id> awaiting it", review("reviewer-gone", "open", true), NO_ROLE("reviewer-gone")],
    ["an open thread of a reviewer-<id> awaiting a role", review("reviewer-gone", "open"), NO_ROLE("reviewer-gone")],
    ["an open thread of reviewer-default", review("reviewer-default", "open", true), NO_ROLE("reviewer-default")],
    ["an open thread of a reviewer-<id> the council names", review("reviewer-x", "open", true), NO_ROLE("reviewer-x")],
    ["a withdrawn thread of a reviewer-<id>", review("reviewer-gone", "withdrawn"), null],
    ["an approved thread of a reviewer-<id>", review("reviewer-gone", "approved"), null],
    ["an answered thread a reviewer-<id> opened", between("reviewer-gone", "owner", "intent", "answered"), null],
  ];
  for (const [what, fields, reason] of seats)
    it(`${reason ? "rejects" : "reads"} ${what}`, () => {
      pipeline(3, { councils: { reviewer: [member("x")] } });
      const path = writeThread(fields);
      assert.deepEqual(check().frontier.filter((entry) => entry.action === "malformed"), reason ? [{ action: "malformed", target: path, reason }] : []);
    });

  it("keeps the closed threads of a reviewer-<id> as history, which await nobody", () => {
    pipeline(3, { targetPhase: 3 });
    writeThread(review("reviewer-gone", "withdrawn"));
    writeThread({ n: 2, ...between("reviewer-gone", "owner", "intent", "answered"), cites: "threads/1-reviewer-gone-implementer-implementation.md" });
    assert.deepEqual(frontier(), ["complete"]);
  });

  it("reports each thread with the role it awaits", () => {
    pipeline(3);
    writeThread({ ...TO_SPEC, messages: [["design-doc-producer", "aaaaaaa"], ["spec-producer", "bbbbbbb"]] });
    write("threads/notes.txt", "not a thread\n");
    assert.deepEqual(check().threads, [{
      path: "threads/1-design-doc-producer-spec-producer-spec.md", status: "open", opener: "design-doc-producer", recipient: "spec-producer", about: "spec",
      awaits: "design-doc-producer", "approved-commit": null,
    }]);
  });
});
