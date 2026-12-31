// Takes a snapshot of faff with git: one commit of a repository, cloned into a scratch folder and
// checked out there. Compares folders by a digest of their files.

import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { PluginSnapshot, PluginSnapshotError, PluginSnapshots } from "../../../application/ports/outbound/plugin-snapshot.ts";
import type { ProcessRunner } from "../../../application/ports/outbound/process.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { filesUnder } from "./folder-tree.ts";
import { messageOf } from "../../../kernel/thrown.ts";
import type { GitStepFault } from "../../../domain/failure/plugin-snapshot.ts";

const GIT_TIME_LIMIT_MS = 600_000;

export class NodePluginSnapshots implements PluginSnapshots {
  readonly #processes: ProcessRunner;

  constructor(processes: ProcessRunner) {
    this.#processes = processes;
    Object.freeze(this);
  }

  async take(source: string, ref: string): Promise<Result<PluginSnapshot, PluginSnapshotError>> {
    const revision = (await this.#git("resolve the revision", ["-C", source, "rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`])).mapErr(
      (cause): PluginSnapshotError => ({ kind: "revision-not-found", source, ref, cause }),
    );
    return revision.andThenAsync(async (commit) => {
      const scratch = await Result.attemptAsync(() => mkdtemp(path.join(tmpdir(), "wave-snapshot-")));
      if (scratch.isErr()) return Result.err<PluginSnapshotError>({ kind: "scratch-folder-not-made", detail: messageOf(scratch.error) });
      const snapshot: PluginSnapshot = { scratch: scratch.value, folder: path.join(scratch.value, "source"), revision: commit };
      const cloned = await this.#git("clone the repository", ["clone", "--quiet", "--no-checkout", "--no-hardlinks", "--", source, snapshot.folder]);
      const checkedOut = await cloned.andThenAsync(() => this.#git("check out the revision", ["-C", snapshot.folder, "checkout", "--quiet", "--detach", commit]));
      if (checkedOut.isOk()) return Result.ok(snapshot);
      await this.discard(snapshot);
      return Result.err<PluginSnapshotError>({ kind: "snapshot-not-taken", cause: checkedOut.error });
    });
  }

  async discard(snapshot: PluginSnapshot): Promise<Result<PluginSnapshot, PluginSnapshotError>> {
    const removed = await Result.attemptAsync(() => rm(snapshot.scratch, { recursive: true, force: true }));
    return removed.map(() => snapshot).mapErr((thrown) => ({ kind: "snapshot-not-removed", folder: snapshot.scratch, detail: messageOf(thrown) }));
  }

  /** The digest covers each file's path and content. A link counts as the file it leads to, and a link that leads nowhere is left out. */
  async contentDigest(folder: string): Promise<Result<string, PluginSnapshotError>> {
    const digested = await Result.attemptAsync(async () => {
      const whole = createHash("sha256");
      for (const file of await filesUnder(folder, () => true)) {
        const isFile = (await Result.attemptAsync(() => stat(file.path))).map((found) => found.isFile()).unwrapOr(() => false);
        if (!isFile) continue;
        whole.update(file.parts.join("/"));
        whole.update(Buffer.from([0]));
        whole.update(createHash("sha256").update(await readFile(file.path)).digest());
      }
      return whole.digest("hex");
    });
    return digested.mapErr((thrown) => ({ kind: "folder-not-digested", folder, detail: messageOf(thrown) }));
  }

  /** Gives what git printed, trimmed, or why it did not do what `doing` says. */
  async #git(doing: string, args: readonly string[]): Promise<Result<string, GitStepFault>> {
    const ran = await this.#processes.run({ program: "git", args, cwd: Maybe.nothing(), env: Maybe.nothing(), stdin: Maybe.nothing(), timeoutMs: GIT_TIME_LIMIT_MS });
    return ran
      .mapErr((cause): GitStepFault => ({ kind: "git-not-run", doing, cause }))
      .andThen((exit) => (exit.code === 0 ? Result.ok(exit.stdout.trim()) : Result.err<GitStepFault>({ kind: "git-failed", doing, exitCode: exit.code, stderr: exit.stderr })));
  }
}
