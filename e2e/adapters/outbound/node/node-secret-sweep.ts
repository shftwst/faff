// Clears secrets from a run folder on the local disk, and searches a repository's history with git.

import { readFile, stat, writeFile } from "node:fs/promises";
import type { ProcessRunner } from "../../../application/ports/outbound/process.ts";
import { describeProcessError } from "../../../application/ports/outbound/process.ts";
import type { RunFile } from "../../../application/ports/outbound/run-store.ts";
import type { HistoryAnswer, HistoryError, SecretSweep, SweepError } from "../../../application/ports/outbound/secret-sweep.ts";
import { REDACTED, isSweptFile } from "../../../domain/installed-run/secret-scrub.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { filesUnder } from "./folder-tree.ts";
import { pathOf } from "./run-file-path.ts";
import { codeOf } from "./system-error.ts";
import { messageOf } from "../../../kernel/thrown.ts";

const GIT_TIME_LIMIT_MS = 120_000;
const FOUND = 0;
const NOT_FOUND = 1;

const replaced = (data: Buffer, secret: Buffer, put: Buffer): Buffer => {
  const pieces: Buffer[] = [];
  let from = 0;
  for (let at = data.indexOf(secret, from); at >= 0; at = data.indexOf(secret, from)) {
    pieces.push(data.subarray(from, at), put);
    from = at + secret.length;
  }
  return pieces.length === 0 ? data : Buffer.concat([...pieces, data.subarray(from)]);
};

export class NodeSecretSweep implements SecretSweep {
  readonly #processes: ProcessRunner;

  constructor(processes: ProcessRunner) {
    this.#processes = processes;
    Object.freeze(this);
  }

  /** A link is left alone: what it leads to is swept where it lives, if that is inside the run folder. */
  async redactFiles(runFolder: RunFile, secrets: readonly string[]): Promise<Result<readonly string[], SweepError>> {
    const needles = secrets.map((secret) => Buffer.from(secret));
    const put = Buffer.from(REDACTED);
    const listed = await Result.attemptAsync(() => filesUnder(pathOf(runFolder), isSweptFile));
    if (listed.isErr()) return Result.err({ kind: "files-not-swept", path: runFolder.path, detail: messageOf(listed.error) });
    const changed: string[] = [];
    for (const file of listed.value.filter((each) => !each.isLink && isSweptFile(each.parts))) {
      const swept = await Result.attemptAsync(async () => {
        const data = await readFile(file.path);
        const clean = needles.reduce<Buffer>((bytes, secret) => replaced(bytes, secret, put), data);
        if (clean !== data) await writeFile(file.path, clean);
        return clean !== data;
      });
      if (swept.isErr()) return Result.err({ kind: "files-not-swept", path: file.parts.join("/"), detail: messageOf(swept.error) });
      if (swept.value) changed.push(file.parts.join("/"));
    }
    return Result.ok(changed);
  }

  async searchHistory(gitFolder: RunFile, secrets: readonly string[]): Promise<Result<HistoryAnswer, HistoryError>> {
    const folder = pathOf(gitFolder);
    const present = await Result.attemptAsync(() => stat(folder));
    if (present.isErr()) return codeOf(present.error) === "ENOENT" ? Result.ok("no-repository") : Result.err({ kind: "history-not-searched", step: "list commits", detail: messageOf(present.error) });
    // Every commit a ref or a reflog still names. The Python listed refs alone, so a commit that was amended away went unsearched.
    const listed = await this.#git("list commits", folder, ["rev-list", "--all", "--reflog"], Maybe.nothing());
    return listed.andThenAsync(async (list) => {
      const commits = list.stdout.split(/\s+/).filter((commit) => commit !== "");
      if (commits.length === 0) return Result.ok<HistoryAnswer, HistoryError>("clean");
      // The patterns go in on standard input, one to a line, so no secret is on a command line another user could list.
      const patterns = secrets.flatMap((secret) => secret.split("\n")).filter((line) => line !== "");
      const searched = await this.#git("search commits", folder, ["grep", "-q", "-F", "-f", "-", ...commits], Maybe.some(`${patterns.join("\n")}\n`));
      return searched.map((search): HistoryAnswer => (search.code === FOUND ? "holds-secret" : "clean"));
    });
  }

  /**
   * A failure of git is never read as "no secret": the Python took a failed listing for an empty
   * history and any exit of the search but 0 for "not found". Only 0 and 1 are answers here.
   */
  async #git(step: HistoryError["step"], folder: string, args: readonly string[], stdin: Maybe<string>): Promise<Result<{ readonly code: number; readonly stdout: string }, HistoryError>> {
    const ran = await this.#processes.run({ program: "git", args: ["--git-dir", folder, ...args], cwd: Maybe.nothing(), env: Maybe.nothing(), stdin, timeoutMs: GIT_TIME_LIMIT_MS });
    const failed = (detail: string): HistoryError => ({ kind: "history-not-searched", step, detail });
    return ran
      .mapErr((error) => failed(describeProcessError(error)))
      .andThen((exit) => {
        const answered = step === "list commits" ? exit.code === 0 : exit.code === FOUND || exit.code === NOT_FOUND;
        return answered ? Result.ok(exit) : Result.err(failed(`git exited with ${exit.code}: ${exit.stderr.trim()}`));
      });
  }
}
