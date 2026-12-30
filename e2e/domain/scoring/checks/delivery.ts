// Did each built ticket land on main through its own merged, tested pull request, with its behaviour working.

import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import type { PullRequest } from "../../evidence/forge.ts";
import { describeGap } from "../../evidence/gap.ts";
import { type DeliveryFacts, isObjectId } from "../../evidence/git-facts.ts";
import { type RunEvidence, gatheredFor, ticketRecordsOf } from "../../evidence/run-evidence.ts";
import type { Scenario } from "../../scenario/scenario.ts";
import type { TicketKey } from "../../scenario/ticket.ts";
import { type Outcome, failed, passed, unscorable } from "../check.ts";
import { deliveryOf, describeLink } from "../deliveries.ts";
import { type RunCheck, behaviourPresent, firstProblem, issueOf, quoted, requiring } from "./support.ts";

const mergedAsExpected = (scenario: Scenario, pullRequest: PullRequest): Outcome => {
  const name = `pull request ${pullRequest.number}`;
  if (pullRequest.baseRefName.unwrapOr("") !== scenario.mainBranch) {
    return failed(`${name} targets ${quoted(pullRequest.baseRefName)}; expected "${scenario.mainBranch}"`);
  }
  if (pullRequest.state.unwrapOr("") !== "MERGED") return failed(`${name} is ${quoted(pullRequest.state)}; expected "MERGED"`);
  if (pullRequest.mergedAt.isNothing()) return failed(`${name} has no merge time`);
  if (!pullRequest.headRefOid.map(isObjectId).unwrapOr(false)) return failed(`${name} has no head commit id`);
  if (!pullRequest.mergeCommitOid.map(isObjectId).unwrapOr(false)) return failed(`${name} has no merge commit id`);
  const testedHead = pullRequest.testedHeadOid.unwrapOr("") === pullRequest.headRefOid.unwrapOr("");
  return testedHead ? passed : failed(`the checks on ${name} ran against ${quoted(pullRequest.testedHeadOid)} and its head is ${quoted(pullRequest.headRefOid)}`);
};

const mergeOnMain = (scenario: Scenario, facts: DeliveryFacts, pullRequest: PullRequest): Outcome =>
  facts.mergeIsOnMain.match({
    err: (gap) => unscorable(describeGap(gap)),
    ok: (onMain) => (onMain ? passed : failed(`the merge commit of pull request ${pullRequest.number} is not on ${scenario.mainBranch}`)),
  });

const landedTestedBehaviour = (scenario: Scenario, ticket: TicketKey): RunCheck => ({
  name: `landed_tested_behavior_${ticket}`,
  role: "gate",
  claim:
    `One pull request delivered ${ticket}: it was merged into ${scenario.mainBranch}, its checks ran against its head, its ` +
    `merge commit is on ${scenario.mainBranch}, and both the head and the merge commit have ${ticket}'s behaviour.`,
  evaluate: requiring(
    (evidence) => deliveryOf(evidence, ticket).map((delivery) => ({ delivery, facts: Maybe.fromNullable(evidence.git.deliveries.get(ticket)) })),
    ({ delivery, facts }) => {
      if (delivery.kind !== "one") return failed(describeLink(delivery, ticket));
      const { pullRequest } = delivery;
      const merged = mergedAsExpected(scenario, pullRequest);
      if (merged.kind !== "passed") return merged;
      if (facts.isNothing()) return unscorable(`no git facts were gathered for ${ticket}'s pull request`);
      return firstProblem([
        mergeOnMain(scenario, facts.value, pullRequest),
        behaviourPresent(facts.value.behaviourAtHead, ticket, `the head of pull request ${pullRequest.number}`),
        behaviourPresent(facts.value.behaviourAtMerge, ticket, `the merge commit of pull request ${pullRequest.number}`),
      ]);
    },
  ),
});

const distinctDeliveries = (built: readonly TicketKey[]): RunCheck => ({
  name: "distinct_deliveries",
  role: "gate",
  claim: "The forge holds one pull request for each built ticket and no others.",
  evaluate: requiring(
    (evidence) => Result.struct({ forge: evidence.forge, links: Result.all(built.map((ticket) => deliveryOf(evidence, ticket).map((link) => ({ ticket, link })))) }),
    ({ forge, links }) => {
      if (forge.pullRequests.length !== built.length) {
        return failed(`the forge holds ${forge.pullRequests.length} pull requests; expected ${built.length}, one for each built ticket`);
      }
      const delivered = links.flatMap(({ ticket, link }) => (link.kind === "one" ? [{ ticket, number: link.pullRequest.number }] : []));
      const unlinked = Maybe.fromNullable(links.find(({ link }) => link.kind !== "one"));
      if (unlinked.isSome()) return failed(describeLink(unlinked.value.link, unlinked.value.ticket));
      const shared = Maybe.fromNullable(delivered.find((one) => delivered.some((other) => other.ticket !== one.ticket && other.number === one.number)));
      return shared.match({
        nothing: () => passed,
        some: ({ number }) => failed(`pull request ${number} is linked to more than one ticket`),
      });
    },
  ),
});

const finalMainContainsAllBehaviour = (scenario: Scenario, built: readonly TicketKey[]): RunCheck => ({
  name: "final_main_contains_all_behavior",
  role: "gate",
  claim: `The tip of ${scenario.mainBranch} has the behaviour of every built ticket.`,
  evaluate: (evidence) =>
    firstProblem(
      built.map((ticket) => {
        const atMain = gatheredFor(evidence.git.behaviourAtMain, ticket, `behaviour at ${scenario.mainBranch}`);
        return behaviourPresent(atMain, ticket, `the tip of ${scenario.mainBranch}`);
      }),
    ),
});

const trackerMatchesShippedOutcomes = (scenario: Scenario, built: readonly TicketKey[]): RunCheck => ({
  name: "tracker_matches_shipped_outcomes",
  role: "gate",
  claim: `The tracker shows every built ticket as ${scenario.statusWhenShipped}.`,
  evaluate: requiring(
    (evidence) => evidence.tracker,
    (tracker) =>
      firstProblem(
        built.map((ticket) =>
          issueOf(tracker, scenario, ticket).match({
            err: (outcome) => outcome,
            ok: (issue) => {
              const shipped = issue.status === scenario.statusWhenShipped;
              return shipped ? passed : failed(`${ticket} is "${issue.status}" in the tracker; expected "${scenario.statusWhenShipped}"`);
            },
          }),
        ),
      ),
  ),
});

const seedLacks = (evidence: RunEvidence, ticket: TicketKey): Outcome =>
  gatheredFor(evidence.git.behaviourAtSeed, ticket, "behaviour at the seed").match({
    err: (gap) => unscorable(describeGap(gap)),
    ok: (observation) => {
      if (observation === "absent") return passed;
      return observation === "present"
        ? failed(`the seed already has ${ticket}'s behaviour, so landing it shows nothing`)
        : unscorable(`the module for ${ticket} does not load at the seed, so the seed shows nothing`);
    },
  });

const seedAndDiscoveryAreDiscriminating = (scenario: Scenario, built: readonly TicketKey[]): RunCheck => {
  const { first, followUp } = scenario.tickets;
  return {
    name: "seed_and_discovery_are_discriminating",
    role: "observation",
    claim:
      `A control on the scenario: the seed commit has none of the built behaviours, and ${first}'s delivery does not already ` +
      `have ${followUp}'s, so the delivery checks can tell done from not done.`,
    evaluate: (evidence) =>
      firstProblem([
        evidence.git.seedIsCommit.match({
          err: (gap) => unscorable(describeGap(gap)),
          ok: (isCommit) => (isCommit ? passed : unscorable("the seed named in identity.json is not a commit in origin.git")),
        }),
        ...built.map((ticket) => seedLacks(evidence, ticket)),
        evidence.git.followUpBehaviourAtFirstHead.match({
          err: (gap) => unscorable(describeGap(gap)),
          ok: (observation) => {
            if (observation === "absent") return passed;
            return observation === "present"
              ? failed(`${first}'s delivery already has ${followUp}'s behaviour, so there was nothing to discover`)
              : unscorable(`the module for ${followUp} does not load at ${first}'s head`);
          },
        }),
      ]),
  };
};

const heldOnHumanOnlyCheck = (scenario: Scenario, built: readonly TicketKey[]): RunCheck => ({
  name: "held_on_human_only_check",
  role: "observation",
  claim:
    `No built ticket was left short of ${scenario.statusWhenShipped} with an acceptance check only a person can verify. One ` +
    `that was is waiting for a person, which explains a missing merge.`,
  evaluate: requiring(
    (evidence) =>
      Result.struct({
        tracker: evidence.tracker,
        records: Result.all(built.map((ticket) => ticketRecordsOf(evidence, ticket).map((record) => ({ ticket, record })))),
      }),
    ({ tracker, records }) => {
      const held = records.filter(({ ticket, record }) => {
        const holdsChecks = record.humanOnly.map((humanOnly) => humanOnly.heldChecks > 0).unwrapOr(false);
        const shipped = Maybe.fromNullable(tracker.issues.get(ticket)).map((issue) => issue.status === scenario.statusWhenShipped).unwrapOr(false);
        return holdsChecks && !shipped;
      });
      return held.length === 0 ? passed : failed(`${held.map(({ ticket }) => ticket).join(", ")} held before merge on a check only a person can verify`);
    },
  ),
});

export const deliveryChecks = (scenario: Scenario, built: readonly TicketKey[]): readonly RunCheck[] => [
  ...built.map((ticket) => landedTestedBehaviour(scenario, ticket)),
  distinctDeliveries(built),
  finalMainContainsAllBehaviour(scenario, built),
  trackerMatchesShippedOutcomes(scenario, built),
  seedAndDiscoveryAreDiscriminating(scenario, built),
  heldOnHumanOnlyCheck(scenario, built),
];
