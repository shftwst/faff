// Composes the two commands of the installed-run harness for run.ts:
//   node e2e/run.ts installed-run {sequential,parallel} [--snapshot <repository>] [--ref <ref>] [--output <new folder>] [--model <model>] [--review-model <model>] [--judge-model <model>] [--run-metrics] [--guarded-run]
//   node e2e/run.ts analyse <run folder> [<run folder> ...]
// The agent harness is Claude Code. To run faff under another harness, build its adapter and hand it over here.

import path from "node:path";
import { fileURLToPath } from "node:url";
import { AnalyseCommand } from "./adapters/inbound/cli/analyse-command.ts";
import { InstalledRunCommand } from "./adapters/inbound/cli/installed-run-command.ts";
import { ClaudeCodeHarness } from "./adapters/outbound/claude-code/claude-code-harness.ts";
import { FORGE_STATE_FILE } from "./adapters/outbound/node/forge-state-file.ts";
import { NodeBehaviourProbe } from "./adapters/outbound/node/node-behaviour-probe.ts";
import { NodeFixtureFolder } from "./adapters/outbound/node/node-fixture-folder.ts";
import { NodeGitRepository } from "./adapters/outbound/node/node-git-repository.ts";
import { NodePluginSnapshots } from "./adapters/outbound/node/node-plugin-snapshots.ts";
import { NodeProcessRunner } from "./adapters/outbound/node/node-process-runner.ts";
import { NodeRepositorySeeder } from "./adapters/outbound/node/node-repository-seeder.ts";
import { NodeRunRecorder } from "./adapters/outbound/node/node-run-recorder.ts";
import { NodeRunStore } from "./adapters/outbound/node/node-run-store.ts";
import { NodeSecretSweep } from "./adapters/outbound/node/node-secret-sweep.ts";
import { NodeStateStore } from "./adapters/outbound/node/node-state-store.ts";
import { RandomIdSource } from "./adapters/outbound/node/random-id-source.ts";
import { SystemClock } from "./adapters/outbound/node/system-clock.ts";
import { TRACKER_STATE_FILE } from "./adapters/outbound/node/tracker-state-file.ts";
import { AnalyseInstalledRun } from "./application/use-cases/analyse-installed-run.ts";
import { BuildWaveFixture, TRACKER_SERVER } from "./application/use-cases/build-wave-fixture.ts";
import { RunInstalledScenarioUseCase } from "./application/use-cases/run-installed-scenario.ts";
import { ScoreInstalledRun } from "./application/use-cases/score-installed-run.ts";
import { WAVE_SCENARIO } from "./domain/scenario/wave-scenario.ts";
import { Maybe } from "./kernel/maybe.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_MODEL = "claude-opus-5-5";

const processes = new NodeProcessRunner();
const clock = new SystemClock();
const store = new NodeRunStore();
const harness = new ClaudeCodeHarness(processes, clock);

const environment: ReadonlyMap<string, string> = new Map(Maybe.values(Object.entries(process.env).map(([name, value]) => Maybe.fromNullable(value).map((present) => [name, present] as const))));

export const installedRunCommand = new InstalledRunCommand(
  new RunInstalledScenarioUseCase({
    scenario: WAVE_SCENARIO,
    harness,
    fixture: new BuildWaveFixture({
      scenario: WAVE_SCENARIO,
      folder: new NodeFixtureFolder(),
      seeder: new NodeRepositorySeeder(processes),
      trackerStore: new NodeStateStore(TRACKER_STATE_FILE),
      forgeStore: new NodeStateStore(FORGE_STATE_FILE),
      clock,
    }),
    scorer: new ScoreInstalledRun({ scenario: WAVE_SCENARIO, store, git: new NodeGitRepository(processes), probe: new NodeBehaviourProbe(processes) }),
    snapshots: new NodePluginSnapshots(processes),
    recorder: new NodeRunRecorder(),
    store,
    sweep: new NodeSecretSweep(processes),
    processes,
    clock,
    ids: new RandomIdSource(),
  }),
  {
    source: path.dirname(HERE),
    runsFolder: path.join(HERE, "runs"),
    model: DEFAULT_MODEL,
    fakes: { node: process.execPath, tracker: path.join(HERE, "fake-tracker.ts"), forge: path.join(HERE, "fake-gh.ts") },
  },
  { environment, clock, announce: (line) => process.stderr.write(`${line}\n`) },
);

export const analyseCommand = new AnalyseCommand(new AnalyseInstalledRun({ scenario: WAVE_SCENARIO, store, tools: harness.tools(TRACKER_SERVER) }));
