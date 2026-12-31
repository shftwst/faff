// Composes the `scenario-trial` command for run.ts:
//   node e2e/run.ts scenario-trial review-comment single --repo <checkout> --ref <ref> --out <folder> ... (--help lists the options)
//   node e2e/run.ts scenario-trial review-comment paired --repo <checkout> --candidate-ref <ref> --baseline-ref <ref> --out <folder> ...
// Composing it starts listening for SIGTERM and SIGINT, which stop the sessions that are running.
// A trial's model session starts the lab beside this file (review-comment-lab.ts) as its MCP server.

import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ComposedCommand } from "./adapters/inbound/cli/command.ts";
import { SCENARIO_TRIAL_USAGE, ScenarioTrialCommand } from "./adapters/inbound/cli/scenario-trial-command.ts";
import { CLAUDE } from "./adapters/outbound/claude-code/launch-command.ts";
import { hostEnvironment } from "./adapters/outbound/node/host-environment.ts";
import { NodeHashes } from "./adapters/outbound/node/node-hashes.ts";
import { NodeInterruption } from "./adapters/outbound/node/node-interruption.ts";
import { NodeProcessGroupRunner } from "./adapters/outbound/node/node-process-group-runner.ts";
import { NodeProcessRunner } from "./adapters/outbound/node/node-process-runner.ts";
import { NodeSuiteFiles } from "./adapters/outbound/node/node-suite-files.ts";
import { StderrProgress } from "./adapters/outbound/node/stderr-progress.ts";
import { SystemClock } from "./adapters/outbound/node/system-clock.ts";
import { CheckReviewCommentScorer } from "./application/use-cases/check-review-comment-scorer.ts";
import { RunReviewCommentTrial } from "./application/use-cases/run-review-comment-trial.ts";
import { Maybe } from "./kernel/maybe.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LAB_PROGRAM = path.join(HERE, "review-comment-lab.ts");

const scenarioTrialCommand = (): ScenarioTrialCommand => {
  const environment = hostEnvironment();
  const files = new NodeSuiteFiles();
  const processes = new NodeProcessRunner();
  const digest = new NodeHashes();
  const interruption = NodeInterruption.listening();
  const run = new RunReviewCommentTrial({
    files,
    processes,
    sessions: new NodeProcessGroupRunner(interruption.signal),
    interruption,
    digest,
    clock: new SystemClock(),
    progress: new StderrProgress(),
    labServer: [process.execPath, LAB_PROGRAM],
    harness: CLAUDE,
  });
  const check = new CheckReviewCommentScorer({ files, processes, digest, searchPath: Maybe.fromNullable(environment.get("PATH")).unwrapOr("") });
  return new ScenarioTrialCommand(run, check, environment);
};

export const SCENARIO_TRIAL: ComposedCommand = { name: "scenario-trial", usage: SCENARIO_TRIAL_USAGE, compose: scenarioTrialCommand };
