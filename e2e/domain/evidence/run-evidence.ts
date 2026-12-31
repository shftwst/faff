// Everything the checks read about one finished run, gathered before any check runs.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import type { TicketKey } from "../scenario/ticket.ts";
import type { ScopeEntry } from "./discovered-scope.ts";
import type { EventLog, RunEvent } from "./events.ts";
import type { Forge } from "./forge.ts";
import type { Evidence, EvidenceGap } from "./gap.ts";
import type { GitFacts } from "./git-facts.ts";
import type { Identity } from "./identity.ts";
import type { Invocation } from "./invocation.ts";
import type { Ledger } from "./ledger.ts";
import type { SpecRecords } from "./spec-records.ts";
import type { TicketRunRecords } from "./ticket-records.ts";
import type { Tracker } from "./tracker.ts";
import type { WaveRecord } from "./wave-record.ts";

/**
 * The orchestrator's run folder. A file faff is expected to write is a Maybe inside its Evidence:
 * Nothing means faff did not write it, which a check may count against faff, and a gap means the
 * file is there and cannot be read.
 */
export interface OrchestratorRun {
  readonly name: string;
  readonly ledger: Evidence<Ledger>;
  readonly events: Evidence<EventLog>;
  /** The latest wave's run-done.json. */
  readonly latestWaveRecord: Evidence<Maybe<WaveRecord>>;
  /** The first ticket's discovered-scope.json. */
  readonly discoveredScope: Evidence<Maybe<readonly ScopeEntry[]>>;
  /** discovered-scope-filed.md */
  readonly scopeFilingNote: Evidence<Maybe<string>>;
  readonly tickets: ReadonlyMap<TicketKey, Evidence<TicketRunRecords>>;
}

export interface RunEvidence {
  readonly invocation: Evidence<Invocation>;
  readonly identity: Evidence<Identity>;
  readonly tracker: Evidence<Tracker>;
  readonly forge: Evidence<Forge>;
  readonly run: Evidence<OrchestratorRun>;
  readonly specs: ReadonlyMap<TicketKey, Evidence<SpecRecords>>;
  readonly git: GitFacts;
}

export const ledgerOf = (evidence: RunEvidence): Evidence<Ledger> => evidence.run.andThen((run) => run.ledger);

export const eventLogOf = (evidence: RunEvidence): Evidence<EventLog> => evidence.run.andThen((run) => run.events);

export const eventsOf = (evidence: RunEvidence): Evidence<readonly RunEvent[]> => eventLogOf(evidence).map((log) => log.events);

/** Every event of the run, for a check that claims something never happened: a row that cannot be read could be the event in question. */
export const everyEventOf = (evidence: RunEvidence): Evidence<readonly RunEvent[]> =>
  eventLogOf(evidence).andThen((log) =>
    Maybe.first(log.unreadable).match({
      nothing: (): Evidence<readonly RunEvent[]> => Result.ok(log.events),
      some: (row) => Result.err({ kind: "not-established", fact: "that the event log is complete", obstacle: { kind: "not-recorded", reason: `line ${row.line} cannot be read` } }),
    }),
  );

/** The entry gathered for a ticket. The use case gathers one for every built ticket, so a missing entry is reported and not guessed at. */
export const gatheredFor = <T>(gathered: ReadonlyMap<TicketKey, Result<T, EvidenceGap>>, ticket: TicketKey, what: string): Evidence<T> =>
  Maybe.fromNullable(gathered.get(ticket))
    .toResult((): EvidenceGap => ({ kind: "not-established", fact: `${what} for ${ticket}`, obstacle: { kind: "not-recorded", reason: "nothing was gathered for this ticket" } }))
    .andThen((entry) => entry);

export const ticketRecordsOf = (evidence: RunEvidence, ticket: TicketKey): Evidence<TicketRunRecords> =>
  evidence.run.andThen((run) => gatheredFor(run.tickets, ticket, "the run's records"));

export const specRecordsOf = (evidence: RunEvidence, ticket: TicketKey): Evidence<SpecRecords> => gatheredFor(evidence.specs, ticket, "the spec records");
