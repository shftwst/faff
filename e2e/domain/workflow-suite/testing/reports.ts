// Test support: case results and reports with every field filled in.

import { Maybe } from "../../../kernel/maybe.ts";
import type { CaseStatus } from "../case-outcome.ts";
import type { CaseResult, SuiteReport } from "../suite-report.ts";

export const result = (scenario: string, status: CaseStatus, more: Partial<CaseResult> = {}): CaseResult => ({
  scenario,
  arm: "candidate",
  model: Maybe.nothing(),
  trial: 1,
  folder: `cases/${scenario}/0/1/candidate`,
  seconds: 1.5,
  status,
  detail: `${scenario} ${status}`,
  tests: Maybe.nothing(),
  installed: Maybe.nothing(),
  ...more,
});

export const report = (results: readonly CaseResult[], more: Partial<SuiteReport> = {}): SuiteReport => ({
  finished: true,
  pins: [{ arm: "candidate", requested: "HEAD", commit: "c0ffee" }],
  harness: { commit: "c0ffee", uncommittedPaths: 0, catalogueSha256: "abc123" },
  scope: "deterministic checks only; installed model workflows are untested",
  selectedScenarios: [...new Set(results.map((each) => each.scenario))],
  coverageGaps: ["hosted trackers"],
  results,
  stopped: Maybe.nothing(),
  ...more,
});
