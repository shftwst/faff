// Composes the `score` command for run.ts:
//   node e2e/run.ts score {sequential,parallel} <run folder> [--run-untrusted-code-on-host]
// Scoring runs code the run's agent wrote (the behaviour probe loads it), so where that code may
// run is decided first: in a container when one can be used, on this machine only at the operator's
// word. The word is the flag, or FAFF_E2E_UNTRUSTED_CODE=host for a command another program starts.

import type { ComposedCommand } from "./adapters/inbound/cli/command.ts";
import { SCORE_USAGE, ScoreCommand } from "./adapters/inbound/cli/score-command.ts";
import { NodeBehaviourProbe } from "./adapters/outbound/node/node-behaviour-probe.ts";
import { NodeHashes } from "./adapters/outbound/node/node-hashes.ts";
import { NodeGitRepository } from "./adapters/outbound/node/node-git-repository.ts";
import { NodeProcessRunner } from "./adapters/outbound/node/node-process-runner.ts";
import { NodeRunStore } from "./adapters/outbound/node/node-run-store.ts";
import { hostEnvironment } from "./adapters/outbound/node/host-environment.ts";
import { chooseUntrustedCode, hostChosenIn } from "./adapters/outbound/node/untrusted-code-choice.ts";
import type { ScoreRun } from "./application/ports/inbound/score-run.ts";
import type { ProcessRunner } from "./application/ports/outbound/process.ts";
import { RUN_ON_HOST_FLAG, type UntrustedCode } from "./application/ports/outbound/untrusted-code.ts";
import { ScoreInstalledRun } from "./application/use-cases/score-installed-run.ts";
import { hasFlag, withoutFlag } from "./domain/command-line/flags.ts";
import { WAVE_SCENARIO } from "./domain/scenario/wave-scenario.ts";
import { Result } from "./kernel/result.ts";

/** The scorer of the seeded scenario, which the installed-run command also uses on the run it has just made. */
export const scoreInstalledRun = (processes: ProcessRunner, untrusted: UntrustedCode): ScoreInstalledRun =>
  new ScoreInstalledRun({ scenario: WAVE_SCENARIO, store: new NodeRunStore(), git: new NodeGitRepository(processes), probe: new NodeBehaviourProbe(processes, untrusted), digest: new NodeHashes() });

/** A scorer that decides where untrusted code runs when it is first asked to score, so wrong arguments are still answered with the usage. */
const scoreWhereAllowed = (onHost: boolean): ScoreRun => ({
  execute: async (request) => {
    const processes = new NodeProcessRunner();
    const chosen = await chooseUntrustedCode(onHost, processes, hostEnvironment());
    return chosen.match({
      ok: ({ untrusted }) => scoreInstalledRun(processes, untrusted).execute(request),
      err: async (reason) => Result.err({ kind: "untrusted-code-refused", reason }),
    });
  },
});

export const SCORE: ComposedCommand = {
  name: "score",
  usage: SCORE_USAGE,
  compose: () => ({ run: (args) => new ScoreCommand(scoreWhereAllowed(hasFlag(args, RUN_ON_HOST_FLAG) || hostChosenIn(hostEnvironment()))).run(withoutFlag(args, RUN_ON_HOST_FLAG)) }),
};
