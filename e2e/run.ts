// The composition root: builds the adapters, hands them to the use case, and dispatches the command.
//   node e2e/run.ts score {sequential,parallel} <run folder>

import { type CommandOutput, EXIT_CODES, SCORE_USAGE, ScoreCommand } from "./adapters/inbound/cli/score-command.ts";
import { NodeBehaviourProbe } from "./adapters/outbound/node/node-behaviour-probe.ts";
import { NodeGitRepository } from "./adapters/outbound/node/node-git-repository.ts";
import { NodeProcessRunner } from "./adapters/outbound/node/node-process-runner.ts";
import { NodeRunStore } from "./adapters/outbound/node/node-run-store.ts";
import { ScoreInstalledRun } from "./application/use-cases/score-installed-run.ts";
import { WAVE_SCENARIO } from "./domain/scenario/wave-scenario.ts";

const processes = new NodeProcessRunner();

const scoreCommand = new ScoreCommand(
  new ScoreInstalledRun({
    scenario: WAVE_SCENARIO,
    store: new NodeRunStore(),
    git: new NodeGitRepository(processes),
    probe: new NodeBehaviourProbe(processes),
  }),
);

const dispatch = async (args: readonly string[]): Promise<CommandOutput> => {
  const [command = "", ...rest] = args;
  if (command === "score") return scoreCommand.run(rest);
  return { exitCode: EXIT_CODES.usage, stdout: "", stderr: SCORE_USAGE };
};

const output = await dispatch(process.argv.slice(2));
process.stdout.write(output.stdout);
process.stderr.write(output.stderr);
process.exitCode = output.exitCode;
