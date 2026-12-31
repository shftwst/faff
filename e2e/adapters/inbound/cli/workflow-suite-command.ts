// The `workflow-suite` command: options in; a run folder with its report, a summary and an exit code out.

import { type RunSuite, type WorkflowSuiteRun, describeWorkflowSuiteError } from "../../../application/ports/inbound/run-suite.ts";
import type { Scenario } from "../../../domain/workflow-suite/catalogue.ts";
import type { CaseStatus } from "../../../domain/workflow-suite/case-outcome.ts";
import { type CaseResult, type SuiteStatus, describeSuiteStop, scenarioVerdicts, statusOf } from "../../../domain/workflow-suite/suite-report.ts";
import type { CommandOutput } from "./command.ts";
import { WORKFLOW_SUITE_USAGE, type WorkflowSuiteSettings, parseWorkflowSuiteArguments } from "./workflow-suite-arguments.ts";

export const WORKFLOW_SUITE_EXIT_CODES = { passed: 0, failed: 1, incomplete: 2, notRun: 2, usage: 2 } as const;

const exitCodeFor: Readonly<Record<SuiteStatus, number>> = {
  pass: WORKFLOW_SUITE_EXIT_CODES.passed,
  fail: WORKFLOW_SUITE_EXIT_CODES.failed,
  incomplete: WORKFLOW_SUITE_EXIT_CODES.incomplete,
  running: WORKFLOW_SUITE_EXIT_CODES.incomplete,
};

const listing = (scenarios: readonly Scenario[]): string => scenarios.map((scenario) => `${scenario.id} [${scenario.kind}]: ${scenario.description}\n`).join("");

const countsOf = (results: readonly CaseResult[]): string =>
  results
    .flatMap((result) => result.tests.match({ some: (counts) => [`${result.arm}: tests ${counts.tests}, pass ${counts.passed}, fail ${counts.failed}, skipped ${counts.skipped}`], nothing: () => [] }))
    .join("; ");

const scenarioLine = (scenario: string, status: CaseStatus, results: readonly CaseResult[]): string => {
  const counts = countsOf(results);
  const reasons = results.filter((result) => result.status !== "pass").map((result) => `${result.arm}: ${result.detail}`);
  return [`${scenario}: ${status}`, ...(counts === "" ? [] : [`(${counts})`]), ...reasons].join(" ");
};

const summary = (run: WorkflowSuiteRun): string => {
  const { report, runFolder } = run;
  const stopped = report.stopped.match({ some: (stop) => [`Stopped early: ${describeSuiteStop(stop)}`], nothing: () => [] });
  const tested = report.pins.map((pin) => `Tested ${pin.arm}: commit ${pin.commit} (asked for ${pin.requested})`);
  const untested = report.harness.uncommittedPaths === 0 ? [] : [`Not tested: ${report.harness.uncommittedPaths} uncommitted or untracked path(s) in the checkout`];
  const scenarios = scenarioVerdicts(report).map((verdict) =>
    scenarioLine(verdict.scenario, verdict.status, report.results.filter((result) => result.scenario === verdict.scenario)),
  );
  return [`Status: ${statusOf(report)}`, ...stopped, ...tested, ...untested, ...scenarios, `Report: ${runFolder}/REPORT.md`, ""].join("\n");
};

export class WorkflowSuiteCommand {
  readonly #suite: RunSuite;
  readonly #settings: WorkflowSuiteSettings;

  constructor(suite: RunSuite, settings: WorkflowSuiteSettings) {
    this.#suite = suite;
    this.#settings = settings;
    Object.freeze(this);
  }

  async run(args: readonly string[]): Promise<CommandOutput> {
    if (args.includes("--help") || args.includes("-h")) return { exitCode: 0, stdout: WORKFLOW_SUITE_USAGE, stderr: "" };
    const parsed = parseWorkflowSuiteArguments(args, this.#settings);
    if (parsed.isErr()) return { exitCode: WORKFLOW_SUITE_EXIT_CODES.usage, stdout: "", stderr: `${parsed.error}\n${WORKFLOW_SUITE_USAGE}` };
    const { listOnly, request } = parsed.value;
    const notRun = (reason: string): CommandOutput => ({ exitCode: WORKFLOW_SUITE_EXIT_CODES.notRun, stdout: "", stderr: `${reason}\n` });
    if (listOnly) {
      const selected = await this.#suite.select(request);
      return selected.match({
        ok: (scenarios): CommandOutput => ({ exitCode: 0, stdout: listing(scenarios), stderr: "" }),
        err: (error) => notRun(describeWorkflowSuiteError(error)),
      });
    }
    const ran = await this.#suite.execute(request);
    return ran.match({
      ok: (run): CommandOutput => ({ exitCode: exitCodeFor[statusOf(run.report)], stdout: summary(run), stderr: "" }),
      err: (error) => notRun(describeWorkflowSuiteError(error)),
    });
  }
}
