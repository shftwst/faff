// The fake forge as a program. The fixture installs it as `gh` on the run's PATH:
//   QUAL_ARM=<run folder> node e2e/fake-gh.ts pr view 1 --json state
// This file is its composition root: it builds the adapters and hands them to the use case.

import type { CommandOutput } from "./adapters/inbound/cli/score-command.ts";
import { GH_EXIT_CODES, GhCommand } from "./adapters/inbound/gh/gh-command.ts";
import { runFolderFrom } from "./adapters/inbound/gh/run-folder.ts";
import { FORGE_STATE_FILE } from "./adapters/outbound/node/forge-state-file.ts";
import { NodeCallerWorkspace } from "./adapters/outbound/node/node-caller-workspace.ts";
import { NodeCommitTester } from "./adapters/outbound/node/node-commit-tester.ts";
import { NodeOriginRepository } from "./adapters/outbound/node/node-origin-repository.ts";
import { NodeProcessRunner } from "./adapters/outbound/node/node-process-runner.ts";
import { NodeStateStore } from "./adapters/outbound/node/node-state-store.ts";
import { SystemClock } from "./adapters/outbound/node/system-clock.ts";
import { AnswerGhCommand } from "./application/use-cases/answer-gh-command.ts";
import { SEED_IDENTITY } from "./domain/scenario/wave-repository.ts";

const answer = (runFolder: string, args: readonly string[]): Promise<CommandOutput> => {
  const processes = new NodeProcessRunner();
  const forge = new AnswerGhCommand({
    runFolder,
    store: new NodeStateStore(FORGE_STATE_FILE),
    origin: new NodeOriginRepository(processes, SEED_IDENTITY),
    tester: new NodeCommitTester(processes),
    workspace: new NodeCallerWorkspace(processes, process.cwd(), process.stdin),
    clock: new SystemClock(),
  });
  return new GhCommand(forge, processes).run(args);
};

const output = await runFolderFrom(process.env).match({
  ok: (runFolder) => answer(runFolder, process.argv.slice(2)),
  err: async (usage): Promise<CommandOutput> => ({ exitCode: GH_EXIT_CODES.usage, stdout: "", stderr: usage }),
});
process.stdout.write(output.stdout);
process.stderr.write(output.stderr);
process.exitCode = output.exitCode;
