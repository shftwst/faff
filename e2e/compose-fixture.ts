// Composes the `fixture` command for run.ts:
//   node e2e/run.ts fixture {sequential,parallel} <run folder> --faff <faff program> --review-host <url> --review-model <model> --judge-model <model>

import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ComposedCommand } from "./adapters/inbound/cli/command.ts";
import { FIXTURE_USAGE, FixtureCommand } from "./adapters/inbound/cli/fixture-command.ts";
import { FORGE_STATE_FILE } from "./adapters/outbound/node/forge-state-file.ts";
import { NodeFixtureFolder } from "./adapters/outbound/node/node-fixture-folder.ts";
import { NodeProcessRunner } from "./adapters/outbound/node/node-process-runner.ts";
import { NodeRepositorySeeder } from "./adapters/outbound/node/node-repository-seeder.ts";
import { NodeStateStore } from "./adapters/outbound/node/node-state-store.ts";
import { SystemClock } from "./adapters/outbound/node/system-clock.ts";
import { TRACKER_STATE_FILE } from "./adapters/outbound/node/tracker-state-file.ts";
import type { FakePrograms } from "./application/ports/inbound/build-fixture.ts";
import type { Clock } from "./application/ports/outbound/clock.ts";
import type { ProcessRunner } from "./application/ports/outbound/process.ts";
import { BuildWaveFixture } from "./application/use-cases/build-wave-fixture.ts";
import { WAVE_SCENARIO } from "./domain/scenario/wave-scenario.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** The two fakes are programs of their own beside this file, because faff starts them. */
export const FAKE_PROGRAMS: FakePrograms = { node: process.execPath, tracker: path.join(HERE, "fake-tracker.ts"), forge: path.join(HERE, "fake-gh.ts") };

/** The fixture of the seeded scenario, which the installed-run command also builds before its session. */
export const buildWaveFixture = (processes: ProcessRunner, clock: Clock): BuildWaveFixture =>
  new BuildWaveFixture({
    scenario: WAVE_SCENARIO,
    folder: new NodeFixtureFolder(),
    seeder: new NodeRepositorySeeder(processes),
    trackerStore: new NodeStateStore(TRACKER_STATE_FILE),
    forgeStore: new NodeStateStore(FORGE_STATE_FILE),
    clock,
  });

export const FIXTURE: ComposedCommand = {
  name: "fixture",
  usage: FIXTURE_USAGE,
  compose: () => new FixtureCommand(buildWaveFixture(new NodeProcessRunner(), new SystemClock()), FAKE_PROGRAMS),
};
