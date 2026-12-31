// The `analyse` command: one or more run folders in; the response and usage figures of each, as
// JSON keyed by the folder's name, out.

import path from "node:path";
import { type AnalyseRun, describeAnalyseRunError } from "../../../application/ports/inbound/analyse-run.ts";
import { analysisDocument } from "../../../domain/session/analysis-document.ts";
import { Result } from "../../../kernel/result.ts";
import { jsonFile } from "../../../domain/json/json-text.ts";
import type { CommandOutput } from "./command.ts";
import { EXIT_CODES } from "./score-command.ts";

export const ANALYSE_USAGE =
  "usage: analyse <run folder> [<run folder> ...]\n" + "Prints the response and usage figures of each stored installed run, as JSON keyed by the folder's name.\n";

/** A folder that cannot be analysed is named on standard error, and the others are still printed. */
export const ANALYSE_EXIT_CODES = { analysed: 0, usage: EXIT_CODES.usage, someNotAnalysed: EXIT_CODES.runFolderUnusable } as const;

export class AnalyseCommand {
  readonly #analyseRun: AnalyseRun;

  constructor(analyseRun: AnalyseRun) {
    this.#analyseRun = analyseRun;
    Object.freeze(this);
  }

  async run(args: readonly string[]): Promise<CommandOutput> {
    if (args.length === 0 || args.some((argument) => argument.startsWith("-"))) return { exitCode: ANALYSE_EXIT_CODES.usage, stdout: "", stderr: ANALYSE_USAGE };
    const analysed = await Promise.all(
      args.map(async (runFolder) => (await this.#analyseRun.execute({ runFolder })).map((analysis) => [path.basename(path.resolve(runFolder)), analysisDocument(analysis)] as const)),
    );
    const { values, errors } = Result.partition(analysed);
    return {
      exitCode: errors.length === 0 ? ANALYSE_EXIT_CODES.analysed : ANALYSE_EXIT_CODES.someNotAnalysed,
      stdout: jsonFile(Object.fromEntries(values)),
      stderr: errors.map((error) => `${describeAnalyseRunError(error)}\n`).join(""),
    };
  }
}
