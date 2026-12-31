// Reads of a repository's git history that the history check needs. `repository` is any folder
// inside a checkout that holds the commits.

import type { Result } from "../../../kernel/result.ts";
import type { GitHistoryError } from "../../../domain/failure/git-history.ts";

export { type GitHistoryError, describeGitHistoryError } from "../../../domain/failure/git-history.ts";

export interface GitHistory {
  /** The kind of an object, such as `commit` or `blob`. */
  objectType(repository: string, objectId: string): Promise<Result<string, GitHistoryError>>;
  /** The id of the blob a path names at a commit. */
  blobAt(repository: string, commit: string, path: string): Promise<Result<string, GitHistoryError>>;
  blobText(repository: string, blob: string): Promise<Result<string, GitHistoryError>>;
}
