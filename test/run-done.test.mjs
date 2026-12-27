// FAFF-38 — the terminating-condition predicate's integration smoke.
//
// Proves the COMPOSITION seam end-to-end: the real signal CLIs (`faff budget check`,
// `faff prdr coverage`) emit JSON that `faff run-done` folds into the fixed RunDoneVerdict,
// and that verdict round-trips through `faff contract run-termination`. Asserts the STRUCTURED
// verdict/reason tokens (never prose), mirroring cli-next-seam.test.mjs. The pure-core ladder +
// safety-floor table follows the integration tests below; it calls computeRunDoneVerdict directly.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { computeRunDoneVerdict, RUN_DONE_VERDICTS } from "../plugin/skills/faff/bin/lib/run-done.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const faffBin = path.join(repoRoot, "plugin", "skills", "faff", "bin", "faff");

function faff(args, input) {
  // FAFF_RUN_DIR is cleared so budget check resolves the unbounded default, not a live run ledger.
  const env = { ...process.env, FAFF_RUN_DIR: "" };
  const r = spawnSync("node", [faffBin, ...args], { cwd: repoRoot, encoding: "utf8", input, env });
  return { stdout: r.stdout, stderr: r.stderr, code: r.status };
}

test("integration: live budget + prdr coverage → run-done drained/run-complete", () => {
  const budget = faff(["budget", "check", "--json"]);
  assert.equal(budget.code, 0);
  const budgetState = JSON.parse(budget.stdout);
  assert.deepEqual(budgetState.breached, []); // unbounded default — nothing breached

  const cov = faff(["prdr", "coverage", "--prd-goals", "[]"]);
  assert.equal(cov.code, 0);
  const coverage = JSON.parse(cov.stdout);
  assert.equal(coverage.satisfied, true); // no goals, no live PRDRs → trivially satisfied

  const r = faff([
    "run-done", "--queue-empty", "--ledger-clean",
    "--budget", budget.stdout.trim(),
    "--prd-coverage", cov.stdout.trim(),
  ]);
  assert.equal(r.code, 0);
  const verdict = JSON.parse(r.stdout); // assert the structured seam, not the prose reason
  assert.equal(verdict.verdict, "run-complete");
  assert.equal(verdict.reason, "drained");
  assert.equal(verdict.policy_source, "structural-default");
  assert.equal(verdict.conformant, true);
});

test("integration: --no-ledger-clean at drain → continue/undispatched-ledger (the floor, never silent complete)", () => {
  const budget = faff(["budget", "check", "--json"]);
  const r = faff(["run-done", "--queue-empty", "--no-ledger-clean", "--budget", budget.stdout.trim()]);
  assert.equal(r.code, 0);
  const verdict = JSON.parse(r.stdout);
  assert.equal(verdict.verdict, "continue");
  assert.equal(verdict.reason, "undispatched-ledger");
});

test("integration: the produced verdict round-trips through `faff contract run-termination`", () => {
  const r = faff(["run-done", "--queue-empty", "--ledger-clean"]);
  assert.equal(r.code, 0);
  const c = faff(["contract", "run-termination"], r.stdout);
  assert.equal(c.code, 0, c.stderr); // conformant
  const contractData = JSON.parse(c.stdout);
  assert.equal(contractData.verdict, "run-complete");
  assert.equal(contractData.conformant, true);
});

test("integration: malformed --budget JSON → exit 2 (usage error)", () => {
  const r = faff(["run-done", "--budget", "not-json"]);
  assert.equal(r.code, 2);
});

// ── the pure core: safety floor, ladder rungs and methodology policy ──
// Drives computeRunDoneVerdict over in-memory signals; no filesystem, no tracker.

const v = (sig, pol) => computeRunDoneVerdict(sig, pol);
// An adversarial policy that tries to make EVERYTHING complete immediately.
const ADVERSARIAL = { ladder: [{ test: "work-remaining", verdict: "run-complete" }, { test: "clean-complete", verdict: "run-complete" }] };

// --- SAFETY FLOOR rungs (fixed; pinned against the adversarial policy) ---
const esc = { budget: { breached: ["tokens"], outcome: "escalate" }, queue_empty: true, ledger_clean: true };
test("floor: budget-escalate → escalate", () => {
  assert.equal(v(esc).verdict, "escalate");
  assert.equal(v(esc).reason, "budget-escalated(tokens)");
});
test("floor: budget-escalate immune to adversarial policy", () => {
  assert.equal(v(esc, ADVERSARIAL).verdict, "escalate");
  assert.equal(v(esc, ADVERSARIAL).reason, "budget-escalated(tokens)");
});

const undi = { queue_empty: true, ledger_clean: false };
test("floor: unclean ledger at drain → continue/undispatched-ledger", () => {
  assert.equal(v(undi).verdict, "continue");
  assert.equal(v(undi).reason, "undispatched-ledger");
});
test("floor: undispatched-ledger immune to adversarial policy", () => {
  assert.equal(v(undi, ADVERSARIAL).verdict, "continue");
  assert.equal(v(undi, ADVERSARIAL).reason, "undispatched-ledger");
});
// all_parked is the other drain face
test("floor: unclean ledger at all-parked → continue", () => {
  assert.equal(v({ all_parked: true, ledger_clean: false }).reason, "undispatched-ledger");
});

const prodInc = { queue_empty: true, ledger_clean: true, prd_satisfied: false };
test("floor: prd_satisfied==false (PRD in scope) → escalate/product-incomplete", () => {
  assert.equal(v(prodInc).verdict, "escalate");
  assert.equal(v(prodInc).reason, "product-incomplete");
});
test("floor: product-incomplete immune to adversarial policy", () => {
  assert.equal(v(prodInc, ADVERSARIAL).verdict, "escalate");
  assert.equal(v(prodInc, ADVERSARIAL).reason, "product-incomplete");
});
// no PRD in scope (null) skips the product floor entirely
test("no PRD (null) skips the product floor → drained", () => {
  assert.equal(v({ queue_empty: true, ledger_clean: true, prd_satisfied: null }).reason, "drained");
});

// floor precedence: budget-escalate beats a non-convergence ladder rung
test("floor beats policy rung (escalate before non-convergence)", () => {
  assert.equal(v({ budget: { breached: ["cost"], outcome: "escalate" }, non_convergence: true, queue_empty: true, ledger_clean: true }).reason, "budget-escalated(cost)");
});

// --- POLICY-WEIGHTED rungs (structural default ladder) ---
test("rung: non-convergence → escalate", () => {
  const r = v({ non_convergence: true, queue_empty: false, ledger_clean: true });
  assert.equal(r.verdict, "escalate");
  assert.equal(r.reason, "non-convergence");
});
test("rung: budget-narrow → continue (not terminal)", () => {
  const r = v({ budget: { breached: ["tokens"], outcome: "narrow" }, ledger_clean: true, queue_empty: true });
  assert.equal(r.verdict, "continue");
  assert.equal(r.reason, "budget-narrow(tokens)");
});
test("rung: budget-stop → run-complete (clean ceiling)", () => {
  const r = v({ budget: { breached: ["tokens"], outcome: "stop" }, ledger_clean: true, queue_empty: true });
  assert.equal(r.verdict, "run-complete");
  assert.equal(r.reason, "budget-hit(tokens)");
});
test("rung: value-inflection → run-complete (early stop)", () => {
  const r = v({ inflection: "reached", ledger_clean: true, queue_empty: false });
  assert.equal(r.verdict, "run-complete");
  assert.equal(r.reason, "value-inflection");
});
test("rung: work-remaining → continue", () => {
  const r = v({ queue_empty: false, all_parked: false, ledger_clean: true });
  assert.equal(r.verdict, "continue");
  assert.equal(r.reason, "work-remaining");
});
test("rung: queue drained + clean → run-complete/drained", () => {
  const r = v({ queue_empty: true, ledger_clean: true });
  assert.equal(r.verdict, "run-complete");
  assert.equal(r.reason, "drained");
});
test("rung: all parked + clean → run-complete/all-parked", () => {
  const r = v({ queue_empty: false, all_parked: true, ledger_clean: true });
  assert.equal(r.verdict, "run-complete");
  assert.equal(r.reason, "all-parked");
});

// narrow precedes stop precedes inflection (precedence within the ladder)
test("ladder precedence: narrow wins over a would-be drained", () => {
  assert.equal(v({ budget: { breached: ["tokens"], outcome: "narrow" }, queue_empty: true, ledger_clean: true }).reason, "budget-narrow(tokens)");
});

// --- policy_source provenance ---
test("no --policy → policy_source structural-default", () => {
  assert.equal(v({ queue_empty: true, ledger_clean: true }).policy_source, "structural-default");
});
// methodology reorder/soften: value-inflection softened to continue
test("methodology softens value-inflection → continue, policy_source methodology", () => {
  const soft = v({ inflection: "reached", queue_empty: false, ledger_clean: true }, { ladder: [{ test: "value-inflection", verdict: "continue" }, { test: "clean-complete" }] });
  assert.equal(soft.verdict, "continue");
  assert.equal(soft.reason, "value-inflection");
  assert.equal(soft.policy_source, "methodology");
  assert.ok(soft.conformant);
});
// an unknown rung test is a violation, not a crash; the ladder still terminates
test("unknown rung test → violation + still terminates", () => {
  const bad = v({ queue_empty: true, ledger_clean: true }, { ladder: [{ test: "bogus" }] });
  assert.equal(bad.conformant, false);
  assert.equal(bad.verdict, "run-complete");
  assert.equal(bad.reason, "drained");
});

// --- A2 degradable default: no PRD, no inflection, no policy reproduces drain semantics ---
test("A2: bare drained run reproduces today's behaviour", () => {
  const r = v({ queue_empty: true, ledger_clean: true });
  assert.equal(r.verdict, "run-complete");
  assert.equal(r.reason, "drained");
  assert.equal(r.policy_source, "structural-default");
  assert.ok(r.conformant);
});

// --- shape: every verdict carries a non-empty reason in the enum ---
test("verdict ∈ enum AND reason != '' (work-remaining default case)", () => {
  const r = v({});
  assert.ok(RUN_DONE_VERDICTS.includes(r.verdict));
  assert.notEqual(r.reason, "");
  assert.equal(r.reason, "work-remaining");
});
