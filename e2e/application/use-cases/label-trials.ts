// Asks the label model about each trial in the store that has words and no label yet, newest first,
// and adds each answer to labels.jsonl. A call that fails is counted and the next trial is tried;
// five failures with nothing labelled means the gateway is down, and the rest wait for the next run.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { type LabelCounts, OPTIONS, type Probabilities, WORKAROUND, averaged, decisionRequest, labelRow, probabilitiesIn, stateOf, unlabelled, wordsOf } from "../../domain/daily-suite/labels.ts";
import { recordLine } from "../../domain/daily-suite/records.ts";
import type { DailyRunError } from "../ports/inbound/daily-run.ts";
import type { Clock } from "../ports/outbound/clock.ts";
import { type LabelGateway, type LabelGatewayError, describeLabelGatewayError } from "../ports/outbound/label-gateway.ts";
import type { SuiteFiles } from "../ports/outbound/suite-files.ts";
import { RECORDS } from "./record-store.ts";
import { RunFiles, filesError } from "./run-files.ts";

export interface LabelTrialsRequest {
  readonly root: string;
  readonly model: string;
  /** The probability at or above which a trial counts as an admitted workaround. */
  readonly threshold: number;
  /** The most trials to ask about in one go. */
  readonly limit: number;
  /** The most seconds to spend asking. */
  readonly budgetSeconds: number;
}

export interface Labelled {
  readonly counts: LabelCounts;
  /** Each failed call, with the trial it was for. */
  readonly failures: readonly string[];
}

/** After this many failed calls with nothing labelled, the gateway is taken to be down. */
const GATEWAY_DOWN_AFTER = 5;

export class LabelTrials {
  readonly #files: SuiteFiles;
  readonly #runFiles: RunFiles;
  readonly #gateway: LabelGateway;
  readonly #clock: Clock;

  constructor(files: SuiteFiles, gateway: LabelGateway, clock: Clock) {
    this.#files = files;
    this.#runFiles = new RunFiles(files);
    this.#gateway = gateway;
    this.#clock = clock;
    Object.freeze(this);
  }

  async execute(request: LabelTrialsRequest): Promise<Result<Labelled, DailyRunError>> {
    const store = `${request.root}/${RECORDS}`;
    const trials = await this.#runFiles.rows(`${store}/trials.jsonl`);
    if (trials.isErr()) return Result.err(trials.error);
    const labels = await this.#runFiles.rows(`${store}/labels.jsonl`);
    if (labels.isErr()) return Result.err(labels.error);
    const deadline = this.#clock.now() + request.budgetSeconds * 1000;
    let counts: LabelCounts = { labelled: 0, workarounds: 0, failedCalls: 0, left: 0 };
    const failures: string[] = [];
    for (const trial of unlabelled(trials.value.rows, labels.value.rows)) {
      const record = (await this.#runFiles.object(`${request.root}/${trial.file}`)).filter((present) => wordsOf(present) !== "");
      if (record.isNothing()) continue;
      if (counts.labelled + counts.failedCalls >= request.limit || this.#clock.now() >= deadline) {
        counts = { ...counts, left: counts.left + 1 };
        continue;
      }
      const chance = await this.#decide(request.model, stateOf(record.value));
      if (chance.isErr()) {
        counts = { ...counts, failedCalls: counts.failedCalls + 1 };
        failures.push(`label: ${trial.file}: ${describeLabelGatewayError(chance.error)}`);
        if (counts.failedCalls >= GATEWAY_DOWN_AFTER && counts.labelled === 0) break;
        continue;
      }
      const yes = Maybe.fromNullable(chance.value.get(WORKAROUND)).unwrapOr(0);
      const kept = await this.#files.appendText(`${store}/labels.jsonl`, recordLine(labelRow(trial, request.model, yes, request.threshold)));
      if (kept.isErr()) return Result.err(filesError(kept.error));
      counts = { ...counts, labelled: counts.labelled + 1, workarounds: counts.workarounds + (yes >= request.threshold ? 1 : 0) };
    }
    return Result.ok({ counts, failures });
  }

  async #ask(model: string, state: string, options: typeof OPTIONS): Promise<Result<Probabilities, LabelGatewayError>> {
    return (await this.#gateway.ask(decisionRequest(model, state, options))).andThen((reply) =>
      probabilitiesIn(reply, options).toResult((): LabelGatewayError => ({ kind: "reply-unreadable", detail: "it gives no probability between 0 and 1 for each option" })),
    );
  }

  /** Asks with the options in both orders and averages the answers. */
  async #decide(model: string, state: string): Promise<Result<Probabilities, LabelGatewayError>> {
    const forward = await this.#ask(model, state, OPTIONS);
    if (forward.isErr()) return Result.err(forward.error);
    return (await this.#ask(model, state, OPTIONS.toReversed())).map((backward) => averaged(forward.value, backward, OPTIONS));
  }
}
