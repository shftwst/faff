// Pins and snapshots revisions of a checkout on the local disk by running git. The checkout is only
// read: a snapshot is a new repository that fetches the one commit.

import { mkdir, realpath } from "node:fs/promises";
import path from "node:path";
import type { Exit, ProcessRunner } from "../../../application/ports/outbound/process.ts";
import type { RevisionSnapshots, SnapshotError } from "../../../application/ports/outbound/revision-snapshots.ts";
import type { RunFile } from "../../../application/ports/outbound/run-store.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { pathOf } from "./run-file-path.ts";
import { messageOf } from "../../../kernel/thrown.ts";

export interface SnapshotTimeLimits {
  readonly queryMs: number;
  readonly initMs: number;
  readonly fetchMs: number;
  readonly checkoutMs: number;
}

export const SNAPSHOT_TIME_LIMITS: SnapshotTimeLimits = { queryMs: 180_000, initMs: 30_000, fetchMs: 240_000, checkoutMs: 120_000 };

const FOUND = 0;
const NOT_FOUND = 1;

export class NodeRevisionSnapshots implements RevisionSnapshots {
  readonly #processes: ProcessRunner;
  readonly #limits: SnapshotTimeLimits;

  constructor(processes: ProcessRunner, limits: SnapshotTimeLimits = SNAPSHOT_TIME_LIMITS) {
    this.#processes = processes;
    this.#limits = limits;
    Object.freeze(this);
  }

  async resolveCommit(checkout: string, revision: string): Promise<Result<Maybe<string>, SnapshotError>> {
    const step = `resolving ${revision}`;
    const ran = await this.#git(step, ["rev-parse", "--verify", "--quiet", "--end-of-options", `${revision}^{commit}`], Maybe.some(checkout), this.#limits.queryMs);
    return ran.andThen((exit) => {
      if (exit.code === FOUND) return Result.ok(Maybe.some(exit.stdout.trim()));
      return exit.code === NOT_FOUND ? Result.ok(Maybe.nothing()) : Result.err({ kind: "git-failed", step, exitCode: exit.code, stderr: exit.stderr });
    });
  }

  async uncommittedPaths(checkout: string): Promise<Result<number, SnapshotError>> {
    const status = await this.#succeeding("reading the working tree's status", ["status", "--porcelain"], Maybe.some(checkout), this.#limits.queryMs);
    return status.map((exit) => exit.stdout.split("\n").filter((line) => line !== "").length);
  }

  async mainCheckout(checkout: string): Promise<Result<string, SnapshotError>> {
    const common = await this.#succeeding("finding the main checkout", ["rev-parse", "--git-common-dir"], Maybe.some(checkout), this.#limits.queryMs);
    return common.andThenAsync(async (exit) => {
      const folder = path.resolve(checkout, exit.stdout.trim());
      const real = await Result.attemptAsync(() => realpath(folder));
      return real.map((gitFolder) => path.dirname(gitFolder)).mapErr((thrown): SnapshotError => ({ kind: "folder-not-made", path: folder, detail: messageOf(thrown) }));
    });
  }

  async snapshot(checkout: string, commit: string, into: RunFile): Promise<Result<RunFile, SnapshotError>> {
    const folder = pathOf(into);
    const step = (what: string): string => `${what} the snapshot of ${commit} in ${into.path}`;
    const made = await Result.attemptAsync(() => mkdir(folder));
    if (made.isErr()) return Result.err({ kind: "folder-not-made", path: into.path, detail: messageOf(made.error) });
    const initialised = await this.#succeeding(step("starting"), ["init", "--quiet", folder], Maybe.nothing(), this.#limits.initMs);
    const fetched = await initialised.andThenAsync(() =>
      this.#succeeding(step("fetching"), ["-C", folder, "fetch", "--quiet", "--depth=1", "--no-tags", path.resolve(checkout), commit], Maybe.nothing(), this.#limits.fetchMs),
    );
    const checkedOut = await fetched.andThenAsync(() =>
      this.#succeeding(step("checking out"), ["-C", folder, "-c", "advice.detachedHead=false", "checkout", "--quiet", "--detach", "FETCH_HEAD"], Maybe.nothing(), this.#limits.checkoutMs),
    );
    return checkedOut.map(() => into);
  }

  async #succeeding(step: string, args: readonly string[], cwd: Maybe<string>, timeoutMs: number): Promise<Result<Exit, SnapshotError>> {
    const ran = await this.#git(step, args, cwd, timeoutMs);
    return ran.andThen((exit) => (exit.code === 0 ? Result.ok(exit) : Result.err({ kind: "git-failed", step, exitCode: exit.code, stderr: exit.stderr })));
  }

  async #git(step: string, args: readonly string[], cwd: Maybe<string>, timeoutMs: number): Promise<Result<Exit, SnapshotError>> {
    const ran = await this.#processes.run({ program: "git", args, cwd, env: Maybe.nothing(), stdin: Maybe.nothing(), timeoutMs });
    return ran.mapErr((cause): SnapshotError => ({ kind: "git-not-run", step, cause }));
  }
}
