// report.json and each case's result.json. The field names keep those of the Python suite where the
// meaning is the same, so earlier reports stay comparable; schema_version 2 marks what was added.

import type { CaseOutcome } from "./case-outcome.ts";
import { type CaseResult, type SuiteReport, describeSuiteStop, scenarioVerdicts, statusOf } from "./suite-report.ts";
import type { Document } from "../json/document.ts";

export const REPORT_SCHEMA_VERSION = 2;

/** A test run has no model. The Python suite wrote this word in the model column, and so does this one. */
export const NO_MODEL = "none";

const RESPONSE_COVERAGE = "unique observed parent/worker model message IDs; not provider-billed request count";

export const outcomeDocument = (outcome: CaseOutcome, seconds: number): Document => ({
  status: outcome.status,
  detail: outcome.detail,
  seconds,
  ...outcome.tests.match({
    some: (counts) => ({ tests: counts.tests, counts: { tests: counts.tests, pass: counts.passed, fail: counts.failed, skipped: counts.skipped, todo: counts.todo, cancelled: counts.cancelled } }),
    nothing: () => ({}),
  }),
  ...outcome.installed.match({
    some: (figures) => ({
      usage: figures.usage,
      turns: figures.turns,
      ...figures.observedResponses.match({ some: (count) => ({ observed_responses: count, response_coverage: RESPONSE_COVERAGE }), nothing: () => ({}) }),
    }),
    nothing: () => ({}),
  }),
});

const resultDocument = (result: CaseResult): Document => ({
  ...outcomeDocument(result, result.seconds),
  arm: result.arm,
  scenario: result.scenario,
  model: result.model.unwrapOr(NO_MODEL),
  trial: result.trial,
  path: result.folder,
});

export const reportDocument = (report: SuiteReport): Document => ({
  schema_version: REPORT_SCHEMA_VERSION,
  status: statusOf(report),
  finished: report.finished,
  pins: Object.fromEntries(report.pins.map((pin) => [pin.arm, { requested: pin.requested, sha: pin.commit }])),
  harness: {
    sha: report.harness.commit,
    catalog_sha256: report.harness.catalogueSha256,
    uncommitted_paths_not_tested: report.harness.uncommittedPaths,
  },
  scope: report.scope,
  selected_scenarios: report.selectedScenarios,
  coverage_gaps: report.coverageGaps,
  scenarios: scenarioVerdicts(report).map((verdict) => ({ scenario: verdict.scenario, status: verdict.status, cases: verdict.cases })),
  results: report.results.map(resultDocument),
  stopped: report.stopped.map(describeSuiteStop),
});
