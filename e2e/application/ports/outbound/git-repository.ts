// The questions scoring asks of a run's git repository. Each is a read of the object store.

import type { Maybe } from "../../../kernel/maybe.ts";
import type { Result } from "../../../kernel/result.ts";
import type { RunFile } from "./run-store.ts";
import type { GitError } from "../../../domain/failure/git-repository.ts";

export { type GitError, describeGitError } from "../../../domain/failure/git-repository.ts";

export interface GitRepository {
  /** The commit a ref points at, or Nothing when the repository has no such ref. */
  resolveRef(repository: RunFile, ref: string): Promise<Result<Maybe<string>, GitError>>;
  isCommit(repository: RunFile, objectId: string): Promise<Result<boolean, GitError>>;
  isAncestor(repository: RunFile, ancestor: string, descendant: string): Promise<Result<boolean, GitError>>;
}
