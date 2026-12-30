// Composes the `score` command for run.ts:
//   node e2e/run.ts score {sequential,parallel} <run folder>

import type { ComposedCommand } from "./adapters/inbound/cli/command.ts";
import { SCORE_USAGE, ScoreCommand } from "./adapters/inbound/cli/score-command.ts";
import { NodeBehaviourProbe } from "./adapters/outbound/node/node-behaviour-probe.ts";
import { NodeHashes } from "./adapters/outbound/node/node-hashes.ts";
import { NodeGitRepository } from "./adapters/outbound/node/node-git-repository.ts";
import { NodeProcessRunner } from "./adapters/outbound/node/node-process-runner.ts";
import { NodeRunStore } from "./adapters/outbound/node/node-run-store.ts";
import type { ProcessRunner } from "./application/ports/outbound/process.ts";
import { ScoreInstalledRun } from "./application/use-cases/score-installed-run.ts";
import { WAVE_SCENARIO } from "./domain/scenario/wave-scenario.ts";

/** The scorer of the seeded scenario, which the installed-run command also uses on the run it has just made. */
export const scoreInstalledRun = (processes: ProcessRunner): ScoreInstalledRun =>
  new ScoreInstalledRun({ scenario: WAVE_SCENARIO, store: new NodeRunStore(), git: new NodeGitRepository(processes), probe: new NodeBehaviourProbe(processes), digest: new NodeHashes() });

export const SCORE: ComposedCommand = {
  name: "score",
  usage: SCORE_USAGE,
  compose: () => new ScoreCommand(scoreInstalledRun(new NodeProcessRunner())),
};
