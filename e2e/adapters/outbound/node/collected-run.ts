// Runs a program under supervision and gives back how it ended with everything it wrote, as the
// process port describes it.

import type { Command, Exit, ProcessError } from "../../../application/ports/outbound/process.ts";
import { unreachable } from "../../../kernel/defect.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { collector } from "./collected-output.ts";
import { type Supervision, superviseChild } from "./supervise-child.ts";

export const INTERRUPTION = "the operator's interruption";

/** `outputLimitBytes` bounds each stream. Nothing keeps everything, which suits only programs the harness trusts. */
export const runCollected = async (command: Command, supervision: Supervision, outputLimitBytes: Maybe<number> = Maybe.nothing()): Promise<Result<Exit, ProcessError>> => {
  const { program } = command;
  const stdout = collector(outputLimitBytes);
  const stderr = collector(outputLimitBytes);
  const ended = await superviseChild(command, supervision, { stdout: stdout.tap, stderr: Maybe.some(stderr.tap) });
  const written = (): { readonly stdout: string; readonly stderr: string } => ({ stdout: stdout.text(), stderr: stderr.text() });
  return ended
    .mapErr((error): ProcessError => error)
    .andThen((ending): Result<Exit, ProcessError> => {
      switch (ending.kind) {
        case "exited":
          return Result.ok({ code: ending.code, ...written() });
        case "signalled":
          return Result.err({ kind: "killed", program, signal: ending.signal });
        case "interrupted":
          return Result.err({ kind: "killed", program, signal: INTERRUPTION });
        case "timed-out":
          return Result.err({ kind: "timed-out", program, afterMs: command.timeoutMs, ...written() });
        case "output-over-limit":
          return Result.err({ kind: "output-too-large", program, stream: ending.stream, limitBytes: outputLimitBytes.unwrapOr(0), ...written() });
        default:
          return unreachable(ending, "runCollected");
      }
    });
};
