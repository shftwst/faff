// Reads a run folder's records through the RunStore and parses each into its evidence type.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { parseDiscoveredScope } from "../../domain/evidence/discovered-scope.ts";
import { type EventLog, parseEventLog } from "../../domain/evidence/events.ts";
import type { Evidence, EvidenceGap } from "../../domain/evidence/gap.ts";
import { parseLedger } from "../../domain/evidence/ledger.ts";
import type { ParseError } from "../../domain/evidence/parse-error.ts";
import type { OrchestratorRun } from "../../domain/evidence/run-evidence.ts";
import { type RunCandidate, selectOrchestratorRun } from "../../domain/evidence/run-selection.ts";
import { type CapturedSpec, type SpecRecords, parsePrepMarker } from "../../domain/evidence/spec-records.ts";
import { type TicketRunRecords, parseHumanOnlyRecord, parseMergeRecord } from "../../domain/evidence/ticket-records.ts";
import { type WaveRecord, latestWaveFolder, parseWaveRecord } from "../../domain/evidence/wave-record.ts";
import type { Scenario } from "../../domain/scenario/scenario.ts";
import type { TicketKey } from "../../domain/scenario/ticket.ts";
import type { FolderEntry, RunFile, RunStore, StoreError } from "../ports/outbound/run-store.ts";
import { describeCapturedSpec } from "./captured-spec.ts";
import { everyTicket } from "./every-ticket.ts";
import type { RunLayout } from "./run-layout.ts";

type Parser<T> = (source: string, text: string) => Result<T, ParseError>;

const gapFor = (error: StoreError): EvidenceGap =>
  error.kind === "not-found" ? { kind: "file-missing", source: error.path } : { kind: "file-unreadable", source: error.path, detail: error.detail };

/** A file that is not there reads as Nothing. Any other failure to read it is a gap. */
const absentAsNothing = <T>(read: Result<T, StoreError>): Evidence<Maybe<T>> =>
  read.match({
    ok: (value) => Result.ok(Maybe.some(value)),
    err: (error): Evidence<Maybe<T>> => (error.kind === "not-found" ? Result.ok(Maybe.nothing()) : Result.err(gapFor(error))),
  });

/** The event log never fails to parse as a whole: a row that cannot be read is kept in the log as such. */
const readEventLog: Parser<EventLog> = (source, text) => Result.ok(parseEventLog(source, text));

const folderNames = (entries: readonly FolderEntry[]): readonly string[] => entries.filter((entry) => entry.isFolder).map((entry) => entry.name);

export class RunRecordsReader {
  readonly #store: RunStore;

  constructor(store: RunStore) {
    this.#store = store;
    Object.freeze(this);
  }

  /** A record the harness writes. Its absence is a gap. */
  async required<T>(file: RunFile, parse: Parser<T>): Promise<Evidence<T>> {
    const text = await this.#store.readText(file);
    return text.mapErr(gapFor).andThen((content) => parse(file.path, content));
  }

  /** A record faff is expected to write. Its absence is Nothing, for a check to judge. */
  async optional<T>(file: RunFile, parse: Parser<T>): Promise<Evidence<Maybe<T>>> {
    const text = absentAsNothing(await this.#store.readText(file));
    return text.andThen((content) =>
      content.match({
        nothing: (): Evidence<Maybe<T>> => Result.ok(Maybe.nothing()),
        some: (present) => parse(file.path, present).map((value) => Maybe.some(value)),
      }),
    );
  }

  async specRecords(layout: RunLayout, tickets: readonly TicketKey[]): Promise<ReadonlyMap<TicketKey, Evidence<SpecRecords>>> {
    return everyTicket(tickets, async (ticket) =>
      Result.struct({
        prepMarker: await this.optional(layout.prepMarker(ticket), parsePrepMarker),
        capturedSpec: await this.#capturedSpec(layout.capturedSpec(ticket)),
      }),
    );
  }

  async #capturedSpec(file: RunFile): Promise<Evidence<Maybe<CapturedSpec>>> {
    const bytes = absentAsNothing(await this.#store.readBytes(file));
    if (bytes.isErr()) return Result.err(bytes.error);
    if (bytes.value.isNothing()) return Result.ok(Maybe.nothing());
    return Result.ok(Maybe.some(await describeCapturedSpec(bytes.value.value)));
  }

  /** The one folder under .faff/runs that is the orchestrator's run, with the records it holds. */
  async orchestratorRun(layout: RunLayout, scenario: Scenario, tickets: readonly TicketKey[]): Promise<Evidence<OrchestratorRun>> {
    const candidates = await this.#candidates(layout);
    const selected = candidates.andThen((found) => selectOrchestratorRun(layout.runs().path, found, scenario));
    return selected.andThenAsync(async (run) => Result.ok(await this.#records(layout, scenario, tickets, run)));
  }

  async #candidates(layout: RunLayout): Promise<Evidence<readonly RunCandidate[]>> {
    const folders = await this.#runFolders(layout);
    return folders.andThenAsync(async (names) => Result.ok(Maybe.values(await Promise.all(names.map((name) => this.#candidate(layout, name))))));
  }

  /**
   * The folders under .faff/runs. A working copy with no runs folder has no runs, which counts
   * against faff. A run folder with no working copy at all is missing its evidence, which is a gap.
   */
  async #runFolders(layout: RunLayout): Promise<Evidence<readonly string[]>> {
    const runs = await this.#store.list(layout.runs());
    if (runs.isOk()) return Result.ok(folderNames(runs.value));
    if (runs.error.kind !== "not-found") return Result.err(gapFor(runs.error));
    const workingCopy = await this.#store.list(layout.repository());
    return workingCopy.mapErr(gapFor).map(() => []);
  }

  /** A folder is a candidate only when it holds a run ledger, readable or not. */
  async #candidate(layout: RunLayout, name: string): Promise<Maybe<RunCandidate>> {
    const ledgerFile = layout.ledger(name);
    const ledgerText = await this.#store.readText(ledgerFile);
    if (ledgerText.isErr() && ledgerText.error.kind === "not-found") return Maybe.nothing();
    return Maybe.some({
      name,
      ledger: ledgerText.mapErr(gapFor).andThen((text) => parseLedger(ledgerFile.path, text)),
      events: await this.required(layout.events(name), readEventLog),
    });
  }

  async #records(layout: RunLayout, scenario: Scenario, tickets: readonly TicketKey[], run: RunCandidate): Promise<OrchestratorRun> {
    return {
      name: run.name,
      ledger: run.ledger,
      events: run.events,
      latestWaveRecord: await this.#latestWaveRecord(layout, run.name),
      discoveredScope: await this.optional(layout.discoveredScope(run.name, scenario.tickets.first), parseDiscoveredScope),
      scopeFilingNote: await this.optional(layout.scopeFilingNote(run.name), (_source, text) => Result.ok(text)),
      tickets: await everyTicket(tickets, (ticket) => this.#ticketRecords(layout, run.name, ticket)),
    };
  }

  async #ticketRecords(layout: RunLayout, run: string, ticket: TicketKey): Promise<Evidence<TicketRunRecords>> {
    return Result.struct({
      mergeRecord: await this.optional(layout.mergeRecord(run, ticket), parseMergeRecord),
      humanOnly: await this.optional(layout.humanOnlyChecks(run, ticket), parseHumanOnlyRecord),
    });
  }

  async #latestWaveRecord(layout: RunLayout, run: string): Promise<Evidence<Maybe<WaveRecord>>> {
    const listing = await this.#store.list(layout.run(run));
    if (listing.isErr()) return Result.err(gapFor(listing.error));
    const latest = latestWaveFolder(folderNames(listing.value));
    if (latest.isNothing()) return Result.ok(Maybe.nothing());
    const wave = latest.value;
    return this.optional(layout.waveRecord(run, wave), (source, text) => parseWaveRecord(source, wave, text));
  }
}
