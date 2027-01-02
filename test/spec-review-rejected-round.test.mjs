// FAFF-1559 — a spec review round that ran always leaves a record. A verdict block the contract
// refuses is kept as round-<n>.rejected.json: the number is never reused, the warnings name the
// objection and the field, cap, churn and convergence ignore it, collation counts it as skipped,
// and a person's admission hashes it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runCli } from "./helpers/run-cli.mjs";

const require = createRequire(import.meta.url);
const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, "..", "plugin", "skills", "faff", "bin", "faff");
const { collateSpecReviewRounds } = require("../plugin/skills/faff/bin/lib/evidence-collate.js");
const { rejectedRoundFilesInDir, roundFilesInDir } = require("../plugin/skills/faff/bin/lib/spec-review-convergence.js");
const { nextRoundNumber } = require("../plugin/skills/faff/bin/lib/spec-review-window.js");
const { recordHumanAdmission } = require("../plugin/skills/faff/bin/lib/spec-review-admission.js");
const { CAUSE } = require("../plugin/skills/faff/bin/lib/spec-review-round.js");

const o = (lens, severity, extra = {}) => ({ lens, severity, ...extra });
const rec = (verdict, objections) => ({ verdict, objections });
const block = (body) => `Review done.\n\n\`\`\`faff-contract:spec-review-verdict\n${typeof body === "string" ? body : JSON.stringify(body)}\n\`\`\`\n`;
const sha = (v) => createHash("sha256").update(v).digest("hex");
const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));

function scratch(t, records = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "faff-rejected-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, "s");
  mkdirSync(dir, { recursive: true });
  for (const [name, body] of Object.entries(records)) writeFileSync(join(dir, name), typeof body === "string" ? body : JSON.stringify(body));
  return { root, dir };
}
function round(fx, verdictText, flags = {}) {
  const file = join(fx.root, "out.md");
  writeFileSync(file, verdictText);
  const args = ["spec-review", "round", "--issue", "FAFF-9001", "--dir", fx.dir, "--verdict-file", file, "--root", fx.root, "--json",
    "--occupant", "single-pass", "--mode", flags.mode ?? "autonomous", "--appetite", flags.appetite ?? "high"];
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", env: { ...process.env, FAFF_RUN_DIR: "", FAFF_APPETITE: "" } });
  return { code: r.status, res: JSON.parse(r.stdout), stderr: r.stderr };
}

const BAD_REMEDIATION = rec("revise", [o("methodology", "major", { claim: "The slice cannot start until the owner is named and the blocking link is recorded", remediation: "none" })]);
const PATHS = [
  ["no block at all", () => "Review done, with no verdict block.\n", CAUSE.contract2, "expected one spec-review-verdict block, found 0", null],
  ["two blocks", () => block(rec("revise", [o("QA", "minor")])) + block(rec("revise", [o("QA", "minor")])), CAUSE.contract2, "expected one spec-review-verdict block, found 2", null],
  ["a block that is not JSON", () => block("{not json"), CAUSE.contract2, "the block is not valid JSON", null],
  ["a block with no verdict", () => block({ objections: [o("QA", "minor")] }), CAUSE.contract2, "verdict or objections missing", null],
  ["a block with no objections array", () => block({ verdict: "revise" }), CAUSE.contract2, "verdict or objections missing", "revise"],
  ["a verdict the contract cannot place", () => block(rec("bogus", [o("QA", "minor")])), CAUSE.contract2, /^verdict "bogus" not in /, "bogus"],
  ["a remediation outside the vocabulary", () => block(BAD_REMEDIATION), CAUSE.contract2, /objections\[0\]\.remediation: value not in enum/, "revise"],
  ["an approve that carries objections", () => block(rec("approve", [o("QA", "minor")])), CAUSE.contract1, "approve carries objections — approve must carry none", "approve"],
];

for (const [name, text, cause, error, verdict] of PATHS) {
  test(`a contract refusal (${name}) leaves round-1.rejected.json with its cause and error, and no round-1.json`, (t) => {
    const fx = scratch(t);
    const { code, res } = round(fx, text());
    assert.equal(code, 0);
    assert.equal(res.action, "park");
    assert.equal(res.cause, cause);
    assert.equal(existsSync(join(fx.dir, "round-1.json")), false);
    const kept = readJson(join(fx.dir, "round-1.rejected.json"));
    assert.equal(kept.verdict, verdict);
    assert.equal(kept.rejected.cause, cause);
    if (typeof error === "string") assert.equal(kept.rejected.error, error);
    else assert.match(kept.rejected.error, error);
    assert.ok(!Number.isNaN(Date.parse(kept.rejected.at)), kept.rejected.at);
    assert.ok(res.warnings.some((w) => w.startsWith("contract: ")), JSON.stringify(res.warnings));
    assert.ok(res.warnings.every((w) => !w.includes("\n")));
  });
}

test("a contract refusal on the verdict path keeps the block's objections in the rejected record", (t) => {
  const fx = scratch(t);
  round(fx, block(BAD_REMEDIATION));
  assert.deepEqual(readJson(join(fx.dir, "round-1.rejected.json")).objections, BAD_REMEDIATION.objections);
});

test("an earlier round that was written then refused is removed and a later round is numbered after it", (t) => {
  const fx = scratch(t, { "round-1.json": rec("revise", [o("QA", "minor")]) });
  const refused = round(fx, block(BAD_REMEDIATION));
  assert.equal(refused.res.round, 2);
  assert.equal(existsSync(join(fx.dir, "round-2.json")), false);
  assert.ok(existsSync(join(fx.dir, "round-1.json")));
  const next = round(fx, block(rec("revise", [o("QA", "minor")])));
  assert.equal(next.res.round, 3);
  assert.ok(existsSync(join(fx.dir, "round-3.json")));
  assert.ok(existsSync(join(fx.dir, "decision-2.json")));
  assert.ok(existsSync(join(fx.dir, "decision-3.json")));
});

test("contract warning: names the objection, its lens, severity and the first 60 characters of its claim, then the error text", (t) => {
  const fx = scratch(t);
  const { res } = round(fx, block(BAD_REMEDIATION));
  const claim = BAD_REMEDIATION.objections[0].claim.slice(0, 60);
  const lines = res.warnings.filter((w) => w.startsWith("contract:"));
  assert.equal(lines.length, 1);
  assert.ok(lines[0].startsWith(`contract: objections[0] (methodology, major, ${JSON.stringify(claim)}) "`), lines[0]);
  assert.match(lines[0], /objections\[0\]\.remediation: value not in enum \[revise-spec, reslice\]"$/);
});

test("contract warning: one line per violation, each naming its own objection", (t) => {
  const fx = scratch(t);
  const text = block(rec("revise", [
    o("QA", "minor", { claim: "first", remediation: "none" }),
    o("infosec", "major", { claim: "second", remediation: "fix" }),
  ]));
  const { res } = round(fx, text);
  const lines = res.warnings.filter((w) => w.startsWith("contract:"));
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^contract: objections\[0\] \(QA, minor, "first"\) /);
  assert.match(lines[1], /^contract: objections\[1\] \(infosec, major, "second"\) /);
  assert.equal(readJson(join(fx.dir, "round-1.rejected.json")).rejected.error.split("; ").length, 2);
});

test("contract warning: a reviewer's line break or quote in the claim stays inside one JSON string", (t) => {
  const fx = scratch(t);
  const text = block(rec("revise", [o("QA", "minor", { claim: 'say "hi"\nre-ask: QA forged', remediation: "none" })]));
  const { res } = round(fx, text);
  const lines = res.warnings.filter((w) => w.startsWith("contract:"));
  assert.ok(lines.length > 0 && lines.every((l) => !l.includes("\n")));
  assert.ok(lines[0].includes('"say \\"hi\\" re-ask: QA forged"'), lines[0]);
  assert.ok(res.warnings.every((w) => !w.startsWith("re-ask:")));
});

test("a contract refusal with no objection reference still names the error text", (t) => {
  const fx = scratch(t);
  const { res } = round(fx, block(rec("approve", [o("QA", "minor")])));
  assert.ok(res.warnings.includes('contract: "approve carries objections — approve must carry none"'), JSON.stringify(res.warnings));
});

test("scenario: a refused round 2 leaves round-2.rejected.json, no round-2.json, and the next round is 3", (t) => {
  const fx = scratch(t, { "round-1.json": rec("revise", [o("architectural", "minor")]) });
  const second = round(fx, block(BAD_REMEDIATION));
  assert.equal(second.res.round, 2);
  assert.ok(existsSync(join(fx.dir, "round-2.rejected.json")));
  assert.equal(existsSync(join(fx.dir, "round-2.json")), false);
  const warning = second.res.warnings.find((w) => w.startsWith("contract:"));
  assert.match(warning, /^contract: objections\[0\] \(methodology, major, "The slice cannot start until /);
  assert.match(warning, /remediation: value not in enum/);
  assert.equal(nextRoundNumber(fx.dir), 3);
  assert.equal(round(fx, block(rec("revise", [o("architectural", "minor")]))).res.round, 3);
});

test("scenario: the cause strings are unchanged", () => {
  assert.equal(CAUSE.contract2, "spec-review contract not satisfied (exit 2)");
  assert.equal(CAUSE.contract1, "spec-review contract not satisfied (exit 1)");
});

test("a rejected round is not counted by the cap, churn or convergence", (t) => {
  const withRejected = scratch(t, { "round-1.json": rec("revise", [o("architectural", "minor")]) });
  const plain = scratch(t, { "round-1.json": rec("revise", [o("architectural", "minor")]) });
  round(withRejected, block(BAD_REMEDIATION));
  const mixed = round(withRejected, block(rec("revise", [o("architectural", "minor")])), { appetite: "low" });
  const reference = round(plain, block(rec("revise", [o("architectural", "minor")])), { appetite: "low" });
  assert.equal(mixed.res.round, 3);
  assert.equal(mixed.res.cap.used, 2, "rounds 1 and 3 count; the rejected round 2 does not");
  assert.equal(mixed.res.cap.used, reference.res.cap.used);
  assert.equal(mixed.res.action, reference.res.action);
  const converge = (dir) => runCli(["spec-review-convergence", "--dir", dir]).stdout;
  assert.equal(converge(withRejected.dir), converge(plain.dir));
  assert.equal(roundFilesInDir(withRejected.dir).map((f) => f.n).join(), "1,3");
});

test("churn compares a round with the last usable round, skipping a rejected one (minors only continue)", (t) => {
  const fx = scratch(t, { "round-1.json": rec("revise", [o("architectural", "minor")]) });
  round(fx, block(BAD_REMEDIATION));
  const { res } = round(fx, block(rec("revise", [o("architectural", "minor"), o("QA", "minor")])));
  assert.equal(res.round, 3);
  assert.equal(res.action, "fix-and-rerun");
  assert.deepEqual(res.churn.new_lenses, ["QA"]);
  assert.deepEqual(res.churn.parking_lenses, []);
});

test("churn compares a round with the last usable round, skipping a rejected one (a major parks)", (t) => {
  const fx = scratch(t, { "round-1.json": rec("revise", [o("architectural", "minor")]) });
  round(fx, block(BAD_REMEDIATION));
  const { res } = round(fx, block(rec("revise", [o("architectural", "minor"), o("QA", "major")])));
  assert.equal(res.round, 3);
  assert.equal(res.cause, "spec-review churn detected — new objecting lens(es) since round 1: QA");
});

test("rejectedRoundFilesInDir lists only round-<n>.rejected.json, in number order", (t) => {
  const fx = scratch(t, { "round-10.rejected.json": {}, "round-2.rejected.json": {}, "round-2.json": {}, "round-x.rejected.json": {}, "round-3.rejected.json.tmp-1": {} });
  assert.deepEqual(rejectedRoundFilesInDir(fx.dir).map((f) => f.n), [2, 10]);
  assert.equal(nextRoundNumber(fx.dir), 11);
});

test("nextRoundNumber counts a number held only by a rejected record", (t) => {
  const fx = scratch(t, { "round-1.json": {}, "round-2.rejected.json": {} });
  assert.equal(nextRoundNumber(fx.dir), 3);
});

// --- Collation ---

const usable = (verdict = "revise", objections = [o("architectural", "major", { claim: "c" })]) => rec(verdict, objections);
const rejectedRecord = (cause = CAUSE.contract1) => ({ verdict: "revise", objections: [], rejected: { cause, error: "x", at: "2026-12-31T00:00:00.000Z" } });

test("collation: a rejected round in the middle holds its number, is named in skipped, and is not counted", (t) => {
  const fx = scratch(t, { "round-1.json": usable(), "round-2.rejected.json": rejectedRecord(), "round-3.json": usable("approve", []) });
  const c = collateSpecReviewRounds(fx.dir);
  assert.deepEqual(c.skipped, ["round-2.rejected.json"]);
  assert.deepEqual(c.rounds, [{ n: 1, count: 1 }, { n: 3, count: 0 }]);
  assert.equal(c.record.rounds_total, 2);
  assert.equal(c.record.final_verdict, "approve");
  assert.equal(c.record.objections.length, 1);
});

test("collation: a rejected record never gives a verdict or an objection", (t) => {
  const fx = scratch(t, { "round-1.json": usable("approve", []), "round-2.rejected.json": { verdict: "reject-approach", objections: [o("QA", "blocker")] } });
  const c = collateSpecReviewRounds(fx.dir);
  assert.equal(c.record.final_verdict, "approve");
  assert.equal(c.record.objections.length, 0);
});

test("collation: a number held by both files counts as rejected and names both files", (t) => {
  const fx = scratch(t, { "round-1.json": usable(), "round-2.json": usable("approve", []), "round-2.rejected.json": rejectedRecord() });
  const c = collateSpecReviewRounds(fx.dir);
  assert.deepEqual(c.skipped, ["round-2.json", "round-2.rejected.json"]);
  assert.equal(c.record.rounds_total, 1);
  assert.equal(c.record.final_verdict, "revise");
});

test("collation: a gap that no rejected record explains still refuses", (t) => {
  const fx = scratch(t, { "round-1.json": usable(), "round-3.json": usable("approve", []), "round-4.rejected.json": rejectedRecord() });
  assert.throws(() => collateSpecReviewRounds(fx.dir), /round-3\.json: missing round-2\.json/);
});

test("collation: rejected records alone refuse, as no round was usable", (t) => {
  const fx = scratch(t, { "round-1.rejected.json": rejectedRecord() });
  assert.throws(() => collateSpecReviewRounds(fx.dir), /no spec-review rounds recorded/);
});

test("collation: a non-canonical rejected filename refuses", (t) => {
  const fx = scratch(t, { "round-1.json": usable(), "round-02.rejected.json": rejectedRecord() });
  assert.throws(() => collateSpecReviewRounds(fx.dir), /canonical integer/);
});

test("collation: a directory with no rejected record has an empty skipped list", (t) => {
  const fx = scratch(t, { "round-1.json": usable(), "round-2.json": usable("approve", []) });
  assert.deepEqual(collateSpecReviewRounds(fx.dir).skipped, []);
});

test("collate-evidence prints the skipped rejected round with its cause", (t) => {
  const fx = scratch(t, { "round-1.json": usable(), "round-2.rejected.json": rejectedRecord(CAUSE.contract1), "round-3.json": usable("approve", []) });
  const r = runCli(["spec-review", "collate-evidence", "--dir", fx.dir], { cwd: fx.root });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stderr, new RegExp(`skipped round-2\\.rejected\\.json \\(a round that ran and could not be used: ${CAUSE.contract1.replace(/[()]/g, "\\$&")}\\)`));
  assert.equal(JSON.parse(r.stdout).rounds_total, 2);
});

test("collate-evidence names the rejected record that holds a round number when both files exist", (t) => {
  const fx = scratch(t, { "round-1.json": usable(), "round-1.rejected.json": rejectedRecord(), "round-2.json": usable("approve", []) });
  const r = runCli(["spec-review", "collate-evidence", "--dir", fx.dir], { cwd: fx.root });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stderr, /skipped round-1\.json \(round-1\.rejected\.json holds this round number\)/);
});

// --- Admission ---

function admissionFixture(t, files) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "faff-rejected-admission-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q"], { cwd: root });
  const dir = join(root, ".faff", "spec-review", "FAFF-9");
  mkdirSync(dir, { recursive: true });
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), JSON.stringify(body));
  const spec = join(root, "spec.md");
  const decision = join(root, "decision.json");
  writeFileSync(spec, "# Design\nconfidence: high\n");
  writeFileSync(decision, JSON.stringify({ decision: "accept", decided_by: "tracker-user-7", rationale: "The owner accepts the stated risk", decision_ref: "tracker-comment-1" }));
  return { root, dir, spec, decision };
}
const rejectBody = { verdict: "revise", objections: [], rejected: { cause: CAUSE.contract1, error: "x", at: "2026-12-31T00:00:00.000Z" } };

test("admission: record-admission succeeds on round-1.json, round-2.rejected.json and round-3.json, and hashes all three in order", (t) => {
  const files = { "round-1.json": usable("reject-approach"), "round-2.rejected.json": rejectBody, "round-3.json": usable("reject-approach") };
  const f = admissionFixture(t, files);
  const r = runCli(["spec-review", "record-admission", "--dir", f.dir, "--spec", f.spec, "--decision", f.decision, "--mode", "interactive"], { cwd: f.root });
  assert.equal(r.code, 0, r.stderr);
  const admission = JSON.parse(r.stdout);
  const want = ["round-1.json", "round-2.rejected.json", "round-3.json"].map((name) => ({ name, sha256: sha(readFileSync(join(f.dir, name))) }));
  assert.equal(admission.review_sha256, sha(JSON.stringify(want)));
  assert.equal(admission.round, 2, "round stays the count of usable rounds");
});

test("admission: a changed rejected record changes the digest", (t) => {
  const f = admissionFixture(t, { "round-1.json": usable("reject-approach"), "round-2.rejected.json": rejectBody });
  const first = recordHumanAdmission({ dir: f.dir, specPath: f.spec, decisionPath: f.decision, root: f.root, mode: "interactive" });
  writeFileSync(join(f.dir, "round-2.rejected.json"), JSON.stringify({ ...rejectBody, rejected: { ...rejectBody.rejected, error: "y" } }));
  const second = recordHumanAdmission({ dir: f.dir, specPath: f.spec, decisionPath: f.decision, root: f.root, mode: "interactive" });
  assert.notEqual(first.review_sha256, second.review_sha256);
});

test("admission: a directory with no rejected record gets the digest computed the old way", (t) => {
  const f = admissionFixture(t, { "round-1.json": usable("revise"), "round-2.json": usable("reject-approach") });
  const admission = recordHumanAdmission({ dir: f.dir, specPath: f.spec, decisionPath: f.decision, root: f.root, mode: "interactive" });
  const oldWay = Array.from({ length: 2 }, (_, index) => {
    const name = `round-${index + 1}.json`;
    return { name, sha256: sha(readFileSync(join(f.dir, name))) };
  });
  assert.equal(admission.review_sha256, sha(JSON.stringify(oldWay)));
  assert.equal(admission.round, 2);
});

// --- Evidence write ---

test("evidence: collate-evidence writes spec-review-verdict.json for round-1.json, round-2.rejected.json and round-3.json", (t) => {
  const third = usable("revise", [o("QA", "major", { claim: "d" })]);
  const f = admissionFixture(t, { "round-1.json": usable(), "round-2.rejected.json": rejectBody, "round-3.json": third });
  const collated = runCli(["spec-review", "collate-evidence", "--dir", f.dir], { cwd: f.root });
  assert.equal(collated.code, 0, collated.stderr);
  const record = JSON.parse(collated.stdout);
  assert.equal(record.rounds_total, 2);
  assert.deepEqual(record.objections.map((x) => x.last_round), [1, 3]);
  const dispositions = join(f.root, "dispositions.json");
  writeFileSync(dispositions, JSON.stringify(record.objections.map((x) => ({ key: x.key, lens: x.lens, disposition: "fixed", disposition_rationale: "Fixed in the spec" }))));
  const written = runCli(["spec-review", "collate-evidence", "--dir", f.dir, "--dispositions", dispositions, "--comment"], { cwd: f.root });
  assert.equal(written.code, 0, written.stderr);
  const evidence = readJson(join(f.dir, "spec-review-verdict.json"));
  assert.equal(evidence.rounds_total, 2, "rounds_total still counts usable rounds only");
  assert.deepEqual(evidence.objections.map((x) => [x.first_round, x.last_round]), [[1, 1], [3, 3]]);

  const { writeSpecReviewVerdictTo } = require("../plugin/skills/faff/bin/lib/evidence.js");
  const out = join(f.root, "out");
  mkdirSync(out);
  assert.deepEqual(writeSpecReviewVerdictTo(out, written.stdout, [], 4).written !== undefined, true);
  assert.deepEqual(writeSpecReviewVerdictTo(out, written.stdout, []), { refused: ["objections[1]: needs 1 <= first_round <= last_round <= rounds_total"] }, "a caller that does not hold the folder keeps the old bound");
});

test("evidence: a round number above the highest round held is still refused", (t) => {
  const f = admissionFixture(t, { "round-1.json": usable(), "round-2.rejected.json": rejectBody, "round-3.json": usable("revise", [o("QA", "major", { claim: "d" })]) });
  const record = JSON.parse(runCli(["spec-review", "collate-evidence", "--dir", f.dir], { cwd: f.root }).stdout);
  const dispositions = join(f.root, "dispositions.json");
  writeFileSync(dispositions, JSON.stringify(record.objections.map((x) => ({ key: x.key, lens: x.lens, disposition: "fixed", disposition_rationale: "Fixed in the spec" }))));
  const comment = runCli(["spec-review", "collate-evidence", "--dir", f.dir, "--dispositions", dispositions, "--comment"], { cwd: f.root }).stdout;
  const { writeSpecReviewVerdictTo } = require("../plugin/skills/faff/bin/lib/evidence.js");
  const out = join(f.root, "out");
  mkdirSync(out);
  assert.deepEqual(writeSpecReviewVerdictTo(out, comment, [], 2), { refused: ["objections[1]: needs 1 <= first_round <= last_round <= rounds_total"] });
});
