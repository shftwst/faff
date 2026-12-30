// When things happened to a ticket in a run, read from the event log.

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
 * prep-done, in time order, followed by build-start. The error says what was seen. What the rounds
 * ended with is judged apart, by `prepOutcomeFault`, so a check that needs only the times does not
 * fail on an outcome.
 */
export const prepWindow = (events: readonly RunEvent[], ticket: TicketKey): Result<PrepWindow, string> => {
  const steps = upToFirstBuildStart(events.filter((event) => PREP_STEPS.has(event.type) && event.issue.unwrapOr("") === ticket));
  const seen = steps.length === 0 ? "no prep or build events" : steps.map((step) => step.type).join(", ");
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
  if (!wellFormed) return Result.err(`saw ${seen}; expected rounds of prep-start then prep-done, followed by build-start`);
  if (!isAscending(steps.map((step) => step.at))) return Result.err(`its prep and build events are out of time order (${seen})`);
  return Maybe.first(starts)
    .andThen((first) => Maybe.fromNullable(dones.at(-1)).map((last) => ({ admittedAt: first.at, preparedAt: last.at })))
    .toResult(() => `saw ${seen}; expected at least one round of prep`);
};

/**
 * What is wrong with the outcomes of a ticket's rounds of prep, or Nothing. Only a prep that
 * reconciled as promoted, refreshed or promoted-needs-review left a spec attached and the ticket in
 * Todo; parked, errored, ineligible and the review holds never go on to a build, and the command
 * that closes a round of prep records its outcome in the row (plugin/skills/faff-beep-boop/SKILL.md
 * lines 136 to 142; plugin/skills/faff/bin/lib/run-prep-transition.js line 104). The Python scorer
 * looked at the outcome only when prep ran more than once, so one parked prep followed by a build passed.
 */
export const prepOutcomeFault = (events: readonly RunEvent[], ticket: TicketKey): Maybe<string> => {
  const dones = eventsFor(events, "prep-done", ticket);
  const allowedIn = (round: number): ReadonlySet<string> => (round === 0 ? FIRST_ROUND_OUTCOMES : LATER_ROUND_OUTCOMES);
  const outcomeOf = (done: RunEvent): string => done.outcome.unwrapOr("none");
  return Maybe.fromNullable(dones.find((done, round) => !allowedIn(round).has(outcomeOf(done)))).map(
    (refused) =>
      `prep ran ${dones.length} ${dones.length === 1 ? "time" : "times"} and one round ended with outcome ${outcomeOf(refused)}; a build may follow only promoted or refreshed prep`,
  );
};

/** The first issue-outcome time, when every issue-outcome event for the ticket reports the same shipped outcome in time order. */
export const shippedAt = (events: readonly RunEvent[], ticket: TicketKey, shippedOutcome: string): Result<Instant, string> => {
  const outcomes = eventsFor(events, "issue-outcome", ticket);
  const reported = outcomes.map((event) => event.outcome.unwrapOr("none"));
  if (!reported.every((outcome) => outcome === shippedOutcome)) return Result.err(`its issue-outcome events say ${reported.join(", ")}; expected only ${shippedOutcome}`);
  if (!isAscending(outcomes.map((event) => event.at))) return Result.err("its issue-outcome events are out of time order");
  return Maybe.first(outcomes)
    .map((event) => event.at)
    .toResult(() => "it has no issue-outcome event");
};
