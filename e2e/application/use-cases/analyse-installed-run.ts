// Works out the response and usage figures of one stored run: reads its records through the run
// store, then asks the pure rules. A line that cannot be read is named in the result and the rest
// is still counted; a whole record that cannot be read stops the analysis with the reason.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import type { RunEvent } from "../../domain/evidence/events.ts";
import { parseForge } from "../../domain/evidence/forge.ts";
import { type EvidenceGap, gapFor } from "../../domain/evidence/gap.ts";
import type { ParseError } from "../../domain/json/parse-error.ts";
import { parseJson } from "../../domain/json/parse.ts";
import type { OrchestratorRun } from "../../domain/evidence/run-evidence.ts";
import { anObject } from "../../domain/json/shapes.ts";
import type { Scenario } from "../../domain/scenario/scenario.ts";
import { groupResponses } from "../../domain/session/analysis.ts";
import type { RunAnalysis } from "../../domain/session/analysis-document.ts";
import { documentOf, fieldOf, itemsOf, textOf } from "../../domain/json/document-value.ts";
import { type RecordedRow, parseRecordedRow } from "../../domain/session/recorded-row.ts";
import { requestMetrics } from "../../domain/session/request-metrics.ts";
import { type SavedCall, backfillMarkers, joinRows } from "../../domain/session/responses.ts";
import type { ToolVocabulary } from "../../domain/session/tool-vocabulary.ts";
import { usageCoverage } from "../../domain/session/usage.ts";
import type { Document, DocumentValue } from "../../domain/json/document.ts";
import type { AnalyseRun, AnalyseRunError, AnalyseRunRequest } from "../ports/inbound/analyse-run.ts";
import type { RunFile, RunStore } from "../ports/outbound/run-store.ts";
import { RunLayout } from "./run-layout.ts";
import { RunRecordsReader } from "./run-records-reader.ts";

export interface AnalyseInstalledRunDependencies {
  readonly scenario: Scenario;
  readonly store: RunStore;
  /** The names the harness that made the run gives its tools. */
  readonly tools: ToolVocabulary;
}

/** The fields of the run's own records that are repeated beside the figures. */
const REPEATED_FIELDS = ["pass", "verdict", "checks", "turns", "usage", "model_usage", "revision", "terminal", "returncode", "run_metrics"] as const;

const MERGED = "MERGED";
const WAVE_FOLDER = /^wave-([1-9][0-9]*)$/;

const waveNumber = (folderName: string): Maybe<number> =>
  Maybe.fromNullable(WAVE_FOLDER.exec(folderName))
    .andThen((match) => Maybe.fromNullable(match[1]))
    .map(Number);

interface Rows {
  readonly rows: readonly RecordedRow[];
  readonly unreadable: readonly number[];
}

const readRows = (source: string, text: string): Rows => {
  const lines = text.split("\n").map((line, index) => ({ line, number: index + 1 }));
  const parsed = lines.filter(({ line }) => line.trim() !== "").map(({ line, number }) => parseRecordedRow(`${source} line ${number}`, line).mapErr(() => number));
  const { values, errors } = Result.partition(parsed);
  return { rows: values, unreadable: errors };
};

const absent: DocumentValue = Maybe.nothing<DocumentValue>();

const savedCalls = (session: Maybe<Document>): readonly SavedCall[] =>
  itemsOf(session.andThen((record) => fieldOf(record, "tools")).unwrapOr(absent)).map((call) => ({
    tool: fieldOf(call, "tool").andThen(textOf),
    parent: fieldOf(call, "parent_tool_use_id").andThen(textOf),
    command: fieldOf(call, "input").andThen((input) => fieldOf(input, "command")).andThen(textOf).unwrapOr(""),
  }));

const repeated = (record: Document): Document =>
  Object.fromEntries(Maybe.values(REPEATED_FIELDS.map((name) => Maybe.fromNullable(record[name]).map((value) => [name, value] as const))));

interface RunRecords {
  readonly name: Maybe<string>;
  readonly events: readonly RunEvent[];
  readonly unreadableEvents: readonly number[];
  readonly shipped: readonly string[];
  readonly waves: readonly number[];
}

const NO_RUN: RunRecords = { name: Maybe.nothing(), events: [], unreadableEvents: [], shipped: [], waves: [] };

export class AnalyseInstalledRun implements AnalyseRun {
  readonly #scenario: Scenario;
  readonly #store: RunStore;
  readonly #tools: ToolVocabulary;
  readonly #records: RunRecordsReader;

  constructor(dependencies: AnalyseInstalledRunDependencies) {
    this.#scenario = dependencies.scenario;
    this.#store = dependencies.store;
    this.#tools = dependencies.tools;
    this.#records = new RunRecordsReader(dependencies.store);
    Object.freeze(this);
  }

  async execute(request: AnalyseRunRequest): Promise<Result<RunAnalysis, AnalyseRunError>> {
    const { runFolder } = request;
    const layout = new RunLayout(runFolder);
    const unreadable = (cause: EvidenceGap): AnalyseRunError => ({ kind: "record-unreadable", runFolder, cause });
    const read = Result.struct({
      timeline: await this.#required(runFolder, layout.responses()),
      forge: (await this.#required(runFolder, layout.forge())).andThen((text) => parseForge(layout.forge().path, text).mapErr(unreadable)),
      session: await this.#optionalRecord(runFolder, layout.session()),
      workflow: await this.#optionalRecord(runFolder, layout.workflow()),
      invocation: await this.#optionalRecord(runFolder, layout.invocation()),
      run: await this.#run(runFolder, layout),
    });
    return read.map(({ timeline, forge, session, workflow, invocation, run }) => {
      const { rows, unreadable: unreadableRows } = readRows(layout.responses().path, timeline);
      const rules = { team: this.#scenario.team, tools: this.#tools };
      const responses = backfillMarkers(rules, rows, joinRows(rows), savedCalls(session));
      const sessionField = (name: string): DocumentValue => session.andThen((record) => fieldOf(record, name)).unwrapOr(absent);
      const named = (name: string, record: Maybe<Document>): Maybe<readonly [string, Document]> => record.map((present) => [name, repeated(present)] as const);
      return {
        usageCoverage: usageCoverage(responses, sessionField("usage"), sessionField("model_usage")),
        responses: groupResponses(this.#scenario, this.#tools, responses, run.events),
        records: new Map(Maybe.values([named("workflow", workflow), named("session", session), named("invocation", invocation)])),
        merges: forge.pullRequests.filter((pullRequest) => pullRequest.state.map((state) => state === MERGED).unwrapOr(false)).length,
        requestMetrics: requestMetrics(this.#tools, responses, run.events, run.waves, run.shipped),
        run: run.name,
        unreadable: { responses: unreadableRows, events: run.unreadableEvents },
      };
    });
  }

  async #required(runFolder: string, file: RunFile): Promise<Result<string, AnalyseRunError>> {
    return (await this.#store.readText(file)).mapErr(
      (error): AnalyseRunError => (error.kind === "not-found" ? { kind: "record-missing", runFolder, record: file.path } : { kind: "record-unreadable", runFolder, cause: gapFor(error) }),
    );
  }

  /** A record that is not there is Nothing. One that is there must be a JSON object. */
  async #optionalRecord(runFolder: string, file: RunFile): Promise<Result<Maybe<Document>, AnalyseRunError>> {
    const text = await this.#store.readText(file);
    if (text.isErr()) return text.error.kind === "not-found" ? Result.ok(Maybe.nothing()) : Result.err({ kind: "record-unreadable", runFolder, cause: gapFor(text.error) });
    return parseJson(file.path, text.value)
      .andThen((json) => anObject.narrow(json).toResult((): ParseError => ({ kind: "wrong-type", source: file.path, field: "the document", expected: "an object" })))
      .map((object) => Maybe.some(documentOf(object)))
      .mapErr((cause): AnalyseRunError => ({ kind: "record-unreadable", runFolder, cause }));
  }

  /** The orchestrator's run, chosen by the rule the scorer uses. A run folder with no such run still has figures: its responses fall outside any phase or wave. */
  async #run(runFolder: string, layout: RunLayout): Promise<Result<RunRecords, AnalyseRunError>> {
    const found = await this.#records.orchestratorRun(layout, this.#scenario, []);
    if (found.isOk()) return this.#runRecords(runFolder, layout, found.value);
    return this.#withoutRun(runFolder, found.error);
  }

  #withoutRun(runFolder: string, gap: EvidenceGap): Result<RunRecords, AnalyseRunError> {
    if (gap.kind === "no-orchestrator-run" || gap.kind === "file-missing") return Result.ok(NO_RUN);
    if (gap.kind === "several-orchestrator-runs") return Result.err({ kind: "several-runs", runFolder, runs: gap.runs });
    return Result.err({ kind: "record-unreadable", runFolder, cause: gap });
  }

  async #runRecords(runFolder: string, layout: RunLayout, run: OrchestratorRun): Promise<Result<RunRecords, AnalyseRunError>> {
    const unreadable = (cause: EvidenceGap): AnalyseRunError => ({ kind: "record-unreadable", runFolder, cause });
    const events = run.events.orElse((gap) => (gap.kind === "file-missing" ? Result.ok({ events: [], unreadable: [] }) : Result.err(gap)));
    const folders = (await this.#store.list(layout.run(run.name))).mapErr((error) => unreadable(gapFor(error)));
    return Result.struct({ ledger: run.ledger.mapErr(unreadable), log: events.mapErr(unreadable), folders }).map(({ ledger, log, folders: entries }) => ({
      name: Maybe.some(run.name),
      events: log.events,
      unreadableEvents: log.unreadable.map((row) => row.line),
      shipped: [...ledger.outcomes.unwrapOr(new Map<string, string>())].filter(([, outcome]) => outcome === this.#scenario.outcomeWhenShipped).map(([issue]) => issue),
      waves: entries
        .filter((entry) => entry.isFolder)
        .flatMap((entry) => Maybe.values([waveNumber(entry.name)]))
        .toSorted((one, other) => one - other),
    }));
  }
}
