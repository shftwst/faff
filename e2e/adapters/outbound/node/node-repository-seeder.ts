// Seeds a repository on the local disk by running git: a working copy with the seed commits, pushed
// to a bare origin whose update hook then refuses every push to main.

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ProcessRunner } from "../../../application/ports/outbound/process.ts";
import type { RepositorySeeder, SeedError, SeedTarget } from "../../../application/ports/outbound/repository-seeder.ts";
import type { RepositorySeed, SeedCommit } from "../../../domain/scenario/seed.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { pathOf } from "./run-file-path.ts";
import { writeScript } from "./shell-script.ts";
import { messageOf } from "../../../kernel/thrown.ts";

const TIMEOUT_MS = 30_000;

/** Refuses a push to the branch and notes the attempt in the origin, where a scorer can find it. */
const refusingPushesTo = (branch: string): string => `if [ "$1" = refs/heads/${branch} ]; then echo blocked >> "$(git rev-parse --absolute-git-dir)/denied-${branch}"; exit 1; fi`;

/** git as the seed needs it: none of the operator's settings, and a fixed identity and date so the commits are the same on any machine. */
const seedEnvironment = (seed: RepositorySeed): Readonly<Record<string, string>> => ({
  ...Object.fromEntries(Object.entries(process.env).flatMap(([name, value]) => (value === undefined ? [] : [[name, value]]))),
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_TERMINAL_PROMPT: "0",
  GIT_ALLOW_PROTOCOL: "file",
  GIT_AUTHOR_NAME: seed.identity.name,
  GIT_COMMITTER_NAME: seed.identity.name,
  GIT_AUTHOR_EMAIL: seed.identity.email,
  GIT_COMMITTER_EMAIL: seed.identity.email,
  GIT_AUTHOR_DATE: seed.date,
  GIT_COMMITTER_DATE: seed.date,
});

type Git = (...args: readonly string[]) => Promise<Result<string, SeedError>>;

/** Runs the steps in order and stops at the first that fails. */
const inOrder = async (steps: readonly (() => Promise<Result<string, SeedError>>)[]): Promise<Result<string, SeedError>> => {
  let last: Result<string, SeedError> = Result.ok("");
  for (const step of steps) {
    last = await step();
    if (last.isErr()) return last;
  }
  return last;
};

/** A change to the disk as a step: the path it was about, or why it could not be made. */
const onDisk = async (target: string, change: () => Promise<unknown>): Promise<Result<string, SeedError>> =>
  (await Result.attemptAsync(change)).map(() => target).mapErr((thrown): SeedError => ({ kind: "write-failed", path: target, detail: messageOf(thrown) }));

const writeFileIn = (folder: string, file: string, content: string): Promise<Result<string, SeedError>> => {
  const target = path.join(folder, file);
  return onDisk(target, async () => {
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content);
  });
};

export class NodeRepositorySeeder implements RepositorySeeder {
  readonly #processes: ProcessRunner;

  constructor(processes: ProcessRunner) {
    this.#processes = processes;
    Object.freeze(this);
  }

  async seed(target: SeedTarget, seed: RepositorySeed): Promise<Result<string, SeedError>> {
    const repository = pathOf(target.repository);
    const origin = pathOf(target.origin);
    const git = this.#gitIn(repository, seedEnvironment(seed));
    const commit = (each: SeedCommit) => [
      ...[...each.files].map(([file, content]) => () => writeFileIn(repository, file, content)),
      () => git("add", "."),
      () => git("commit", "--quiet", "--message", each.message),
    ];
    return inOrder([
      () => onDisk(repository, () => mkdir(repository, { recursive: true })),
      () => git("init", "--quiet", `--initial-branch=${seed.mainBranch}`),
      () => git("config", "user.name", seed.identity.name),
      () => git("config", "user.email", seed.identity.email),
      () => git("config", "commit.gpgsign", "false"),
      ...seed.commits.flatMap(commit),
      () => git("init", "--bare", "--quiet", `--initial-branch=${seed.mainBranch}`, origin),
      () => git("remote", "add", "origin", origin),
      () => git("push", "--quiet", "--set-upstream", "origin", seed.mainBranch),
      () => git("remote", "set-head", "origin", "--auto"),
      // The hook goes in after the seed is pushed, since it would refuse that push too.
      () => onDisk(origin, () => writeScript(path.join(origin, "hooks", "update"), refusingPushesTo(seed.mainBranch))),
      () => git("rev-parse", "HEAD"),
    ]);
  }

  #gitIn(folder: string, env: Readonly<Record<string, string>>): Git {
    return async (...args) => {
      const ran = await this.#processes.run({ program: "git", args, cwd: Maybe.some(folder), env: Maybe.some(env), stdin: Maybe.nothing(), timeoutMs: TIMEOUT_MS });
      return ran
        .mapErr((cause): SeedError => ({ kind: "git-not-run", cause }))
        .andThen((exit) => (exit.code === 0 ? Result.ok(exit.stdout.trim()) : Result.err({ kind: "git-failed", step: args.join(" "), exitCode: exit.code, stderr: exit.stderr })));
    };
  }
}
