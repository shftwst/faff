// Starts an installed run as a command and reads back the receipts it leaves. Which command is a
// setting, so the driver can be replaced without touching the suite.

import { readFile } from "node:fs/promises";
import path from "node:path";
import type { FinishedInstalledRun, InstalledRunError, InstalledRunRequest, InstalledRunStarter } from "../../../application/ports/outbound/installed-run-starter.ts";
import type { ProcessRunner } from "../../../application/ports/outbound/process.ts";
import { RUN_UNSANDBOXED_FLAG } from "../../../application/ports/outbound/untrusted-code.ts";
import { commandLog } from "../../../domain/workflow-suite/test-run.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { programOnPath } from "./program-on-path.ts";
import { codeOf } from "./system-error.ts";
import { messageOf } from "../../../kernel/thrown.ts";

/**
 * The driver's command line. In `args` and `workingFolder`, {mode}, {model}, {snapshot}, {harness}
 * and {artefacts} stand for the request's values. The driver must leave invocation.json,
 * workflow.json and score.json in the artefacts folder, and may leave session.json and responses.jsonl.
 */
export interface InstalledRunCommand {
  readonly program: string;
  readonly args: readonly string[];
  readonly workingFolder: string;
  /** Programs that must be on the PATH for the run to be worth starting. */
  readonly needs: readonly string[];
  /** The argument that gives this driver the operator's word to run code unsandboxed. Nothing for a driver that has no such argument. */
  readonly overrideFlag: Maybe<string>;
}

/**
 * The driver in the harness snapshot: `node e2e/run.ts installed-run`. It refuses an output folder
 * that is already there, so nothing may make the artefacts folder before it. `jq` is what its fake
 * forge answers `gh --jq` with. It takes the operator's word to run code unsandboxed as a flag and from nowhere else.
 */
export const INSTALLED_RUN_DRIVER: InstalledRunCommand = {
  program: "node",
  args: ["{harness}/e2e/run.ts", "installed-run", "{mode}", "--snapshot", "{snapshot}", "--ref", "HEAD", "--model", "{model}", "--output", "{artefacts}"],
  workingFolder: "{harness}",
  needs: ["claude", "jq"],
  overrideFlag: Maybe.some(RUN_UNSANDBOXED_FLAG),
};

/** The Python driver in the harness snapshot, which the Python suite used. Kept while a harness commit may still hold only this one. */
export const PYTHON_WAVE_DRIVER: InstalledRunCommand = {
  program: "python3",
  args: ["{harness}/test/beep-boop-e2e/waves.py", "{mode}", "--snapshot", "{snapshot}", "--ref", "HEAD", "--model", "{model}", "--output", "{artefacts}"],
  workingFolder: "{harness}",
  needs: ["claude"],
  overrideFlag: Maybe.nothing(),
};

const DRIVERS: Readonly<Record<string, InstalledRunCommand>> = { typescript: INSTALLED_RUN_DRIVER, python: PYTHON_WAVE_DRIVER };

/** The driver an operator asked for by name, and the default when none was named. */
export const driverNamed = (name: Maybe<string>): Result<InstalledRunCommand, string> =>
  name.match({
    nothing: () => Result.ok(INSTALLED_RUN_DRIVER),
    some: (asked) => Maybe.fromNullable(DRIVERS[asked]).toResult(() => `no installed-run driver is called "${asked}"; choose one of ${Object.keys(DRIVERS).join(", ")}`),
  });

const filled = (template: string, request: InstalledRunRequest): string =>
  template
    .replaceAll("{mode}", request.mode)
    .replaceAll("{model}", request.model)
    .replaceAll("{snapshot}", request.snapshotFolder)
    .replaceAll("{harness}", request.harnessFolder)
    .replaceAll("{artefacts}", request.artefactsFolder);

export class CommandInstalledRunStarter implements InstalledRunStarter {
  readonly #processes: ProcessRunner;
  readonly #command: InstalledRunCommand;

  constructor(processes: ProcessRunner, command: InstalledRunCommand) {
    this.#processes = processes;
    this.#command = command;
    Object.freeze(this);
  }

  async start(request: InstalledRunRequest): Promise<Result<FinishedInstalledRun, InstalledRunError>> {
    const searchPath = request.environment["PATH"] ?? "";
    for (const program of this.#command.needs) {
      if ((await programOnPath(program, searchPath)).isNothing()) return Result.err({ kind: "program-unavailable", program });
    }
    const ran = await this.#processes.run({
      program: this.#command.program,
      args: [...this.#command.args.map((arg) => filled(arg, request)), ...(request.runUntrustedCodeUnsandboxed ? Maybe.values([this.#command.overrideFlag]) : [])],
      cwd: Maybe.some(filled(this.#command.workingFolder, request)),
      env: Maybe.some(request.environment),
      stdin: Maybe.nothing(),
      timeoutMs: request.timeoutMs,
    });
    if (ran.isErr()) {
      const cause = ran.error;
      return Result.err({ kind: "driver-not-finished", cause, log: cause.kind === "timed-out" ? commandLog(cause.stdout, cause.stderr) : "" });
    }
    const exit = ran.value;
    const log = commandLog(exit.stdout, exit.stderr);
    const receipt = (name: string): Promise<Result<Maybe<string>, InstalledRunError>> => this.#receipt(request.artefactsFolder, name, log);
    const receipts = Result.struct({
      invocation: await receipt("invocation.json"),
      workflow: await receipt("workflow.json"),
      score: await receipt("score.json"),
      session: await receipt("session.json"),
      responses: await receipt("responses.jsonl"),
    });
    return receipts.map((read) => ({ receipts: { exitCode: exit.code, ...read }, log }));
  }

  /** A receipt that was never written is Nothing; one that is there and cannot be read is an error. */
  async #receipt(folder: string, name: string, log: string): Promise<Result<Maybe<string>, InstalledRunError>> {
    const read = await Result.attemptAsync(() => readFile(path.join(folder, name), "utf8"));
    return read.match({
      ok: (text) => Result.ok(Maybe.some(text)),
      err: (thrown) => (codeOf(thrown) === "ENOENT" ? Result.ok(Maybe.nothing()) : Result.err({ kind: "receipts-unreadable", path: name, detail: messageOf(thrown), log })),
    });
  }
}
