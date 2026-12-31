// How the harness starts other programs (git, node, gh, an agent harness). The core depends on this
// interface; the Node implementation lives in adapters/outbound/ and tests pass a scripted one.

import type { Maybe } from "../../../kernel/maybe.ts";
import type { Result } from "../../../kernel/result.ts";
import type { ProcessError } from "../../../domain/failure/process.ts";

export { type ProcessError, describeProcessError } from "../../../domain/failure/process.ts";

export interface Command {
  readonly program: string;
  readonly args: readonly string[];
  readonly cwd: Maybe<string>;
  readonly env: Maybe<Readonly<Record<string, string>>>;
  readonly stdin: Maybe<string>;
  readonly timeoutMs: number;
}

/** The program ran to the end. A non-zero exit code is still an Exit: what it means is the caller's call. */
export interface Exit {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

export interface ProcessRunner {
  run(command: Command): Promise<Result<Exit, ProcessError>>;
}
