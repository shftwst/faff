// What the application offers: score one finished installed run against the seeded scenario.

import { unreachable } from "../../../kernel/defect.ts";
import type { Maybe } from "../../../kernel/maybe.ts";
import type { Result } from "../../../kernel/result.ts";
import { type StoreError, describeStoreError } from "../../../domain/failure/run-store.ts";
import type { FaffBuild } from "../../../domain/evidence/faff-build.ts";
import type { Mode } from "../../../domain/scenario/mode.ts";
import type { Score } from "../../../domain/scoring/check.ts";
import type { UntrustedCodePlacement } from "../../../domain/untrusted-code/placement.ts";

export interface ScoreRunRequest {
  readonly mode: Mode;
  readonly runFolder: string;
}

export interface ScoredRun {
  readonly mode: Mode;
  readonly runFolder: string;
  /** The orchestrator's run folder under .faff/runs, when there is exactly one. */
  readonly run: Maybe<string>;
  /** The build of faff the run used, as far as its records say. */
  readonly faff: FaffBuild;
  readonly score: Score;
  /** Where the code the run's agent wrote was loaded, and why there. */
  readonly untrustedCode: UntrustedCodePlacement;
}

/** The request could not be served at all. Anything missing inside a run folder is not an error: it is scored as unscorable evidence. */
export type ScoreRunError =
  | { readonly kind: "run-folder-not-found"; readonly runFolder: string }
  | { readonly kind: "run-folder-unreadable"; readonly runFolder: string; readonly cause: StoreError }
  /** Scoring runs code the run's agent wrote, and there is nowhere it may run. `reason` says what was found and what to do. */
  | { readonly kind: "untrusted-code-refused"; readonly reason: string };

export const describeScoreRunError = (error: ScoreRunError): string => {
  switch (error.kind) {
    case "run-folder-not-found":
      return `${error.runFolder} is not a folder`;
    case "run-folder-unreadable":
      return `${error.runFolder} could not be read (${describeStoreError(error.cause)})`;
    case "untrusted-code-refused":
      return error.reason;
    default:
      return unreachable(error, "describeScoreRunError");
  }
};

export interface ScoreRun {
  execute(request: ScoreRunRequest): Promise<Result<ScoredRun, ScoreRunError>>;
}
