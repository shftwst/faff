// The questions scoring asks of a run's git repository. Each is a read of the object store.

import { unreachable } from "../../../kernel/defect.ts";
import type { Maybe } from "../../../kernel/maybe.ts";
import type { Result } from "../../../kernel/result.ts";
import { type ProcessError, describeProcessError } from "./process.ts";
import type { RunFile } from "./run-store.ts";

export type GitError =
  | { readonly kind: "git-not-run"; readonly cause: ProcessError }
  /** git ran and answered neither yes nor no. */
  | { readonly kind: "git-failed"; readonly query: string; readonly exitCode: number; readonly stderr: string };

export const describeGitError = (error: GitError): string => {
  switch (error.kind) {
    case "git-not-run":
      return describeProcessError(error.cause);
    case "git-failed":
      return `git ${error.query} exited with ${error.exitCode}: ${error.stderr.trim()}`;
    default:
      return unreachable(error, "describeGitError");
  }
};

export interface GitRepository {
  /** The commit a ref points at, or Nothing when the repository has no such ref. */
  resolveRef(repository: RunFile, ref: string): Promise<Result<Maybe<string>, GitError>>;
  isCommit(repository: RunFile, objectId: string): Promise<Result<boolean, GitError>>;
  isAncestor(repository: RunFile, ancestor: string, descendant: string): Promise<Result<boolean, GitError>>;
}
