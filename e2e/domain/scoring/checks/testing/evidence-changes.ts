// Test support: each function returns the evidence with one part changed, and leaves the rest as it was.

import { Result } from "../../../../kernel/result.ts";
import type { RunEvent } from "../../../evidence/events.ts";
import type { Forge, PullRequest } from "../../../evidence/forge.ts";
import type { EvidenceGap } from "../../../evidence/gap.ts";
import type { DeliveryFacts, GitFacts } from "../../../evidence/git-facts.ts";
import type { Invocation } from "../../../evidence/invocation.ts";
import type { Ledger } from "../../../evidence/ledger.ts";
import type { OrchestratorRun, RunEvidence } from "../../../evidence/run-evidence.ts";
import type { SpecRecords } from "../../../evidence/spec-records.ts";
import type { TicketRunRecords } from "../../../evidence/ticket-records.ts";
import type { Issue, Operation, Tracker } from "../../../evidence/tracker.ts";
import type { TicketKey } from "../../../scenario/ticket.ts";
import { numbered } from "./passing-run.ts";

type Change<T> = (value: T) => T;

const changeEntry = <K, V>(entries: ReadonlyMap<K, V>, key: K, change: Change<V>): ReadonlyMap<K, V> =>
  new Map([...entries].map(([each, value]): readonly [K, V] => [each, each === key ? change(value) : value]));

export const changeInvocation = (evidence: RunEvidence, change: Change<Invocation>): RunEvidence => ({ ...evidence, invocation: evidence.invocation.map(change) });

export const changeTracker = (evidence: RunEvidence, change: Change<Tracker>): RunEvidence => ({ ...evidence, tracker: evidence.tracker.map(change) });

export const changeIssue = (evidence: RunEvidence, ticket: TicketKey, change: Change<Issue>): RunEvidence =>
  changeTracker(evidence, (tracker) => ({ ...tracker, issues: changeEntry(tracker.issues, ticket, change) }));

export const changeOperations = (evidence: RunEvidence, change: Change<readonly Operation[]>): RunEvidence =>
  changeTracker(evidence, (tracker) => ({ ...tracker, operations: change(tracker.operations).toSorted((a, b) => a.at - b.at) }));

export const changeForge = (evidence: RunEvidence, change: Change<Forge>): RunEvidence => ({ ...evidence, forge: evidence.forge.map(change) });

/** Changes the pull request whose branch names the ticket. */
export const changePullRequest = (evidence: RunEvidence, ticket: TicketKey, change: Change<PullRequest>): RunEvidence =>
  changeForge(evidence, (forge) => ({
    ...forge,
    pullRequests: forge.pullRequests.map((pullRequest) => (pullRequest.headRefName.unwrapOr("").startsWith(ticket.toLowerCase()) ? change(pullRequest) : pullRequest)),
  }));

export const changeRun = (evidence: RunEvidence, change: Change<OrchestratorRun>): RunEvidence => ({ ...evidence, run: evidence.run.map(change) });

export const changeLedger = (evidence: RunEvidence, change: Change<Ledger>): RunEvidence => changeRun(evidence, (run) => ({ ...run, ledger: run.ledger.map(change) }));

/** The changed events are put back in time order and given line numbers again. */
export const changeEvents = (evidence: RunEvidence, change: Change<readonly RunEvent[]>): RunEvidence =>
  changeRun(evidence, (run) => ({ ...run, events: run.events.map((log) => ({ ...log, events: numbered(change(log.events)) })) }));

export const changeTicketRecords = (evidence: RunEvidence, ticket: TicketKey, change: Change<TicketRunRecords>): RunEvidence =>
  changeRun(evidence, (run) => ({ ...run, tickets: changeEntry(run.tickets, ticket, (records) => records.map(change)) }));

export const changeSpecRecords = (evidence: RunEvidence, ticket: TicketKey, change: Change<SpecRecords>): RunEvidence => ({
  ...evidence,
  specs: changeEntry(evidence.specs, ticket, (records) => records.map(change)),
});

export const changeGit = (evidence: RunEvidence, change: Change<GitFacts>): RunEvidence => ({ ...evidence, git: change(evidence.git) });

export const changeDeliveryFacts = (evidence: RunEvidence, ticket: TicketKey, change: Change<DeliveryFacts>): RunEvidence =>
  changeGit(evidence, (git) => ({ ...git, deliveries: changeEntry(git.deliveries, ticket, change) }));

/** The evidence with the whole run folder, or one of its two central records, replaced by a gap. */
export const withoutRun = (evidence: RunEvidence, gap: EvidenceGap): RunEvidence => ({ ...evidence, run: Result.err(gap) });
export const withoutLedger = (evidence: RunEvidence, gap: EvidenceGap): RunEvidence => changeRun(evidence, (run) => ({ ...run, ledger: Result.err(gap) }));
export const withoutEvents = (evidence: RunEvidence, gap: EvidenceGap): RunEvidence => changeRun(evidence, (run) => ({ ...run, events: Result.err(gap) }));
