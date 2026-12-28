// FAFF-1500: the standing rule (plugin/skills/faff/bin/lib/review-standing.ts), pure: when a review `pass`
// stands, and when an acceptance file counts. The CLI, the readers and the writers that call it have their own
// test files; this one pins the rule itself.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const standingModule = require("../plugin/skills/faff/bin/lib/review-standing.js");
const { REVIEW_ACCEPTANCE_THRESHOLD, atThreshold, blockerLine, blockingRecords, readReviewAcceptance, reviewStanding, seriousRiskIds, unsettledFindings } = standingModule;

const ISSUE = "FAFF-1";
const ABSENT = { state: "absent" };
const f = (id, severity, disposition, extra = {}) => ({ finding_id: id, title: `Title of ${id}`, severity, disposition, ...extra });
const verdict = (findings, signal = "pass") => ({ signal, findings });
const reasons = (v, acceptance = ABSENT) => reviewStanding(v, acceptance).blocking.map((b) => [b.finding_id, b.reason]);

test("the threshold is the fixed, frozen set critical and major", () => {
  assert.deepEqual([...REVIEW_ACCEPTANCE_THRESHOLD], ["critical", "major"]);
  assert.ok(Object.isFrozen(REVIEW_ACCEPTANCE_THRESHOLD));
  assert.deepEqual(["critical", "major", "minor", "observation", null, "blocker", ""].map(atThreshold), [true, true, false, false, true, true, true]);
});

test("a pass with no finding, or with only settled and non-defect findings, stands", () => {
  assert.deepEqual(reviewStanding(verdict([]), ABSENT), { signal: "pass", standing: true, blocking: [] });
  assert.deepEqual(reviewStanding({ signal: "pass" }, ABSENT), { signal: "pass", standing: true, blocking: [] }, "no findings key");
  const settled = verdict([
    f("a", "critical", "fixed"), f("b", "major", "refuted"), f("c", "minor", "accepted-risk"), f("d", "observation", "accepted-risk"),
    f("e", "observation", "open"), f("g", "observation", null), f("h", "observation", undefined),
  ]);
  assert.equal(reviewStanding(settled, ABSENT).standing, true);
});

test("an open, null or absent outcome on a defect finding blocks, for every severity, including none", () => {
  for (const disposition of ["open", null, undefined, "banana", 7]) {
    for (const severity of ["critical", "major", "minor", null, "blocker"]) {
      assert.deepEqual(reasons(verdict([f("x", severity, disposition)])), [["x", "unsettled"]], `${severity} ${String(disposition)}`);
    }
  }
});

test("an accepted risk at critical or major, or with no valid severity, needs a covering acceptance", () => {
  for (const severity of ["critical", "major", null, "blocker", "MAJOR"]) {
    const v = verdict([f("x", severity, "accepted-risk")]);
    assert.deepEqual(reasons(v), [["x", "needs-acceptance"]], String(severity));
    assert.equal(reviewStanding(v, { state: "valid", accepted: ["x"] }).standing, true);
    assert.deepEqual(reasons(v, { state: "valid", accepted: ["other"] }), [["x", "needs-acceptance"]]);
    assert.deepEqual(reasons(v, { state: "stale" }), [["x", "stale-acceptance"]]);
  }
});

test("an accepted risk at minor or observation never needs an acceptance, and a refuted or fixed critical needs none", () => {
  for (const severity of ["minor", "observation"]) assert.equal(reviewStanding(verdict([f("x", severity, "accepted-risk")]), ABSENT).standing, true);
  for (const disposition of ["fixed", "refuted"]) assert.equal(reviewStanding(verdict([f("x", "critical", disposition)]), ABSENT).standing, true);
});

test("a legacy finding with no id cannot be covered by any acceptance", () => {
  const v = verdict([{ title: "Old", severity: "major", disposition: "accepted-risk" }]);
  assert.deepEqual(reviewStanding(v, { state: "valid", accepted: ["Old", "", "null"] }).blocking, [{ finding_id: null, severity: "major", title: "Old", reason: "needs-acceptance" }]);
});

test("seriousRiskIds lists each accepted risk at the threshold once, in verdict order, with null for a finding that has no id", () => {
  const v = verdict([
    f("a", "major", "accepted-risk"), f("b", "minor", "accepted-risk"), f("c", "critical", "fixed"), f("d", null, "accepted-risk"),
    f("a", "major", "accepted-risk"), { title: "No id", severity: "critical", disposition: "accepted-risk" }, f("e", "major", "open"), f("g", "blocker", "accepted-risk"),
  ]);
  assert.deepEqual(seriousRiskIds(v), ["a", "d", null, "g"]);
  for (const none of [{ signal: "pass" }, { findings: "not a list" }, null, "text"]) assert.deepEqual(seriousRiskIds(none), []);
});

test("blocking findings come in verdict order, each with its own reason", () => {
  const v = verdict([f("one", "major", "accepted-risk"), f("two", "minor", "open"), f("three", "critical", "accepted-risk"), f("four", "minor", "fixed")]);
  assert.deepEqual(reasons(v, { state: "valid", accepted: ["three"] }), [["one", "needs-acceptance"], ["two", "unsettled"]]);
  assert.deepEqual(reasons(v), [["one", "needs-acceptance"], ["two", "unsettled"], ["three", "needs-acceptance"]]);
});

test("a verdict that is not a pass never stands and blocks nothing by name; its signal passes through unchanged", () => {
  for (const signal of ["fail", "needs-human", "unavailable", "weird"]) {
    assert.deepEqual(reviewStanding(verdict([f("x", "major", "open")], signal), ABSENT), { signal, standing: false, blocking: [] });
  }
});

test("the rule is total: garbage in never throws and never stands", () => {
  for (const garbage of [null, undefined, 5, "pass", [], { signal: 7 }]) {
    const out = reviewStanding(garbage, ABSENT);
    assert.equal(out.standing, false);
    assert.deepEqual(out.blocking, []);
    assert.equal(typeof out.signal, "string");
  }
  assert.deepEqual(reasons({ signal: "pass", findings: "oops" }), [[null, "unsettled"]]);
  assert.deepEqual(reasons({ signal: "pass", findings: [null, "x", 3, []] }), [[null, "unsettled"], [null, "unsettled"], [null, "unsettled"], [null, "unsettled"]]);
  assert.deepEqual(unsettledFindings(undefined), []);
  assert.deepEqual(unsettledFindings([f("a", "major", "open"), f("b", "minor", "fixed")]).map((b) => b.finding_id), ["a"]);
});

test("blockerLine names the id, or no id and the title, the severity or no severity, and the reason in words", () => {
  const line = (b) => blockerLine({ finding_id: null, severity: null, title: null, ...b });
  assert.equal(line({ finding_id: "src/a.js::x", severity: "major", reason: "unsettled" }), "review finding src/a.js::x (major): no settled outcome");
  assert.equal(line({ finding_id: "x", severity: "critical", reason: "needs-acceptance" }), "review finding x (critical): accepted risk with no acceptance by someone other than the builder");
  assert.equal(line({ finding_id: "x", severity: "major", reason: "stale-acceptance" }), "review finding x (major): accepted risk whose acceptance was recorded for a different version of the verdict");
  assert.equal(line({ title: "Old thing", reason: "unsettled" }), "review finding (no id) Old thing (no severity): no settled outcome");
  assert.equal(line({ reason: "unsettled" }), "review finding (no id) (no severity): no settled outcome");
});

test("blockingRecords gives each blocking entry the verdict's own record, findings with no id and settled twins included", () => {
  const old = (disposition, note) => ({ title: "Same", severity: "major", disposition, disposition_rationale: note });
  const v = verdict([
    old("fixed", "settled twin"), old("accepted-risk", "first"),
    f("x", "major", "accepted-risk", { disposition_rationale: "covered" }), f("x", "major", "open", { disposition_rationale: "reopened twin" }),
    old("accepted-risk", "second"), "not a record",
  ]);
  const notes = (acceptance) => {
    const { blocking } = reviewStanding(v, acceptance);
    return blockingRecords(v, blocking).map((record) => (record === null ? null : record.disposition_rationale));
  };
  assert.deepEqual(notes({ state: "valid", accepted: ["x"] }), ["first", "reopened twin", "second", null]);
  assert.deepEqual(notes(ABSENT), ["first", "covered", "reopened twin", "second", null]);
  assert.deepEqual(notes({ state: "stale" }), ["first", "covered", "reopened twin", "second", null]);
  assert.deepEqual(blockingRecords({ signal: "pass", findings: "oops" }, reviewStanding({ signal: "pass", findings: "oops" }, ABSENT).blocking), [null]);
  assert.deepEqual(blockingRecords(null, []), []);
  assert.deepEqual(blockingRecords("pass", [{ finding_id: null, severity: null, title: null, reason: "unsettled" }]), [null]);
});

// --- reading the acceptance file ---------------------------------------------------------------------------------

const REPO = join(import.meta.dirname, "..");
const EXAMPLE = JSON.parse(readFileSync(join(REPO, "plugin", "skills", "faff", "contracts", "evidence-v0.4", "schema", "examples", "review-acceptance.example.json"), "utf8"));
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const VERDICT_BYTES = Buffer.from(JSON.stringify({ signal: "pass", findings: [{ finding_id: EXAMPLE.accepted[0].finding_id, severity: "major", title: "Missing null check", disposition: "accepted-risk" }] }));
const stampLine = (sha, extra = {}) => JSON.stringify({ schema: 2, run_id: "run-x", seq: 1, ts: "2026-01-01T00:00:00.000Z", prev: "0".repeat(64), phase: "build", type: "review-acceptance-stamp", issue: ISSUE, data: { issue: ISSUE, sha256: sha }, ...extra });

function acceptance(overrides = {}) {
  const doc = { ...EXAMPLE, issue: ISSUE, subject: { kind: "review-verdict", sha256: sha256(VERDICT_BYTES) }, ...overrides };
  const bytes = Buffer.from(JSON.stringify(doc, null, 2) + "\n");
  return { doc, bytes };
}

const read = ({ bytes }, events, verdictBytes = VERDICT_BYTES, issue = ISSUE) => readReviewAcceptance({ fileBytes: bytes, eventsBytes: events === null ? null : Buffer.from(events), verdictBytes, issue });

test("an acceptance the latest stamp hashes, for this verdict and issue, is valid and lists what it accepted", () => {
  const a = acceptance();
  assert.deepEqual(read(a, stampLine(sha256(a.bytes)) + "\n"), { state: "valid", accepted: [EXAMPLE.accepted[0].finding_id] });
  assert.deepEqual(read(a, stampLine("f".repeat(64)) + "\n" + stampLine(sha256(a.bytes)) + "\n"), { state: "valid", accepted: [EXAMPLE.accepted[0].finding_id] }, "the latest stamp counts");
  assert.deepEqual(read(a, stampLine(sha256(a.bytes)) + "\n{\"torn"), { state: "valid", accepted: [EXAMPLE.accepted[0].finding_id] }, "a torn final line is tolerated");
});

test("an acceptance for another version of the verdict reads as stale, not absent", () => {
  const a = acceptance({ subject: { kind: "review-verdict", sha256: "a".repeat(64) } });
  assert.deepEqual(read(a, stampLine(sha256(a.bytes)) + "\n"), { state: "stale" });
});

test("every other untrusted acceptance reads as absent", () => {
  const a = acceptance();
  const stamped = stampLine(sha256(a.bytes)) + "\n";
  const absent = (label, input) => assert.deepEqual(input, ABSENT, label);
  absent("no file", readReviewAcceptance({ fileBytes: null, eventsBytes: Buffer.from(stamped), verdictBytes: VERDICT_BYTES, issue: ISSUE }));
  absent("not JSON", readReviewAcceptance({ fileBytes: Buffer.from("nope"), eventsBytes: Buffer.from(stamped), verdictBytes: VERDICT_BYTES, issue: ISSUE }));
  absent("not UTF-8", readReviewAcceptance({ fileBytes: Buffer.from([0xff, 0xfe, 0x7b, 0x7d]), eventsBytes: Buffer.from(stamped), verdictBytes: VERDICT_BYTES, issue: ISSUE }));
  absent("no events", read(a, null));
  absent("no stamp", read(a, "\n"));
  absent("a stamp for other bytes", read(a, stampLine("b".repeat(64)) + "\n"));
  absent("an older stamp matches but a later one does not", read(a, stampLine(sha256(a.bytes)) + "\n" + stampLine("c".repeat(64)) + "\n"));
  absent("a stamp for another issue", read(a, stampLine(sha256(a.bytes), { issue: "FAFF-2", data: { issue: "FAFF-2", sha256: sha256(a.bytes) } }) + "\n"));
  absent("a stamp whose data names another issue", read(a, stampLine(sha256(a.bytes), { data: { issue: "FAFF-2", sha256: sha256(a.bytes) } }) + "\n"));
  absent("a corrupt line before the stamp", read(a, "garbage\n" + stamped));
  absent("the file names another issue", read(acceptance({ issue: "FAFF-2" }), stampLine(sha256(acceptance({ issue: "FAFF-2" }).bytes)) + "\n"));
  absent("the file is read for another issue", read(a, stamped, VERDICT_BYTES, "FAFF-2"));
  const bad = acceptance({ authentication: "signed" });
  absent("a record that breaks its schema", read(bad, stampLine(sha256(bad.bytes)) + "\n"));
  const extra = acceptance({ unexpected: true });
  absent("a record with a field the schema does not know", read(extra, stampLine(sha256(extra.bytes)) + "\n"));
  const missing = acceptance({ accepted: [{ finding_id: "not in the verdict", severity: "major", title: "x" }] });
  absent("an accepted finding the verdict does not carry", read(missing, stampLine(sha256(missing.bytes)) + "\n"));
  const notRisk = Buffer.from(JSON.stringify({ signal: "pass", findings: [{ finding_id: EXAMPLE.accepted[0].finding_id, severity: "major", disposition: "refuted" }] }));
  const forNotRisk = acceptance({ subject: { kind: "review-verdict", sha256: sha256(notRisk) } });
  absent("an accepted finding the verdict settled another way", read(forNotRisk, stampLine(sha256(forNotRisk.bytes)) + "\n", notRisk));
});

test("a valid acceptance covers exactly the findings it names", () => {
  const id = EXAMPLE.accepted[0].finding_id;
  const two = Buffer.from(JSON.stringify({ signal: "pass", findings: [
    { finding_id: id, severity: "major", title: "A", disposition: "accepted-risk" },
    { finding_id: "other::finding", severity: "critical", title: "B", disposition: "accepted-risk" },
  ] }));
  const a = acceptance({ subject: { kind: "review-verdict", sha256: sha256(two) } });
  const covered = read(a, stampLine(sha256(a.bytes)) + "\n", two);
  assert.equal(covered.state, "valid");
  assert.deepEqual(reasons(JSON.parse(two), covered), [["other::finding", "needs-acceptance"]]);
});
