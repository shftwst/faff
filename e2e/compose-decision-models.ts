// Composes the `decision-models` command for run.ts:
//   node e2e/run.ts decision-models {prepare,run,compare,verify-history} ... (--help lists the options)
// The study's data (controls.json, history-cases.json, history-sources.json) stays in
// verification/decision-models, where its README describes it.

import path from "node:path";
import { fileURLToPath } from "node:url";
import { Maybe } from "./kernel/maybe.ts";
import type { ComposedCommand } from "./adapters/inbound/cli/command.ts";
import { DECISION_MODELS_USAGE, DecisionModelsCommand } from "./adapters/inbound/cli/decision-models-command.ts";
import { NodeArmSources } from "./adapters/outbound/decision-models/node-arm-sources.ts";
import { NodeDecisionModels } from "./adapters/outbound/decision-models/node-decision-models.ts";
import { NodeGitHistory } from "./adapters/outbound/decision-models/node-git-history.ts";
import { NodeRunRecordStore } from "./adapters/outbound/decision-models/node-run-record-store.ts";
import { NodeStudyFiles } from "./adapters/outbound/decision-models/node-study-files.ts";
import { hostEnvironment } from "./adapters/outbound/node/host-environment.ts";
import { NodeHashes } from "./adapters/outbound/node/node-hashes.ts";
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
const HISTORY_DATA_FOLDER = path.resolve(HERE, "..", "verification", "decision-models");

/** The modules an arm's identity starts from: the use case that collects an arm, and each provider's adapter. */
const ARM_ENTRY_MODULES = {
  root: HERE,
  shared: [within("application", "use-cases", "run-arm.ts")],
  byProvider: {
    jev: [adapter("typesafe-decision-model.ts")],
    "openrouter-decisions": [adapter("openrouter-decision-model.ts")],
    opus: [adapter("claude-code-decision-model.ts"), PROCESS_RUNNER],
    external: [adapter("external-command-decision-model.ts"), PROCESS_RUNNER],
  },
};

const decisionModelsCommand = (): DecisionModelsCommand => {
  const environment = hostEnvironment();
  const files = new NodeStudyFiles();
  const processes = new NodeProcessRunner();
  const hashes = new NodeHashes();
  const sources = new NodeArmSources(ARM_ENTRY_MODULES, Maybe.fromNullable(environment.get("PATH")));
  return new DecisionModelsCommand(
    {
      prepare: new PreparePacketsFromCorpora({ files, hashes }),
      run: new CollectArm({ files, store: new NodeRunRecordStore(), models: new NodeDecisionModels(processes, environment), sources, hashes, clock: new SystemClock() }),
      compare: new CompareTwoArms({ files, hashes }),
      verifyHistory: new VerifyHistoryAgainstRepository({ files, git: new NodeGitHistory() }),
    },
    HISTORY_DATA_FOLDER,
  );
};

export const DECISION_MODELS: ComposedCommand = { name: "decision-models", usage: DECISION_MODELS_USAGE, compose: decisionModelsCommand };
