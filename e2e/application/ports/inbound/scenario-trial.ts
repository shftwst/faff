// What the application offers for a scenario: run its trials at one commit and record the pass
// rates, or at two commits and say whether the candidate is worse than the control; and check its
// scorer without calling a model.

import { unreachable } from "../../../kernel/defect.ts";
import type { Maybe } from "../../../kernel/maybe.ts";
import type { Result } from "../../../kernel/result.ts";
import type { LocalModel } from "../../../domain/daily-suite/settings.ts";
import { type GitFault, describeGitFault } from "../../../domain/failure/git-command.ts";
import { type FilesError, describeFilesError } from "../../../domain/failure/suite-files.ts";
import type { Gate, VerdictWord } from "../../../domain/paired-trial/verdict.ts";
import type { CaseName } from "../../../domain/review-comment/words.ts";

export interface ScenarioSource {
  /** The checkout of faff. It is only read with git, never changed. */
  readonly repo: string;
  /** The commit whose prose and CLI are under test. */
  readonly candidateRef: string;
  /** The commit whose prose the control arm reads. Nothing makes the run a single-arm one, at the candidate commit alone. */
  readonly baselineRef: Maybe<string>;
  /** A faff tree to take the CLI from, in place of exporting the candidate commit. */
  readonly cliSource: Maybe<string>;
  readonly cases: readonly CaseName[];
}

export interface ScenarioTrialRequest extends ScenarioSource {
  readonly models: readonly string[];
  readonly localModels: readonly LocalModel[];
  readonly repeats: number;
  /** Repeats on a local model. Nothing means the same as `repeats`. */
  readonly localRepeats: Maybe<number>;
  readonly maxTurns: number;
  readonly timeoutSeconds: number;
  readonly localTimeoutSeconds: number;
  /** Trials run at once. */
  readonly fanout: number;
  readonly gate: Gate;
  readonly out: string;
  /** For a paired run: stop before any model is called when both arms read the same prose. */
  readonly skipIdentical: boolean;
  readonly environment: ReadonlyMap<string, string>;
}

export type ScenarioOutcome =
  | { readonly kind: "judged"; readonly verdict: VerdictWord; readonly summaryFile: string }
  /** Nothing was run: no model could be, or there was nothing to compare. */
  | { readonly kind: "skipped"; readonly reason: string }
  /** The prose or the CLI the scenario reads is missing at a commit. No model was called. */
  | { readonly kind: "stale"; readonly reasons: readonly string[] };

export type ScenarioTrialError =
  | { readonly kind: "ref-unresolved"; readonly ref: string; readonly repo: string }
  | { readonly kind: "git"; readonly cause: GitFault }
  | { readonly kind: "files"; readonly cause: FilesError }
  | { readonly kind: "export-failed"; readonly ref: string; readonly detail: string }
  | { readonly kind: "interrupted"; readonly trialsKept: number };

export const describeScenarioTrialError = (error: ScenarioTrialError): string => {
  switch (error.kind) {
    case "ref-unresolved":
      return `cannot resolve ref '${error.ref}' in ${error.repo}`;
    case "git":
      return describeGitFault(error.cause);
    case "files":
      return describeFilesError(error.cause);
    case "export-failed":
      return `could not export ${error.ref}: ${error.detail}`;
    case "interrupted":
      return `the run was stopped before it finished; ${error.trialsKept} trial record(s) were kept and no summary was written`;
    default:
      return unreachable(error, "describeScenarioTrialError");
  }
};

export interface RunScenarioTrial {
  execute(request: ScenarioTrialRequest): Promise<Result<ScenarioOutcome, ScenarioTrialError>>;
}

export interface SelfCheckOutcome {
  /** One line for each thing checked. */
  readonly lines: readonly string[];
  readonly result: "sound" | "unsound" | "stale";
}

export interface CheckScorer {
  /** Proves the scorer without a model: no action fails, the right action passes, a duplicate write fails. */
  execute(source: ScenarioSource): Promise<Result<SelfCheckOutcome, ScenarioTrialError>>;
}
