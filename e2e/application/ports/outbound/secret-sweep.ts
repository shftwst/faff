// How the driver clears secrets from a run folder it is about to keep, and learns whether a
// repository's history holds one. A search that could not run is an error, never a clean answer.

import { unreachable } from "../../../kernel/defect.ts";
import type { Result } from "../../../kernel/result.ts";
import type { RunFile } from "./run-store.ts";

export type SweepError = { readonly kind: "files-not-swept"; readonly path: string; readonly detail: string };

/** `no-repository` means the folder is not there, so there is no history to hold anything. */
export type HistoryAnswer = "clean" | "holds-secret" | "no-repository";

export interface HistoryError {
  readonly kind: "history-not-searched";
  /** What git was asked to do when it failed. */
  readonly step: "list commits" | "search commits";
  readonly detail: string;
}

export const describeSweepError = (error: SweepError | HistoryError): string => {
  switch (error.kind) {
    case "files-not-swept":
      return `${error.path}: ${error.detail}`;
    case "history-not-searched":
      return `git could not ${error.step}: ${error.detail}`;
    default:
      return unreachable(error, "describeSweepError");
  }
};

export interface SecretSweep {
  /** Replaces every secret in every file of the run folder that is outside a git folder. Gives the paths of the files it changed, sorted. */
  redactFiles(runFolder: RunFile, secrets: readonly string[]): Promise<Result<readonly string[], SweepError>>;
  /** Whether any commit git can reach in the repository holds one of the secrets. `gitFolder` is the repository's git folder. */
  searchHistory(gitFolder: RunFile, secrets: readonly string[]): Promise<Result<HistoryAnswer, HistoryError>>;
}
