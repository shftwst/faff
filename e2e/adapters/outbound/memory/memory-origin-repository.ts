// An origin repository described by what it holds, for tests that need its answers and no git.
// Its branches move when a merge is published, as a real origin's do.

import type { GitError } from "../../../application/ports/outbound/git-repository.ts";
import type { MergeCommitRequest, OriginRepository, TreeEntry } from "../../../application/ports/outbound/origin-repository.ts";
import type { RunFile } from "../../../application/ports/outbound/run-store.ts";
import type { RefUpdate } from "../../../domain/forge/merge.ts";
import type { Comparison, ObjectKind } from "../../../domain/forge/output.ts";
import { branchRef } from "../../../domain/forge/repository.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";

export interface MemoryOrigin {
  /** Branch name to the commit it points at. */
  readonly tips: ReadonlyMap<string, string>;
  /** File content by "<revision>:<path>". */
  readonly files: ReadonlyMap<string, string>;
  /** The answer to every comparison. */
  readonly comparison: Comparison;
  /** The commits that do not merge cleanly into any base. */
  readonly conflicting: ReadonlySet<string>;
}

const refused = (query: string, stderr: string): GitError => ({ kind: "git-failed", query, exitCode: 128, stderr });

export class MemoryOriginRepository implements OriginRepository {
  readonly #origin: MemoryOrigin;
  readonly #tips: Map<string, string>;

  constructor(origin: MemoryOrigin) {
    this.#origin = origin;
    this.#tips = new Map(origin.tips);
  }

  /** Moves a branch, as a push between two forge commands would. */
  push(branch: string, commit: string): void {
    this.#tips.set(branch, commit);
  }

  async branchTips(): Promise<Result<ReadonlyMap<string, string>, GitError>> {
    return Result.ok(new Map(this.#tips));
  }

  async compare(): Promise<Result<Comparison, GitError>> {
    return Result.ok(this.#origin.comparison);
  }

  async read(_origin: RunFile, revision: string, path: string): Promise<Result<Maybe<TreeEntry>, GitError>> {
    const known = [...this.#origin.files.keys()].some((key) => key.startsWith(`${revision}:`));
    if (!known) return Result.ok(Maybe.nothing());
    if (path === "") return Result.ok(Maybe.some({ kind: "root" }));
    return Result.ok(Maybe.fromNullable(this.#origin.files.get(`${revision}:${path}`)).map((text): TreeEntry => ({ kind: "file", bytes: new TextEncoder().encode(text) })));
  }

  /** A revision is held when it is a branch tip or has a file. A path that is not a file is a folder when a file lies below it. */
  async kindAt(_origin: RunFile, revision: string, path: string): Promise<Result<Maybe<ObjectKind>, GitError>> {
    const keys = [...this.#origin.files.keys()];
    const held = [...this.#tips.values()].includes(revision) || keys.some((key) => key.startsWith(`${revision}:`));
    if (!held) return Result.ok(Maybe.nothing());
    if (path === "") return Result.ok(Maybe.some("commit"));
    if (this.#origin.files.has(`${revision}:${path}`)) return Result.ok(Maybe.some("blob"));
    return Result.ok(keys.some((key) => key.startsWith(`${revision}:${path}/`)) ? Maybe.some("tree") : Maybe.nothing());
  }

  /** A head conflicts when the origin was described as holding it in `conflicting`. */
  async mergesCleanly(_origin: RunFile, _base: string, head: string): Promise<Result<boolean, GitError>> {
    return Result.ok(!this.#origin.conflicting.has(head));
  }

  /** The commit is named after what it merges, so a test can tell a squash from a merge. */
  async createMergeCommit(_origin: RunFile, request: MergeCommitRequest): Promise<Result<string, GitError>> {
    return Result.ok(`${request.strategy}-of-${request.head}-onto-${request.base}`);
  }

  async updateRefs(_origin: RunFile, updates: readonly RefUpdate[]): Promise<Result<readonly RefUpdate[], GitError>> {
    const branchOf = (ref: string): string => ref.slice(branchRef("").length);
    const expected = (update: RefUpdate): string => (update.kind === "verify" ? update.at : update.from);
    const stale = updates.find((update) => this.#tips.get(branchOf(update.ref)) !== expected(update));
    if (stale !== undefined) return Result.err(refused("update-ref --stdin", `fatal: cannot lock ref '${stale.ref}'`));
    for (const update of updates) {
      if (update.kind === "move") this.#tips.set(branchOf(update.ref), update.to);
      if (update.kind === "delete") this.#tips.delete(branchOf(update.ref));
    }
    return Result.ok(updates);
  }
}
