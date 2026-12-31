// What the application offers beside a run: measure a commit's size ledger, capture a baseline from
// finished runs, and sort the open pull requests by risk.

import { unreachable } from "../../../kernel/defect.ts";
import type { Maybe } from "../../../kernel/maybe.ts";
import type { Result } from "../../../kernel/result.ts";
import type { Measured } from "../../../domain/daily-suite/baseline.ts";
import { type LedgerEntry, type LedgerError, describeLedgerError } from "../../../domain/daily-suite/ledger.ts";
import type { Assessment } from "../../../domain/daily-suite/pr-triage.ts";
import { type GitFault, describeGitFault } from "../../../domain/failure/git-command.ts";
import { type ProcessError, describeProcessError } from "../../../domain/failure/process.ts";
import { type FilesError, describeFilesError } from "../../../domain/failure/suite-files.ts";

export interface MeasureLedgerRequest {
  readonly repo: string;
  /** The commit to measure. */
  readonly ref: string;
  /** The ledger.csv the commit's row is added to. */
  readonly history: string;
  /** Where the commit's ledger.json is written. */
  readonly out: string;
  readonly growthLimitPercent: number;
}

export type ToolError =
  | { readonly kind: "files"; readonly cause: FilesError }
  | { readonly kind: "git"; readonly cause: GitFault }
  | { readonly kind: "commit-not-found"; readonly ref: string }
  | { readonly kind: "tree-unreadable"; readonly line: string }
  | { readonly kind: "ledger"; readonly cause: LedgerError }
  | { readonly kind: "run-unfinished"; readonly run: string }
  | { readonly kind: "not-json"; readonly path: string; readonly wanted: string }
  | { readonly kind: "gh-not-run"; readonly cause: ProcessError }
  | { readonly kind: "gh-refused"; readonly args: readonly string[]; readonly code: number; readonly stderr: string };

export const describeToolError = (error: ToolError): string => {
  switch (error.kind) {
    case "files":
      return describeFilesError(error.cause);
    case "git":
      return describeGitFault(error.cause);
    case "commit-not-found":
      return `${error.ref} names no commit in the checkout`;
    case "tree-unreadable":
      return `git listed a file in a form that could not be read: ${error.line}`;
    case "ledger":
      return describeLedgerError(error.cause);
    case "run-unfinished":
      return `${error.run} has no summary.json, so it is not a finished run`;
    case "not-json":
      return `${error.path} is not ${error.wanted}`;
    case "gh-not-run":
      return `gh could not be run: ${describeProcessError(error.cause)}`;
    case "gh-refused":
      return `gh ${error.args.join(" ")} exited with ${error.code}: ${error.stderr.trim().slice(0, 300)}`;
    default:
      return unreachable(error, "describeToolError");
  }
};

export interface MeasureLedger {
  execute(request: MeasureLedgerRequest): Promise<Result<LedgerEntry, ToolError>>;
}

export interface CaptureBaselineRequest {
  /** The suite's root, which the trial paths in a baseline's runs are named from. */
  readonly root: string;
  /** The folders of the finished runs to capture, oldest first. A later run's value replaces an earlier one's. */
  readonly runs: readonly string[];
  readonly out: string;
}

export interface CaptureBaseline {
  execute(request: CaptureBaselineRequest): Promise<Result<Measured, ToolError>>;
}

export interface TriageRequest {
  /** The checkout `gh` is run in. */
  readonly repo: string;
  /** Saved pull request data to read in place of asking `gh`. */
  readonly input: Maybe<string>;
  /** Where to save the data fetched. */
  readonly save: Maybe<string>;
  /** The regions file that says which CLI modules are governance. */
  readonly regions: string;
  /** The folder of paired scenarios, each with a watch list. */
  readonly scenarios: string;
  readonly markdownOut: Maybe<string>;
  readonly jsonOut: Maybe<string>;
}

export interface Triaged {
  readonly rows: readonly Assessment[];
  readonly markdown: string;
}

export interface TriagePullRequests {
  execute(request: TriageRequest): Promise<Result<Triaged, ToolError>>;
}
