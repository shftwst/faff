// A git repository described by what it holds, for tests that need its answers and no git.

import type { GitError, GitRepository } from "../../../application/ports/outbound/git-repository.ts";
import type { RunFile } from "../../../application/ports/outbound/run-store.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";

export interface MemoryRepository {
  /** Ref name to the commit it points at. */
  readonly refs: ReadonlyMap<string, string>;
  readonly commits: ReadonlySet<string>;
  /** Commits reachable from each ref. */
  readonly reachable: ReadonlyMap<string, ReadonlySet<string>>;
}

export class MemoryGitRepository implements GitRepository {
  readonly #repository: MemoryRepository;

  constructor(repository: MemoryRepository) {
    this.#repository = repository;
    Object.freeze(this);
  }

  async resolveRef(_repository: RunFile, ref: string): Promise<Result<Maybe<string>, GitError>> {
    return Result.ok(Maybe.fromNullable(this.#repository.refs.get(ref)));
  }

  async isCommit(_repository: RunFile, objectId: string): Promise<Result<boolean, GitError>> {
    return Result.ok(this.#repository.commits.has(objectId));
  }

  async isAncestor(_repository: RunFile, ancestor: string, descendant: string): Promise<Result<boolean, GitError>> {
    return Result.ok(Maybe.fromNullable(this.#repository.reachable.get(descendant)).map((commits) => commits.has(ancestor)).unwrapOr(false));
  }
}

/** A repository that cannot be asked anything, as when git is not installed. */
export class UnavailableGitRepository implements GitRepository {
  constructor() {
    Object.freeze(this);
  }

  async resolveRef(): Promise<Result<Maybe<string>, GitError>> {
    return Result.err(this.#error());
  }

  async isCommit(): Promise<Result<boolean, GitError>> {
    return Result.err(this.#error());
  }

  async isAncestor(): Promise<Result<boolean, GitError>> {
    return Result.err(this.#error());
  }

  #error(): GitError {
    return { kind: "git-not-run", cause: { kind: "program-not-found", program: "git" } };
  }
}
