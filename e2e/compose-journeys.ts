// Composes the `journeys` command for run.ts:
//   node e2e/run.ts journeys [--only NAME]... [--list] [--json] [--plugin FOLDER] [--jobs N] [--keep]
// Each journey gets a folder of its own under the system's temporary folder, and its programs an
// environment built from nothing but the PATH this command was started with.

import { availableParallelism, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ComposedCommand } from "./adapters/inbound/cli/command.ts";
import { JOURNEYS_USAGE, JourneysCommand } from "./adapters/inbound/cli/journeys-command.ts";
import { NodeHashes } from "./adapters/outbound/node/node-hashes.ts";
import { NodeJourneySite } from "./adapters/outbound/node/node-journey-site.ts";
import { NodeProcessRunner } from "./adapters/outbound/node/node-process-runner.ts";
import { NodeStateStore } from "./adapters/outbound/node/node-state-store.ts";
import { NodeStepFaults } from "./adapters/outbound/node/node-step-faults.ts";
import { RandomIdSource } from "./adapters/outbound/node/random-id-source.ts";
import { StderrProgress } from "./adapters/outbound/node/stderr-progress.ts";
import { SystemClock } from "./adapters/outbound/node/system-clock.ts";
import { TRACKER_STATE_FILE } from "./adapters/outbound/node/tracker-state-file.ts";
import { hostEnvironment } from "./adapters/outbound/node/host-environment.ts";
import { HandleTrackerCall } from "./application/use-cases/handle-tracker-call.ts";
import { RunScriptedJourneys } from "./application/use-cases/run-scripted-journeys.ts";
import { FAKE_PROGRAMS, buildWaveFixture } from "./compose-fixture.ts";
import { JOURNEYS } from "./domain/journey/catalogue.ts";
import { Maybe } from "./kernel/maybe.ts";

const REPOSITORY = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

/** Most of a journey's time is spent waiting on the programs it starts, so a few run at once. */
const MOST_JOBS = 8;

export const JOURNEYS_COMMAND: ComposedCommand = {
  name: "journeys",
  usage: JOURNEYS_USAGE,
  compose: () => {
    const processes = new NodeProcessRunner();
    const clock = new SystemClock();
    const journeys = new RunScriptedJourneys({
      catalogue: JOURNEYS,
      site: new NodeJourneySite(path.join(tmpdir(), "faff-journeys")),
      faults: new NodeStepFaults(),
      processes,
      fixture: buildWaveFixture(processes, clock),
      trackerAt: (stateFile) => new HandleTrackerCall({ store: new NodeStateStore(TRACKER_STATE_FILE), stateFile, clock, ids: new RandomIdSource(), digest: new NodeHashes() }),
      clock,
      progress: new StderrProgress(),
    });
    return new JourneysCommand(journeys, {
      plugin: path.join(REPOSITORY, "plugin"),
      programs: FAKE_PROGRAMS,
      hostPath: Maybe.fromNullable(hostEnvironment().get("PATH")).unwrapOr("/usr/local/bin:/usr/bin:/bin"),
      jobs: Math.min(MOST_JOBS, availableParallelism()),
    });
  },
};
