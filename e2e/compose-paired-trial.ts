// Composes the `paired-trial` command for run.ts:
//   node e2e/run.ts paired-trial review-comment --repo <checkout> --baseline-ref <ref> --out <folder> ... (--help lists the options)
// Composing it starts listening for SIGTERM and SIGINT, which stop the sessions that are running.
// A trial's model session starts the lab beside this file (review-comment-lab.ts) as its MCP server.

import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ComposedCommand } from "./adapters/inbound/cli/command.ts";
import { PAIRED_TRIAL_USAGE, PairedTrialCommand } from "./adapters/inbound/cli/paired-trial-command.ts";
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

const pairedTrialCommand = (): PairedTrialCommand => {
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
  return new PairedTrialCommand(run, check, environment);
};

export const PAIRED_TRIAL: ComposedCommand = { name: "paired-trial", usage: PAIRED_TRIAL_USAGE, compose: pairedTrialCommand };
