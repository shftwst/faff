// Reads what a run folder holds, in the shapes the pure rules take. A file that is absent or is
// not a JSON object is Nothing: the rules say what that means for each record.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { objectIn, objectsAt, objectsInLines, textAt } from "../../domain/daily-suite/loose.ts";
import { type StepFiles, isInstalledStep, isTrialStep } from "../../domain/daily-suite/records.ts";
import { type RunContext, type RunState, RUN_STATE_FILE, STEP_LOG_FILE, parseRunState, runStateDocument } from "../../domain/daily-suite/run-state.ts";
import { pullRequestOf } from "../../domain/daily-suite/run-stamp.ts";
import { type StepRecord, stepLine } from "../../domain/daily-suite/step.ts";
import type { StepEvidence } from "../../domain/daily-suite/summary.ts";
import { jsonFile } from "../../domain/json/json-text.ts";
import type { JsonObject } from "../../domain/json/shapes.ts";
import type { DailyRunError } from "../ports/inbound/daily-run.ts";
import type { FilesError, SuiteFiles } from "../ports/outbound/suite-files.ts";

export const nameOf = (folder: string): string => folder.slice(folder.replace(/\/+$/, "").lastIndexOf("/") + 1).replace(/\/+$/, "");

export const filesError = (cause: FilesError): DailyRunError => ({ kind: "files", cause });

export class RunFiles {
  readonly #files: SuiteFiles;

  constructor(files: SuiteFiles) {
    this.#files = files;
    Object.freeze(this);
  }

  /** A file's text, or Nothing when it is not there or cannot be read. */
  async text(path: string): Promise<Maybe<string>> {
    return (await this.#files.readText(path)).toMaybe();
  }

  /** A file's text, with a file that is not there read as empty. Any other failure is an error. */
  async textOrEmpty(path: string): Promise<Result<string, DailyRunError>> {
    return (await this.#files.readText(path)).orElse((error) => (error.kind === "not-found" ? Result.ok("") : Result.err(filesError(error))));
  }

  async object(path: string): Promise<Maybe<JsonObject>> {
    return (await this.text(path)).andThen(objectIn);
  }

  async state(run: string): Promise<Result<RunState, DailyRunError>> {
    const text = await this.#files.readText(`${run}/${RUN_STATE_FILE}`);
    return text.mapErr(filesError).andThen((present) => parseRunState(RUN_STATE_FILE, present).mapErr((cause): DailyRunError => ({ kind: "run-state-unreadable", cause })));
  }

  /** What is known of a run whose state cannot be read: the pull request in its name, and nothing else. */
  contextFromName(run: string): RunContext {
    return { candidate: pullRequestOf(nameOf(run)), commit: Maybe.nothing(), control: Maybe.nothing(), note: Maybe.nothing(), tiers: Maybe.nothing() };
  }

  async saveState(run: string, state: RunState): Promise<Result<RunState, DailyRunError>> {
    return (await this.#files.writeText(`${run}/${RUN_STATE_FILE}`, jsonFile(runStateDocument(state)))).map(() => state).mapErr(filesError);
  }

  async recordStep(run: string, step: StepRecord): Promise<Result<StepRecord, DailyRunError>> {
    return (await this.#files.appendText(`${run}/${STEP_LOG_FILE}`, stepLine(step))).map(() => step).mapErr(filesError);
  }

  /** What a step left for its one-line detail. */
  async evidence(run: string, step: string): Promise<StepEvidence> {
    return {
      log: await this.text(`${run}/${step}.log`),
      ledger: await this.object(`${run}/ledger.json`),
      trialSummary: await this.object(`${run}/${step}/summary.json`),
      workflow: await this.object(`${run}/${step}/workflow.json`),
      suiteReport: await this.object(`${run}/workflow-suite/report.json`),
    };
  }

  /** The trial records below a step's folder, each named by its path from the suite's root. */
  async trialRecords(root: string, run: string, step: string): Promise<readonly { readonly path: string; readonly record: JsonObject }[]> {
    const folder = `${run}/${step}/trials`;
    const names = (await this.#files.filesBelow(folder)).unwrapOr(() => []).filter((name) => name.endsWith(".json"));
    const read = await Promise.all(names.map(async (name) => (await this.object(`${folder}/${name}`)).map((record) => ({ path: `${folder}/${name}`.slice(root.length + 1), record }))));
    return Maybe.values(read);
  }

  /** What the steps of a finished run left, by step name, for the steps that leave records. */
  async stepFiles(root: string, run: string, summary: JsonObject): Promise<ReadonlyMap<string, StepFiles>> {
    const names = objectsAt(summary, "steps").flatMap((step) => textAt(step, "name").match({ some: (name) => [name], nothing: () => [] }));
    const entries = await Promise.all(
      names
        .filter((name) => isTrialStep(name) || isInstalledStep(name))
        .map(async (name) => [name, { summary: await this.object(`${run}/${name}/summary.json`), trials: await this.trialRecords(root, run, name), workflow: await this.object(`${run}/${name}/workflow.json`) }] as const),
    );
    return new Map(entries);
  }

  /** The rows of a file of JSON lines. A file that is not there holds none. */
  async rows(path: string): Promise<Result<{ readonly rows: readonly JsonObject[]; readonly unreadable: number }, DailyRunError>> {
    return (await this.textOrEmpty(path)).map(objectsInLines);
  }
}
