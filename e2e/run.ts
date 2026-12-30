// The composition root of the harness's own commands: builds the adapters, hands them to the use
// cases, and dispatches the command.
//   node e2e/run.ts score {sequential,parallel} <run folder>
//   node e2e/run.ts fixture {sequential,parallel} <run folder> --faff <faff program> --review-host <url> --review-model <model> --judge-model <model>
// The two fakes are programs of their own, fake-tracker.ts and fake-gh.ts, because faff starts them.

import path from "node:path";
import { fileURLToPath } from "node:url";
import { FIXTURE_USAGE, FixtureCommand } from "./adapters/inbound/cli/fixture-command.ts";
import { type CommandOutput, EXIT_CODES, SCORE_USAGE, ScoreCommand } from "./adapters/inbound/cli/score-command.ts";
import { FORGE_STATE_FILE } from "./adapters/outbound/node/forge-state-file.ts";
import { NodeBehaviourProbe } from "./adapters/outbound/node/node-behaviour-probe.ts";
import { NodeFixtureFolder } from "./adapters/outbound/node/node-fixture-folder.ts";
import { NodeGitRepository } from "./adapters/outbound/node/node-git-repository.ts";
import { NodeProcessRunner } from "./adapters/outbound/node/node-process-runner.ts";
import { NodeRepositorySeeder } from "./adapters/outbound/node/node-repository-seeder.ts";
import { NodeRunStore } from "./adapters/outbound/node/node-run-store.ts";
import { NodeStateStore } from "./adapters/outbound/node/node-state-store.ts";
import { SystemClock } from "./adapters/outbound/node/system-clock.ts";
import { TRACKER_STATE_FILE } from "./adapters/outbound/node/tracker-state-file.ts";
import { BuildWaveFixture } from "./application/use-cases/build-wave-fixture.ts";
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

const dispatch = async (args: readonly string[]): Promise<CommandOutput> => {
  const [command = "", ...rest] = args;
  if (command === "score") return scoreCommand.run(rest);
  if (command === "fixture") return fixtureCommand.run(rest);
  return { exitCode: EXIT_CODES.usage, stdout: "", stderr: SCORE_USAGE + FIXTURE_USAGE };
};

const output = await dispatch(process.argv.slice(2));
process.stdout.write(output.stdout);
process.stderr.write(output.stderr);
process.exitCode = output.exitCode;
