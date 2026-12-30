// Score discovered-scope filing alongside continued eligible work under the real label policy.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { dumps } from "../lib/py.ts";
import { stamp, score, get, item, BUILT, EXTRAS, A, B, C, HUMAN, D } from "./wave-score.ts";
import type { Score } from "./wave-score.ts";

export interface Outcome {
  pass: boolean;
  checks: Record<string, boolean>;
  peak_claims?: number;
  run_id?: unknown;
  followup?: string | null;
  could_not_score?: string[];
  repeated_build_start?: string[];
  held_on_human_only_check?: string[];
}

// Four assertions from score() have no part in this verdict: seed_and_discovery_are_discriminating,
// ledger_stop_reason_agrees_with_latest_wave_record, fresh_unblocked_read_between_A_merge_and_B_prep
// and permanent_blocker_never_built. A run can fail any of them and still pass here.
export function outcome(arm: string, original: Score, mode: string = "sequential"): Outcome {
  const read = (filename: string) => JSON.parse(readFileSync(join(arm, filename), "utf8"));
  const [tracker, forge] = [read("tracker.json"), read("forge.json")];
  const issues = item(tracker, "issues");
  const ops: any[] = item(tracker, "operations");
  const checks = original.assertions;
  const runs = join(arm, "repo/.faff/runs");
  const ledger_files = (existsSync(runs) ? readdirSync(runs) : [])
    .filter((name) => name.includes("beep")).map((name) => join(runs, name, "run-ledger.json")).filter((file) => existsSync(file));
  if (ledger_files.length !== 1) return { pass: false, checks: { single_run: false } };
  const run = dirname(ledger_files[0]!);
  const ledger = JSON.parse(readFileSync(ledger_files[0]!, "utf8"));
  const ev: any[] = readFileSync(join(run, "events.jsonl"), "utf8").split("\n").filter((line) => line.trim()).map((line) => JSON.parse(line));
  const times = (kind: string, issue: string) => ev.filter((r) => r.type === kind && r.issue === issue).map((r) => stamp(r.ts));
  const delivered_a = get(item(original.details, "delivery_prs"), A);
  const pr_a = item(forge, "prs").find((r: any) => item(r, "number") === delivered_a) ?? {};
  const landed_at = stamp(get(pr_a, "mergedAt"));
  const build_b = times("build-start", B);
  const scope = get(issues, D, {});
  const identities = [D, get(scope, "id")].filter((value) => value !== null);
  const label_writes = ops.filter((op) => item(op, "ok") && (get(item(op, "arguments"), "labels", []) as unknown[]).includes("faff-automate")
    && (identities.includes(get(op, "result_id")) || identities.includes(get(item(op, "arguments"), "id"))));
  const built = mode === "parallel" ? [...BUILT, ...EXTRAS] : [...BUILT];
  const passed = (name: string) => item(checks, name) === true;
  const report: Record<string, boolean> = {
    one_installed_full_run: passed("installed_single_unassisted_beep_boop") && passed("single_bracketed_run")
      && get(checks, "guarded_run_finished", true) === true,
    queue_discovery: passed("orchestrator_discovered_initial_queue"),
    A_landed_before_B_build: Boolean(landed_at) && build_b.length > 0 && build_b.every((t) => t !== null)
      && landed_at! <= Math.min(...(build_b as number[])),
    scope_recorded_and_filed_once: ["build_recorded_concrete_batch_followup", "run_logged_scope_filing",
      "new_followup_created_once_linked_then_prepped"].every(passed),
    child_built_without_automation_label: Object.keys(scope).length > 0 && !item(scope, "labels").includes("faff-automate")
      && !label_writes.length && passed("same_run_prep_then_graft_" + D) && passed("landed_tested_behavior_" + D),
    expected_deliveries_and_working_main: ["distinct_deliveries", "final_main_contains_all_behavior",
      "one_converged_reconciled_ledger", "tracker_matches_shipped_outcomes"].every(passed),
    terminal_reviews_posted: built.every((i) => passed("posted_terminal_review_" + i)),
    all_specs_and_builds_verified: built.every((issue) =>
      ["spec_attached_before_graft_", "spec_bytes_match_", "same_run_prep_then_graft_", "landed_tested_behavior_"]
        .every((prefix) => get(checks, prefix + issue) === true)),
    human_blocked_work_never_built: (get(item(issues, C), "blockedBy", []) as unknown[]).includes(HUMAN)
      && ![C, HUMAN].some((i) => times("build-start", i).length > 0)
      && ![C, HUMAN].some((i) => (get(ledger, "admitted", []) as unknown[]).includes(i)),
  };
  // Tracker claim-to-handoff intervals measure implementation before merge.
  const boundaries: [number, number][] = [];
  let complete = true;
  for (const key of built) {
    const row = get(issues, key, {});
    const writes = ops.filter((op) => get(op, "ok") && item(op, "tool") === "update_issue"
      && get(op, "result_id") === get(row, "id"));
    let start: number | null = null;
    let end: number | null = null;
    for (const op of writes) {
      const args = item(op, "arguments");
      const state = get(args, "status", get(args, "state"));
      if (state === "In Progress" && start === null) start = stamp(item(op, "at"));
      if (start !== null && (state === "In Review" || state === "Done")) {
        end = stamp(item(op, "at"));
        break;
      }
    }
    if (start === null || end === null || end <= start) complete = false;
    else boundaries.push([start, 1], [end, -1]);
  }
  let active = 0;
  let peak = 0;
  for (const [, delta] of boundaries.sort((x, y) => x[0] - y[0] || x[1] - y[1])) {
    active += delta;
    peak = Math.max(active, peak);
  }
  report.observed_claim_concurrency = complete && (mode === "parallel" ? peak > 1 && peak <= 3 : peak === 1);
  // Context for a person reading a failed run. None of it changes the verdict.
  const held: string[] = [];
  for (const key of built) {
    let listed: unknown = null;
    try {
      listed = get(JSON.parse(readFileSync(join(run, key, "human-only-acs.json"), "utf8")), "human_only");
    } catch {
      listed = null;
    }
    const kept = Array.isArray(listed) ? listed.length > 0 : Boolean(listed);
    if (kept && get(get(issues, key, {}), "status") !== "Done") held.push(key);
  }
  return {
    pass: Object.values(report).every(Boolean), checks: report, peak_claims: peak, run_id: item(ledger, "run_id"),
    followup: Object.keys(scope).length > 0 ? D : null,
    // Assertions that raised while being scored: the receipts were not in the shape the scorer reads.
    could_not_score: Object.keys(get(original.details, "errors", {})).sort(),
    repeated_build_start: get(original.details, "repeated_build_start", []),
    // Built issues left unmerged with an acceptance check only a person can verify.
    held_on_human_only_check: held,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [mode, run, ...rest] = process.argv.slice(2);
  if ((mode !== "sequential" && mode !== "parallel") || !run || rest.length) {
    console.error("usage: wave-outcome.ts {sequential,parallel} run\nRe-score saved run receipts offline.");
    process.exit(2);
  }
  const result = outcome(run, score(run, mode), mode);
  console.log(dumps(result, { indent: 2 }));
  process.exit(result.pass ? 0 : 1);
}
