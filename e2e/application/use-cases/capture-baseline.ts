// Captures a baseline file from finished runs at one commit.

import { Result } from "../../kernel/result.ts";
import { type Measured, baselineText, measure, mergeMeasured } from "../../domain/daily-suite/baseline.ts";
import type { CaptureBaseline, CaptureBaselineRequest, ToolError } from "../ports/inbound/daily-tools.ts";
import type { SuiteFiles } from "../ports/outbound/suite-files.ts";
import { RunFiles, nameOf } from "./run-files.ts";

export class CaptureBaselineFromRuns implements CaptureBaseline {
  readonly #files: SuiteFiles;
  readonly #runFiles: RunFiles;

  constructor(files: SuiteFiles) {
    this.#files = files;
    this.#runFiles = new RunFiles(files);
    Object.freeze(this);
  }

  async execute(request: CaptureBaselineRequest): Promise<Result<Measured, ToolError>> {
    const parts: Measured[] = [];
    for (const run of request.runs) {
      const summary = await this.#runFiles.object(`${run}/summary.json`);
      if (summary.isNothing()) return Result.err({ kind: "run-unfinished", run });
      parts.push(measure(nameOf(run), summary.value, await this.#runFiles.stepFiles(request.root, run, summary.value), await this.#runFiles.object(`${run}/ledger.json`)));
    }
    const merged = mergeMeasured(parts);
    return (await this.#files.writeText(request.out, baselineText(merged))).map(() => merged).mapErr((cause): ToolError => ({ kind: "files", cause }));
  }
}
