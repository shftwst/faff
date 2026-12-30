// When things happened to a ticket in a run, read from the event log.

import { unreachable } from "../../kernel/defect.ts";
import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import type { RunEvent } from "../evidence/events.ts";
import type { Instant } from "../evidence/instant.ts";
import type { TicketKey } from "../scenario/ticket.ts";

export const isAscending = (times: readonly Instant[]): boolean =>
  times.every((time, index) =>
    Maybe.fromNullable(times[index - 1])
      .map((before) => before <= time)
      .unwrapOr(true),
  );

export const eventsOfType = (events: readonly RunEvent[], type: string): readonly RunEvent[] => events.filter((event) => event.type === type);

export const eventsFor = (events: readonly RunEvent[], type: string, ticket: TicketKey): readonly RunEvent[] =>
  events.filter((event) => event.type === type && event.issue.unwrapOr("") === ticket);

/** A resumed build writes build-start again. Checks that need the build time use the first one. */
export const firstBuildStart = (events: readonly RunEvent[], ticket: TicketKey): Maybe<Instant> =>
  Maybe.first(eventsFor(events, "build-start", ticket)).map((event) => event.at);

/** When the run first took the ticket into prep, and when its last round of prep finished. */
export interface PrepWindow {
  readonly admittedAt: Instant;
  readonly preparedAt: Instant;
}

/** Why a ticket's events give no prep window. `seen` is the types of its prep and build events, in log order. */
export type PrepWindowFault =
  /** No prep-start, prep-done or build-start event names the ticket. */
  | { readonly kind: "no-prep-events" }
  | { readonly kind: "rounds-incomplete"; readonly seen: readonly string[] }
  | { readonly kind: "out-of-time-order"; readonly seen: readonly string[] };

export const describePrepWindowFault = (fault: PrepWindowFault): string => {
  switch (fault.kind) {
    case "no-prep-events":
      return "saw no prep or build events; expected rounds of prep-start then prep-done, followed by build-start";
    case "rounds-incomplete":
      return `saw ${fault.seen.join(", ")}; expected rounds of prep-start then prep-done, followed by build-start`;
    case "out-of-time-order":
      return `its prep and build events are out of time order (${fault.seen.join(", ")})`;
    default:
      return unreachable(fault, "describePrepWindowFault");
  }
};

const PREP_STEPS: ReadonlySet<string> = new Set(["prep-start", "prep-done", "build-start"]);
const FIRST_ROUND_OUTCOMES: ReadonlySet<string> = new Set(["promoted", "refreshed", "promoted-needs-review"]);
const LATER_ROUND_OUTCOMES: ReadonlySet<string> = new Set(["refreshed"]);

/** The prep and build-start events with a repeated build-start at the end counted once. */
const upToFirstBuildStart = (steps: readonly RunEvent[]): readonly RunEvent[] => {
  const repeatedAtEnd = steps.length - 1 - steps.findLastIndex((step) => step.type !== "build-start");
  return repeatedAtEnd > 1 ? steps.slice(0, steps.length - repeatedAtEnd + 1) : steps;
};

/**
 * The prep window, when the ticket's events are one or more complete rounds of prep-start then
 * prep-done, in time order, followed by build-start. What the rounds ended with is judged apart,
 * by `prepOutcomeFault`, so a check that needs only the times does not fail on an outcome.
 */
export const prepWindow = (events: readonly RunEvent[], ticket: TicketKey): Result<PrepWindow, PrepWindowFault> => {
  const steps = upToFirstBuildStart(events.filter((event) => PREP_STEPS.has(event.type) && event.issue.unwrapOr("") === ticket));
  if (steps.length === 0) return Result.err({ kind: "no-prep-events" });
  const seen = steps.map((step) => step.type);
  const rounds = steps.slice(0, -1);
  const starts = rounds.filter((_, index) => index % 2 === 0);
  const dones = rounds.filter((_, index) => index % 2 === 1);
  const endsWithBuildStart = Maybe.fromNullable(steps.at(-1)).map((last) => last.type === "build-start").unwrapOr(false);
  const wellFormed =
    steps.length >= 3 &&
    steps.length % 2 === 1 &&
    endsWithBuildStart &&
    starts.every((start) => start.type === "prep-start") &&
    dones.every((done) => done.type === "prep-done");
  if (!wellFormed) return Result.err({ kind: "rounds-incomplete", seen });
  if (!isAscending(steps.map((step) => step.at))) return Result.err({ kind: "out-of-time-order", seen });
  return Maybe.first(starts)
    .andThen((first) => Maybe.fromNullable(dones.at(-1)).map((last) => ({ admittedAt: first.at, preparedAt: last.at })))
    .toResult((): PrepWindowFault => ({ kind: "rounds-incomplete", seen }));
};

/** What is wrong with how a ticket's rounds of prep ended. `rounds` is how many times prep ran. */
export type PrepOutcomeFault =
  /** A round ended with an outcome that no build may follow. */
  | { readonly kind: "outcome-refused"; readonly rounds: number; readonly outcome: string }
  /** A prep-done row carries no outcome at all. `line` is its place in the event log. */
  | { readonly kind: "outcome-not-recorded"; readonly rounds: number; readonly line: number };

/**
 * What is wrong with the outcomes of a ticket's rounds of prep, or Nothing. Only a prep that
 * reconciled as promoted, refreshed or promoted-needs-review left a spec attached and the ticket in
 * Todo; parked, errored, ineligible and the review holds never go on to a build, and the command
 * that closes a round of prep records its outcome in the row (plugin/skills/faff-beep-boop/SKILL.md
 * lines 136 to 142; plugin/skills/faff/bin/lib/run-prep-transition.js line 104). The Python scorer
 * looked at the outcome only when prep ran more than once, so one parked prep followed by a build
 * passed. A refused outcome is reported ahead of a row with none.
 */
export const prepOutcomeFault = (events: readonly RunEvent[], ticket: TicketKey): Maybe<PrepOutcomeFault> => {
  const dones = eventsFor(events, "prep-done", ticket);
  const allowedIn = (round: number): ReadonlySet<string> => (round === 0 ? FIRST_ROUND_OUTCOMES : LATER_ROUND_OUTCOMES);
  const faults = dones.flatMap((done, round): readonly PrepOutcomeFault[] =>
    done.outcome.match({
      nothing: (): readonly PrepOutcomeFault[] => [{ kind: "outcome-not-recorded", rounds: dones.length, line: done.line }],
      some: (outcome) => (allowedIn(round).has(outcome) ? [] : [{ kind: "outcome-refused", rounds: dones.length, outcome }]),
    }),
  );
  return Maybe.fromNullable<PrepOutcomeFault>(faults.find((fault) => fault.kind === "outcome-refused")).orElse(() => Maybe.first(faults));
};

/** Why a ticket's issue-outcome events give no time at which it shipped. */
export type ShippedFault =
  | { readonly kind: "no-outcome-event" }
  /** `reported` is every outcome the events give, in log order. */
  | { readonly kind: "other-outcome"; readonly reported: readonly string[]; readonly expected: string }
  /** An issue-outcome row carries no outcome at all. `line` is its place in the event log. */
  | { readonly kind: "outcome-not-recorded"; readonly line: number }
  | { readonly kind: "out-of-time-order" };

export const describeShippedFault = (fault: ShippedFault): string => {
  switch (fault.kind) {
    case "no-outcome-event":
      return "it has no issue-outcome event";
    case "other-outcome":
      return `its issue-outcome events say ${fault.reported.join(", ")}; expected only ${fault.expected}`;
    case "outcome-not-recorded":
      return `its issue-outcome event on line ${fault.line} carries no outcome`;
    case "out-of-time-order":
      return "its issue-outcome events are out of time order";
    default:
      return unreachable(fault, "describeShippedFault");
  }
};

/** The first issue-outcome time, when every issue-outcome event for the ticket reports the same shipped outcome in time order. An outcome that is wrong is reported ahead of a row with none. */
export const shippedAt = (events: readonly RunEvent[], ticket: TicketKey, shippedOutcome: string): Result<Instant, ShippedFault> => {
  const outcomes = eventsFor(events, "issue-outcome", ticket);
  const reported = Maybe.values(outcomes.map((event) => event.outcome));
  if (!reported.every((outcome) => outcome === shippedOutcome)) return Result.err({ kind: "other-outcome", reported, expected: shippedOutcome });
  const unrecorded = Maybe.fromNullable(outcomes.find((event) => event.outcome.isNothing()));
  if (unrecorded.isSome()) return Result.err({ kind: "outcome-not-recorded", line: unrecorded.value.line });
  if (!isAscending(outcomes.map((event) => event.at))) return Result.err({ kind: "out-of-time-order" });
  return Maybe.first(outcomes)
    .map((event) => event.at)
    .toResult((): ShippedFault => ({ kind: "no-outcome-event" }));
};
