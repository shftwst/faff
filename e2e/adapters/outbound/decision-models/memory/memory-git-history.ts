// A git history held in memory, for tests of the history check: which objects are commits, which
// blob each path names at a commit, and each blob's text.

import type { GitHistory, GitHistoryError } from "../../../../application/ports/outbound/git-history.ts";
import { Maybe } from "../../../../kernel/maybe.ts";
import type { Result } from "../../../../kernel/result.ts";

export interface MemoryHistory {
  /** The kind of each object, by id. */
  readonly objects: Readonly<Record<string, string>>;
  /** The blob id at `<commit>:<path>`. */
  readonly paths: Readonly<Record<string, string>>;
  readonly blobs: Readonly<Record<string, string>>;
}

export class MemoryGitHistory implements GitHistory {
  readonly #history: MemoryHistory;

  constructor(history: MemoryHistory) {
    this.#history = history;
    Object.freeze(this);
  }

  async objectType(_repository: string, objectId: string): Promise<Result<string, GitHistoryError>> {
    return this.#find(this.#history.objects, objectId, `cat-file -t ${objectId}`);
  }

  async blobAt(_repository: string, commit: string, path: string): Promise<Result<string, GitHistoryError>> {
    return this.#find(this.#history.paths, `${commit}:${path}`, `rev-parse --verify ${commit}:${path}`);
  }

  async blobText(_repository: string, blob: string): Promise<Result<string, GitHistoryError>> {
    return this.#find(this.#history.blobs, blob, `cat-file blob ${blob}`);
  }

  #find(held: Readonly<Record<string, string>>, key: string, query: string): Result<string, GitHistoryError> {
    return Maybe.fromNullable(held[key]).toResult(() => ({ kind: "git-failed", query, stderr: `fatal: Not a valid object name ${key}` }));
  }
}
