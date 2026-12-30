// How the harness starts other programs (git, node, gh, an agent harness). The core depends on this
// interface; the Node implementation lives in adapters/outbound/ and tests pass a scripted one.

import { unreachable } from "../../../kernel/defect.ts";
import type { Maybe } from "../../../kernel/maybe.ts";
import type { Result } from "../../../kernel/result.ts";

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

export type ProcessError =
  | { readonly kind: "program-not-found"; readonly program: string }
  | { readonly kind: "timed-out"; readonly program: string; readonly afterMs: number; readonly stdout: string; readonly stderr: string }
  | { readonly kind: "killed"; readonly program: string; readonly signal: string }
  | { readonly kind: "could-not-start"; readonly program: string; readonly detail: string };

export const describeProcessError = (error: ProcessError): string => {
  switch (error.kind) {
    case "program-not-found":
      return `${error.program} is not installed`;
    case "timed-out":
      return `${error.program} did not finish within ${error.afterMs} ms`;
    case "killed":
      return `${error.program} was killed by ${error.signal}`;
    case "could-not-start":
      return `${error.program} could not start (${error.detail})`;
    default:
      return unreachable(error, "describeProcessError");
  }
};

export interface ProcessRunner {
  run(command: Command): Promise<Result<Exit, ProcessError>>;
}
