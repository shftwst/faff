// Writes the run's gauges for a Prometheus textfile collector, when the settings name a folder.
// The gauges are read back out of the record store, so they say what the store says.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import type { Measured } from "../../domain/daily-suite/baseline.ts";
import { METRICS_FILE, baselineTime, prometheusText, samples } from "../../domain/daily-suite/metrics.ts";
import { usedInWindow } from "../../domain/daily-suite/usage.ts";
import type { DailyRunError } from "../ports/inbound/daily-run.ts";
import type { Clock } from "../ports/outbound/clock.ts";
import type { MetricsSink } from "../ports/outbound/metrics-sink.ts";
import type { SuiteFiles } from "../ports/outbound/suite-files.ts";
import { PooledStore } from "./pooled-store.ts";
import { RunFiles, filesError } from "./run-files.ts";
import { FINDINGS } from "./write-findings.ts";

export interface WriteMetricsRequest {
  readonly root: string;
  /** The folder a collector reads. Nothing writes no file. */
  readonly folder: Maybe<string>;
  readonly tokenCap: number;
  /** The baseline file's name and what it holds, when the settings name one that can be read. */
  readonly baseline: Maybe<{ readonly file: string; readonly measured: Measured }>;
}

export class WriteMetrics {
  readonly #runFiles: RunFiles;
  readonly #store: PooledStore;
  readonly #sink: MetricsSink;
  readonly #clock: Clock;

  constructor(files: SuiteFiles, sink: MetricsSink, clock: Clock) {
    this.#runFiles = new RunFiles(files);
    this.#store = new PooledStore(files);
    this.#sink = sink;
    this.#clock = clock;
    Object.freeze(this);
  }

  /** The file written, or Nothing when no folder is set. */
  async execute(request: WriteMetricsRequest): Promise<Result<Maybe<string>, DailyRunError>> {
    if (request.folder.isNothing()) return Result.ok(Maybe.nothing());
    const pooled = await this.#store.read(request.root);
    if (pooled.isErr()) return Result.err(pooled.error);
    const now = this.#clock.now();
    const text = prometheusText(
      samples({
        now,
        runs: pooled.value.runs,
        trials: pooled.value.trials,
        gates: pooled.value.gates,
        tokensUsed: usedInWindow(pooled.value.usageCsv, now).tokens,
        tokenCap: request.tokenCap,
        findings: await this.#runFiles.object(`${request.root}/${FINDINGS}/latest.json`),
        baselineAt: request.baseline.andThen((baseline) => baselineTime(baseline.file, baseline.measured)),
        ledger: Maybe.fromNullable(pooled.value.ledger.at(-1)).map((row) => row.counters),
      }),
    );
    const file = `${request.folder.value.replace(/\/+$/, "")}/${METRICS_FILE}`;
    return (await this.#sink.publish(file, text)).map(() => Maybe.some(file)).mapErr(filesError);
  }
}
