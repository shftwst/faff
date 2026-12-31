// Pools the record store over a window and writes the findings report. Only runs against main are
// pooled; runs for a pull request are stored but left out.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import type { Measured } from "../../domain/daily-suite/baseline.ts";
import { type Thresholds, classify, parseCheckRow, parseStepRow, parseTrialRow } from "../../domain/daily-suite/findings.ts";
import { type FindingsReport, findingStateDocument, findingsDocument, findingsMarkdown, findingsReport, parseFindingState } from "../../domain/daily-suite/findings-report.ts";
import { parseLabels } from "../../domain/daily-suite/labels.ts";
import { textAt, truthy } from "../../domain/daily-suite/loose.ts";
import { DAY_MS, STAMP_LENGTH, isoWeekOf, stampOf } from "../../domain/daily-suite/run-stamp.ts";
import { jsonFile } from "../../domain/json/json-text.ts";
import type { JsonObject } from "../../domain/json/shapes.ts";
import type { DailyRunError } from "../ports/inbound/daily-run.ts";
import type { Clock } from "../ports/outbound/clock.ts";
import type { SuiteFiles } from "../ports/outbound/suite-files.ts";
import { RECORDS } from "./record-store.ts";
import { RunFiles, filesError } from "./run-files.ts";

export const FINDINGS = "findings";
export const LATEST_FINDINGS = `${FINDINGS}/latest.md`;

export interface WriteFindingsRequest {
  readonly root: string;
  readonly days: number;
  readonly thresholds: Thresholds;
  /** What the baseline file holds, when there is one. */
  readonly baseline: Maybe<Measured>;
}

export class WriteFindings {
  readonly #files: SuiteFiles;
  readonly #runFiles: RunFiles;
  readonly #clock: Clock;

  constructor(files: SuiteFiles, clock: Clock) {
    this.#files = files;
    this.#runFiles = new RunFiles(files);
    this.#clock = clock;
    Object.freeze(this);
  }

  async execute(request: WriteFindingsRequest): Promise<Result<FindingsReport, DailyRunError>> {
    const now = this.#clock.now();
    const since = stampOf(now - request.days * DAY_MS);
    const store = `${request.root}/${RECORDS}`;
    const inWindow = (row: JsonObject): boolean => textAt(row, "run").filter((run) => run.slice(0, STAMP_LENGTH) >= since).isSome() && !truthy(row["pr"]);
    const load = async (name: string) => (await this.#runFiles.rows(`${store}/${name}.jsonl`)).map((read) => ({ rows: read.rows.filter(inWindow), unreadable: read.unreadable }));
    const [trials, steps, checks, labels] = [await load("trials"), await load("steps"), await load("checks"), await this.#runFiles.rows(`${store}/labels.jsonl`)];
    const loaded = Result.struct({ trials, steps, checks, labels });
    if (loaded.isErr()) return Result.err(loaded.error);
    const parsed = { trials: loaded.value.trials.rows.map(parseTrialRow), steps: loaded.value.steps.rows.map(parseStepRow), checks: loaded.value.checks.rows };
    // A check row left out on purpose (it could not be scored) is not an unreadable one.
    const unparsed = [...parsed.trials, ...parsed.steps].filter((row) => row.isNothing()).length;
    const classified = classify({ trials: Maybe.values(parsed.trials), steps: Maybe.values(parsed.steps), checks: Maybe.values(parsed.checks.map(parseCheckRow)), labels: parseLabels(loaded.value.labels.rows), baseline: request.baseline }, request.thresholds);
    const folder = `${request.root}/${FINDINGS}`;
    const previous = (await this.#runFiles.object(`${folder}/state.json`)).map(parseFindingState).unwrapOr(new Map());
    const report = findingsReport(classified, previous, now, {
      days: request.days,
      trialCount: parsed.trials.length,
      runCount: new Set(Maybe.values(parsed.steps).map((step) => step.run)).size,
      unreadableRows: unparsed + loaded.value.trials.unreadable + loaded.value.steps.unreadable + loaded.value.checks.unreadable + loaded.value.labels.unreadable,
    });
    for (const name of [isoWeekOf(now), "latest"]) {
      const markdown = await this.#files.writeText(`${folder}/${name}.md`, `${findingsMarkdown(report)}\n`);
      const json = await markdown.andThenAsync(() => this.#files.writeText(`${folder}/${name}.json`, jsonFile(findingsDocument(report))));
      if (json.isErr()) return Result.err(filesError(json.error));
    }
    return (await this.#files.writeText(`${folder}/state.json`, jsonFile(findingStateDocument(report)))).map(() => report).mapErr(filesError);
  }
}
