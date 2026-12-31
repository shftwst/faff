// REPORT.md: the same report for a person to read.

import type { TestCounts } from "./test-run.ts";
import { NO_MODEL } from "./report-document.ts";
import { type CaseResult, type HarnessPin, type SuiteReport, describeSuiteStop, scenarioVerdicts, statusOf } from "./suite-report.ts";

const row = (cells: readonly (string | number)[]): string => `| ${cells.map((cell) => String(cell).replaceAll("|", "\\|")).join(" | ")} |`;

const countsCell = (counts: TestCounts): string => `${counts.tests} / ${counts.passed} / ${counts.failed} / ${counts.skipped}`;

const resultRow = (result: CaseResult): string =>
  row([result.arm, result.scenario, result.model.unwrapOr(NO_MODEL), result.trial, result.status, result.tests.map(countsCell).unwrapOr(""), result.seconds, result.folder, result.detail]);

const workingTreeLine = (harness: HarnessPin): string =>
  harness.uncommittedPaths === 0
    ? "The checkout had no uncommitted changes when the run began."
    : `The checkout had ${harness.uncommittedPaths} changed or untracked path${harness.uncommittedPaths === 1 ? "" : "s"} when the run began. They are not part of what was tested: every arm is a snapshot of a commit.`;

export const reportMarkdown = (report: SuiteReport): string =>
  [
    "# faff workflow suite report",
    "",
    `Status: ${statusOf(report)}`,
    ...report.stopped.match({ some: (stop) => ["", `The run stopped early: ${describeSuiteStop(stop)}`], nothing: () => [] }),
    "",
    `Scope: ${report.scope}. Unselected and listed coverage gaps are untested.`,
    "",
    `Test files: commit ${report.harness.commit}, the checkout's committed HEAD, used for every arm. ${workingTreeLine(report.harness)}`,
    "",
    "| Arm | Requested revision | Commit tested |",
    "|---|---|---|",
    ...report.pins.map((pin) => row([pin.arm, pin.requested, pin.commit])),
    "",
    "| Scenario | Verdict | Cases |",
    "|---|---|---:|",
    ...scenarioVerdicts(report).map((verdict) => row([verdict.scenario, verdict.status, verdict.cases])),
    "",
    "| Arm | Scenario | Model | Trial | Result | Tests / pass / fail / skipped | Seconds | Evidence | Detail |",
    "|---|---|---|---:|---|---|---:|---|---|",
    ...report.results.map(resultRow),
    "",
    "## Coverage still needed",
    "",
    ...report.coverageGaps.map((gap) => `- ${gap}`),
    "",
  ].join("\n");
