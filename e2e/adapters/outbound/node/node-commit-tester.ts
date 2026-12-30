// Tests a commit of the origin repository: checks it out into a temporary folder and runs
// `node --test` there, as the fixture's own package.json does.

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { CommitTester, TestError } from "../../../application/ports/outbound/commit-tester.ts";
import type { Exit, ProcessRunner } from "../../../application/ports/outbound/process.ts";
import type { RunFile } from "../../../application/ports/outbound/run-store.ts";
import type { CheckConclusion } from "../../../domain/forge/check-run.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { pathOf } from "./run-file-path.ts";
import { messageOf } from "../../../kernel/thrown.ts";

const GIT_TIMEOUT_MS = 30_000;
const TESTS_TIMEOUT_MS = 60_000;

/** The tests see only these variables, so nothing of the caller's session reaches them. */
const PASSED_ON = ["PATH", "LANG", "LC_ALL", "TMPDIR"];

const AT_LEAST_ONE_TEST_PASSED = /^# pass [1-9][0-9]*$/m;

const testEnvironment = (): Readonly<Record<string, string>> =>
  Object.fromEntries(PASSED_ON.flatMap((name) => Maybe.fromNullable(process.env[name]).match({ some: (value): readonly (readonly [string, string])[] => [[name, value]], nothing: () => [] })));

/** A run that exits 0 without one passing test has tested nothing, so it does not count as a success. */
const conclusionOf = (exit: Exit): CheckConclusion => (exit.code === 0 && AT_LEAST_ONE_TEST_PASSED.test(exit.stdout) ? "success" : "failure");

export class NodeCommitTester implements CommitTester {
  readonly #processes: ProcessRunner;

  constructor(processes: ProcessRunner) {
    this.#processes = processes;
    Object.freeze(this);
  }

  async test(origin: RunFile, revision: string): Promise<Result<CheckConclusion, TestError>> {
    const workspace = await Result.attemptAsync(() => mkdtemp(path.join(tmpdir(), "faff-e2e-forge-")));
    return workspace
      .mapErr((thrown): TestError => ({ kind: "workspace-failed", detail: messageOf(thrown) }))
      .andThenAsync(async (folder) => {
        const tested = await this.#testIn(folder, pathOf(origin), revision);
        await Result.attemptAsync(() => rm(folder, { recursive: true, force: true }));
        return tested;
      });
  }

  async #testIn(folder: string, origin: string, revision: string): Promise<Result<CheckConclusion, TestError>> {
    const cloned = await this.#git(revision, "clone", ["clone", "--quiet", "--no-checkout", "--", origin, folder], Maybe.nothing());
    // A merge commit that is not published yet is reachable from no branch, so it is fetched by id.
    const fetched = await cloned.andThenAsync(() => this.#git(revision, "fetch", ["fetch", "--quiet", "origin", revision], Maybe.some(folder)));
    const checkedOut = await fetched.andThenAsync(() => this.#git(revision, "checkout", ["checkout", "--quiet", "--detach", revision], Maybe.some(folder)));
    return checkedOut.andThenAsync(async () => {
      const ran = await this.#processes.run({ program: "node", args: ["--test"], cwd: Maybe.some(folder), env: Maybe.some(testEnvironment()), stdin: Maybe.nothing(), timeoutMs: TESTS_TIMEOUT_MS });
      return ran.map(conclusionOf).mapErr((cause): TestError => ({ kind: "process-failed", cause }));
    });
  }

  async #git(revision: string, step: "clone" | "fetch" | "checkout", args: readonly string[], cwd: Maybe<string>): Promise<Result<Exit, TestError>> {
    const ran = await this.#processes.run({ program: "git", args, cwd, env: Maybe.nothing(), stdin: Maybe.nothing(), timeoutMs: GIT_TIMEOUT_MS });
    return ran
      .mapErr((cause): TestError => ({ kind: "process-failed", cause }))
      .andThen((exit) => (exit.code === 0 ? Result.ok(exit) : Result.err({ kind: "checkout-failed", revision, step, stderr: exit.stderr })));
  }
}
