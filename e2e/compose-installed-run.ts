// Composes the `installed-run` command for run.ts:
//   node e2e/run.ts installed-run {sequential,parallel} [--snapshot <repository>] [--ref <ref>] [--output <new folder>] [--model <model>] [--review-model <model>] [--judge-model <model>] [--run-metrics] [--guarded-run] [--run-untrusted-code-unsandboxed]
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
import { type Chosen, choiceVariable } from "./adapters/outbound/node/untrusted-code-choice.ts";
import type { RunInstalledScenario } from "./application/ports/inbound/run-installed-scenario.ts";
import type { AgentHarness } from "./application/ports/outbound/agent-harness.ts";
import type { Clock } from "./application/ports/outbound/clock.ts";
import type { ProcessRunner } from "./application/ports/outbound/process.ts";
import { RUN_UNSANDBOXED_FLAG } from "./application/ports/outbound/untrusted-code.ts";
import { RunInstalledScenarioUseCase } from "./application/use-cases/run-installed-scenario.ts";
import { hasFlag, withoutFlag } from "./domain/command-line/flags.ts";
import { WAVE_SCENARIO } from "./domain/scenario/wave-scenario.ts";
import { FAKE_PROGRAMS, buildWaveFixture } from "./compose-fixture.ts";
import { scoreInstalledRun } from "./compose-score.ts";
import { untrustedCodeHere } from "./compose-untrusted-code.ts";
import { Result } from "./kernel/result.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_MODEL = "claude-opus-5-5";

/** The harness faff runs under, which the analyse command also asks for the names of its tools. */
export const agentHarness = (processes: ProcessRunner, clock: Clock): AgentHarness => new ClaudeCodeHarness(processes, clock);

const runScenarioWith = (processes: ProcessRunner, clock: Clock, chosen: Chosen): RunInstalledScenario =>
  new RunInstalledScenarioUseCase({
    scenario: WAVE_SCENARIO,
    harness: agentHarness(processes, clock),
    fixture: buildWaveFixture(processes, clock),
    scorer: scoreInstalledRun(processes, chosen),
    snapshots: new NodePluginSnapshots(processes),
    recorder: new NodeRunRecorder(),
    store: new NodeRunStore(),
    sweep: new NodeSecretSweep(processes),
    processes,
    clock,
    ids: new RandomIdSource(),
    untrustedCode: chosen.placement,
  });

/**
 * A run that decides where untrusted code runs before anything else is done: the fake forge runs
 * each commit's tests and the scorer loads what the agent wrote. The choice goes into the session's
 * environment for the forge, which faff starts, and replaces whatever that variable held before.
 * Deciding here, and not when the command is built, leaves wrong arguments answered with the usage.
 */
const runWhereAllowed = (processes: ProcessRunner, clock: Clock, override: boolean): RunInstalledScenario => ({
  execute: async (request) => {
    const chosen = await untrustedCodeHere(override, processes, request.hostEnvironment);
    return chosen.match({
      ok: (allowed) => runScenarioWith(processes, clock, allowed).execute({ ...request, hostEnvironment: new Map([...request.hostEnvironment, choiceVariable(allowed.isolation)]) }),
      err: async (reason) => Result.err({ kind: "untrusted-code-refused", reason }),
    });
  },
});

const installedRunCommand = (override: boolean): InstalledRunCommand => {
  const processes = new NodeProcessRunner();
  const clock = new SystemClock();
  const progress = new StderrProgress();
  return new InstalledRunCommand(
    runWhereAllowed(processes, clock, override),
    { source: path.dirname(HERE), runsFolder: path.join(HERE, "runs"), model: DEFAULT_MODEL, fakes: FAKE_PROGRAMS },
    { environment: hostEnvironment(), clock, announce: (line) => progress.say(line) },
  );
};

export const INSTALLED_RUN: ComposedCommand = {
  name: "installed-run",
  usage: INSTALLED_RUN_USAGE,
  // The operator's word is the flag alone. The workflow suite passes its own flag on when it starts this command.
  compose: () => ({ run: (args) => installedRunCommand(hasFlag(args, RUN_UNSANDBOXED_FLAG)).run(withoutFlag(args, RUN_UNSANDBOXED_FLAG)) }),
};
