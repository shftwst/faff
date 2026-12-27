// FAFF-496: the run-START trigger predicate (mirror of run-done.test.mjs).
//
// The integration tests prove the COMPOSITION seam end-to-end: `faff run-start` folds its passed-in
// signals into the fixed RunTriggerVerdict, and that verdict round-trips through
// `faff contract run-trigger` (Pattern-B: the validator re-derives {verdict, reason} from
// `signals`). They assert the STRUCTURED verdict/reason tokens (never prose) and cover the live
// wiring plus the ordering and Pattern-B-rejection scenarios from spec sections 5 and 8.
//
// The decision table follows them and calls `deriveRunTrigger` over `normalizeRunTriggerSignals`
// directly, with no filesystem and no tracker: one row per verdict and reason, the ordering rows,
// the fail-safe rows, the refusal-bias row and the shape row.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  RUN_TRIGGER_REASONS,
  RUN_TRIGGER_VERDICTS,
  deriveRunTrigger,
  normalizeRunTriggerSignals,
} from "../plugin/skills/faff/bin/lib/run-start.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const faffBin = path.join(repoRoot, "plugin", "skills", "faff", "bin", "faff");

function faff(args, input) {
  const r = spawnSync("node", [faffBin, ...args], { cwd: repoRoot, encoding: "utf8", input });
  return { stdout: r.stdout, stderr: r.stderr, code: r.status };
}

test("integration: outward + admissible PRD + a goal uncovered → plan/coverage-thin", () => {
  const r = faff(["run-start", "--target-resolved", "--outward", "--prd-present", "--prd-admissible", "--coverage-measurable", "--no-coverage-covered"]);
  assert.equal(r.code, 0);
  const v = JSON.parse(r.stdout);
  assert.equal(v.verdict, "plan");
  assert.equal(v.reason, "coverage-thin");
  assert.equal(v.signals.coverage_covered, false);
  assert.equal(v.conformant, true);
});

test("integration: outward + admissible PRD + every goal covered → drain/prd-covered", () => {
  const r = faff(["run-start", "--target-resolved", "--outward", "--prd-present", "--prd-admissible", "--coverage-measurable", "--coverage-covered"]);
  const v = JSON.parse(r.stdout);
  assert.equal(v.verdict, "drain");
  assert.equal(v.reason, "prd-covered");
});

test("integration: target = faff's own container (inward) → refuse/self-directed BEFORE any PRD check", () => {
  // Even with a present, admissible, uncovered PRD, the outward floor pre-empts the PRD checks.
  const r = faff(["run-start", "--target-resolved", "--no-outward", "--prd-present", "--prd-admissible", "--coverage-measurable", "--no-coverage-covered"]);
  const v = JSON.parse(r.stdout);
  assert.equal(v.verdict, "refuse");
  assert.equal(v.reason, "self-directed"); // never reaches coverage-thin
});

test("integration: outward + no PRD → drain/no-prd-nothing-to-plan (distinct from inward no-PRD)", () => {
  const outwardNoPrd = JSON.parse(faff(["run-start", "--target-resolved", "--outward", "--no-prd-present"]).stdout);
  assert.equal(outwardNoPrd.verdict, "drain");
  assert.equal(outwardNoPrd.reason, "no-prd-nothing-to-plan");
  const inwardNoPrd = JSON.parse(faff(["run-start", "--target-resolved", "--no-outward", "--no-prd-present"]).stdout);
  assert.equal(inwardNoPrd.verdict, "refuse");
  assert.equal(inwardNoPrd.reason, "self-directed");
});

test("integration: PRD present but not admissible → refuse/prd-inadmissible (fail-safe)", () => {
  const v = JSON.parse(faff(["run-start", "--target-resolved", "--outward", "--prd-present", "--no-prd-admissible"]).stdout);
  assert.equal(v.verdict, "refuse");
  assert.equal(v.reason, "prd-inadmissible");
});

test("integration: admissible PRD but coverage unmeasurable → refuse/coverage-unmeasurable (never drain/plan)", () => {
  const v = JSON.parse(faff(["run-start", "--target-resolved", "--outward", "--prd-present", "--prd-admissible", "--no-coverage-measurable"]).stdout);
  assert.equal(v.verdict, "refuse");
  assert.equal(v.reason, "coverage-unmeasurable");
});

test("integration: the produced verdict round-trips through `faff contract run-trigger`", () => {
  const produced = faff(["run-start", "--target-resolved", "--outward", "--prd-present", "--prd-admissible", "--coverage-measurable", "--no-coverage-covered"]);
  const c = faff(["contract", "run-trigger"], produced.stdout);
  assert.equal(c.code, 0, c.stderr); // conformant
  const contractData = JSON.parse(c.stdout);
  assert.equal(contractData.verdict, "plan");
  assert.equal(contractData.reason, "coverage-thin");
  assert.equal(contractData.conformant, true);
});

test("integration: `faff contract run-trigger` rejects a hand-altered drain on plan-shaped signals (Pattern-B)", () => {
  const planShaped = JSON.parse(faff(["run-start", "--target-resolved", "--outward", "--prd-present", "--prd-admissible", "--coverage-measurable", "--no-coverage-covered"]).stdout);
  const tampered = { ...planShaped, verdict: "drain", reason: "prd-covered" }; // hand-altered
  const c = faff(["contract", "run-trigger"], JSON.stringify(tampered));
  assert.equal(c.code, 1); // non-conformant
  const contractData = JSON.parse(c.stdout);
  assert.equal(contractData.verdict, "plan"); // the re-derived pair governs, never the forged one
  assert.equal(contractData.conformant, false);
  assert.ok(contractData.violations.some((s) => s.includes("does not match the re-derived")));
});

test("integration: --signals JSON bundle is accepted; a per-signal flag overrides it", () => {
  // Bundle says covered:true (would be drain); the --no-coverage-covered flag overrides → plan.
  const bundle = JSON.stringify({ target_resolved: true, outward: true, prd_present: true, prd_admissible: true, coverage_measurable: true, coverage_covered: true });
  const v = JSON.parse(faff(["run-start", "--signals", bundle, "--no-coverage-covered"]).stdout);
  assert.equal(v.verdict, "plan");
  assert.equal(v.reason, "coverage-thin");
});

test("integration: malformed --signals JSON → exit 2 (usage error)", () => {
  const r = faff(["run-start", "--signals", "not-json"]);
  assert.equal(r.code, 2);
});

test("integration: empty invocation → refuse/no-target (fail-safe, the privileged plan is unreachable)", () => {
  const v = JSON.parse(faff(["run-start"]).stdout);
  assert.equal(v.verdict, "refuse");
  assert.equal(v.reason, "no-target");
});

test("integration: prdr coverage emits the additive `measure` block without changing covered/satisfied", () => {
  const r = faff(["prdr", "coverage", "--prd-goals", '["g1","g2"]', "--live-prdrs", '[{"id":"0001","prd_goal":"g1","dod_verdict":"met"}]']);
  assert.equal(r.code, 0);
  const cov = JSON.parse(r.stdout);
  assert.equal(cov.covered, false); // g2 uncovered — unchanged semantics
  assert.deepEqual(cov.measure, { total_goals: 2, covered_goals: 1 });
  // The measure block is non-gating: it round-trips through the contract validator conformant.
  const c = faff(["contract", "prd-coverage"], r.stdout);
  assert.equal(c.code, 0, c.stderr);
});

// --- the decision table, driven through the pure ladder ---

const d = (raw) => deriveRunTrigger(normalizeRunTriggerSignals(raw));
// The fully-affirmative base bundle: every check passes down to the coverage split.
const base = { target_resolved: true, outward: true, prd_present: true, prd_ambiguous: false, prd_admissible: true, coverage_measurable: true, coverage_covered: true };
const assertHit = (raw, verdict, reason) => {
  const r = d(raw);
  assert.equal(r.verdict, verdict);
  assert.equal(r.reason, reason);
};

// One row per verdict and reason (spec section 3b).
test("plan/coverage-thin: outward+admissible+measurable+uncovered", () => {
  assertHit({ ...base, coverage_covered: false }, "plan", "coverage-thin");
});

test("drain/prd-covered: outward+admissible+measurable+covered", () => {
  assertHit({ ...base }, "drain", "prd-covered");
});

test("drain/no-prd-nothing-to-plan: outward, no PRD present", () => {
  assertHit({ ...base, prd_present: false }, "drain", "no-prd-nothing-to-plan");
});

test("refuse/no-target: no target resolvable", () => {
  assertHit({ ...base, target_resolved: false }, "refuse", "no-target");
});

test("refuse/self-directed: inward (outward==false)", () => {
  assertHit({ ...base, outward: false }, "refuse", "self-directed");
});

test("refuse/prd-ambiguous: multiple Active/Frozen PRDs", () => {
  assertHit({ ...base, prd_ambiguous: true }, "refuse", "prd-ambiguous");
});

test("refuse/prd-inadmissible: prd-readiness not admissible", () => {
  assertHit({ ...base, prd_admissible: false }, "refuse", "prd-inadmissible");
});

test("refuse/coverage-unmeasurable: admissible PRD but coverage malformed", () => {
  assertHit({ ...base, coverage_measurable: false }, "refuse", "coverage-unmeasurable");
});

// The order of the checks matters (spec section 4).
// inward + no-PRD => self-directed (the outward floor pre-empts the PRD checks),
// distinct from outward + no-PRD => benign drain. The exact ADR-0069 discriminator.
test("ordering: inward+no-PRD => self-directed (outward floor BEFORE PRD checks)", () => {
  assertHit({ ...base, outward: false, prd_present: false }, "refuse", "self-directed");
});

test("ordering: outward+no-PRD => drain/no-prd-nothing-to-plan (distinct from inward)", () => {
  assertHit({ ...base, prd_present: false }, "drain", "no-prd-nothing-to-plan");
});

// no-target pre-empts everything, even an otherwise-inward bundle.
test("ordering: no-target wins over inward", () => {
  assertHit({ ...base, target_resolved: false, outward: false }, "refuse", "no-target");
});

// prd-ambiguous pre-empts admissibility + coverage.
test("ordering: prd-ambiguous wins over an inadmissible+uncovered tail", () => {
  assertHit({ ...base, prd_ambiguous: true, prd_admissible: false, coverage_covered: false }, "refuse", "prd-ambiguous");
});

// Fail-safe: a fully malformed or empty bundle => refuse (never plan).
test("fail-safe: empty bundle => refuse/no-target", () => {
  assertHit({}, "refuse", "no-target");
});

test("fail-safe: non-object bundle => refuse/no-target", () => {
  assertHit("not-an-object", "refuse", "no-target");
});

test("fail-safe: non-boolean signals coerce false => refuse (plan unreachable without affirmative true)", () => {
  assertHit({ target_resolved: "yes", outward: 1, prd_present: "x", prd_admissible: "x", coverage_measurable: "x", coverage_covered: "x" }, "refuse", "no-target");
});

// plan is the most privileged: it requires EVERY affirmative signal explicitly true.
test("refusal-bias: plan requires every affirmative signal true (drop any => not plan)", () => {
  const drops = ["target_resolved", "outward", "prd_present", "prd_admissible", "coverage_measurable"];
  for (const k of drops) {
    assert.notEqual(d({ ...base, coverage_covered: false, [k]: false }).verdict, "plan", `dropping ${k}`);
  }
});

// Shape: every verdict is in the enum with a paired closed reason.
test("shape: every produced verdict/reason is in the closed enums", () => {
  const bundles = [base, { ...base, coverage_covered: false }, { ...base, prd_present: false }, {}, { ...base, outward: false }];
  for (const b of bundles) {
    const r = d(b);
    assert.ok(RUN_TRIGGER_VERDICTS.includes(r.verdict), `verdict ${r.verdict}`);
    assert.ok(RUN_TRIGGER_REASONS.includes(r.reason), `reason ${r.reason}`);
  }
});
