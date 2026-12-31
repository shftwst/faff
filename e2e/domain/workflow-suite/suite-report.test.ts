import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../kernel/maybe.ts";
import { reportDocument } from "./report-document.ts";
import { reportMarkdown } from "./report-markdown.ts";
import { scenarioVerdicts, statusOf, verdictOf } from "./suite-report.ts";
import { report, result } from "./testing/reports.ts";

test("any failure is a failure; otherwise anything short of all passing, or nothing at all, is incomplete", () => {
  assert.equal(verdictOf([]), "incomplete");
  assert.equal(verdictOf(["pass", "pass"]), "pass");
  assert.equal(verdictOf(["pass", "incomplete"]), "incomplete");
  assert.equal(verdictOf(["incomplete", "fail", "pass"]), "fail");
});

test("a report is running until it is finished, and a run that stopped early cannot be a pass", () => {
  assert.equal(statusOf(report([result("a", "pass")], { finished: false })), "running");
  assert.equal(statusOf(report([result("a", "pass")])), "pass");
  assert.equal(statusOf(report([result("a", "pass")], { stopped: Maybe.some({ kind: "interrupted" }) })), "incomplete");
  assert.equal(statusOf(report([result("a", "fail")], { stopped: Maybe.some({ kind: "interrupted" }) })), "fail");
  assert.equal(statusOf(report([])), "incomplete");
});

test("each selected scenario has one verdict across its cases, and none yet is incomplete", () => {
  const twoArms = report([result("a", "pass"), result("a", "fail", { arm: "baseline" }), result("b", "pass")], { selectedScenarios: ["a", "b", "c"] });
  assert.deepEqual(scenarioVerdicts(twoArms), [
    { scenario: "a", status: "fail", cases: 2 },
    { scenario: "b", status: "pass", cases: 1 },
    { scenario: "c", status: "incomplete", cases: 0 },
  ]);
});

const COUNTS = { tests: 4, passed: 3, failed: 1, skipped: 0, todo: 0, cancelled: 0 };
const FULL = report(
  [
    result("reviews", "fail", { tests: Maybe.some(COUNTS) }),
    result("wave", "pass", { model: Maybe.some("model-a"), installed: Maybe.some({ usage: Maybe.some({ input_tokens: 9 }), turns: Maybe.some(3), observedResponses: Maybe.some(5) }) }),
  ],
  { harness: { commit: "c0ffee", uncommittedPaths: 2, catalogueSha256: "abc123" } },
);

test("report.json says what was tested, what was not, and every count", () => {
  assert.deepEqual(reportDocument(FULL), {
    schema_version: 2,
    status: "fail",
    finished: true,
    pins: { candidate: { requested: "HEAD", sha: "c0ffee" } },
    harness: { sha: "c0ffee", catalog_sha256: "abc123", uncommitted_paths_not_tested: 2 },
    scope: "deterministic checks only; installed model workflows are untested",
    selected_scenarios: ["reviews", "wave"],
    coverage_gaps: ["hosted trackers"],
    scenarios: [{ scenario: "reviews", status: "fail", cases: 1 }, { scenario: "wave", status: "pass", cases: 1 }],
    results: [
      { status: "fail", detail: "reviews fail", seconds: 1.5, tests: 4, counts: { tests: 4, pass: 3, fail: 1, skipped: 0, todo: 0, cancelled: 0 }, arm: "candidate", scenario: "reviews", model: "none", trial: 1, path: "cases/reviews/0/1/candidate" },
      {
        status: "pass",
        detail: "wave pass",
        seconds: 1.5,
        usage: Maybe.some({ input_tokens: 9 }),
        turns: Maybe.some(3),
        observed_responses: 5,
        response_coverage: "unique observed parent/worker model message IDs; not provider-billed request count",
        arm: "candidate",
        scenario: "wave",
        model: "model-a",
        trial: 1,
        path: "cases/wave/0/1/candidate",
      },
    ],
    stopped: Maybe.nothing(),
  });
});

test("REPORT.md names the commit tested and says uncommitted changes were not", () => {
  const markdown = reportMarkdown(FULL);
  assert.match(markdown, /^# faff workflow suite report\n\nStatus: fail\n/);
  assert.match(markdown, /Test files: commit c0ffee, the checkout's committed HEAD, used for every arm\. The checkout had 2 changed or untracked paths when the run began\. They are not part of what was tested/);
  assert.match(markdown, /\| candidate \| HEAD \| c0ffee \|/);
  assert.match(markdown, /\| reviews \| fail \| 1 \|/);
  assert.match(markdown, /\| candidate \| reviews \| none \| 1 \| fail \| 4 \/ 3 \/ 1 \/ 0 \| 1\.5 \| cases\/reviews\/0\/1\/candidate \| reviews fail \|/);
  assert.match(markdown, /## Coverage still needed\n\n- hosted trackers\n$/);
  assert.match(reportMarkdown(report([result("a", "pass")])), /The checkout had no uncommitted changes when the run began\./);
  assert.match(reportMarkdown(report([result("a", "pass", { detail: "a | b" })], { stopped: Maybe.some({ kind: "interrupted" }) })), /The run stopped early: the run was interrupted; the cases not listed did not run\n[\s\S]*a \\\| b/);
});
