// The `score` command: a mode and a run folder in, a report and an exit code out.

import { type ScoreRun, type ScoreRunRequest, describeScoreRunError } from "../../../application/ports/inbound/score-run.ts";
import { MODES, parseMode } from "../../../domain/scenario/mode.ts";
import type { Verdict } from "../../../domain/scoring/check.ts";
import { Result } from "../../../kernel/result.ts";
import type { CommandOutput } from "./command.ts";
import { renderReport } from "./report.ts";
import { retiredFlagNotice } from "./retired-flag.ts";

export const EXIT_CODES = { passed: 0, failed: 1, usage: 2, unscorable: 3, runFolderUnusable: 4 } as const;

export const SCORE_USAGE =
  `usage: score {${MODES.join(",")}} <run folder> [--run-untrusted-code-unsandboxed]\nScores the saved records of one finished installed run.\n` +
  "  --run-untrusted-code-unsandboxed  scoring loads code the run's agent wrote. It runs in an inner container, or in place when faff container-check --gate\n" +
  "                  admits this machine. Where neither holds, it runs in place, with no sandbox around it, only with this flag\n";

const exitCodeFor: Readonly<Record<Verdict, number>> = { passed: EXIT_CODES.passed, failed: EXIT_CODES.failed, unscorable: EXIT_CODES.unscorable };

const parseArguments = (args: readonly string[]): Result<ScoreRunRequest, string> => {
  const retired = retiredFlagNotice(args);
  if (retired.isSome()) return Result.err(`${SCORE_USAGE}score: ${retired.value}`);
  const [mode = "", runFolder = "", ...extra] = args;
  if (runFolder === "" || extra.length > 0) return Result.err(SCORE_USAGE);
  return parseMode(mode)
    .map((parsed) => ({ mode: parsed, runFolder }))
    .toResult(() => SCORE_USAGE);
};

export class ScoreCommand {
  readonly #scoreRun: ScoreRun;

  constructor(scoreRun: ScoreRun) {
    this.#scoreRun = scoreRun;
    Object.freeze(this);
  }

  async run(args: readonly string[]): Promise<CommandOutput> {
    const request = parseArguments(args);
    if (request.isErr()) return { exitCode: EXIT_CODES.usage, stdout: "", stderr: request.error };
    const scored = await this.#scoreRun.execute(request.value);
    return scored.match({
      ok: (run) => ({ exitCode: exitCodeFor[run.score.verdict], stdout: renderReport(run), stderr: "" }),
      err: (error) => ({ exitCode: EXIT_CODES.runFolderUnusable, stdout: "", stderr: `${describeScoreRunError(error)}\n` }),
    });
  }
}
