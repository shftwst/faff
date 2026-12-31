// Answers questions about a repository on the local disk by running git.

import type { GitError, GitRepository } from "../../../application/ports/outbound/git-repository.ts";
import type { Exit, ProcessRunner } from "../../../application/ports/outbound/process.ts";
import type { RunFile } from "../../../application/ports/outbound/run-store.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { pathOf } from "./run-file-path.ts";

const TIMEOUT_MS = 20_000;
const YES = 0;
const NO = 1;

export class NodeGitRepository implements GitRepository {
  readonly #processes: ProcessRunner;

  constructor(processes: ProcessRunner) {
    this.#processes = processes;
    Object.freeze(this);
  }

  async resolveRef(repository: RunFile, ref: string): Promise<Result<Maybe<string>, GitError>> {
    return this.#commitNamed(repository, ref);
  }

  async isCommit(repository: RunFile, objectId: string): Promise<Result<boolean, GitError>> {
    return (await this.#commitNamed(repository, objectId)).map((commit) => commit.isSome());
  }

  /** The commit a ref or an object id names. git answers no both for a name it does not know and for an object that is not a commit. */
  async #commitNamed(repository: RunFile, name: string): Promise<Result<Maybe<string>, GitError>> {
    const answer = await this.#ask(repository, ["rev-parse", "--verify", "--quiet", `${name}^{commit}`]);
    return answer.map((exit) => (exit.code === YES ? Maybe.some(exit.stdout.trim()) : Maybe.nothing()));
  }

  async isAncestor(repository: RunFile, ancestor: string, descendant: string): Promise<Result<boolean, GitError>> {
    const answer = await this.#ask(repository, ["merge-base", "--is-ancestor", ancestor, descendant]);
    return answer.map((exit) => exit.code === YES);
  }

  /** Runs a git query whose exit code is its answer: 0 for yes, 1 for no. Any other code is a failure to answer. */
  async #ask(repository: RunFile, query: readonly string[]): Promise<Result<Exit, GitError>> {
    const ran = await this.#processes.run({
      program: "git",
      args: ["--git-dir", pathOf(repository), ...query],
      cwd: Maybe.nothing(),
      env: Maybe.nothing(),
      stdin: Maybe.nothing(),
      timeoutMs: TIMEOUT_MS,
    });
    return ran
      .mapErr((cause): GitError => ({ kind: "git-not-run", cause }))
      .andThen((exit) => {
        const answered = exit.code === YES || exit.code === NO;
        return answered ? Result.ok(exit) : Result.err({ kind: "git-failed", query: query.join(" "), exitCode: exit.code, stderr: exit.stderr });
      });
  }
}
