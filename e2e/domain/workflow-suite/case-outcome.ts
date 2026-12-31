// How one case ended. A case passes only on evidence that everything it was meant to run did run
// and held; anything short of that is a failure of faff or an incomplete run, never a pass.

import { Maybe } from "../../kernel/maybe.ts";
import type { Document } from "../json/document.ts";
import { describeNoSummary, type TestCounts, type TestRunReading } from "./test-run.ts";

/** pass: the contract holds. fail: faff did not do what the scenario expects. incomplete: the run did not show either. */
export type CaseStatus = "pass" | "fail" | "incomplete";

/** What an installed run reported about its own cost, when it did. */
export interface InstalledFigures {
  readonly usage: Maybe<Document>;
  readonly turns: Maybe<number>;
  /** Distinct model message ids seen across the parent and its workers. Not a count of billed requests. */
  readonly observedResponses: Maybe<number>;
}

export interface CaseOutcome {
  readonly status: CaseStatus;
  readonly detail: string;
  readonly tests: Maybe<TestCounts>;
  readonly installed: Maybe<InstalledFigures>;
}

export const incomplete = (detail: string): CaseOutcome => ({ status: "incomplete", detail, tests: Maybe.nothing(), installed: Maybe.nothing() });

const judged = (status: CaseStatus, detail: string, counts: TestCounts): CaseOutcome => ({ status, detail, tests: Maybe.some(counts), installed: Maybe.nothing() });

const plural = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? "" : "s"}`;

/**
 * The verdict of a test run, from its summary counts and its exit code together.
 * Fixed from the Python, which took failure from the exit code alone: a counted failure is a
 * failure whatever the exit code, and counts that contradict the exit code are not a pass.
 */
export const outcomeOfTestRun = (reading: TestRunReading): CaseOutcome => {
  if (reading.kind === "no-summary") return incomplete(`${describeNoSummary(reading.reason)} (exit code ${reading.exitCode}); see command.log`);
  const { counts, exitCode, filesWithoutTests } = reading;
  if (counts.failed > 0) return judged("fail", `${plural(counts.failed, "test")} of ${counts.tests} failed; see command.log`, counts);
  // The Python counted such a file as a passing test.
  if (filesWithoutTests.length > 0) return judged("incomplete", `no test ran in ${filesWithoutTests.join(", ")}`, counts);
  if (counts.tests === 0) return judged("incomplete", "no test ran", counts);
  const notRun = counts.skipped + counts.todo + counts.cancelled;
  if (notRun > 0) return judged("incomplete", `${counts.skipped} skipped, ${counts.todo} to do and ${counts.cancelled} cancelled of ${plural(counts.tests, "test")}; a pass needs every test to run`, counts);
  if (counts.passed !== counts.tests) return judged("incomplete", `the summary counts ${counts.passed} passes for ${plural(counts.tests, "test")}`, counts);
  if (exitCode !== 0) return judged("incomplete", `the summary counts no failure but the exit code is ${exitCode}; see command.log`, counts);
  return judged("pass", `${plural(counts.tests, "test")} passed`, counts);
};
