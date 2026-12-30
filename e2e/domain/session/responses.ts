// The rows of a timeline joined into responses. A harness may report one response in several rows
// that share an id; the response keeps the first row's time and every row's calls.

import { Maybe } from "../../kernel/maybe.ts";
import type { Instant } from "../evidence/instant.ts";
import type { RecordedRow } from "./recorded-row.ts";
import { type Markers, type TimelineCall, type TimelineRules, markersOf } from "./timeline.ts";

export interface RecordedResponse {
  readonly at: Instant;
  readonly response: string;
  readonly parent: Maybe<string>;
  readonly model: Maybe<string>;
  readonly calls: readonly TimelineCall[];
  readonly usage: ReadonlyMap<string, number>;
}

/** A tool call as session.json keeps it: enough to tell which call it was, and its shell command. */
export interface SavedCall {
  readonly tool: Maybe<string>;
  readonly parent: Maybe<string>;
  readonly command: string;
}

const sameText = (one: Maybe<string>, other: Maybe<string>): boolean =>
  one.match({ some: (text) => other.map((otherText) => otherText === text).unwrapOr(false), nothing: () => other.isNothing() });

const hasId = (call: TimelineCall, id: Maybe<string>): boolean => call.id.isSome() && sameText(call.id, id);

// The Python kept calls in a table keyed by id, so two calls without an id became one. Here a call
// replaces an earlier one only when both carry the same id.
const withCall = (calls: readonly TimelineCall[], incoming: TimelineCall): readonly TimelineCall[] =>
  calls.some((call) => hasId(call, incoming.id)) ? calls.map((call) => (hasId(call, incoming.id) ? incoming : call)) : [...calls, incoming];

const highest = (one: ReadonlyMap<string, number>, other: ReadonlyMap<string, number>): ReadonlyMap<string, number> =>
  new Map([...one, ...[...other].map(([key, value]) => [key, Math.max(Maybe.fromNullable(one.get(key)).unwrapOr(0), value)] as const)]);

const joined = (response: RecordedResponse, row: RecordedRow): RecordedResponse => ({
  ...response,
  calls: row.calls.reduce(withCall, response.calls),
  usage: highest(response.usage, row.usage),
});

const firstRow = (row: RecordedRow): RecordedResponse => joined({ ...row, calls: [], usage: new Map() }, row);

/** Responses in the order each was first seen. Each usage counter is the highest any of its rows reported. */
export const joinRows = (rows: readonly RecordedRow[]): readonly RecordedResponse[] => [
  ...rows
    .reduce(
      (responses, row) => new Map([...responses, [row.response, Maybe.fromNullable(responses.get(row.response)).match({ some: (seen) => joined(seen, row), nothing: () => firstRow(row) })]]),
      new Map<string, RecordedResponse>(),
    )
    .values(),
];

interface StreamCall {
  readonly parent: Maybe<string>;
  readonly call: TimelineCall;
}

/** Every call once, where it first appeared, with the parent and name of its last appearance. */
const callsInStreamOrder = (rows: readonly RecordedRow[]): readonly StreamCall[] =>
  rows
    .flatMap((row) => row.calls.map((call): StreamCall => ({ parent: row.parent, call })))
    .reduce<readonly StreamCall[]>(
      (seen, next) => (seen.some((earlier) => hasId(earlier.call, next.call.id)) ? seen.map((earlier) => (hasId(earlier.call, next.call.id) ? next : earlier)) : [...seen, next]),
      [],
    );

const merged = (call: TimelineCall, found: Markers): TimelineCall => ({
  ...call,
  verifyBuild: found.verifyBuild.orElse(() => call.verifyBuild),
  waveCheckpoint: call.waveCheckpoint || found.waveCheckpoint,
});

/**
 * Timelines written before the markers existed carry none. The saved session holds each call's
 * command, so the markers are worked out from it, but only when the two lists agree call for call
 * on tool and parent: responses given at once can reach the stream interleaved.
 */
export const backfillMarkers = (rules: TimelineRules, rows: readonly RecordedRow[], responses: readonly RecordedResponse[], saved: readonly SavedCall[]): readonly RecordedResponse[] => {
  const ordered = callsInStreamOrder(rows);
  const agree = saved.length > 0 && saved.length === ordered.length && ordered.every(({ parent, call }, index) => Maybe.fromNullable(saved[index]).map((kept) => sameText(parent, kept.parent) && sameText(call.name, kept.tool)).unwrapOr(false));
  if (!agree) return responses;
  const found = ordered.flatMap(({ call }, index) => Maybe.fromNullable(saved[index]).match({ some: (kept) => [{ id: call.id, markers: markersOf(rules, call.name, kept.command) }], nothing: () => [] }));
  const markersFor = (call: TimelineCall): Maybe<Markers> => Maybe.fromNullable(found.find((each) => hasId(call, each.id))).map((each) => each.markers);
  return responses.map((response) => ({ ...response, calls: response.calls.map((call) => markersFor(call).match({ some: (markers) => merged(call, markers), nothing: () => call })) }));
};
