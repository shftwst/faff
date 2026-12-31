// Git as the daily suite asks it questions, over the process port. A command that could not be run
// is a fault; what a non-zero exit means is each caller's to say.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import type { GitFault } from "../../domain/failure/git-command.ts";
import type { Exit, ProcessRunner } from "../ports/outbound/process.ts";

const GIT_TIMEOUT_MS = 600_000;

export class Git {
  readonly #processes: ProcessRunner;

  constructor(processes: ProcessRunner) {
    this.#processes = processes;
    Object.freeze(this);
  }

  /** Runs `git -C <repo> <args>` and gives back how it ended, whatever its exit code. */
  async run(repo: string, args: readonly string[]): Promise<Result<Exit, GitFault>> {
    const ran = await this.#processes.run({ program: "git", args: ["-C", repo, ...args], cwd: Maybe.nothing(), env: Maybe.nothing(), stdin: Maybe.nothing(), timeoutMs: GIT_TIMEOUT_MS });
    return ran.mapErr((cause): GitFault => ({ kind: "not-run", args, cause }));
  }

  /** What the command printed. Any exit code but 0 is a fault. */
  async output(repo: string, args: readonly string[]): Promise<Result<string, GitFault>> {
    return (await this.run(repo, args)).andThen((exit) => (exit.code === 0 ? Result.ok(exit.stdout) : Result.err<GitFault>({ kind: "refused", args, code: exit.code, stderr: exit.stderr })));
  }

  /** What the command printed, or Nothing when it exited with 1 or with git's own 128: the thing asked about is not there. */
  async outputIfAny(repo: string, args: readonly string[]): Promise<Result<Maybe<string>, GitFault>> {
    return (await this.run(repo, args)).map((exit) => (exit.code === 0 ? Maybe.some(exit.stdout.trim()) : Maybe.nothing()));
  }

  /** Whether the command exited with 0. */
  async succeeds(repo: string, args: readonly string[]): Promise<Result<boolean, GitFault>> {
    return (await this.run(repo, args)).map((exit) => exit.code === 0);
  }

  /** The commit a name stands for, or Nothing when it names none. */
  commit(repo: string, name: string): Promise<Result<Maybe<string>, GitFault>> {
    return this.outputIfAny(repo, ["rev-parse", "--verify", "--quiet", `${name}^{commit}`]);
  }

  /** The git object a path holds at a commit, or Nothing when the path is not there. */
  object(repo: string, commit: string, path: string): Promise<Result<Maybe<string>, GitFault>> {
    return this.outputIfAny(repo, ["rev-parse", "--verify", "--quiet", `${commit}:${path}`]);
  }
}
