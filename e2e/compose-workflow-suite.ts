// Composes the `workflow-suite` command for run.ts:
//   node e2e/run.ts workflow-suite [--profile {quick,live,release}] [--output <new folder>] ... (--help lists the options)
// Composing it starts listening for SIGTERM and SIGINT, which stop the run's commands and let it write its report.
// An installed scenario is run by a driver, which is a command. The default is this harness's own
// installed-run command, taken from the harness snapshot. FAFF_E2E_INSTALLED_DRIVER=python chooses
// the Python driver, for a harness commit that holds only that one.

import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Command, ComposedCommand } from "./adapters/inbound/cli/command.ts";
import { WORKFLOW_SUITE_USAGE } from "./adapters/inbound/cli/workflow-suite-arguments.ts";
import { WORKFLOW_SUITE_EXIT_CODES, WorkflowSuiteCommand } from "./adapters/inbound/cli/workflow-suite-command.ts";
import { CommandInstalledRunStarter, type InstalledRunCommand, driverNamed } from "./adapters/outbound/node/command-installed-run-starter.ts";
import { hostEnvironment } from "./adapters/outbound/node/host-environment.ts";
import { NodeInterruption } from "./adapters/outbound/node/node-interruption.ts";
import { NodeProcessGroupRunner } from "./adapters/outbound/node/node-process-group-runner.ts";
import { NodeRevisionSnapshots } from "./adapters/outbound/node/node-revision-snapshots.ts";
import { NodeRunStore } from "./adapters/outbound/node/node-run-store.ts";
import { NodeSuiteWorkspace } from "./adapters/outbound/node/node-suite-workspace.ts";
import { NodeHashes } from "./adapters/outbound/node/node-hashes.ts";
import { StderrProgress } from "./adapters/outbound/node/stderr-progress.ts";
import { SystemClock } from "./adapters/outbound/node/system-clock.ts";
import { RunWorkflowSuite } from "./application/use-cases/run-workflow-suite.ts";
import { Maybe } from "./kernel/maybe.ts";

const REPOSITORY = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DRIVER_VARIABLE = "FAFF_E2E_INSTALLED_DRIVER";

const suiteCommand = (driver: InstalledRunCommand, environment: ReadonlyMap<string, string>): Command => {
  const interruption = NodeInterruption.listening();
  const stoppable = new NodeProcessGroupRunner(interruption.signal);
  const suite = new RunWorkflowSuite({
    store: new NodeRunStore(),
    processes: stoppable,
    snapshots: new NodeRevisionSnapshots(stoppable),
    workspace: new NodeSuiteWorkspace(),
    installedRuns: new CommandInstalledRunStarter(stoppable, driver),
    digest: new NodeHashes(),
    clock: new SystemClock(),
    interruption,
    progress: new StderrProgress(),
  });
  return new WorkflowSuiteCommand(suite, { source: REPOSITORY, catalogue: path.join(REPOSITORY, "test/workflow-suite/scenarios.json"), environment });
};

const refusing = (reason: string): Command => ({ run: async () => ({ exitCode: WORKFLOW_SUITE_EXIT_CODES.usage, stdout: "", stderr: `${DRIVER_VARIABLE}: ${reason}\n` }) });

export const WORKFLOW_SUITE: ComposedCommand = {
  name: "workflow-suite",
  usage: WORKFLOW_SUITE_USAGE,
  compose: () => {
    const environment = hostEnvironment();
    return driverNamed(Maybe.fromNullable(environment.get(DRIVER_VARIABLE))).match({ ok: (driver) => suiteCommand(driver, environment), err: refusing });
  },
};
