// FAFF-63: the legal-next-step function behind `faff next` (bin/lib/next.js).
// nextStep maps an issue's resolved state (status, spec confidence and five yes/no flags) to the
// step to take. It is pure: the caller passes the state, and nothing here runs the step or
// enforces a gate. FAFF-83 added --if-eligible, FAFF-900 the spec-review outage hold, and
// FAFF-1044 / FAFF-1091 the renderNextReason substitution of the configured automate label name.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { runCli } from "./helpers/run-cli.mjs";

const require = createRequire(import.meta.url);
const { nextStep, renderNextReason } = require("../plugin/skills/faff/bin/lib/next.js");

// eligible defaults true; pass { eligible: false } to model a not-automation-eligible ticket.
const C = (status, spec, x = {}) => ({ status, spec, eligible: x.eligible !== false, parked: !!x.parked, blocked: !!x.blocked, ifEligible: !!x.ifEligible, awaitingSpecReview: !!x.awaitingSpecReview });

// --- the transition table, one test per row ---
// Rows: [state, wanted step].
const NEXT_CASES = [
  [C("cancelled", "high"), "none"],
  [C("duplicate", "none"), "none"],
  [C("done", "high"), "done"],
  [C("done", "none", { eligible: false }), "done"],      // terminal beats ineligible
  [C("todo", "high", { eligible: false }), "skip-ineligible"],
  [C("backlog", "none", { eligible: false }), "skip-ineligible"],
  [C("todo", "high", { parked: true }), "needs-human"],
  [C("backlog", "none"), "prep"],
  [C("todo", "none"), "prep"],
  [C("backlog", "none", { blocked: true }), "prep"], // blocked never blocks prep
  [C("todo", "low"), "needs-human"],
  [C("todo", "medium"), "needs-human"],
  [C("todo", "high"), "graft"],
  [C("backlog", "high"), "graft"],
  [C("in-progress", "high"), "graft"],
  [C("in-review", "high"), "graft"],
  [C("todo", "high", { blocked: true }), "blocked"], // blocked gates graft
  // FAFF-83: --if-eligible bypasses the skip-ineligible short-circuit (advisory hypothetical)
  [C("backlog", "none", { eligible: false, ifEligible: true }), "prep"],          // would-prep if cranked up
  [C("todo", "high", { eligible: false, ifEligible: true }), "graft"],            // would-graft if cranked up
  [C("todo", "medium", { eligible: false, ifEligible: true }), "needs-human"],    // would-need-human (medium)
  [C("todo", "high", { eligible: false, ifEligible: true, blocked: true }), "blocked"], // would-be-blocked
  [C("todo", "high", { ifEligible: true }), "graft"],                             // no-op when already eligible
  [C("done", "none", { eligible: false, ifEligible: true }), "done"],             // terminal still wins
  // FAFF-900: a spec-review-outage hold routes back to prep regardless of the spec's retained
  // confidence, because review has not concluded and the issue is never build-ready.
  [C("backlog", "high", { awaitingSpecReview: true }), "prep"],
  [C("backlog", "medium", { awaitingSpecReview: true }), "prep"],
  [C("backlog", "none", { awaitingSpecReview: true }), "prep"],               // same as plain no-spec, just a different reason
  [C("todo", "high", { awaitingSpecReview: true, parked: true }), "needs-human"], // faff-parked always wins over the hold
  [C("todo", "high", { awaitingSpecReview: true, eligible: false }), "skip-ineligible"], // eligibility still gates first
  [C("backlog", "high", { awaitingSpecReview: true, blocked: true }), "prep"], // blocked never blocks prep, same as the plain no-spec case
];
for (const [inp, want] of NEXT_CASES) {
  test(`${JSON.stringify(inp)} → ${want}`, () => {
    const [got] = nextStep(inp);
    assert.equal(got, want);
  });
}

// --- renderNextReason: the skip-ineligible reason names the resolved automate label ---
// renderNextReason is presentation. It renders the resolved prefix into the reason string and
// gates nothing (the step is already decided by nextStep from `eligible`). The default prefix
// leaves the reason as nextStep wrote it, a custom prefix renders into it instead of "faff-",
// and an override name renders into it even under the default prefix (FAFF-1091).
test('skip-ineligible reason (default prefix) → "not automation-eligible; human cranks it up (faff-automate)"', () => {
  const [, rawReason] = nextStep(C("todo", "high", { eligible: false }));
  assert.equal(renderNextReason(rawReason, "faff"), "not automation-eligible — human cranks it up (faff-automate)");
});

test('skip-ineligible reason (prefix=sd) → "not automation-eligible; human cranks it up (sd-automate)"', () => {
  const [, rawReason] = nextStep(C("todo", "high", { eligible: false }));
  assert.equal(renderNextReason(rawReason, "sd"), "not automation-eligible — human cranks it up (sd-automate)");
});

test('skip-ineligible reason (override) → "not automation-eligible; human cranks it up (Some group: eligible)"', () => {
  const [, rawReason] = nextStep(C("todo", "high", { eligible: false }));
  assert.equal(renderNextReason(rawReason, "faff", "Some group: eligible"), "not automation-eligible — human cranks it up (Some group: eligible)");
});

// --- the CLI seam, in a temporary folder with its own .faff/config.yaml ---
test("CLI: faff next prints the graft step for a todo issue with a high-confidence spec", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "faff-next-cli-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, ".faff"));
  fs.writeFileSync(path.join(root, ".faff", "config.yaml"), "");
  const r = runCli(["next", "--status", "todo", "--spec", "high"], { cwd: root });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).next, "graft");
});
