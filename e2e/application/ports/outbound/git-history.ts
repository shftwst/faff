// Reads of a repository's git history that the history check needs. `repository` is any folder
// inside a checkout that holds the commits.

import { unreachable } from "../../../kernel/defect.ts";
import type { Result } from "../../../kernel/result.ts";

export type GitHistoryError =
  | { readonly kind: "git-not-run"; readonly detail: string }
  /** git ran and could not answer, for example because the checkout does not hold the object. */
  | { readonly kind: "git-failed"; readonly query: string; readonly stderr: string }
  | { readonly kind: "blob-not-utf8"; readonly blob: string };

export const describeGitHistoryError = (error: GitHistoryError): string => {
  switch (error.kind) {
    case "git-not-run":
      return `git could not be run (${error.detail})`;
    case "git-failed":
      return `git ${error.query} failed: ${error.stderr.trim()}`;
    case "blob-not-utf8":
      return `blob ${error.blob} is not UTF-8 text`;
    default:
      return unreachable(error, "describeGitHistoryError");
  }
};

export interface GitHistory {
  /** The kind of an object, such as `commit` or `blob`. */
  objectType(repository: string, objectId: string): Promise<Result<string, GitHistoryError>>;
  /** The id of the blob a path names at a commit. */
  blobAt(repository: string, commit: string, path: string): Promise<Result<string, GitHistoryError>>;
  blobText(repository: string, blob: string): Promise<Result<string, GitHistoryError>>;
}
