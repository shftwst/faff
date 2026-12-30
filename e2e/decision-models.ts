// The composition of the decision-model study's commands: builds the adapters and hands them to
// the use cases. run.ts dispatches `decision-models` here.
//   node e2e/run.ts decision-models {prepare,run,compare,verify-history} ...
// The study's data (controls.json, history-cases.json, history-sources.json) stays in
// verification/decision-models, where its README describes it.

import path from "node:path";
import { fileURLToPath } from "node:url";
import { DecisionModelsCommand } from "./adapters/inbound/cli/decision-models-command.ts";
import { NodeArmSources } from "./adapters/outbound/decision-models/node-arm-sources.ts";
import { NodeDecisionModels } from "./adapters/outbound/decision-models/node-decision-models.ts";
import { NodeGitHistory } from "./adapters/outbound/decision-models/node-git-history.ts";
import { NODE_HASHES } from "./adapters/outbound/decision-models/node-hashes.ts";
import { NodeRunRecordStore } from "./adapters/outbound/decision-models/node-run-record-store.ts";
import { NodeStudyFiles } from "./adapters/outbound/decision-models/node-study-files.ts";
import { NodeProcessRunner } from "./adapters/outbound/node/node-process-runner.ts";
import { SystemClock } from "./adapters/outbound/node/system-clock.ts";
import { CompareTwoArms } from "./application/use-cases/compare-arms.ts";
import { PreparePacketsFromCorpora } from "./application/use-cases/prepare-packets.ts";
import { CollectArm } from "./application/use-cases/run-arm.ts";
import { VerifyHistoryAgainstRepository } from "./application/use-cases/verify-history.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const within = (...parts: readonly string[]): string => path.join(HERE, ...parts);
const adapter = (name: string): string => within("adapters", "outbound", "decision-models", name);
const PROCESS_RUNNER = within("adapters", "outbound", "node", "node-process-runner.ts");

export const HISTORY_DATA_FOLDER = path.resolve(HERE, "..", "verification", "decision-models");

const files = new NodeStudyFiles();
const processes = new NodeProcessRunner();

/** The modules an arm's identity starts from: the use case that collects an arm, and each provider's adapter. */
const sources = new NodeArmSources(
  {
    root: HERE,
    shared: [within("application", "use-cases", "run-arm.ts")],
    byProvider: {
      jev: [adapter("typesafe-decision-model.ts")],
      "openrouter-decisions": [adapter("openrouter-decision-model.ts")],
      opus: [adapter("claude-code-decision-model.ts"), PROCESS_RUNNER],
      external: [adapter("external-command-decision-model.ts"), PROCESS_RUNNER],
    },
  },
  process.env["PATH"] ?? "",
);

export const decisionModelsCommand = new DecisionModelsCommand(
  {
    prepare: new PreparePacketsFromCorpora({ files, hashes: NODE_HASHES }),
    run: new CollectArm({ files, store: new NodeRunRecordStore(), models: new NodeDecisionModels(processes, process.env), sources, hashes: NODE_HASHES, clock: new SystemClock() }),
    compare: new CompareTwoArms({ files, hashes: NODE_HASHES }),
    verifyHistory: new VerifyHistoryAgainstRepository({ files, git: new NodeGitHistory() }),
  },
  HISTORY_DATA_FOLDER,
);
