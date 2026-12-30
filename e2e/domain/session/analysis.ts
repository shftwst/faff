// Where a run's responses went: by who made them, in which phase, for which tickets, and which
// neighbouring responses did the same kind of small work and might have been one.

import { Maybe } from "../../kernel/maybe.ts";
import type { RunEvent } from "../evidence/events.ts";
import type { Instant } from "../evidence/instant.ts";
import type { Scenario } from "../scenario/scenario.ts";
import { groupedBy } from "./grouping.ts";
import type { RecordedResponse } from "./responses.ts";
import type { TimelineCall } from "./timeline.ts";
import { type ToolVocabulary, isNamed } from "./tool-vocabulary.ts";
import { type Totals, isWorker, totalsOf } from "./usage.ts";

const PHASE_STARTED_BY: ReadonlyMap<string, string> = new Map([
  ["prep-start", "prep"],
  ["issue-admitted", "admission"],
  ["build-start", "build"],
  ["discovered-scope-filed", "discovery/re-entry"],
  ["run-end", "close"],
]);

const BEFORE_ANY_PHASE = "startup";

/** Kinds of shell command that keep the run's own records. */
const BOOKKEEPING: readonly string[] = ["sentry", "checkpoint", "heartbeat", "run-ledger", "decision-capture"];

interface PhaseStart {
  readonly at: Instant;
  readonly phase: string;
}

const phaseStarts = (events: readonly RunEvent[]): readonly PhaseStart[] =>
  events.flatMap((event) => Maybe.fromNullable(PHASE_STARTED_BY.get(event.type)).match({ some: (phase) => [{ at: event.at, phase }], nothing: () => [] }));

/** The phase begun by the last event in the log that is not later than `at`. */
const phaseAt = (starts: readonly PhaseStart[], at: Instant): string =>
  Maybe.fromNullable(starts.findLast((start) => start.at <= at))
    .map((start) => start.phase)
    .unwrapOr(BEFORE_ANY_PHASE);

/** Which group of the scenario's tickets a response worked for. */
const scopeOf = (scenario: Scenario, keys: ReadonlySet<string>): string => {
  const { first, dependent, independent, followUp, blocked, humanBlocker } = scenario.tickets;
  const shared = [first, dependent, ...independent];
  const only = (ticket: string): boolean => keys.size === 1 && keys.has(ticket);
  if (keys.size > 0 && [...keys].every((key) => shared.includes(key))) return "shared";
  if (only(followUp)) return "extra";
  if (only(blocked) || only(humanBlocker)) return "blocked";
  return "mixed/unassigned";
};

const named = (names: readonly string[], call: TimelineCall): boolean => call.name.map((name) => isNamed(names, name)).unwrapOr(false);

/** The kind of small work a call does, when it is one of the kinds worth counting. */
const kindOf = (tools: ToolVocabulary, call: TimelineCall): string => {
  if (named(tools.trackerReads, call)) return "tracker reads";
  if (named(tools.taskBookkeeping, call)) return "task bookkeeping";
  if (named(tools.fileRead, call)) return "file reads";
  if (named(tools.shell, call) && call.categories.some((category) => BOOKKEEPING.includes(category))) return "workflow bookkeeping";
  return "";
};

/** The one kind every call of a response shares, or "" when its calls differ, are of no counted kind, or there are none. */
const soleKind = (tools: ToolVocabulary, response: RecordedResponse): string => {
  const kinds = new Set(response.calls.map((call) => kindOf(tools, call)));
  return kinds.size === 1 ? Maybe.first([...kinds]).unwrapOr("") : "";
};

interface Dispatch {
  readonly owner: RecordedResponse;
  readonly call: TimelineCall;
}

/** Each dispatch by the id of its call. When an id is reused, the last response to use it owns it. */
const dispatchesOf = (tools: ToolVocabulary, responses: readonly RecordedResponse[]): ReadonlyMap<string, Dispatch> =>
  new Map(
    responses.flatMap((owner) =>
      Maybe.values(owner.calls.filter((call) => named(tools.dispatch, call)).map((call) => call.id.map((id) => [id, { owner, call }] as const))),
    ),
  );

/** The tickets named by the dispatches above a response, nearest first. `followed` holds the dispatches already taken, so a chain that loops is followed once. */
const issuesAbove = (dispatches: ReadonlyMap<string, Dispatch>, response: RecordedResponse, followed: ReadonlySet<string>): readonly string[] =>
  response.parent
    .filter((parent) => parent !== "" && !followed.has(parent))
    .andThen((parent) => Maybe.fromNullable(dispatches.get(parent)).map((dispatch) => [...dispatch.call.issues, ...issuesAbove(dispatches, dispatch.owner, new Set([...followed, parent]))]))
    .unwrapOr([]);

/** The tickets named by the dispatches a response was made under. */
const inheritedIssues = (dispatches: ReadonlyMap<string, Dispatch>, response: RecordedResponse): readonly string[] => issuesAbove(dispatches, response, new Set());

interface Placed {
  readonly response: RecordedResponse;
  readonly phase: string;
  readonly groups: readonly string[];
  readonly kind: string;
  /** The model context the response belongs to: the orchestrator's, or one worker's. */
  readonly context: string;
}

const placed = (scenario: Scenario, tools: ToolVocabulary, starts: readonly PhaseStart[], dispatches: ReadonlyMap<string, Dispatch>, response: RecordedResponse): Placed => {
  const actor = isWorker(response) ? "worker" : "parent";
  const phase = phaseAt(starts, response.at);
  const keys = new Set([...response.calls.flatMap((call) => call.issues), ...inheritedIssues(dispatches, response)]);
  return {
    response,
    phase,
    groups: [`role/${actor}`, `phase/${phase}/${actor}`, `scope/${scopeOf(scenario, keys)}`],
    kind: soleKind(tools, response),
    context: response.parent.unwrapOr(""),
  };
};

/**
 * A response repeats the one before it in the same context when both did one kind of small work in
 * the same phase. These are candidates to look at, not proof that the two could have been one.
 */
const repeatsPrevious = (all: readonly Placed[], index: number): boolean => {
  const current = Maybe.fromNullable(all[index]);
  const previous = current.andThen((here) => Maybe.fromNullable(all.slice(0, index).findLast((earlier) => earlier.context === here.context)));
  return current.andThen((here) => previous.map((before) => here.kind !== "" && before.kind === here.kind && before.phase === here.phase)).unwrapOr(false);
};

export interface ResponseGroups {
  readonly total: Totals;
  readonly groups: ReadonlyMap<string, Totals>;
  readonly adjacent: ReadonlyMap<string, Totals>;
}

const totalsByGroup = <Item extends { readonly response: RecordedResponse }>(items: readonly Item[], keysOf: (item: Item) => readonly string[]): ReadonlyMap<string, Totals> => {
  const tagged = items.flatMap((item) => keysOf(item).map((key) => ({ key, response: item.response })));
  return new Map([...groupedBy(tagged, (each) => each.key)].map(([key, group]) => [key, totalsOf(group.map((each) => each.response))]));
};

export const groupResponses = (scenario: Scenario, tools: ToolVocabulary, responses: readonly RecordedResponse[], events: readonly RunEvent[]): ResponseGroups => {
  const starts = phaseStarts(events);
  const dispatches = dispatchesOf(tools, responses);
  const all = responses.map((response) => placed(scenario, tools, starts, dispatches, response));
  return {
    total: totalsOf(responses),
    groups: totalsByGroup(all, (each) => each.groups),
    adjacent: totalsByGroup(
      all.filter((_each, index) => repeatsPrevious(all, index)),
      (each) => [each.kind],
    ),
  };
};
