// Was each ticket prepared and then built in this run, in the order its blockers allow.

import { Result } from "../../../kernel/result.ts";
import type { RunEvent } from "../../evidence/events.ts";
import type { Instant } from "../../evidence/instant.ts";
import { eventsOf } from "../../evidence/run-evidence.ts";
import type { Scenario } from "../../scenario/scenario.ts";
import type { TicketKey } from "../../scenario/ticket.ts";
import { type Outcome, failed, passed } from "../check.ts";
import { deliveryOf, describeLink } from "../deliveries.ts";
import { describePrepWindowFault, describeShippedFault, eventsFor, prepOutcomeFault, prepWindow, shippedAt } from "../timeline.ts";
import { type RunCheck, gravestProblem, noBuildStart, notWritten, requiring } from "./support.ts";

const prepRoundsEnded = (events: readonly RunEvent[], ticket: TicketKey): Outcome =>
  prepOutcomeFault(events, ticket).match({
    nothing: () => passed,
    some: (fault) => {
      const ran = `prep ran ${fault.rounds} ${fault.rounds === 1 ? "time" : "times"}`;
      return fault.kind === "outcome-refused"
        ? failed(`${ticket}: ${ran} and one round ended with outcome ${fault.outcome}; a build may follow only promoted or refreshed prep`)
        : notWritten(`${ticket}: ${ran} and the prep-done event on line ${fault.line} carries no outcome`);
    },
  });

/** The time the ticket shipped, or the outcome to give without it. That an outcome was logged is this check's claim, so a ticket with no issue-outcome event is failed. */
const shippedOrOutcome = (events: readonly RunEvent[], ticket: TicketKey, shippedOutcome: string): Result<Instant, Outcome> =>
  shippedAt(events, ticket, shippedOutcome).mapErr((fault) => {
    const words = `${ticket}: ${describeShippedFault(fault)}`;
    return fault.kind === "outcome-not-recorded" ? notWritten(words) : failed(words);
  });

// The observation `repeated_build_start` was removed: this gate already fails a ticket with more
// than one build-start and says how many it saw, so the observation could never say anything else.
// The prep, build and outcome events are what this check claims exist, so a ticket without them is
// failed here, and a check that needs one of them only for its time answers `notWritten`.
const sameRunPrepThenGraft = (scenario: Scenario, ticket: TicketKey): RunCheck => ({
  name: `same_run_prep_then_graft_${ticket}`,
  role: "gate",
  claim: `In this run ${ticket} went through complete prep, then exactly one build start, then a ${scenario.outcomeWhenShipped} outcome, in that order.`,
  evaluate: requiring(eventsOf, (events) => {
    const buildStarts = eventsFor(events, "build-start", ticket);
    const shipped = shippedOrOutcome(events, ticket, scenario.outcomeWhenShipped);
    return gravestProblem([
      prepWindow(events, ticket).match({ ok: () => passed, err: (fault) => failed(`${ticket}: ${describePrepWindowFault(fault)}`) }),
      prepRoundsEnded(events, ticket),
      buildStarts.length === 1 ? passed : failed(`${ticket} has ${buildStarts.length} build-start events; expected 1`),
      shipped.match({
        err: (outcome) => outcome,
        ok: (at) => (buildStarts.every((start) => start.at <= at) ? passed : failed(`${ticket}'s outcome is logged before its build started`)),
      }),
    ]);
  }),
});

// That the first ticket merged is this check's claim, so no pull request, or one that is not
// merged, is failed. The dependent's build-start is needed only for its time.
const firstLandedBeforeDependentBuild = (scenario: Scenario): RunCheck => {
  const { first, dependent } = scenario.tickets;
  return {
    name: "A_landed_before_B_build",
    role: "gate",
    claim: `${first} was merged before any build of ${dependent} started.`,
    evaluate: requiring(
      (evidence) => Result.struct({ events: eventsOf(evidence), delivery: deliveryOf(evidence, first) }),
      ({ events, delivery }) => {
        if (delivery.kind !== "one") return failed(describeLink(delivery, first));
        const mergedAt = delivery.pullRequest.mergedAt;
        if (mergedAt.isNothing()) return failed(`pull request ${delivery.pullRequest.number} for ${first} is not merged`);
        const buildStarts = eventsFor(events, "build-start", dependent).map((event) => event.at);
        if (buildStarts.length === 0) return noBuildStart(dependent);
        return mergedAt.value <= Math.min(...buildStarts) ? passed : failed(`a build of ${dependent} started before ${first} merged`);
      },
    ),
  };
};

export const prepBuildOrderChecks = (scenario: Scenario, built: readonly TicketKey[]): readonly RunCheck[] => [
  ...built.map((ticket) => sameRunPrepThenGraft(scenario, ticket)),
  firstLandedBeforeDependentBuild(scenario),
];
