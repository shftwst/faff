// The report of a run as data: what was tested, what each case showed, and the verdicts drawn from
// the cases. The two renderings (report.json and REPORT.md) read this and add nothing.

import type { Maybe } from "../../kernel/maybe.ts";
import type { CaseOutcome, CaseStatus } from "./case-outcome.ts";
import type { PlannedCase } from "./plan.ts";

export interface CaseResult extends CaseOutcome {
  readonly scenario: string;
  readonly arm: string;
  readonly model: Maybe<string>;
  readonly trial: number;
  readonly folder: string;
  readonly seconds: number;
}

export const caseResult = (planned: PlannedCase, outcome: CaseOutcome, seconds: number): CaseResult => ({
  ...outcome,
  scenario: planned.scenario,
  arm: planned.arm,
  model: planned.model,
  trial: planned.trial,
  folder: planned.folder,
  seconds,
});

/** A revision the operator asked for and the commit it named when the run began. */
export interface Pin {
  readonly arm: string;
  readonly requested: string;
  readonly commit: string;
}

/** Where the test files came from. They are always those of the checkout's committed HEAD. */
export interface HarnessPin {
  readonly commit: string;
  /** Paths in the checkout that were changed or untracked when the run began. None of them is part of what ran. */
  readonly uncommittedPaths: number;
  readonly catalogueSha256: string;
}

export interface SuiteReport {
  readonly finished: boolean;
  readonly pins: readonly Pin[];
  readonly harness: HarnessPin;
  readonly scope: string;
  readonly selectedScenarios: readonly string[];
  readonly coverageGaps: readonly string[];
  readonly results: readonly CaseResult[];
  /** Why the run ended before every planned case ran, when it did. */
  readonly stopped: Maybe<string>;
}

/** Any failure makes a failure. Otherwise anything short of every case passing, or no case at all, is incomplete. */
export const verdictOf = (statuses: readonly CaseStatus[]): CaseStatus => {
  if (statuses.includes("fail")) return "fail";
  return statuses.length > 0 && statuses.every((status) => status === "pass") ? "pass" : "incomplete";
};

export type SuiteStatus = "running" | CaseStatus;

export const statusOf = (report: SuiteReport): SuiteStatus => {
  if (!report.finished) return "running";
  const cases = verdictOf(report.results.map((result) => result.status));
  return report.stopped.isSome() && cases === "pass" ? "incomplete" : cases;
};

export interface ScenarioVerdict {
  readonly scenario: string;
  readonly status: CaseStatus;
  /** How many cases of the scenario have a result. */
  readonly cases: number;
}

/** One verdict for each selected scenario, across its arms, models and trials. A scenario with no result yet is incomplete. */
export const scenarioVerdicts = (report: SuiteReport): readonly ScenarioVerdict[] =>
  report.selectedScenarios.map((scenario) => {
    const statuses = report.results.filter((result) => result.scenario === scenario).map((result) => result.status);
    return { scenario, status: verdictOf(statuses), cases: statuses.length };
  });
