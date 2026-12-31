// The fake forge as a program. The fixture installs it as `gh` on the run's PATH:
//   QUAL_ARM=<run folder> node e2e/fake-gh.ts pr view 1 --json state
// This file is its composition root: it builds the adapters and hands them to the use case.
// The forge tests a commit by running the commit's own tests, which an agent wrote. Where they may
// run is decided by the installed-run driver. Its choice reaches this program in
// FAFF_E2E_UNTRUSTED_CODE, which the driver sets in the session it starts, because this program has
// no command line an operator types. When the variable does not say "in place", this program
// decides as the driver does, with no operator's word: an inner container, or in place when faff's
// own check admits this machine as a cage. When neither holds, every other command is still
// answered, and a command that needs a commit tested is refused with the reason.

import { type CommandOutput, finishWith } from "./adapters/inbound/cli/command.ts";
import { GH_EXIT_CODES, GhCommand } from "./adapters/inbound/gh/gh-command.ts";
import { runFolderFrom } from "./adapters/inbound/gh/run-folder.ts";
import { FORGE_STATE_FILE } from "./adapters/outbound/node/forge-state-file.ts";
import { hostEnvironment } from "./adapters/outbound/node/host-environment.ts";
import { NodeCallerWorkspace } from "./adapters/outbound/node/node-caller-workspace.ts";
import { NodeCommitTester } from "./adapters/outbound/node/node-commit-tester.ts";
import { NodeOriginRepository } from "./adapters/outbound/node/node-origin-repository.ts";
import { NodeProcessRunner } from "./adapters/outbound/node/node-process-runner.ts";
import { UntrustedCodeOnDemand } from "./adapters/outbound/node/untrusted-code-on-demand.ts";
import { inPlace, inPlaceChosenIn } from "./adapters/outbound/node/untrusted-code-choice.ts";
import type { UntrustedCode } from "./application/ports/outbound/untrusted-code.ts";
import { NodeStateStore } from "./adapters/outbound/node/node-state-store.ts";
import { SystemClock } from "./adapters/outbound/node/system-clock.ts";
import { AnswerGhCommand } from "./application/use-cases/answer-gh-command.ts";
import { SEED_IDENTITY } from "./domain/scenario/wave-repository.ts";
import { Result } from "./kernel/result.ts";
import { untrustedCodeHere } from "./compose-untrusted-code.ts";

const answer = (runFolder: string, args: readonly string[], environment: ReadonlyMap<string, string>): Promise<CommandOutput> => {
  const processes = new NodeProcessRunner();
  const untrusted = new UntrustedCodeOnDemand(async (): Promise<Result<UntrustedCode, string>> =>
    inPlaceChosenIn(environment) ? Result.ok(inPlace(environment)) : (await untrustedCodeHere(false, processes, environment)).map((chosen) => chosen.untrusted),
  );
  const forge = new AnswerGhCommand({
    runFolder,
    store: new NodeStateStore(FORGE_STATE_FILE),
    origin: new NodeOriginRepository(processes, SEED_IDENTITY),
    tester: new NodeCommitTester(processes, untrusted),
    workspace: new NodeCallerWorkspace(processes, process.cwd(), process.stdin),
    clock: new SystemClock(),
  });
  return new GhCommand(forge, processes).run(args);
};

const environment = hostEnvironment();

finishWith(
  await runFolderFrom(environment).match({
    ok: (runFolder) => answer(runFolder, process.argv.slice(2), environment),
    err: async (usage): Promise<CommandOutput> => ({ exitCode: GH_EXIT_CODES.usage, stdout: "", stderr: usage }),
  }),
);
