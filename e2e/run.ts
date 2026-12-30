// The composition root of the harness's own commands: builds the adapters, hands them to the use
// cases, and dispatches the command.
//   node e2e/run.ts score {sequential,parallel} <run folder>
//   node e2e/run.ts fixture {sequential,parallel} <run folder> --faff <faff program> --review-host <url> --review-model <model> --judge-model <model>
//   node e2e/run.ts workflow-suite [--profile {quick,live,release}] [--output <new folder>] ... (--help lists the options)
//   node e2e/run.ts installed-run {sequential,parallel} ... and node e2e/run.ts analyse <run folder> ... (composed in installed-run.ts)
//   node e2e/run.ts decision-models {prepare,run,compare,verify-history} ... (--help lists the options; composed in decision-models.ts)
// The two fakes are programs of their own, fake-tracker.ts and fake-gh.ts, because faff starts them.

import path from "node:path";
import { fileURLToPath } from "node:url";
import { ANALYSE_USAGE } from "./adapters/inbound/cli/analyse-command.ts";
import { FIXTURE_USAGE, FixtureCommand } from "./adapters/inbound/cli/fixture-command.ts";
import { INSTALLED_RUN_USAGE } from "./adapters/inbound/cli/installed-run-command.ts";
import { type CommandOutput, EXIT_CODES, SCORE_USAGE, ScoreCommand } from "./adapters/inbound/cli/score-command.ts";
import { WORKFLOW_SUITE_USAGE } from "./adapters/inbound/cli/workflow-suite-arguments.ts";
import { WorkflowSuiteCommand } from "./adapters/inbound/cli/workflow-suite-command.ts";
import { CommandInstalledRunStarter, PYTHON_WAVE_DRIVER } from "./adapters/outbound/node/command-installed-run-starter.ts";
import { FORGE_STATE_FILE } from "./adapters/outbound/node/forge-state-file.ts";
import { hostEnvironment } from "./adapters/outbound/node/host-environment.ts";
import { NodeBehaviourProbe } from "./adapters/outbound/node/node-behaviour-probe.ts";
import { NodeFixtureFolder } from "./adapters/outbound/node/node-fixture-folder.ts";
import { NodeGitRepository } from "./adapters/outbound/node/node-git-repository.ts";
import { NodeInterruption } from "./adapters/outbound/node/node-interruption.ts";
import { NodeProcessGroupRunner } from "./adapters/outbound/node/node-process-group-runner.ts";
import { NodeProcessRunner } from "./adapters/outbound/node/node-process-runner.ts";
import { NodeRepositorySeeder } from "./adapters/outbound/node/node-repository-seeder.ts";
import { NodeRevisionSnapshots } from "./adapters/outbound/node/node-revision-snapshots.ts";
import { NodeRunStore } from "./adapters/outbound/node/node-run-store.ts";
import { NodeStateStore } from "./adapters/outbound/node/node-state-store.ts";
import { NodeSuiteWorkspace } from "./adapters/outbound/node/node-suite-workspace.ts";
import { NodeTextDigest } from "./adapters/outbound/node/node-text-digest.ts";
import { StderrProgress } from "./adapters/outbound/node/stderr-progress.ts";
import { SystemClock } from "./adapters/outbound/node/system-clock.ts";
import { TRACKER_STATE_FILE } from "./adapters/outbound/node/tracker-state-file.ts";
import { BuildWaveFixture } from "./application/use-cases/build-wave-fixture.ts";
import { RunWorkflowSuite } from "./application/use-cases/run-workflow-suite.ts";
import { ScoreInstalledRun } from "./application/use-cases/score-installed-run.ts";
import { WAVE_SCENARIO } from "./domain/scenario/wave-scenario.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const processes = new NodeProcessRunner();

const scoreCommand = new ScoreCommand(
  new ScoreInstalledRun({
    scenario: WAVE_SCENARIO,
    store: new NodeRunStore(),
    git: new NodeGitRepository(processes),
    probe: new NodeBehaviourProbe(processes),
  }),
);

const fixtureCommand = new FixtureCommand(
  new BuildWaveFixture({
    scenario: WAVE_SCENARIO,
    folder: new NodeFixtureFolder(),
    seeder: new NodeRepositorySeeder(processes),
    trackerStore: new NodeStateStore(TRACKER_STATE_FILE),
    forgeStore: new NodeStateStore(FORGE_STATE_FILE),
    clock: new SystemClock(),
  }),
  { node: process.execPath, tracker: path.join(HERE, "fake-tracker.ts"), forge: path.join(HERE, "fake-gh.ts") },
);

// Built only when asked for: from then on SIGTERM and SIGINT stop the run's commands and let it write its report.
// To start installed runs with the rebuilt driver, replace PYTHON_WAVE_DRIVER with a command that runs `node e2e/run.ts installed-run`.
const workflowSuiteCommand = (): WorkflowSuiteCommand => {
  const interruption = NodeInterruption.listening();
  const stoppable = new NodeProcessGroupRunner(interruption.signal);
  const suite = new RunWorkflowSuite({
    store: new NodeRunStore(),
    processes: stoppable,
    snapshots: new NodeRevisionSnapshots(stoppable),
    workspace: new NodeSuiteWorkspace(),
    installedRuns: new CommandInstalledRunStarter(stoppable, PYTHON_WAVE_DRIVER),
    digest: new NodeTextDigest(),
    clock: new SystemClock(),
    interruption,
    progress: new StderrProgress(),
  });
  const repository = path.dirname(HERE);
  return new WorkflowSuiteCommand(suite, { source: repository, catalogue: path.join(repository, "test/workflow-suite/scenarios.json"), environment: hostEnvironment() });
};

const dispatch = async (args: readonly string[]): Promise<CommandOutput> => {
  const [command = "", ...rest] = args;
  if (command === "score") return scoreCommand.run(rest);
  if (command === "fixture") return fixtureCommand.run(rest);
  if (command === "installed-run") return (await import("./installed-run.ts")).installedRunCommand.run(rest);
  if (command === "analyse") return (await import("./installed-run.ts")).analyseCommand.run(rest);
  if (command === "decision-models") return (await import("./decision-models.ts")).decisionModelsCommand.run(rest);
  if (command === "workflow-suite") return workflowSuiteCommand().run(rest);
  return { exitCode: EXIT_CODES.usage, stdout: "", stderr: SCORE_USAGE + FIXTURE_USAGE + INSTALLED_RUN_USAGE + ANALYSE_USAGE + WORKFLOW_SUITE_USAGE };
};

const output = await dispatch(process.argv.slice(2));
process.stdout.write(output.stdout);
process.stderr.write(output.stderr);
process.exitCode = output.exitCode;
