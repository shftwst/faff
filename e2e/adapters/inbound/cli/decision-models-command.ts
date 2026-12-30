// The `decision-models` command: prepare a study, collect an arm, compare two arms, and check the
// history cases against git. Each subcommand prints JSON, or for the history check one line.
// Exit codes: 0 done, 1 the work was refused or failed, 2 wrong arguments.

import type { CompareArms } from "../../../application/ports/inbound/compare-arms.ts";
import { describeCompareArmsError } from "../../../application/ports/inbound/compare-arms.ts";
import { type PreparePackets, describePreparePacketsError } from "../../../application/ports/inbound/prepare-packets.ts";
import { type RunArm, describeRunArmError } from "../../../application/ports/inbound/run-arm.ts";
import { type VerifyHistory, describeVerifyHistoryError } from "../../../application/ports/inbound/verify-history.ts";
import { PRINTED, jsonText } from "../../../domain/decision-models/json-text.ts";
import type { DocumentValue } from "../../../domain/wire/document.ts";
import type { Result } from "../../../kernel/result.ts";
import { comparisonDocument } from "./comparison-report.ts";
import { compareArguments, prepareArguments, runArguments, verifyHistoryArguments } from "./decision-models-arguments.ts";
import type { CommandOutput } from "./score-command.ts";

export const DECISION_MODELS_EXIT_CODES = { done: 0, failed: 1, usage: 2 } as const;

export const DECISION_MODELS_USAGE = `usage: decision-models {prepare,run,compare,verify-history} ...

Run paired, blinded review-finding evaluations with interchangeable model adapters.

  prepare CORPUS [CORPUS ...] --out DIR [--seed SEED]
      freeze blinded packets and a separate grading key
  run --packets FILE --out FILE --provider {jev,opus,openrouter-decisions,external} --model MODEL
      [--command JSON_ARGV] [--adapter-revision REVISION] [--timeout SECONDS] [--retry-failed]
      collect one arm, resuming completed cases
  compare --key FILE --a FILE --b FILE [--split {calibration,holdout,all}] [--threshold NUMBER]
      score two completed arms against the same key
  verify-history [--repo DIR]
      check the evidence of the history cases against the commits it was taken from
`;

export interface DecisionModelsUseCases {
  readonly prepare: PreparePackets;
  readonly run: RunArm;
  readonly compare: CompareArms;
  readonly verifyHistory: VerifyHistory;
}

const printed = (document: DocumentValue): CommandOutput => ({ exitCode: DECISION_MODELS_EXIT_CODES.done, stdout: `${jsonText(document, PRINTED)}\n`, stderr: "" });
const usageError = (message: string): CommandOutput => ({ exitCode: DECISION_MODELS_EXIT_CODES.usage, stdout: "", stderr: `${DECISION_MODELS_USAGE}decision-models: error: ${message}\n` });
const failure = (message: string): CommandOutput => ({ exitCode: DECISION_MODELS_EXIT_CODES.failed, stdout: "", stderr: `${message}\n` });

/** Runs one subcommand: wrong arguments are a usage error, a refusal is a failure in the use case's own words, and a result is printed. */
const answer = async <Request, Done, Failed>(
  request: Result<Request, string>,
  execute: (request: Request) => Promise<Result<Done, Failed>>,
  show: (done: Done) => CommandOutput,
  describe: (failed: Failed) => string,
): Promise<CommandOutput> => {
  if (request.isErr()) return usageError(request.error);
  return (await execute(request.value)).match({ ok: show, err: (failed) => failure(describe(failed)) });
};

export class DecisionModelsCommand {
  readonly #useCases: DecisionModelsUseCases;
  readonly #historyDataFolder: string;

  /** `historyDataFolder` holds the history cases and their sources. It is also the checkout checked when none is named. */
  constructor(useCases: DecisionModelsUseCases, historyDataFolder: string) {
    this.#useCases = useCases;
    this.#historyDataFolder = historyDataFolder;
    Object.freeze(this);
  }

  async run(args: readonly string[]): Promise<CommandOutput> {
    const [subcommand = "", ...rest] = args;
    const named = (message: string): string => `decision-models: ${message}`;
    switch (subcommand) {
      case "prepare":
        return answer(prepareArguments(rest), (request) => this.#useCases.prepare.execute(request), (done) => printed({ cases: done.cases }), (failed) => named(describePreparePacketsError(failed)));
      case "run":
        return answer(runArguments(rest), (request) => this.#useCases.run.execute(request), (done) => printed({ completed: done.completed, attempts: done.attempts }), (failed) => named(describeRunArmError(failed)));
      case "compare":
        return answer(compareArguments(rest), (request) => this.#useCases.compare.execute(request), (done) => printed(comparisonDocument(done)), (failed) => named(describeCompareArmsError(failed)));
      case "verify-history":
        return answer(
          verifyHistoryArguments(rest).map((repository) => ({ dataFolder: this.#historyDataFolder, repository: repository.unwrapOr(this.#historyDataFolder) })),
          (request) => this.#useCases.verifyHistory.execute(request),
          (done) => ({ exitCode: DECISION_MODELS_EXIT_CODES.done, stdout: `Verified ${done.excerpts} source excerpts for ${done.cases} cases at ${done.commits} commits.\n`, stderr: "" }),
          describeVerifyHistoryError,
        );
      case "-h":
      case "--help":
        return { exitCode: DECISION_MODELS_EXIT_CODES.done, stdout: DECISION_MODELS_USAGE, stderr: "" };
      default:
        return usageError("choose one of prepare, run, compare, verify-history");
    }
  }
}
