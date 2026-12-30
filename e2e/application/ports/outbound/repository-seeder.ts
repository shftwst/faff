// Builds the repository an installed run starts from: a working copy with the seed commits, and the
// bare origin it pushes to, whose main branch takes no push, so a change reaches main only as a
// pull request the forge merges.

import { unreachable } from "../../../kernel/defect.ts";
import type { Result } from "../../../kernel/result.ts";
import type { RepositorySeed } from "../../../domain/scenario/seed.ts";
import { type ProcessError, describeProcessError } from "./process.ts";
import type { RunFile } from "./run-store.ts";

export interface SeedTarget {
  readonly repository: RunFile;
  readonly origin: RunFile;
}

export type SeedError =
  | { readonly kind: "write-failed"; readonly path: string; readonly detail: string }
  | { readonly kind: "git-failed"; readonly step: string; readonly exitCode: number; readonly stderr: string }
  | { readonly kind: "git-not-run"; readonly cause: ProcessError };

export const describeSeedError = (error: SeedError): string => {
  switch (error.kind) {
    case "write-failed":
      return `${error.path} could not be written (${error.detail})`;
    case "git-failed":
      return `git ${error.step} exited with ${error.exitCode}: ${error.stderr.trim()}`;
    case "git-not-run":
      return describeProcessError(error.cause);
    default:
      return unreachable(error, "describeSeedError");
  }
};

export interface RepositorySeeder {
  /** Gives the id of the seed commit: the last of the seed's commits, which main points at. */
  seed(target: SeedTarget, seed: RepositorySeed): Promise<Result<string, SeedError>>;
}
