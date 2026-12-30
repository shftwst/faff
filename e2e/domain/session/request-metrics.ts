// How many responses the run spent where: inside each wave, and between a build's verification and
// the worker's return. Counted from the timeline and the run's event log, which are both observed.

import { Maybe } from "../../kernel/maybe.ts";
import type { RunEvent } from "../evidence/events.ts";
import type { Instant } from "../evidence/instant.ts";
import { groupedBy } from "./grouping.ts";
import type { RecordedResponse } from "./responses.ts";
import { type ToolVocabulary, isNamed } from "./tool-vocabulary.ts";
import { isWorker } from "./usage.ts";

export interface GraftWindows {
  /** For each ticket, the number of responses from its build's first verification to the worker's last, one figure for each worker. */
  readonly byIssue: ReadonlyMap<string, readonly number[]>;
  /** Workers whose verifications named more than one ticket, or none. */
  readonly ambiguousWorkerContexts: number;
}

export interface WaveWindows {
  /** The orchestrator's responses inside each wave, by wave number. Nothing when the waves cannot be told apart. */
  readonly byWave: Maybe<ReadonlyMap<number, number>>;
  readonly outsideOrUnattributed: number;
}

export interface RequestMetrics {
  readonly shippedIssues: readonly string[];
  readonly allResponsesPerShippedIssue: Maybe<number>;
  readonly parentResponses: WaveWindows;
  readonly graft: GraftWindows;
  readonly shippedWithoutWindow: readonly string[];
  readonly meanPerCoveredShippedIssue: Maybe<number>;
}

const sum = (numbers: readonly number[]): number => numbers.reduce((total, each) => total + each, 0);

const isDispatch = (tools: ToolVocabulary, name: Maybe<string>): boolean => name.map((tool) => isNamed(tools.dispatch, tool)).unwrapOr(false);

/** The responses each worker made, in order, by the id of the dispatch that started it. */
const workerContexts = (tools: ToolVocabulary, responses: readonly RecordedResponse[]): ReadonlyMap<string, readonly RecordedResponse[]> => {
  const dispatches = new Set(responses.flatMap((response) => response.calls.flatMap((call) => (isDispatch(tools, call.name) ? Maybe.values([call.id]) : []))));
  const workers = responses.flatMap((response) => response.parent.filter((parent) => dispatches.has(parent)).match({ some: (parent) => [{ parent, response }], nothing: () => [] }));
  return new Map([...groupedBy(workers, (worker) => worker.parent)].map(([parent, group]) => [parent, group.map((worker) => worker.response)]));
};

interface Verification {
  readonly at: number;
  readonly issue: Maybe<string>;
}

const verificationsIn = (context: readonly RecordedResponse[]): readonly Verification[] =>
  context.flatMap((response, at) => response.calls.flatMap((call) => call.verifyBuild.match({ some: (verified) => [{ at, issue: verified.issue }], nothing: () => [] })));

type Window = { readonly kind: "none" } | { readonly kind: "ambiguous" } | { readonly kind: "window"; readonly issue: string; readonly responses: number };

const windowOf = (context: readonly RecordedResponse[]): Window => {
  const verifications = verificationsIn(context);
  const named = new Set(verifications.map((verification) => verification.issue.unwrapOr("")));
  return Maybe.first(verifications).match<Window>({
    nothing: () => ({ kind: "none" }),
    some: (first) =>
      first.issue
        .filter(() => named.size === 1)
        .match<Window>({ some: (issue) => ({ kind: "window", issue, responses: context.length - first.at }), nothing: () => ({ kind: "ambiguous" }) }),
  });
};

export const graftWindows = (tools: ToolVocabulary, responses: readonly RecordedResponse[]): GraftWindows => {
  const windows = [...workerContexts(tools, responses).values()].map(windowOf);
  const found = windows.flatMap((window) => (window.kind === "window" ? [window] : []));
  return {
    byIssue: new Map([...groupedBy(found, (window) => window.issue)].map(([issue, group]) => [issue, group.map((window) => window.responses)])),
    ambiguousWorkerContexts: windows.filter((window) => window.kind === "ambiguous").length,
  };
};

interface Span {
  readonly start: Instant;
  readonly end: Instant;
}

const ascending = (one: number, other: number): number => one - other;

const WORK_STARTS: ReadonlySet<string> = new Set(["prep-start", "build-start"]);

/** A wave runs from the first start of work after the wave before it to its own checkpoint. */
const spansOf = (starts: readonly Instant[], checkpoints: readonly Instant[]): readonly Span[] =>
  checkpoints.reduce<readonly Span[]>((spans, end) => {
    const after = Maybe.fromNullable(spans.at(-1)).map((last) => last.end);
    const start = Maybe.fromNullable(starts.find((candidate) => after.map((previousEnd) => candidate > previousEnd).unwrapOr(true) && candidate <= end));
    return start.match({ some: (found) => [...spans, { start: found, end }], nothing: () => spans });
  }, []);

export const waveWindows = (responses: readonly RecordedResponse[], events: readonly RunEvent[], recordedWaves: readonly number[]): WaveWindows => {
  const parents = responses.filter((response) => !isWorker(response));
  const starts = events.filter((event) => WORK_STARTS.has(event.type)).map((event) => event.at).toSorted(ascending);
  const checkpoints = parents.filter((response) => response.calls.some((call) => call.waveCheckpoint)).map((response) => response.at).toSorted(ascending);
  const spans = spansOf(starts, checkpoints);
  const numbered = recordedWaves.length === spans.length && recordedWaves.every((wave, index) => wave === index + 1);
  const workAfterLastWave = Maybe.fromNullable(starts.at(-1)).andThen((lastStart) => Maybe.fromNullable(spans.at(-1)).map((lastSpan) => lastStart > lastSpan.end)).unwrapOr(true);
  if (!numbered || workAfterLastWave) return { byWave: Maybe.nothing(), outsideOrUnattributed: parents.length };
  const byWave = new Map(spans.map((span, index) => [index + 1, parents.filter((response) => span.start <= response.at && response.at <= span.end).length] as const));
  return { byWave: Maybe.some(byWave), outsideOrUnattributed: parents.length - sum([...byWave.values()]) };
};

export const requestMetrics = (tools: ToolVocabulary, responses: readonly RecordedResponse[], events: readonly RunEvent[], recordedWaves: readonly number[], shipped: readonly string[]): RequestMetrics => {
  const shippedIssues = [...new Set(shipped)];
  const graft = graftWindows(tools, responses);
  const covered = [...graft.byIssue].filter(([issue]) => shippedIssues.includes(issue));
  return {
    shippedIssues: shippedIssues.toSorted(),
    allResponsesPerShippedIssue: shippedIssues.length > 0 ? Maybe.some(responses.length / shippedIssues.length) : Maybe.nothing(),
    parentResponses: waveWindows(responses, events, recordedWaves),
    graft,
    shippedWithoutWindow: shippedIssues.filter((issue) => !graft.byIssue.has(issue)).toSorted(),
    meanPerCoveredShippedIssue: covered.length > 0 ? Maybe.some(sum(covered.map(([, counts]) => sum(counts))) / covered.length) : Maybe.nothing(),
  };
};
