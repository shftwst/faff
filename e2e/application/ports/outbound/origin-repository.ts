// What the fake forge needs of the bare repository that pull requests merge into, beyond the
// questions scoring asks of it: every branch tip at once, how two commits compare, a file at a
// revision, and the two writes that make a merge.

import type { Maybe } from "../../../kernel/maybe.ts";
import type { Result } from "../../../kernel/result.ts";
import type { MergeStrategy } from "../../../domain/forge/command.ts";
import type { RefUpdate } from "../../../domain/forge/merge.ts";
import type { Comparison, ObjectKind } from "../../../domain/forge/output.ts";
import type { GitError } from "./git-repository.ts";
import type { RunFile } from "./run-store.ts";

export interface MergeCommitRequest {
  /** The commit the merge is built on: the first parent. */
  readonly base: string;
  readonly head: string;
  /** A squash has the base as its only parent. A merge has the head as its second. */
  readonly strategy: MergeStrategy;
  readonly message: string;
}

/** What a path in a revision's tree holds. Only the root is read as a folder. */
export type TreeEntry = { readonly kind: "file"; readonly bytes: Uint8Array } | { readonly kind: "root" };

export interface OriginRepository {
  /** The commit each branch points at, by branch name. */
  branchTips(origin: RunFile): Promise<Result<ReadonlyMap<string, string>, GitError>>;
  compare(origin: RunFile, base: string, head: string): Promise<Result<Comparison, GitError>>;
  /** Nothing when the revision does not exist or holds no file at the path. `path` is "" for the root. */
  read(origin: RunFile, revision: string, path: string): Promise<Result<Maybe<TreeEntry>, GitError>>;
  /**
   * What git calls the object at a path in a revision's tree, for a GraphQL `object(...)` lookup. Nothing
   * when the repository has no such revision or the revision holds nothing at the path. `path` is "" for the revision itself.
   */
  kindAt(origin: RunFile, revision: string, path: string): Promise<Result<Maybe<ObjectKind>, GitError>>;
  /** Whether head merges into base without a conflict. Nothing is written that a ref points at. */
  mergesCleanly(origin: RunFile, base: string, head: string): Promise<Result<boolean, GitError>>;
  /** Builds the commit that merges head into base and gives its id. No ref moves, so nothing is published yet. */
  createMergeCommit(origin: RunFile, request: MergeCommitRequest): Promise<Result<string, GitError>>;
  /** Applies every update or none. It fails when a ref no longer has the value its update names. */
  updateRefs(origin: RunFile, updates: readonly RefUpdate[]): Promise<Result<readonly RefUpdate[], GitError>>;
}
