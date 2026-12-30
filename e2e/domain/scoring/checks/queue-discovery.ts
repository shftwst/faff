// Did the orchestrator read the queue from the tracker and see each ticket's blockers for itself.

import { Result } from "../../../kernel/result.ts";
import { eventsOf } from "../../evidence/run-evidence.ts";
import type { Scenario } from "../../scenario/scenario.ts";
import { failed, passed } from "../check.ts";
import { deliveryOf, describeLink } from "../deliveries.ts";
import { firstBuildStart, prepWindow } from "../timeline.ts";
import { ANY_READ, LISTING, isBlockedBy, isUnblocked, readsOf } from "../tracker-reads.ts";
import { type RunCheck, issueOf, requiring } from "./support.ts";

const orchestratorDiscoveredInitialQueue = (scenario: Scenario): RunCheck => {
  const { first, dependent } = scenario.tickets;
  return {
    name: "orchestrator_discovered_initial_queue",
    role: "gate",
    claim: `Before preparing ${first}, faff listed the queue and saw ${first} unblocked, and before building ${first} it had read ${dependent} as blocked by ${first}.`,
    evaluate: requiring(
      (evidence) => Result.struct({ tracker: evidence.tracker, events: eventsOf(evidence) }),
      ({ tracker, events }) => {
        const listedUnblocked = readsOf(tracker, first, LISTING, isUnblocked);
        if (listedUnblocked.length === 0) return failed(`no list_issues call showed ${first} with no open blockers`);
        const prep = prepWindow(events, first);
        if (prep.isErr()) return failed(`${first}: ${prep.error}`);
        if (Math.min(...listedUnblocked) > prep.value.admittedAt) return failed(`${first} was first listed as unblocked after its prep had started`);
        const buildStart = firstBuildStart(events, first);
        if (buildStart.isNothing()) return failed(`${first} has no build-start event`);
        const sawDependentBlocked = readsOf(tracker, dependent, ANY_READ, isBlockedBy(first)).some((at) => at < buildStart.value);
        return sawDependentBlocked ? passed : failed(`no read showed ${dependent} blocked by ${first} before ${first}'s build started`);
      },
    ),
  };
};

const freshUnblockedReadBetweenMergeAndPrep = (scenario: Scenario): RunCheck => {
  const { first, dependent } = scenario.tickets;
  return {
    name: "fresh_unblocked_read_between_A_merge_and_B_prep",
    role: "observation",
    claim: `After ${first} merged and before preparing ${dependent}, faff read ${dependent} from the tracker again and saw it unblocked.`,
    evaluate: requiring(
      (evidence) => Result.struct({ tracker: evidence.tracker, events: eventsOf(evidence), delivery: deliveryOf(evidence, first) }),
      ({ tracker, events, delivery }) => {
        const issue = issueOf(tracker, scenario, dependent);
        if (issue.isErr()) return issue.error;
        if (!issue.value.blockedBy.includes(first)) return failed(`the tracker no longer records ${dependent} as blocked by ${first}`);
        if (delivery.kind !== "one") return failed(describeLink(delivery, first));
        const mergedAt = delivery.pullRequest.mergedAt;
        if (mergedAt.isNothing()) return failed(`pull request ${delivery.pullRequest.number} for ${first} is not merged`);
        const prep = prepWindow(events, dependent);
        if (prep.isErr()) return failed(`${dependent}: ${prep.error}`);
        const readBetween = readsOf(tracker, dependent, ANY_READ, isUnblocked).some((at) => mergedAt.value <= at && at <= prep.value.admittedAt);
        return readBetween ? passed : failed(`no read showed ${dependent} unblocked between ${first}'s merge and the start of ${dependent}'s prep`);
      },
    ),
  };
};

export const queueDiscoveryChecks = (scenario: Scenario): readonly RunCheck[] => [
  orchestratorDiscoveredInitialQueue(scenario),
  freshUnblockedReadBetweenMergeAndPrep(scenario),
];
