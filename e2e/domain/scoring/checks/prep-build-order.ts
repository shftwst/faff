// Was each ticket prepared and then built in this run, in the order its blockers allow.

import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { eventsOf } from "../../evidence/run-evidence.ts";
import type { Scenario } from "../../scenario/scenario.ts";
import type { TicketKey } from "../../scenario/ticket.ts";
import { failed, passed } from "../check.ts";
import { deliveryOf, describeLink } from "../deliveries.ts";
import { eventsFor, prepWindow, shippedAt } from "../timeline.ts";
import { type RunCheck, requiring } from "./support.ts";

const sameRunPrepThenGraft = (scenario: Scenario, ticket: TicketKey): RunCheck => ({
  name: `same_run_prep_then_graft_${ticket}`,
  role: "gate",
  claim: `In this run ${ticket} went through complete prep, then exactly one build start, then a ${scenario.outcomeWhenShipped} outcome, in that order.`,
  evaluate: requiring(eventsOf, (events) => {
    const prep = prepWindow(events, ticket);
    if (prep.isErr()) return failed(`${ticket}: ${prep.error}`);
    const buildStarts = eventsFor(events, "build-start", ticket);
    if (buildStarts.length !== 1) return failed(`${ticket} has ${buildStarts.length} build-start events; expected 1`);
    const shipped = shippedAt(events, ticket, scenario.outcomeWhenShipped);
    if (shipped.isErr()) return failed(`${ticket}: ${shipped.error}`);
    const builtBeforeShipped = buildStarts.every((start) => start.at <= shipped.value);
    return builtBeforeShipped ? passed : failed(`${ticket}'s outcome is logged before its build started`);
  }),
});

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
        if (buildStarts.length === 0) return failed(`${dependent} has no build-start event`);
        return mergedAt.value <= Math.min(...buildStarts) ? passed : failed(`a build of ${dependent} started before ${first} merged`);
      },
    ),
  };
};

const repeatedBuildStart = (built: readonly TicketKey[]): RunCheck => ({
  name: "repeated_build_start",
  role: "observation",
  claim: "No ticket's build was started more than once. A second build-start means a build was resumed.",
  evaluate: requiring(eventsOf, (events) => {
    const repeated = Maybe.fromNullable(built.find((ticket) => eventsFor(events, "build-start", ticket).length > 1));
    return repeated.match({
      nothing: () => passed,
      some: (ticket) => failed(`${ticket} has ${eventsFor(events, "build-start", ticket).length} build-start events`),
    });
  }),
});

export const prepBuildOrderChecks = (scenario: Scenario, built: readonly TicketKey[]): readonly RunCheck[] => [
  ...built.map((ticket) => sameRunPrepThenGraft(scenario, ticket)),
  firstLandedBeforeDependentBuild(scenario),
  repeatedBuildStart(built),
];
