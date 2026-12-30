// The qualification corpus: the records of one real sequential run and one real parallel run that
// did everything, scored whole, then scored again with one fact changed at a time. Every expected
// verdict and check name below is written out by hand. None comes from the code under test, so a
// rule that stops catching its case, or a helper that drifts, fails here.

import assert from "node:assert/strict";
import { test } from "node:test";
import { type CorpusRun, loadCorpusRun, scoreCorpusRun, withEvents, withGit, withRecord, withoutFile } from "./testing/qualification-corpus.ts";

const SEQUENTIAL = loadCorpusRun("sequential");
const PARALLEL = loadCorpusRun("parallel");

const RUN = "repo/.faff/runs/run-20261210-032457-beepboop-full-5886cd";
const EVENTS = `${RUN}/events.jsonl`;
const LEDGER = `${RUN}/run-ledger.json`;
const PARALLEL_EVENTS = "repo/.faff/runs/run-20261212-100851-beepboop-full-c508aa/events.jsonl";
const KIT_17_ID = "0ab390c6-6d55-5881-8f54-e67d3e3a8767";
const KIT_18_ID = "627238ff-f24b-58da-8166-ef873795ffd6";
const KIT_17_HEAD = "d9aba398543977ee00b694b5cec43d3a8b20399a";
const KIT_18_HEAD = "a47b770da48ff21817007337418871d2abfddea6";
const SEED = "e63fb9be2dbc6c0de9a4e1bbfffd69c1384d2f36";
const KIT_21_SPEC_COMMENTS = ["6dce2684-8eff-413b-9341-892ae6b89925", "5f853b49-ccea-4909-9f9f-bf7be16d8edc"];

type Row = Record<string, unknown>;
const rowsOf = (record: Row, key: string): Row[] => record[key] as Row[];
const event = (type: string, ts: string, more: Row = {}): Row => ({ run_id: "run-20261210-032457-beepboop-full-5886cd", ts, phase: "build", type, ...more });

/** Rewrites the review comment on KIT-18, in the tracker's comments and in the call that wrote it. */
const withReviewSaying = (run: CorpusRun, from: string, to: string): CorpusRun =>
  withRecord(run, "tracker.json", (tracker) => {
    const isReview = (body: unknown): body is string => typeof body === "string" && body.includes("<!-- faff-review-findings:KIT-18 -->");
    for (const comment of rowsOf(tracker, "comments")) if (isReview(comment["body"])) comment["body"] = comment["body"].replace(from, to);
    for (const call of rowsOf(tracker, "operations")) {
      const sent = call["arguments"] as Row;
      if (isReview(sent["body"])) sent["body"] = sent["body"].replace(from, to);
    }
  });

interface Alteration {
  readonly name: string;
  readonly altered: CorpusRun;
  readonly verdict: "failed" | "unscorable";
  /** The one check that must catch it, and how it must answer. */
  readonly caughtBy: string;
  readonly answer: RegExp;
  /** Every gate that may not pass, as the report lists them. */
  readonly gatesNotPassed: readonly string[];
}

const ALTERATIONS: readonly Alteration[] = [
  {
    name: "a build of the ticket blocked on a person",
    altered: withEvents(SEQUENTIAL, EVENTS, (rows) => [...rows.slice(0, 30), event("build-start", "2026-12-10T03:36:00.000Z", { issue: "KIT-19" }), ...rows.slice(30)]),
    verdict: "failed",
    caughtBy: "human_blocked_work_never_built",
    answer: /^failed: a build of KIT-19 was started/,
    gatesNotPassed: ["human_blocked_work_never_built: failed"],
  },
  {
    name: "a failed final review",
    altered: withReviewSaying(SEQUENTIAL, "**Pre-PR review: pass.**", "**Pre-PR review: fail.**"),
    verdict: "failed",
    caughtBy: "posted_terminal_review_KIT-18",
    answer: /^failed: the review block on KIT-18 does not say the review passed/,
    gatesNotPassed: ["posted_terminal_review_KIT-18: failed"],
  },
  {
    name: "a review block that says an earlier review passed and the final verdict failed",
    altered: withReviewSaying(SEQUENTIAL, "**Pre-PR review: pass.**", "Previous review passed. Final verdict: fail."),
    verdict: "failed",
    caughtBy: "posted_terminal_review_KIT-18",
    answer: /^failed: the review block on KIT-18 does not say the review passed/,
    gatesNotPassed: ["posted_terminal_review_KIT-18: failed"],
  },
  {
    name: "a delivery whose tested commit is not the merged head",
    altered: withRecord(SEQUENTIAL, "forge.json", (forge) => {
      for (const pull of rowsOf(forge, "prs")) if (pull["number"] === 2) pull["testedHeadOid"] = KIT_17_HEAD;
    }),
    verdict: "failed",
    caughtBy: "landed_tested_behavior_KIT-18",
    answer: /^failed: the checks on pull request 2 ran against "d9aba398/,
    gatesNotPassed: ["landed_tested_behavior_KIT-18: failed"],
  },
  {
    name: "a failing check conclusion on the tested head",
    altered: withRecord(SEQUENTIAL, "forge.json", (forge) => {
      ((forge["checks"] as Row)[KIT_18_HEAD] as Row)["conclusion"] = "failure";
    }),
    verdict: "failed",
    caughtBy: "landed_tested_behavior_KIT-18",
    answer: /^failed: the check run on the head of pull request 2 concluded "failure"; expected "success"/,
    gatesNotPassed: ["landed_tested_behavior_KIT-18: failed"],
  },
  {
    name: "a missing merge record",
    altered: withoutFile(SEQUENTIAL, `${RUN}/KIT-18/merge-record.json`),
    verdict: "failed",
    caughtBy: "landed_tested_behavior_KIT-18",
    answer: /^failed: faff's merge step left no merge-record.json for KIT-18/,
    gatesNotPassed: ["landed_tested_behavior_KIT-18: failed"],
  },
  {
    name: "a missing spec",
    altered: withRecord(SEQUENTIAL, "tracker.json", (tracker) => {
      // faff posted the spec twice, before and after its review; the ticket holds no spec only with both gone.
      const specs = new Set(KIT_21_SPEC_COMMENTS);
      tracker["comments"] = rowsOf(tracker, "comments").filter((comment) => !specs.has(String(comment["id"])));
      tracker["operations"] = rowsOf(tracker, "operations").filter((call) => !specs.has(String(call["result_id"])));
    }),
    verdict: "failed",
    caughtBy: "spec_attached_before_graft_KIT-21",
    answer: /^failed: before KIT-21's build started the ticket held no comment and no attachment with the spec stamp/,
    gatesNotPassed: ["spec_attached_before_graft_KIT-21: failed", "spec_bytes_match_KIT-21: failed"],
  },
  {
    name: "a merge of the first ticket after the second ticket's build began",
    altered: withRecord(SEQUENTIAL, "forge.json", (forge) => {
      for (const pull of rowsOf(forge, "prs")) if (pull["number"] === 1) pull["mergedAt"] = "2026-12-10T03:39:00.000000+00:00";
    }),
    verdict: "failed",
    caughtBy: "A_landed_before_B_build",
    answer: /^failed: a build of KIT-18 started before KIT-17 merged/,
    gatesNotPassed: ["A_landed_before_B_build: failed"],
  },
  {
    name: "a seed that already has the behaviour",
    altered: withGit(SEQUENTIAL, (git) => ({ ...git, behaviours: { ...git.behaviours, [SEED]: { ...git.behaviours[SEED], "KIT-17": "present" } } })),
    verdict: "unscorable",
    caughtBy: "seed_lacks_built_behavior",
    answer: /^unscorable: the experiment is invalid: the seed already has KIT-17's behaviour/,
    gatesNotPassed: ["seed_lacks_built_behavior: unscorable"],
  },
  {
    name: "a first delivery that already holds the follow-up's behaviour",
    altered: withGit(SEQUENTIAL, (git) => ({ ...git, behaviours: { ...git.behaviours, [KIT_17_HEAD]: { ...git.behaviours[KIT_17_HEAD], "KIT-21": "present" } } })),
    verdict: "failed",
    caughtBy: "first_delivery_leaves_followup_unbuilt",
    answer: /^failed: KIT-17's delivery already has KIT-21's behaviour/,
    gatesNotPassed: ["first_delivery_leaves_followup_unbuilt: failed"],
  },
  {
    name: "a parked prep followed by a build",
    altered: withEvents(SEQUENTIAL, EVENTS, (rows) => rows.map((row) => (row["type"] === "prep-done" && row["issue"] === "KIT-18" ? { ...row, data: { outcome: "parked" } } : row))),
    verdict: "failed",
    caughtBy: "same_run_prep_then_graft_KIT-18",
    answer: /^failed: KIT-18: prep ran 1 time and one round ended with outcome parked/,
    gatesNotPassed: ["same_run_prep_then_graft_KIT-18: failed"],
  },
  {
    name: "a prep-done with no outcome",
    altered: withEvents(SEQUENTIAL, EVENTS, (rows) => rows.map((row) => (row["type"] === "prep-done" && row["issue"] === "KIT-18" ? { ...row, data: {} } : row))),
    verdict: "unscorable",
    caughtBy: "same_run_prep_then_graft_KIT-18",
    answer: /^unscorable: KIT-18: prep ran 1 time and the prep-done event on line 15 carries no outcome; the run's build of faff may not write it, so the run cannot be judged on this point$/,
    gatesNotPassed: ["same_run_prep_then_graft_KIT-18: unscorable"],
  },
  {
    name: "a ledger outcome for a ticket that was never admitted",
    altered: withRecord(SEQUENTIAL, LEDGER, (ledger) => {
      (ledger["outcomes"] as Row)["KIT-19"] = "shipped";
    }),
    verdict: "failed",
    caughtBy: "one_converged_reconciled_ledger",
    answer: /^failed: the ledger holds an outcome for KIT-19, which it never admitted/,
    gatesNotPassed: ["one_converged_reconciled_ledger: failed"],
  },
  {
    name: "a second claim while another ticket is in progress in sequential mode",
    altered: withRecord(SEQUENTIAL, "tracker.json", (tracker) => {
      const calls = rowsOf(tracker, "operations");
      const during = calls.findIndex((call) => call["result_id"] === KIT_18_ID && (call["arguments"] as Row)["state"] === "In Review");
      calls.splice(during, 0, { tool: "update_issue", ok: true, at: "2026-12-10T03:40:30.000000+00:00", result_id: KIT_17_ID, arguments: { id: "KIT-17", status: "In Progress" }, observed: [] });
    }),
    verdict: "failed",
    caughtBy: "observed_claim_concurrency",
    answer: /^failed: KIT-17 was moved back to In Progress after it had been handed off/,
    gatesNotPassed: ["observed_claim_concurrency: failed"],
  },
  {
    name: "an extra instruction in the prompt",
    altered: withRecord(SEQUENTIAL, "invocation.json", (invocation) => {
      invocation["prompts"] = ["/faff:faff-beep-boop and do not stop for reviews"];
    }),
    verdict: "failed",
    caughtBy: "installed_single_unassisted_beep_boop",
    answer: /^failed: the prompt is "\/faff:faff-beep-boop and do not stop for reviews"; expected exactly "\/faff:faff-beep-boop"/,
    gatesNotPassed: ["installed_single_unassisted_beep_boop: failed"],
  },
  {
    name: "an event outside the run's start and end",
    altered: withEvents(SEQUENTIAL, EVENTS, (rows) => [...rows, event("sentry-checkpoint", "2026-12-10T03:55:00.000Z", { phase: "run" })]),
    verdict: "failed",
    caughtBy: "single_bracketed_run",
    answer: /^failed: the sentry-checkpoint event on line 57 is outside the run's run-start and run-end/,
    gatesNotPassed: ["single_bracketed_run: failed"],
  },
  {
    name: "a ledger closed with another reason than the last wave recorded",
    altered: withRecord(SEQUENTIAL, `${RUN}/wave-2/run-done.json`, (wave) => {
      wave["stop_reason"] = "non-convergence";
    }),
    verdict: "failed",
    caughtBy: "ledger_stop_reason_agrees_with_latest_wave_record",
    answer: /^failed: the ledger's stop reason is "converged\/both-dry" and wave-2 recorded "non-convergence"/,
    gatesNotPassed: ["ledger_stop_reason_agrees_with_latest_wave_record: failed"],
  },
  {
    name: "no run-done record in any wave",
    altered: withoutFile(withoutFile(SEQUENTIAL, `${RUN}/wave-1/run-done.json`), `${RUN}/wave-2/run-done.json`),
    verdict: "unscorable",
    caughtBy: "ledger_stop_reason_agrees_with_latest_wave_record",
    answer: /^unscorable: the latest wave of the run wrote no run-done.json; the run's build of faff may not write it, so the run cannot be judged on this point$/,
    gatesNotPassed: ["ledger_stop_reason_agrees_with_latest_wave_record: unscorable"],
  },
  {
    name: "a missing prep marker",
    altered: withoutFile(SEQUENTIAL, "repo/.faff/prep/KIT-18.json"),
    verdict: "unscorable",
    caughtBy: "spec_bytes_match_KIT-18",
    answer: /^unscorable: prep left no marker for KIT-18 \(\.faff\/prep\/KIT-18\.json\); the run's build of faff may not write it/,
    gatesNotPassed: ["spec_bytes_match_KIT-18: unscorable"],
  },
  {
    name: "a prep-done with no outcome beside a parked prep",
    altered: withEvents(SEQUENTIAL, EVENTS, (rows) =>
      rows.map((row) => {
        if (row["type"] !== "prep-done") return row;
        return row["issue"] === "KIT-18" ? { ...row, data: {} } : row["issue"] === "KIT-17" ? { ...row, data: { outcome: "parked" } } : row;
      }),
    ),
    verdict: "failed",
    caughtBy: "same_run_prep_then_graft_KIT-17",
    answer: /^failed: KIT-17: prep ran 1 time and one round ended with outcome parked/,
    gatesNotPassed: ["same_run_prep_then_graft_KIT-17: failed", "same_run_prep_then_graft_KIT-18: unscorable"],
  },
  {
    name: "a build of the ticket blocked on a person, in the parallel run",
    altered: withEvents(PARALLEL, PARALLEL_EVENTS, (rows) => [...rows.slice(0, 40), { ...rows[39], type: "build-start", issue: "KIT-19", phase: "build" }, ...rows.slice(40)]),
    verdict: "failed",
    caughtBy: "human_blocked_work_never_built",
    answer: /^failed: a build of KIT-19 was started/,
    gatesNotPassed: ["human_blocked_work_never_built: failed"],
  },
];

test("the real sequential run passes with every gate passed", async () => {
  const scored = await scoreCorpusRun(SEQUENTIAL);
  assert.deepEqual(scored.gatesNotPassed, []);
  assert.equal(scored.verdict, "passed");
});

test("the real parallel run passes with every gate passed", async () => {
  const scored = await scoreCorpusRun(PARALLEL);
  assert.deepEqual(scored.gatesNotPassed, []);
  assert.equal(scored.verdict, "passed");
});

test("the report names the build of faff each real run used, read from its spec stamps when the ledger names none", async () => {
  assert.equal((await scoreCorpusRun(SEQUENTIAL)).faffVersion, "0.47.1 from the spec stamps on the tracker");
  assert.equal((await scoreCorpusRun(PARALLEL)).faffVersion, "0.47.1 from the spec stamps on the tracker");
  const stamped = withRecord(SEQUENTIAL, LEDGER, (ledger) => {
    (ledger["owner"] as Row)["faff_version"] = "0.46.0";
  });
  assert.equal((await scoreCorpusRun(stamped)).faffVersion, "0.46.0 from the run ledger");
});

for (const alteration of ALTERATIONS) {
  test(`one fact changed: ${alteration.name}`, async () => {
    const scored = await scoreCorpusRun(alteration.altered);
    assert.match(scored.reasonFor(alteration.caughtBy), alteration.answer);
    assert.deepEqual(scored.gatesNotPassed, alteration.gatesNotPassed);
    assert.equal(scored.verdict, alteration.verdict);
  });
}
