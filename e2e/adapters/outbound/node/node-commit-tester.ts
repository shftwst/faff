// Tests a commit of the origin repository: checks it out into a temporary folder and runs
// `node --test` there, as the fixture's own package.json does. git is run as a program the harness
// trusts; the tests are the commit's own code, so they are run through the untrusted-code port.

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { CommitTester, TestError } from "../../../application/ports/outbound/commit-tester.ts";
import type { Exit, ProcessRunner } from "../../../application/ports/outbound/process.ts";
import type { UntrustedCode } from "../../../application/ports/outbound/untrusted-code.ts";
import type { RunFile } from "../../../application/ports/outbound/run-store.ts";
import type { CheckConclusion } from "../../../domain/forge/check-run.ts";
import { readTestRun } from "../../../domain/workflow-suite/test-run.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { pathOf } from "./run-file-path.ts";
import { messageOf } from "../../../kernel/thrown.ts";

const GIT_TIMEOUT_MS = 30_000;
const TESTS_TIMEOUT_MS = 60_000;

/**
 * The reporter is named, because the summary below is read from it: left to itself node picks a
 * reporter by its version and by whether its output is a terminal (TAP on Node 22 when piped, the
 * spec reporter on Node 24).
 */
export const TEST_ARGUMENTS = ["--test", "--test-reporter=tap"] as const;

/**
 * A success is a run that exited 0 and whose summary counts at least one passing test and none
 * failed or cancelled: a run that tested nothing has shown nothing. A run with no readable summary
 * is no answer, and is not passed off as a failure of the commit.
 */
export const conclusionOf = (revision: string, exit: Exit): Result<CheckConclusion, TestError> => {
  const reading = readTestRun("node-tap", { exitCode: exit.code, stdout: exit.stdout, stderr: exit.stderr }, []);
  if (reading.kind === "no-summary") return Result.err({ kind: "no-test-summary", revision, exitCode: exit.code, reason: reading.reason });
  const { passed, failed, cancelled } = reading.counts;
  return Result.ok(exit.code === 0 && passed > 0 && failed === 0 && cancelled === 0 ? "success" : "failure");
};

export class NodeCommitTester implements CommitTester {
  readonly #processes: ProcessRunner;
  readonly #untrusted: UntrustedCode;

  constructor(processes: ProcessRunner, untrusted: UntrustedCode) {
    this.#processes = processes;
    this.#untrusted = untrusted;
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
      const ran = await this.#untrusted.runNode({ args: TEST_ARGUMENTS, checkout: folder, stdin: Maybe.nothing(), timeoutMs: TESTS_TIMEOUT_MS, confinement: "may-start-processes" });
      return ran.mapErr((cause): TestError => ({ kind: "untrusted-run-failed", cause })).andThen((exit) => conclusionOf(revision, exit));
    });
  }

  async #git(revision: string, step: "clone" | "fetch" | "checkout", args: readonly string[], cwd: Maybe<string>): Promise<Result<Exit, TestError>> {
    const ran = await this.#processes.run({ program: "git", args, cwd, env: Maybe.nothing(), stdin: Maybe.nothing(), timeoutMs: GIT_TIMEOUT_MS });
    return ran
      .mapErr((cause): TestError => ({ kind: "process-failed", cause }))
      .andThen((exit) => (exit.code === 0 ? Result.ok(exit) : Result.err({ kind: "checkout-failed", revision, step, stderr: exit.stderr })));
  }
}
