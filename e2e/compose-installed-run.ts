// Composes the `installed-run` command for run.ts:
//   node e2e/run.ts installed-run {sequential,parallel} [--snapshot <repository>] [--ref <ref>] [--output <new folder>] [--model <model>] [--review-model <model>] [--judge-model <model>] [--run-metrics] [--guarded-run]
// The agent harness is Claude Code. To run faff under another harness, build its adapter and hand it over in `agentHarness`.

import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ComposedCommand } from "./adapters/inbound/cli/command.ts";
import { INSTALLED_RUN_USAGE, InstalledRunCommand } from "./adapters/inbound/cli/installed-run-command.ts";
import { ClaudeCodeHarness } from "./adapters/outbound/claude-code/claude-code-harness.ts";
import { hostEnvironment } from "./adapters/outbound/node/host-environment.ts";
import { NodePluginSnapshots } from "./adapters/outbound/node/node-plugin-snapshots.ts";
import { NodeProcessRunner } from "./adapters/outbound/node/node-process-runner.ts";
import { NodeRunRecorder } from "./adapters/outbound/node/node-run-recorder.ts";
import { NodeRunStore } from "./adapters/outbound/node/node-run-store.ts";
import { NodeSecretSweep } from "./adapters/outbound/node/node-secret-sweep.ts";
import { RandomIdSource } from "./adapters/outbound/node/random-id-source.ts";
import { StderrProgress } from "./adapters/outbound/node/stderr-progress.ts";
import { SystemClock } from "./adapters/outbound/node/system-clock.ts";
import type { AgentHarness } from "./application/ports/outbound/agent-harness.ts";
import type { Clock } from "./application/ports/outbound/clock.ts";
import type { ProcessRunner } from "./application/ports/outbound/process.ts";
import { RunInstalledScenarioUseCase } from "./application/use-cases/run-installed-scenario.ts";
import { WAVE_SCENARIO } from "./domain/scenario/wave-scenario.ts";
import { FAKE_PROGRAMS, buildWaveFixture } from "./compose-fixture.ts";
import { scoreInstalledRun } from "./compose-score.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_MODEL = "claude-opus-5-5";

/** The harness faff runs under, which the analyse command also asks for the names of its tools. */
export const agentHarness = (processes: ProcessRunner, clock: Clock): AgentHarness => new ClaudeCodeHarness(processes, clock);

const installedRunCommand = (): InstalledRunCommand => {
  const processes = new NodeProcessRunner();
  const clock = new SystemClock();
  const progress = new StderrProgress();
  const runScenario = new RunInstalledScenarioUseCase({
    scenario: WAVE_SCENARIO,
    harness: agentHarness(processes, clock),
    fixture: buildWaveFixture(processes, clock),
    scorer: scoreInstalledRun(processes),
    snapshots: new NodePluginSnapshots(processes),
    recorder: new NodeRunRecorder(),
    store: new NodeRunStore(),
    sweep: new NodeSecretSweep(processes),
    processes,
    clock,
    ids: new RandomIdSource(),
  });
  return new InstalledRunCommand(
    runScenario,
    { source: path.dirname(HERE), runsFolder: path.join(HERE, "runs"), model: DEFAULT_MODEL, fakes: FAKE_PROGRAMS },
    { environment: hostEnvironment(), clock, announce: (line) => progress.say(line) },
  );
};

export const INSTALLED_RUN: ComposedCommand = { name: "installed-run", usage: INSTALLED_RUN_USAGE, compose: installedRunCommand };
