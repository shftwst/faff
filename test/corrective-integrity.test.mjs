// FAFF-373 (fail-safe half) + FAFF-325 (activation half) — the corrective-integrity
// gate over the FAFF-278 forge surface. Exercises the pure functions in-process
// (injected `fsq`, zero real fs/network) and the CLI seam via runCli. Per ADR 0002 —
// assert the deterministic seam (returned object / exit / parsed JSON), never prose.
// The cases at the end of the file, which were the module's --selftest, call the same
// functions in process.
//
// The bin is an extensionless CommonJS file; imported from ESM it exposes only the
// default export, so we destructure the exported pure functions off it.

import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { runCli } from "./helpers/run-cli.mjs";
import faff from "../plugin/skills/faff/bin/faff";
// VIOLATION_BASES is not on the bin's export list, so it comes from the module.
import { VIOLATION_BASES } from "../plugin/skills/faff/bin/lib/corrective-integrity.js";

const { correctiveIntegrityProbe, integrityGate, correctiveIntegrityDirs } = faff;

const mkFsq = (environText) => ({ readEnviron: () => environText || "" });
const runDir = path.join("/tmp", "faff", "runs", "20260705-lights-out");
const reqDirs = correctiveIntegrityDirs(runDir, "FAFF-1");
const wellFormedDecl = `v1:${path.join(runDir, "corrective")},${path.join(runDir, "run-ledger.json")},${path.join(runDir, "FAFF-1")}`;
const narrowDecl = `v1:${path.join(runDir, "corrective")}`; // omits run-ledger.json + the FAFF-1 dir

// Honest absence: no pid-1 declaration, nothing inherited — asserted:false / no-declaration,
// regardless of what the (now repurposed) third `requiredDirs` argument carries. A garbage
// third arg (a non-array, or a bogus "trust me" style value) must never open a trust shortcut.
test("probe → asserted:false / no-declaration when nothing is declared, for any requiredDirs shape", () => {
  for (const dirs of [undefined, [], ["/x"], "trust-me", { asserted: true }, null]) {
    const p = correctiveIntegrityProbe({}, mkFsq(""), dirs);
    assert.equal(p.asserted, false, JSON.stringify(dirs));
    assert.equal(p.basis, "no-declaration");
  }
});

// THE security-critical case: a declaration sourced from the CLI's own inherited
// (build-lane-writable / shell-profile-poisonable) env must NEVER flip the probe to
// trusted — only pid-1 environ is a trust source. Absent from pid-1 -> env-injection.
test("probe: a declaration ONLY in inherited env (shell-sourced rc file) → env-injection, never trusted", () => {
  const p = correctiveIntegrityProbe({ FAFF_INTEGRITY_BOUNDARY: wellFormedDecl }, mkFsq(""), reqDirs);
  assert.equal(p.asserted, false);
  assert.equal(p.basis, "env-injection");
});

// A genuine pid-1 declaration whose value the inherited env DISAGREES with is tamper
// evidence too — never silently prefer the trusted source over a stray mismatch.
test("probe: inherited env disagrees with a genuine pid-1 declaration → env-injection", () => {
  const p = correctiveIntegrityProbe(
    { FAFF_INTEGRITY_BOUNDARY: narrowDecl },
    mkFsq(`X=1\0FAFF_INTEGRITY_BOUNDARY=${wellFormedDecl}`),
    reqDirs,
  );
  assert.equal(p.basis, "env-injection");
});

// A genuine pid-1 declaration the inherited env happens to AGREE with (legitimate
// propagation, not poisoning) is not penalised.
test("probe: inherited env AGREES with a genuine pid-1 declaration → not penalised", () => {
  const p = correctiveIntegrityProbe(
    { FAFF_INTEGRITY_BOUNDARY: wellFormedDecl },
    mkFsq(`X=1\0FAFF_INTEGRITY_BOUNDARY=${wellFormedDecl}`),
    reqDirs,
  );
  assert.equal(p.asserted, true);
});

test("probe: a pid-1 declaration that fails to parse → malformed", () => {
  for (const bad of ["garbage-no-colon", "v1:", ":dirs-with-no-version"]) {
    const p = correctiveIntegrityProbe({}, mkFsq(`FAFF_INTEGRITY_BOUNDARY=${bad}`), []);
    assert.equal(p.basis, "malformed", bad);
  }
});

test("probe: a well-formed declaration whose dir set omits a required path → dir-mismatch (bypass, not partial pass)", () => {
  const p = correctiveIntegrityProbe({}, mkFsq(`FAFF_INTEGRITY_BOUNDARY=${narrowDecl}`), reqDirs);
  assert.equal(p.asserted, false);
  assert.equal(p.basis, "dir-mismatch");
});

test("probe: a well-formed declaration covering the full forge surface → asserted:true", () => {
  const p = correctiveIntegrityProbe({}, mkFsq(`FAFF_INTEGRITY_BOUNDARY=${wellFormedDecl}`), reqDirs);
  assert.equal(p.asserted, true);
  assert.equal(p.basis, "asserted");
});

// Unasserted gate dispositions: corrective degrades to Channel D, detection to
// reconcile-only.
test("gate: unasserted corrective → channel-D", () => {
  const g = integrityGate({ asserted: false, basis: "no-declaration" }, "corrective");
  assert.deepEqual(g, { trusted: false, disposition: "channel-D" });
});

test("gate: unasserted detection → reconcile-only", () => {
  const g = integrityGate({ asserted: false, basis: "no-declaration" }, "detection");
  assert.deepEqual(g, { trusted: false, disposition: "reconcile-only" });
});

// merge-floor (FAFF-325, the F1 audit fold): honest absence -> "unasserted" (cmdMergeGate
// applies its own level branch on top); a violation basis -> "refuse", never level-graded.
test("gate: merge-floor + no-declaration → unasserted", () => {
  const g = integrityGate({ asserted: false, basis: "no-declaration" }, "merge-floor");
  assert.deepEqual(g, { trusted: false, disposition: "unasserted" });
});

test("gate: merge-floor + a violation basis → refuse", () => {
  for (const basis of ["env-injection", "malformed", "dir-mismatch"]) {
    const g = integrityGate({ asserted: false, basis }, "merge-floor");
    assert.deepEqual(g, { trusted: false, disposition: "refuse" }, basis);
  }
});

test("gate: merge-floor + asserted:true → trusted", () => {
  const g = integrityGate({ asserted: true, basis: "asserted" }, "merge-floor");
  assert.deepEqual(g, { trusted: true, disposition: "trusted" });
});

// An unknown consumer fails safe to Channel D — never trusted.
test("gate: unknown consumer → not trusted / channel-D", () => {
  for (const consumer of ["wat", "", undefined, null, "ledger"]) {
    const g = integrityGate({ asserted: false }, consumer);
    assert.equal(g.trusted, false, `consumer=${consumer}`);
    assert.equal(g.disposition, "channel-D");
  }
});

// The asserted:true → trusted branch is reachable from a genuine or synthetic probe result.
test("gate: asserted:true → trusted (every consumer)", () => {
  assert.deepEqual(integrityGate({ asserted: true }, "corrective"), { trusted: true, disposition: "trusted" });
  assert.deepEqual(integrityGate({ asserted: true }, "detection"), { trusted: true, disposition: "trusted" });
  assert.deepEqual(integrityGate({ asserted: true }, "merge-floor"), { trusted: true, disposition: "trusted" });
});

// Fail-safe against a malformed probe result: only a strict === true asserts.
test("gate: truthy-but-not-true asserted is NOT trusted (fail-safe)", () => {
  for (const bad of [{ asserted: 1 }, { asserted: "true" }, {}, null, undefined]) {
    const g = integrityGate(bad, "corrective");
    assert.equal(g.trusted, false, JSON.stringify(bad));
    assert.equal(g.disposition, "channel-D");
  }
});

// The integrity-dir set is single-sourced from the run-dir layout: every path is
// under the run dir, and it includes both the ledger path and the corrective dir.
// Omitting `issue` yields the original FAFF-373 2-entry set unchanged; passing it
// adds the three FAFF-325 merge-floor artifacts.
test("correctiveIntegrityDirs(runDir): 2 base entries, all under runDir", () => {
  const dirs = correctiveIntegrityDirs(runDir);
  assert.equal(dirs.length, 2);
  for (const d of dirs) assert.ok(d === runDir || d.startsWith(runDir + path.sep), `not under runDir: ${d}`);
  assert.ok(dirs.includes(path.join(runDir, "run-ledger.json")), "missing the ledger path");
  assert.ok(dirs.includes(path.join(runDir, "corrective")), "missing the corrective-artifact dir");
});

test("correctiveIntegrityDirs(runDir, issue): 13 entries including the review acceptance, the exception ratification, delivery scope and spec custody", () => {
  const dirs = correctiveIntegrityDirs(runDir, "FAFF-1");
  assert.equal(dirs.length, 13);
  assert.ok(dirs.includes(path.join(runDir, "FAFF-1", "ac-checklist.json")));
  assert.ok(dirs.includes(path.join(runDir, "FAFF-1", "review-verdict.json")));
  assert.ok(dirs.includes(path.join(runDir, "FAFF-1", "holdout.json")));
  assert.ok(dirs.includes(path.join(runDir, "FAFF-1", "human-only-acs.json")));
  assert.ok(dirs.includes(path.join(runDir, "FAFF-1", "review-acceptance.json")));
  assert.ok(dirs.includes(path.join(runDir, "FAFF-1", "ac-exception-ratification.json")));
  assert.deepEqual(dirs.slice(4, 10).map((d) => path.basename(d)), ["holdout.json", "human-only-acs.json", "review-acceptance.json", "ac-exception-ratification.json", "ac-tool-evidence.json", "merge-record.json"]);
  assert.ok(dirs.includes(path.join(runDir, "FAFF-1", "merge-record.json")));
  assert.ok(dirs.includes(path.join(runDir, "FAFF-1", "post-merge-verification.json")));
});

// FAFF-466: the additive opts.events extension — detection-consumer-only, never
// changing the corrective/merge-floor 2-/13-entry shape above.
test("correctiveIntegrityDirs(runDir, issue, {events:true}): additive events.jsonl, existing 2-/13-entry shapes stay byte-identical", () => {
  assert.equal(correctiveIntegrityDirs(runDir).length, 2, "no-opts base shape unchanged");
  assert.equal(correctiveIntegrityDirs(runDir, "FAFF-1").length, 13, "no-opts with-issue shape unchanged");
  const withEvents = correctiveIntegrityDirs(runDir, null, { events: true });
  assert.equal(withEvents.length, 3);
  assert.ok(withEvents.includes(path.join(runDir, "events.jsonl")));
  const withIssueAndEvents = correctiveIntegrityDirs(runDir, "FAFF-1", { events: true });
  assert.equal(withIssueAndEvents.length, 14);
  assert.ok(withIssueAndEvents.includes(path.join(runDir, "events.jsonl")));
});

// Scenario 4 (FAFF-466): a declaration covering run-ledger.json + corrective/ but NOT
// events.jsonl → dir-mismatch/reconcile-only when checked against the detection
// consumer's (events-inclusive) required-dir set, while the SAME declaration, checked
// against the corrective consumer's narrower (no-events) required-dir set, is
// unaffected — the events.jsonl requirement is detection-only, not a global tightening.
test("Scenario 4 (FAFF-466): a declaration omitting events.jsonl → dir-mismatch for detection's required-dir set, but still fully covers corrective's narrower set", () => {
  const declCoveringBaseOnly = `v1:${path.join(runDir, "corrective")},${path.join(runDir, "run-ledger.json")}`;
  const detectionReqDirs = correctiveIntegrityDirs(runDir, null, { events: true });
  const pDetection = correctiveIntegrityProbe({}, mkFsq(`FAFF_INTEGRITY_BOUNDARY=${declCoveringBaseOnly}`), detectionReqDirs);
  assert.equal(pDetection.asserted, false);
  assert.equal(pDetection.basis, "dir-mismatch");
  assert.equal(integrityGate(pDetection, "detection").disposition, "reconcile-only");

  const correctiveReqDirs = correctiveIntegrityDirs(runDir); // base 2-entry set, no events param
  const pCorrective = correctiveIntegrityProbe({}, mkFsq(`FAFF_INTEGRITY_BOUNDARY=${declCoveringBaseOnly}`), correctiveReqDirs);
  assert.equal(pCorrective.asserted, true, "the SAME declaration fully covers the corrective consumer's required-dir set (events.jsonl is detection-only)");
  assert.equal(integrityGate(pCorrective, "corrective").disposition, "trusted");
});

// CLI seam: default consumer (corrective), real (non-container, no declaration) host →
// asserted:false / no-declaration / channel-D, exit 0 (report/degrade, never a hard refuse).
test("corrective-integrity --json: asserted:false / no-declaration / channel-D, exit 0", () => {
  const { stdout, code } = runCli(["corrective-integrity", "--json"]);
  assert.equal(code, 0, stdout);
  const out = JSON.parse(stdout);
  assert.equal(out.asserted, false);
  assert.equal(out.basis, "no-declaration");
  assert.equal(out.trusted, false);
  assert.equal(out.disposition, "channel-D");
});

// FAFF-466: consumer=detection with a REAL --run-dir whose events.jsonl does not
// (yet) exist — a fresh run — must not crash. correctiveIntegrityDirs/dirsCoverAll
// only ever compare declared strings, never touch the filesystem, so an unwritten
// required path degrades the same honest way as any other.
test("corrective-integrity --consumer detection --run-dir <fresh, no events.jsonl> --json: no crash, reconcile-only, exit 0", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "faff466-"));
  try {
    const { stdout, code } = runCli(["corrective-integrity", "--consumer", "detection", "--run-dir", dir, "--json"]);
    assert.equal(code, 0, stdout);
    const out = JSON.parse(stdout);
    assert.equal(out.trusted, false);
    assert.equal(out.disposition, "reconcile-only");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// CLI seam: consumer=detection → reconcile-only, still exit 0 (degrade, not refuse).
test("corrective-integrity --consumer detection --json: reconcile-only, exit 0", () => {
  const { stdout, code } = runCli(["corrective-integrity", "--consumer", "detection", "--json"]);
  assert.equal(code, 0, stdout);
  const out = JSON.parse(stdout);
  assert.equal(out.asserted, false);
  assert.equal(out.trusted, false);
  assert.equal(out.disposition, "reconcile-only");
});

// CLI seam: consumer=merge-floor → unasserted, still exit 0 (the CLI reports/degrades;
// cmdMergeGate is the call site that turns this into a refusal).
test("corrective-integrity --consumer merge-floor --json: unasserted, exit 0", () => {
  const { stdout, code } = runCli(["corrective-integrity", "--consumer", "merge-floor", "--json"]);
  assert.equal(code, 0, stdout);
  const out = JSON.parse(stdout);
  assert.equal(out.asserted, false);
  assert.equal(out.trusted, false);
  assert.equal(out.disposition, "unasserted");
});

// CLI seam: an unknown --consumer is a usage error (exit 2), not a silent channel-D.
// The gate's unknown→channel-D fail-safe stays; the CLI rejects garbage loudly.
test("corrective-integrity --consumer bogus: usage error, exit 2", () => {
  const { code, stderr } = runCli(["corrective-integrity", "--consumer", "bogus", "--json"]);
  assert.equal(code, 2);
  assert.match(stderr, /unknown --consumer/);
});

// Lights-out integration: the preflight/ledger JSON carries the corrective_authority
// capability flag (channel-D-only, since no boundary is asserted on this host) — a
// capability RECORD. Robust to the preflight's proceed/refuse verdict + any non-JSON
// preamble: pick the JSON line carrying the flag.
test("lights-out --check --json carries corrective_authority: channel-D-only", () => {
  const { stdout } = runCli(["lights-out", "--check", "--json"]);
  const line = stdout.trim().split("\n").filter((l) => l.includes("corrective_authority")).pop();
  assert.ok(line, `no corrective_authority in lights-out --check --json output:\n${stdout}`);
  const out = JSON.parse(line);
  assert.equal(out.corrective_authority, "channel-D-only");
});

test('a pid-1 boundary omitting delivery scope or spec custody is incomplete', () => {
  const complete=correctiveIntegrityDirs(runDir,'FAFF-1');
  for(const file of ['delivery-scope.json','spec-commit.json']) {
    const member=path.join(runDir,'FAFF-1',file);
    assert.ok(complete.includes(member),'missing custody member '+file);
    const declaration='v1:'+complete.filter(name=>name!==member).join(',');
    const probe=correctiveIntegrityProbe({},mkFsq('FAFF_INTEGRITY_BOUNDARY='+declaration),complete);
    assert.equal(probe.asserted,false,file);
    assert.equal(probe.basis,'dir-mismatch',file);
  }
});

// --- in-process: the module's former --selftest, one test per case ----------------------------------
// The former self-test ran over its own run dir, so its fixtures take an xyz prefix: the runDir, reqDirs,
// wellFormedDecl and narrowDecl above are built on another run dir. Its mkFsq is the one above.

const INTEGRITY_DECL_ENV = "FAFF_INTEGRITY_BOUNDARY";
const xyzRunDir = path.join("/tmp", "faff-run-xyz");
const xyzReqDirs = correctiveIntegrityDirs(xyzRunDir, "FAFF-1");
const xyzWellFormedDecl = `v1:${path.join(xyzRunDir, "corrective")},${path.join(xyzRunDir, "run-ledger.json")},${path.join(xyzRunDir, "FAFF-1")}`;
const xyzNarrowDecl = `v1:${path.join(xyzRunDir, "corrective")}`; // omits run-ledger.json + the FAFF-1 dir
const unasserted = { asserted: false, basis: "no-declaration" };
const asserted = { asserted: true, basis: "asserted" };

// --- probe: honest absence ---
test("probe: bare env/fsq -> no-declaration", () => {
  assert.equal(correctiveIntegrityProbe({}, mkFsq(""), []).basis, "no-declaration");
});

test("probe: pid-1 environ present but no FAFF_INTEGRITY_BOUNDARY key -> no-declaration", () => {
  assert.equal(correctiveIntegrityProbe({}, mkFsq("HOME=/root"), []).basis, "no-declaration");
});

test("probe: no declaration + real required dirs -> still unasserted", () => {
  assert.equal(correctiveIntegrityProbe({}, mkFsq(""), xyzReqDirs).asserted, false);
});

// --- probe: env-injection (the profile-poison red-team case) ---
test("probe: declaration ONLY in inherited env (shell-sourced rc file), absent from pid-1 -> env-injection (SECURITY-CRITICAL: never honoured)", () => {
  assert.equal(correctiveIntegrityProbe({ FAFF_INTEGRITY_BOUNDARY: xyzWellFormedDecl }, mkFsq(""), []).basis, "env-injection");
});

test("probe: inherited env disagrees with a genuine pid-1 declaration -> env-injection (mismatch is tamper evidence)", () => {
  assert.equal(correctiveIntegrityProbe({ FAFF_INTEGRITY_BOUNDARY: xyzNarrowDecl }, mkFsq(`X=1\0${INTEGRITY_DECL_ENV}=${xyzWellFormedDecl}`), []).basis, "env-injection");
});

test("probe: inherited env AGREES with a genuine pid-1 declaration -> not penalised (still asserted when dirs cover)", () => {
  assert.equal(correctiveIntegrityProbe({ FAFF_INTEGRITY_BOUNDARY: xyzWellFormedDecl }, mkFsq(`X=1\0${INTEGRITY_DECL_ENV}=${xyzWellFormedDecl}`), xyzReqDirs).asserted, true);
});

// --- probe: malformed ---
test("probe: pid-1 declaration with no colon -> malformed", () => {
  assert.equal(correctiveIntegrityProbe({}, mkFsq(`${INTEGRITY_DECL_ENV}=garbage-no-colon`), []).basis, "malformed");
});

test("probe: pid-1 declaration with empty dir list -> malformed", () => {
  assert.equal(correctiveIntegrityProbe({}, mkFsq(`${INTEGRITY_DECL_ENV}=v1:`), []).basis, "malformed");
});

test("probe: pid-1 declaration with empty version -> malformed", () => {
  assert.equal(correctiveIntegrityProbe({}, mkFsq(`${INTEGRITY_DECL_ENV}=:${xyzRunDir}`), []).basis, "malformed");
});

// --- probe: dir-mismatch ---
test("probe: well-formed declaration whose dir set omits required dirs -> dir-mismatch (bypass, not partial pass)", () => {
  assert.equal(correctiveIntegrityProbe({}, mkFsq(`${INTEGRITY_DECL_ENV}=${xyzNarrowDecl}`), xyzReqDirs).basis, "dir-mismatch");
});

test("probe: dir set individually omitting the review-verdict.json path -> dir-mismatch", () => {
  assert.equal(correctiveIntegrityProbe({}, mkFsq(`${INTEGRITY_DECL_ENV}=${xyzNarrowDecl}`), [path.join(xyzRunDir, "FAFF-1", "review-verdict.json")]).basis, "dir-mismatch");
});

// --- probe: asserted+clean ---
test("probe: well-formed pid-1 declaration covering the full forge surface -> asserted:true", () => {
  assert.equal(correctiveIntegrityProbe({}, mkFsq(`${INTEGRITY_DECL_ENV}=${xyzWellFormedDecl}`), xyzReqDirs).asserted, true);
});

test("probe: well-formed declaration + no required dirs (vacuously covered) -> asserted:true", () => {
  assert.equal(correctiveIntegrityProbe({}, mkFsq(`${INTEGRITY_DECL_ENV}=${xyzWellFormedDecl}`), []).asserted, true);
});

// --- probe: a requiredDirs value that is not an array ---
test("probe: non-array requiredDirs degrades to empty, never a trust shortcut", () => {
  assert.equal(correctiveIntegrityProbe({}, mkFsq(""), { asserted: true, source: "shared-fs" }).asserted, false);
});

test("probe: string requiredDirs degrades to empty, never a trust shortcut", () => {
  assert.equal(correctiveIntegrityProbe({}, mkFsq(""), "trust-me").asserted, false);
});

// --- gate: the corrective and detection consumers, an unknown consumer, asserted:true ---
test("gate corrective/unasserted -> channel-D", () => {
  assert.equal(integrityGate(unasserted, "corrective").disposition, "channel-D");
});

test("gate detection/unasserted -> reconcile-only", () => {
  assert.equal(integrityGate(unasserted, "detection").disposition, "reconcile-only");
});

test("gate unknown consumer -> channel-D (fail-safe)", () => {
  assert.equal(integrityGate(unasserted, "wat").disposition, "channel-D");
});

test("gate asserted:true -> trusted (any consumer)", () => {
  assert.equal(integrityGate(asserted, "corrective").trusted, true);
  assert.equal(integrityGate(asserted, "corrective").disposition, "trusted");
});

// --- gate: merge-floor (FAFF-325, the F1 audit fold) ---
test("gate merge-floor + asserted -> trusted", () => {
  assert.equal(integrityGate(asserted, "merge-floor").disposition, "trusted");
});

test("gate merge-floor + no-declaration -> unasserted (level-branch is cmdMergeGate's job)", () => {
  assert.equal(integrityGate(unasserted, "merge-floor").disposition, "unasserted");
});

for (const basis of VIOLATION_BASES) {
  test(`gate merge-floor + ${basis} -> refuse (violation, never level-graded)`, () => {
    assert.equal(integrityGate({ asserted: false, basis }, "merge-floor").disposition, "refuse");
  });
}

// --- correctiveIntegrityDirs ---
test("correctiveIntegrityDirs(runDir): 2 base entries with no issue", () => {
  const base = correctiveIntegrityDirs(xyzRunDir);
  assert.equal(base.length, 2);
});

test("correctiveIntegrityDirs(runDir): all under runDir", () => {
  const base = correctiveIntegrityDirs(xyzRunDir);
  assert.ok(base.every((d) => d === xyzRunDir || d.startsWith(xyzRunDir + path.sep)));
});

test("correctiveIntegrityDirs(runDir): includes the ledger path", () => {
  const base = correctiveIntegrityDirs(xyzRunDir);
  assert.ok(base.includes(path.join(xyzRunDir, "run-ledger.json")));
});

test("correctiveIntegrityDirs(runDir): includes the corrective-artifact dir", () => {
  const base = correctiveIntegrityDirs(xyzRunDir);
  assert.ok(base.includes(path.join(xyzRunDir, "corrective")));
});

test("correctiveIntegrityDirs(runDir, issue): includes ac-checklist.json", () => {
  const withIssue = correctiveIntegrityDirs(xyzRunDir, "FAFF-1");
  assert.ok(withIssue.includes(path.join(xyzRunDir, "FAFF-1", "ac-checklist.json")));
});

test("correctiveIntegrityDirs(runDir, issue): includes review-verdict.json", () => {
  const withIssue = correctiveIntegrityDirs(xyzRunDir, "FAFF-1");
  assert.ok(withIssue.includes(path.join(xyzRunDir, "FAFF-1", "review-verdict.json")));
});

test("correctiveIntegrityDirs(runDir, issue): includes holdout.json", () => {
  const withIssue = correctiveIntegrityDirs(xyzRunDir, "FAFF-1");
  assert.ok(withIssue.includes(path.join(xyzRunDir, "FAFF-1", "holdout.json")));
});

test("correctiveIntegrityDirs(runDir, issue): includes merge-record.json (FAFF-751)", () => {
  const withIssue = correctiveIntegrityDirs(xyzRunDir, "FAFF-1");
  assert.ok(withIssue.includes(path.join(xyzRunDir, "FAFF-1", "merge-record.json")));
});

test("correctiveIntegrityDirs(runDir, issue): includes post-merge-verification.json (FAFF-751)", () => {
  const withIssue = correctiveIntegrityDirs(xyzRunDir, "FAFF-1");
  assert.ok(withIssue.includes(path.join(xyzRunDir, "FAFF-1", "post-merge-verification.json")));
});

// --- correctiveIntegrityDirs: additive opts.events extension (FAFF-466) ---
test("correctiveIntegrityDirs(runDir) with no opts stays byte-identical (2 entries)", () => {
  assert.equal(correctiveIntegrityDirs(xyzRunDir).length, 2);
});

test("correctiveIntegrityDirs(runDir, null, {events:true}): 3 entries (2 base + events.jsonl)", () => {
  const withEvents = correctiveIntegrityDirs(xyzRunDir, null, { events: true });
  assert.equal(withEvents.length, 3);
});

test("correctiveIntegrityDirs with {events:true} includes events.jsonl", () => {
  const withEvents = correctiveIntegrityDirs(xyzRunDir, null, { events: true });
  assert.ok(withEvents.includes(path.join(xyzRunDir, "events.jsonl")));
});
