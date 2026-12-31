// Composes the `analyse` command for run.ts:
//   node e2e/run.ts analyse <run folder> [<run folder> ...]

import { ANALYSE_USAGE, AnalyseCommand } from "./adapters/inbound/cli/analyse-command.ts";
import type { ComposedCommand } from "./adapters/inbound/cli/command.ts";
import { NodeProcessRunner } from "./adapters/outbound/node/node-process-runner.ts";
import { NodeRunStore } from "./adapters/outbound/node/node-run-store.ts";
import { SystemClock } from "./adapters/outbound/node/system-clock.ts";
import { AnalyseInstalledRun } from "./application/use-cases/analyse-installed-run.ts";
import { TRACKER_SERVER } from "./application/use-cases/build-wave-fixture.ts";
import { WAVE_SCENARIO } from "./domain/scenario/wave-scenario.ts";
import { agentHarness } from "./compose-installed-run.ts";

export const ANALYSE: ComposedCommand = {
  name: "analyse",
  usage: ANALYSE_USAGE,
  compose: () => {
    const harness = agentHarness(new NodeProcessRunner(), new SystemClock());
    return new AnalyseCommand(new AnalyseInstalledRun({ scenario: WAVE_SCENARIO, store: new NodeRunStore(), tools: harness.tools(TRACKER_SERVER) }));
  },
};
