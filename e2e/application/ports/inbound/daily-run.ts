// What the application offers the host launcher: begin a run (check out what is under test and
// plan the steps), advance it (record the step that ended and say what comes next), and finish it
// (the summary, the comparison with the baseline, the record store and the findings).

import { unreachable } from "../../../kernel/defect.ts";
import type { Maybe } from "../../../kernel/maybe.ts";
import type { Result } from "../../../kernel/result.ts";
import { type TierError, describeTierError } from "../../../domain/daily-suite/plan.ts";
import { type ScenarioError } from "../../../domain/daily-suite/scenario.ts";
import type { Settings } from "../../../domain/daily-suite/settings.ts";
import { type GitFault, describeGitFault } from "../../../domain/failure/git-command.ts";
import { type FilesError, describeFilesError } from "../../../domain/failure/suite-files.ts";
import { type ParseError, describeParseError } from "../../../domain/json/parse-error.ts";

/** The folders of one run. */
export interface RunPlace {
  /** The suite's root on the host, which holds runs/, records/, state/ and the csv files. */
  readonly root: string;
  /** The run's own folder, under the root's runs/. Its name is the run's name. */
  readonly run: string;
}

export interface BeginRunRequest extends RunPlace {
  /** The checkout the commit under test is put in. */
  readonly repo: string;
  /** The checkout of main the suite's own code and scenarios are in. */
  readonly suite: string;
  readonly tiers: readonly string[];
  /** The pull request to check, in place of main. */
  readonly candidate: Maybe<string>;
  /** Whether the launcher's fetch succeeded. A run whose fetch failed records that and plans nothing. */
  readonly fetched: boolean;
  readonly settings: Settings;
}

export interface BegunRun {
  /** The commit under test. Nothing when the fetch failed. */
  readonly commit: Maybe<string>;
  readonly plannedSteps: number;
}

export interface StepEnd {
  readonly id: number;
  readonly exit: number;
  readonly seconds: number;
}

export interface AdvanceRunRequest extends RunPlace {
  /** The step the launcher has just run, when it has run one. */
  readonly finished: Maybe<StepEnd>;
  readonly settings: Settings;
}

export interface FinishRunRequest extends RunPlace {
  readonly settings: Settings;
}

export type Notification = { readonly kind: "red" | "findings"; readonly file: string };

export interface FinishedRun {
  /** Whether a step failed or timed out, or the run is worse than its baseline. */
  readonly red: boolean;
  /** The run's summary, as it was written. */
  readonly summary: string;
  /** What the operator is to be told, each with the file to read. */
  readonly notifications: readonly Notification[];
  /** What went wrong after the summary was kept: in the record store, the labels, the findings or the pruning. None of it changes the run's result. */
  readonly afterwards: readonly string[];
}

export type DailyRunError =
  | { readonly kind: "tiers-invalid"; readonly cause: TierError }
  | { readonly kind: "files"; readonly cause: FilesError }
  | { readonly kind: "git"; readonly cause: GitFault }
  | { readonly kind: "run-state-unreadable"; readonly cause: ParseError }
  | { readonly kind: "baseline-ref-unset" }
  | { readonly kind: "commit-not-found"; readonly name: string; readonly what: string }
  | { readonly kind: "scenario-invalid"; readonly scenario: string; readonly cause: ScenarioError }
  | { readonly kind: "step-not-expected"; readonly id: number; readonly expected: number };

const describeScenarioError = (error: ScenarioError): string => (error.kind === "no-runner" ? `${error.source} names no runner` : describeParseError(error.cause));

export const describeDailyRunError = (error: DailyRunError): string => {
  switch (error.kind) {
    case "tiers-invalid":
      return describeTierError(error.cause);
    case "files":
      return describeFilesError(error.cause);
    case "git":
      return describeGitFault(error.cause);
    case "run-state-unreadable":
      return `the run's state could not be read: ${describeParseError(error.cause)}`;
    case "baseline-ref-unset":
      return "BASELINE_REF is not set, so a run against main has no control commit; it is set in e2e/host/suite.conf";
    case "commit-not-found":
      return `${error.name} (${error.what}) names no commit in the checkout`;
    case "scenario-invalid":
      return `scenario ${error.scenario} cannot be run: ${describeScenarioError(error.cause)}`;
    case "step-not-expected":
      return `step ${error.id} was reported as finished, but the run was waiting on step ${error.expected}`;
    default:
      return unreachable(error, "describeDailyRunError");
  }
};

export interface BeginRun {
  execute(request: BeginRunRequest): Promise<Result<BegunRun, DailyRunError>>;
}

export interface AdvanceRun {
  /** The instruction for the launcher: the next step to run, or that the plan is done (domain/daily-suite/advance.ts gives the layout). */
  execute(request: AdvanceRunRequest): Promise<Result<string, DailyRunError>>;
}

export interface FinishRun {
  execute(request: FinishRunRequest): Promise<Result<FinishedRun, DailyRunError>>;
}
