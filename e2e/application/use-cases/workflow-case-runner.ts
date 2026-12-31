// Runs one planned case of the workflow suite through the ports and keeps its log and result in the
// case's folder. Whatever goes wrong while a case runs becomes that case's result.

import { unreachable } from "../../kernel/defect.ts";
import { Maybe } from "../../kernel/maybe.ts";
import type { Result } from "../../kernel/result.ts";
import { type CaseOutcome, incomplete, outcomeOfTestRun } from "../../domain/workflow-suite/case-outcome.ts";
import { judgeInstalledRun } from "../../domain/workflow-suite/installed-run.ts";
import { type CaseStep, type NeededFile, type PlannedCase, caseEnvironment } from "../../domain/workflow-suite/plan.ts";
import { outcomeDocument } from "../../domain/workflow-suite/report-document.ts";
import { type CaseResult, caseResult } from "../../domain/workflow-suite/suite-report.ts";
import { commandLog, readTestRun } from "../../domain/workflow-suite/test-run.ts";
import type { Clock } from "../ports/outbound/clock.ts";
import { type InstalledRunStarter, describeInstalledRunError } from "../ports/outbound/installed-run-starter.ts";
import { type ProcessRunner, describeProcessError } from "../ports/outbound/process.ts";
import type { RunFile, RunStore } from "../ports/outbound/run-store.ts";
import { type SuiteWorkspace, type WorkspaceError, describeWorkspaceError } from "../ports/outbound/suite-workspace.ts";

export interface WorkflowCaseRunnerPorts {
  readonly store: RunStore;
  readonly processes: ProcessRunner;
  readonly workspace: SuiteWorkspace;
  readonly installedRuns: InstalledRunStarter;
  readonly clock: Clock;
}

/** What every case of a run is given from the machine the suite runs on. */
export interface CaseHost {
  readonly environment: ReadonlyMap<string, string>;
  /** The operator's word to run code unsandboxed, which only an installed run's driver is given. */
  readonly runUntrustedCodeUnsandboxed: boolean;
}

interface StepSettings {
  readonly environment: Readonly<Record<string, string>>;
  readonly timeoutMs: number;
  readonly runUntrustedCodeUnsandboxed: boolean;
}

/** What a step showed, and what its command printed when a command was started. */
interface StepEnd {
  readonly outcome: CaseOutcome;
  readonly log: Maybe<string>;
}

const MISSING_MEANS: Readonly<Record<NeededFile["missingMeans"], string>> = {
  "revision-lacks-support": "the revision under test does not support this scenario; it has no",
  "scenario-tests-missing": "the harness commit does not hold this scenario's test files; it has no",
};

const parentAndName = (path: string): { readonly parent: string; readonly name: string } => {
  const at = path.lastIndexOf("/");
  return { parent: path.slice(0, Math.max(at, 0)), name: path.slice(at + 1) };
};

const hundredths = (value: number): number => Math.round(value * 100) / 100;

/** A result that could not be kept is not a pass: the evidence for it is gone. A failure stays a failure. */
const withEvidenceKept = (outcome: CaseOutcome, written: readonly Result<RunFile, WorkspaceError>[]): CaseOutcome => {
  const lost = written.flatMap((result) => (result.isErr() ? [describeWorkspaceError(result.error)] : []));
  if (lost.length === 0) return outcome;
  const detail = `${outcome.detail}; ${lost.join("; ")}`;
  return outcome.status === "fail" ? { ...outcome, detail } : { ...incomplete(detail), tests: outcome.tests };
};

export class WorkflowCaseRunner {
  readonly #store: RunStore;
  readonly #processes: ProcessRunner;
  readonly #workspace: SuiteWorkspace;
  readonly #installedRuns: InstalledRunStarter;
  readonly #clock: Clock;

  constructor(ports: WorkflowCaseRunnerPorts) {
    this.#store = ports.store;
    this.#processes = ports.processes;
    this.#workspace = ports.workspace;
    this.#installedRuns = ports.installedRuns;
    this.#clock = ports.clock;
    Object.freeze(this);
  }

  async run(runFolder: string, planned: PlannedCase, host: CaseHost): Promise<CaseResult> {
    const started = this.#clock.now();
    const end = await this.#attempt(runFolder, planned, host);
    const seconds = hundredths((this.#clock.now() - started) / 1000);
    const file = (name: string): RunFile => ({ runFolder, path: `${planned.folder}/${name}` });
    const logKept = await end.log.match({
      some: async (log) => [await this.#workspace.writeText(file("command.log"), log)],
      nothing: async () => [],
    });
    const outcome = withEvidenceKept(end.outcome, logKept);
    const resultKept = await this.#workspace.writeJson(file("result.json"), outcomeDocument(outcome, seconds));
    return caseResult(planned, withEvidenceKept(outcome, [resultKept]), seconds);
  }

  async #attempt(runFolder: string, planned: PlannedCase, host: CaseHost): Promise<StepEnd> {
    const missing = await this.#firstMissing(runFolder, planned.needs);
    if (missing.isSome()) return { outcome: incomplete(missing.value), log: Maybe.nothing() };
    const scratch = await this.#workspace.makeScratchFolder();
    if (scratch.isErr()) return { outcome: incomplete(`no scratch folder for the command: ${describeWorkspaceError(scratch.error)}`), log: Maybe.nothing() };
    const end = await this.#step(runFolder, planned.step, { environment: caseEnvironment(host.environment, scratch.value), timeoutMs: planned.timeoutMs, runUntrustedCodeUnsandboxed: host.runUntrustedCodeUnsandboxed });
    await this.#workspace.removeScratchFolder(scratch.value);
    return end;
  }

  /** The reason the case cannot run, from the first kind of needed file that is absent. */
  async #firstMissing(runFolder: string, needs: readonly NeededFile[]): Promise<Maybe<string>> {
    const present = await Promise.all(needs.map((need) => this.#isFile({ runFolder, path: `${need.folder}/${need.path}` })));
    const absent = needs.filter((_, index) => present[index] !== true);
    return Maybe.first(absent).map((first) => {
      const paths = absent.filter((need) => need.missingMeans === first.missingMeans).map((need) => need.path);
      return `${MISSING_MEANS[first.missingMeans]} ${paths.join(", ")}`;
    });
  }

  async #isFile(file: RunFile): Promise<boolean> {
    const { parent, name } = parentAndName(file.path);
    const listed = await this.#store.list({ runFolder: file.runFolder, path: parent });
    return listed.map((entries) => entries.some((entry) => entry.name === name && !entry.isFolder)).unwrapOr(() => false);
  }

  async #step(runFolder: string, step: CaseStep, { environment, timeoutMs, runUntrustedCodeUnsandboxed }: StepSettings): Promise<StepEnd> {
    const inRun = (folder: string): string => `${runFolder}/${folder}`;
    switch (step.kind) {
      case "test-run": {
        const ran = await this.#processes.run({
          program: step.program,
          args: step.args,
          cwd: Maybe.some(inRun(step.workingFolder)),
          env: Maybe.some(environment),
          stdin: Maybe.nothing(),
          timeoutMs,
        });
        return ran.match({
          ok: (exit): StepEnd => ({
            outcome: outcomeOfTestRun(readTestRun(step.reader, { exitCode: exit.code, stdout: exit.stdout, stderr: exit.stderr }, step.testFiles)),
            log: Maybe.some(commandLog(exit.stdout, exit.stderr)),
          }),
          err: (error): StepEnd => ({
            outcome: incomplete(`the test command did not finish (${describeProcessError(error)}); see command.log`),
            log: Maybe.some(error.kind === "timed-out" ? commandLog(error.stdout, error.stderr) : ""),
          }),
        });
      }
      case "installed-run": {
        const finished = await this.#installedRuns.start({
          mode: step.mode,
          model: step.model,
          snapshotFolder: inRun(step.snapshotFolder),
          harnessFolder: inRun(step.harnessFolder),
          artefactsFolder: inRun(step.artefactsFolder),
          environment,
          timeoutMs,
          runUntrustedCodeUnsandboxed,
        });
        return finished.match({
          ok: (run): StepEnd => ({ outcome: judgeInstalledRun(run.receipts), log: Maybe.some(run.log) }),
          err: (error): StepEnd => ({
            outcome: incomplete(describeInstalledRunError(error)),
            log: error.kind === "program-unavailable" ? Maybe.nothing() : Maybe.some(error.log),
          }),
        });
      }
      default:
        return unreachable(step, "WorkflowCaseRunner.#step");
    }
  }
}
