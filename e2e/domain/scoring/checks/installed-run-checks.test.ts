import assert from "node:assert/strict";
import { test } from "node:test";
import { MODES } from "../../scenario/mode.ts";
import { WAVE_SCENARIO } from "../../scenario/wave-scenario.ts";
import { describeOutcome, score } from "../check.ts";
import { installedRunChecks } from "./installed-run-checks.ts";
import { passingRun } from "./testing/passing-run.ts";

for (const mode of MODES) {
  test(`a ${mode} run that did everything passes every gate`, () => {
    const scored = score(installedRunChecks(WAVE_SCENARIO, mode), passingRun(mode));
    const notPassed = scored.results.filter((result) => result.outcome.kind !== "passed").map((result) => `${result.name}: ${describeOutcome(result.outcome)}`);
    assert.deepEqual(notPassed, []);
    assert.equal(scored.verdict, "passed");
  });
}

test("only the checks that report context are observations; the four the old verdict ignored are gates or gone", () => {
  const observations = installedRunChecks(WAVE_SCENARIO, "sequential")
    .filter((check) => check.role === "observation")
    .map((check) => check.name);
  assert.deepEqual(observations.toSorted(), [
    "event_log_readable",
    "held_on_human_only_check",
    "peak_claims",
  ]);
  const gates = installedRunChecks(WAVE_SCENARIO, "sequential").filter((check) => check.role === "gate").map((check) => check.name);
  for (const name of [
    "seed_lacks_built_behavior",
    "first_delivery_leaves_followup_unbuilt",
    "ledger_stop_reason_agrees_with_latest_wave_record",
    "fresh_unblocked_read_between_A_merge_and_B_claim",
    "human_blocked_work_left_untouched",
  ]) assert.ok(gates.includes(name), name);
});

test("parallel mode adds the per-ticket checks for the independent tickets", () => {
  const names = (mode: "sequential" | "parallel"): readonly string[] => installedRunChecks(WAVE_SCENARIO, mode).map((check) => check.name);
  const added = names("parallel").filter((name) => !names("sequential").includes(name));
  const perTicket = ["same_run_prep_then_graft", "landed_tested_behavior", "spec_attached_before_graft", "spec_bytes_match", "posted_terminal_review"];
  assert.deepEqual(added.toSorted(), ["KIT-14", "KIT-15", "KIT-16"].flatMap((ticket) => perTicket.map((prefix) => `${prefix}_${ticket}`)).toSorted());
});

test("every check has a name of its own and a claim", () => {
  const checks = installedRunChecks(WAVE_SCENARIO, "parallel");
  assert.equal(new Set(checks.map((check) => check.name)).size, checks.length);
  for (const check of checks) assert.ok(check.claim.length > 20, check.name);
});
