// Copies finished runs into the record store, so results outlive the run folders. A run is read
// once, after its summary.json exists; a run without one is still running, or was cut short, and is
// looked at again next time.

import { Result } from "../../kernel/result.ts";
import { recordLine, runRows } from "../../domain/daily-suite/records.ts";
import type { DailyRunError } from "../ports/inbound/daily-run.ts";
import type { SuiteFiles } from "../ports/outbound/suite-files.ts";
import { RunFiles, filesError } from "./run-files.ts";

export const RECORDS = "records";
const INGESTED = "ingested.txt";

export class RecordStore {
  readonly #files: SuiteFiles;
  readonly #runFiles: RunFiles;

  constructor(files: SuiteFiles) {
    this.#files = files;
    this.#runFiles = new RunFiles(files);
    Object.freeze(this);
  }

  /** Reads every finished run not yet in the store, and gives back how many it read. */
  async ingest(root: string): Promise<Result<number, DailyRunError>> {
    const store = `${root}/${RECORDS}`;
    const runs = (await this.#files.list(`${root}/runs`)).orElse((error) => (error.kind === "not-found" ? Result.ok([]) : Result.err(filesError(error))));
    if (runs.isErr()) return Result.err(runs.error);
    const done = await this.#runFiles.textOrEmpty(`${store}/${INGESTED}`);
    if (done.isErr()) return Result.err(done.error);
    const read = new Set(done.value.split(/\s+/));
    let added = 0;
    for (const run of runs.value.filter((item) => item.isFolder && !read.has(item.name))) {
      const folder = `${root}/runs/${run.name}`;
      const summary = await this.#runFiles.object(`${folder}/summary.json`);
      if (summary.isNothing()) continue;
      const rows = runRows(run.name, summary.value, await this.#runFiles.stepFiles(root, folder, summary.value));
      for (const [name, items] of [["runs", [rows.run]], ["trials", rows.trials], ["steps", rows.steps], ["checks", rows.checks]] as const) {
        const appended = await this.#files.appendText(`${store}/${name}.jsonl`, items.map(recordLine).join(""));
        if (appended.isErr()) return Result.err(filesError(appended.error));
      }
      const marked = await this.#files.appendText(`${store}/${INGESTED}`, `${run.name}\n`);
      if (marked.isErr()) return Result.err(filesError(marked.error));
      added += 1;
    }
    return Result.ok(added);
  }
}
