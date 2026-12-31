// Reads the whole record store, and the csv files beside it, into the rows the gauges and the
// weekly roll-up are worked out from. A file that is not there holds no rows.

import { Result } from "../../kernel/result.ts";
import { parseCsvRecords } from "../../domain/daily-suite/csv.ts";
import { ledgerRows } from "../../domain/daily-suite/ledger.ts";
import { pooledGates, pooledRuns, pooledSteps, pooledTrials, usageRows } from "../../domain/daily-suite/pooled-records.ts";
import type { RollupInputs } from "../../domain/daily-suite/rollup.ts";
import type { DailyRunError } from "../ports/inbound/daily-run.ts";
import type { SuiteFiles } from "../ports/outbound/suite-files.ts";
import { RECORDS } from "./record-store.ts";
import { RunFiles } from "./run-files.ts";

export interface Pooled extends RollupInputs {
  /** usage.csv as it is, for the seven-day total the token cap is held against. */
  readonly usageCsv: string;
}

export class PooledStore {
  readonly #runFiles: RunFiles;

  constructor(files: SuiteFiles) {
    this.#runFiles = new RunFiles(files);
    Object.freeze(this);
  }

  async read(root: string): Promise<Result<Pooled, DailyRunError>> {
    const rows = async (name: string) => (await this.#runFiles.rows(`${root}/${RECORDS}/${name}.jsonl`)).map((read) => read.rows);
    const read = Result.struct({
      runs: await rows("runs"),
      steps: await rows("steps"),
      trials: await rows("trials"),
      checks: await rows("checks"),
      usageCsv: await this.#runFiles.textOrEmpty(`${root}/usage.csv`),
      ledgerCsv: await this.#runFiles.textOrEmpty(`${root}/ledger.csv`),
    });
    return read.map(({ runs, steps, trials, checks, usageCsv, ledgerCsv }) => {
      const pooled = pooledSteps(steps);
      return { runs: pooledRuns(runs, pooled), steps: pooled, trials: pooledTrials(trials), gates: pooledGates(checks), usage: usageRows(parseCsvRecords(usageCsv).records), ledger: ledgerRows(ledgerCsv), usageCsv };
    });
  }
}
