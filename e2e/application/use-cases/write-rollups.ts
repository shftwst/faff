// Writes the weekly roll-ups: one markdown and one JSON file for every ISO week the record store
// holds a row for, and latest.md, a copy of the newest week's. Every week is written again each
// time, from the rows alone, so a week that gained rows after it was first written is brought up
// to date, and a week that gained none is written as it was.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { rollupOf, weeksIn } from "../../domain/daily-suite/rollup.ts";
import { rollupDocument, rollupMarkdown } from "../../domain/daily-suite/rollup-report.ts";
import { jsonFile } from "../../domain/json/json-text.ts";
import type { DailyRunError, RollUp, RollUpRequest, RolledUp } from "../ports/inbound/daily-run.ts";
import type { SuiteFiles } from "../ports/outbound/suite-files.ts";
import { PooledStore } from "./pooled-store.ts";
import { filesError } from "./run-files.ts";

export const ROLLUPS = "rollups";

export class WriteRollups implements RollUp {
  readonly #files: SuiteFiles;
  readonly #store: PooledStore;

  constructor(files: SuiteFiles) {
    this.#files = files;
    this.#store = new PooledStore(files);
    Object.freeze(this);
  }

  async execute(request: RollUpRequest): Promise<Result<RolledUp, DailyRunError>> {
    const pooled = await this.#store.read(request.root);
    if (pooled.isErr()) return Result.err(pooled.error);
    const folder = `${request.root}/${ROLLUPS}`;
    const rollups = weeksIn(pooled.value).map((start) => rollupOf(pooled.value, start));
    for (const rollup of rollups) {
      const markdown = await this.#files.writeText(`${folder}/${rollup.week}.md`, `${rollupMarkdown(rollup)}\n`);
      const json = await markdown.andThenAsync(() => this.#files.writeText(`${folder}/${rollup.week}.json`, jsonFile(rollupDocument(rollup))));
      if (json.isErr()) return Result.err(filesError(json.error));
    }
    const newest = Maybe.fromNullable(rollups.at(-1));
    const latest = await newest.match({
      nothing: async () => Result.ok<string, DailyRunError>(folder),
      some: async (rollup) => (await this.#files.writeText(`${folder}/latest.md`, `${rollupMarkdown(rollup)}\n`)).mapErr(filesError),
    });
    return latest.map(() => ({ folder, weeks: rollups.map((rollup) => rollup.week) }));
  }
}
