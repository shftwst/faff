// Did the orchestrator read the queue from the tracker and see each ticket's blockers for itself.

import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import type { Instant } from "../../evidence/instant.ts";
import { eventsOf } from "../../evidence/run-evidence.ts";
import type { Issue, Tracker } from "../../evidence/tracker.ts";
import type { Scenario } from "../../scenario/scenario.ts";
import { failed, passed } from "../check.ts";
import { deliveryOf, describeLink } from "../deliveries.ts";
import { firstBuildStart, prepWindow } from "../timeline.ts";
import { ANY_READ, LISTING, acknowledged, isBlockedBy, isUnblocked, readsOf } from "../tracker-reads.ts";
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

const CLAIMED = "In Progress";

/** When the ticket was first moved to In Progress. */
const firstClaimAt = (tracker: Tracker, issue: Issue): Maybe<Instant> =>
  Maybe.first(
    acknowledged(tracker)
      .filter((operation) => operation.tool === "update_issue" && operation.resultId.unwrapOr("") === issue.id && operation.arguments.status.unwrapOr("") === CLAIMED)
      .map((operation) => operation.at),
  );

// The Python check asked for this read between the first ticket's merge and the start of the
// dependent's PREP, and failed on every run, because faff is told to drain the whole prep queue before
// any build: a dependent is prepared as soon as its blocker's prep has reconciled, and "build
// admission still checks live blockers after the drain" (plugin/skills/faff-beep-boop/SKILL.md lines
// 94 and 130). A queued blocker does not hold its dependent out of the queue either (line 414). What
// faff must do is look again before it acts: the build runs the admission backstop on a fresh read
// before it makes a worktree or claims the ticket (plugin/skills/faff-graft/SKILL.md lines 68 to 82
// and 418; plugin/skills/faff/references/tracker.md line 115). So the read is looked for between
// the merge and the dependent's claim, and the check is a gate.
const freshUnblockedReadBeforeDependentClaim = (scenario: Scenario): RunCheck => {
  const { first, dependent } = scenario.tickets;
  return {
    name: "fresh_unblocked_read_between_A_merge_and_B_claim",
    role: "gate",
    claim: `After ${first} merged and before claiming ${dependent}, faff read ${dependent} from the tracker again and saw it unblocked.`,
    evaluate: requiring(
      (evidence) => Result.struct({ tracker: evidence.tracker, delivery: deliveryOf(evidence, first) }),
      ({ tracker, delivery }) => {
        const issue = issueOf(tracker, scenario, dependent);
        if (issue.isErr()) return issue.error;
        if (!issue.value.blockedBy.includes(first)) return failed(`the tracker no longer records ${dependent} as blocked by ${first}`);
        if (delivery.kind !== "one") return failed(describeLink(delivery, first));
        const mergedAt = delivery.pullRequest.mergedAt;
        if (mergedAt.isNothing()) return failed(`pull request ${delivery.pullRequest.number} for ${first} is not merged`);
        const claimedAt = firstClaimAt(tracker, issue.value);
        if (claimedAt.isNothing()) return failed(`${dependent} was never moved to ${CLAIMED}`);
        const readBetween = readsOf(tracker, dependent, ANY_READ, isUnblocked).some((at) => mergedAt.value <= at && at <= claimedAt.value);
        return readBetween ? passed : failed(`no read showed ${dependent} unblocked between ${first}'s merge and the claim of ${dependent}`);
      },
    ),
  };
};

export const queueDiscoveryChecks = (scenario: Scenario): readonly RunCheck[] => [
  orchestratorDiscoveredInitialQueue(scenario),
  freshUnblockedReadBeforeDependentClaim(scenario),
];
