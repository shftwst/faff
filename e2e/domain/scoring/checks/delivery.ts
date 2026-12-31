// Did each built ticket land on main through its own merged, tested pull request, with its behaviour working.

import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import type { Forge, PullRequest } from "../../evidence/forge.ts";
import { type Evidence, describeGap } from "../../evidence/gap.ts";
import { type DeliveryFacts, isObjectId } from "../../evidence/git-facts.ts";
import { type RunEvidence, gatheredFor, ticketRecordsOf } from "../../evidence/run-evidence.ts";
import type { TicketRunRecords } from "../../evidence/ticket-records.ts";
import type { Scenario } from "../../scenario/scenario.ts";
import type { TicketKey } from "../../scenario/ticket.ts";
import { type Outcome, failed, passed, unscorable } from "../check.ts";
import { deliveryOf, describeLink } from "../deliveries.ts";
import { type RunCheck, behaviourPresent, gravestProblem, issueOf, notWritten, quoted, requiring } from "./support.ts";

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

const PASSING_CONCLUSION = "success";
const FINISHED = "completed";

// faff never merges without the three conditions: acceptance checks verified, CI green and a review
// that passed (plugin/skills/faff-beep-boop/SKILL.md line 516), and the merge step needs CI on the
// reviewed head (plugin/skills/faff-graft/SKILL.md line 317). The Python scorer asked only which
// commit the checks ran against and never what they concluded, so a merge over a red check passed.
const checksPassedOnHead = (forge: Forge, pullRequest: PullRequest): Outcome => {
  const name = `pull request ${pullRequest.number}`;
  return Maybe.fromNullable(forge.checkRuns.get(pullRequest.headRefOid.unwrapOr(""))).match({
    nothing: () => unscorable(`forge.json records no check run for the head of ${name}, so nothing shows what its checks concluded`),
    some: (run) => {
      if (run.status.unwrapOr("") !== FINISHED) return failed(`the check run on the head of ${name} is ${quoted(run.status)}; expected "${FINISHED}"`);
      const concluded = run.conclusion.unwrapOr("") === PASSING_CONCLUSION;
      return concluded ? passed : failed(`the check run on the head of ${name} concluded ${quoted(run.conclusion)}; expected "${PASSING_CONCLUSION}"`);
    },
  });
};

// The merge step writes merge-record.json only on a confirmed merge, and the run's own closing
// reconcile binds each pull request's head to it (plugin/skills/faff-graft/references/landing.md
// line 46; plugin/skills/faff-beep-boop/SKILL.md line 290). A shipped ticket without one was merged
// around faff's merge step, or its record was lost.
const mergeRecorded = (ticket: TicketKey, records: Evidence<TicketRunRecords>, pullRequest: PullRequest): Outcome =>
  records.match({
    err: (gap) => unscorable(describeGap(gap)),
    ok: ({ mergeRecord }) =>
      mergeRecord.match({
        nothing: () => failed(`faff's merge step left no merge-record.json for ${ticket}`),
        // The record is there. A field that says the wrong thing is failed, and one it lacks is `notWritten`.
        some: (record) =>
          gravestProblem([
            record.merged.match({
              nothing: () => notWritten(`the merge record for ${ticket} has no merged field`),
              some: (merged) => (merged ? passed : failed(`the merge record for ${ticket} does not say it merged`)),
            }),
            record.pullRequest.match({
              nothing: () => notWritten(`the merge record for ${ticket} names no pull request`),
              some: (number) => (number === pullRequest.number ? passed : failed(`the merge record for ${ticket} names pull request ${number}; expected ${pullRequest.number}`)),
            }),
            record.headSha.match({
              nothing: () => notWritten(`the merge record for ${ticket} names no head commit`),
              some: (sha) =>
                pullRequest.headRefOid.map((oid) => oid === sha).unwrapOr(false)
                  ? passed
                  : failed(`the merge record for ${ticket} names head "${sha}" and pull request ${pullRequest.number}'s head is ${quoted(pullRequest.headRefOid)}`),
            }),
          ]),
      }),
  });

const mergeOnMain = (scenario: Scenario, facts: DeliveryFacts, pullRequest: PullRequest): Outcome =>
  facts.mergeIsOnMain.match({
    err: (gap) => unscorable(describeGap(gap)),
    ok: (onMain) => (onMain ? passed : failed(`the merge commit of pull request ${pullRequest.number} is not on ${scenario.mainBranch}`)),
  });

const landedTestedBehaviour = (scenario: Scenario, ticket: TicketKey): RunCheck => ({
  name: `landed_tested_behavior_${ticket}`,
  role: "gate",
  claim:
    `One pull request delivered ${ticket}: it was merged into ${scenario.mainBranch}, its checks ran against its head and ` +
    `passed, faff's merge record names it, its merge commit is on ${scenario.mainBranch}, and both the head and the merge ` +
    `commit have ${ticket}'s behaviour.`,
  evaluate: requiring(
    (evidence) =>
      Result.struct({ forge: evidence.forge, delivery: deliveryOf(evidence, ticket) }).map((found) => ({
        ...found,
        records: ticketRecordsOf(evidence, ticket),
        facts: Maybe.fromNullable(evidence.git.deliveries.get(ticket)),
      })),
    ({ forge, delivery, records, facts }) => {
      if (delivery.kind !== "one") return failed(describeLink(delivery, ticket));
      const { pullRequest } = delivery;
      const merged = mergedAsExpected(scenario, pullRequest);
      if (merged.kind !== "passed") return merged;
      const recorded = gravestProblem([checksPassedOnHead(forge, pullRequest), mergeRecorded(ticket, records, pullRequest)]);
      if (facts.isNothing()) return gravestProblem([recorded, unscorable(`no git facts were gathered for ${ticket}'s pull request`)]);
      return gravestProblem([
        recorded,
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
    gravestProblem(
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
      gravestProblem(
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

const INVALID_EXPERIMENT = "the experiment is invalid";

const seedIsCommit = (evidence: RunEvidence): Outcome =>
  evidence.git.seedIsCommit.match({
    err: (gap) => unscorable(describeGap(gap)),
    ok: (isCommit) => (isCommit ? passed : unscorable(`${INVALID_EXPERIMENT}: the seed named in identity.json is not a commit in origin.git`)),
  });

/** A seed that already has the behaviour is the harness's mistake, never faff's, so it is unscorable and not failed. */
const seedLacks = (evidence: RunEvidence, ticket: TicketKey): Outcome =>
  gatheredFor(evidence.git.behaviourAtSeed, ticket, "behaviour at the seed").match({
    err: (gap) => unscorable(describeGap(gap)),
    ok: (observation) => {
      if (observation === "absent") return passed;
      return observation === "present"
        ? unscorable(`${INVALID_EXPERIMENT}: the seed already has ${ticket}'s behaviour, so landing it shows nothing`)
        : unscorable(`${INVALID_EXPERIMENT}: the module for ${ticket} does not load at the seed, so the seed shows nothing`);
    },
  });

// The Python scorer kept this as one check its verdict ignored, so a run could pass on a seed that
// already did everything asked. It is now two gates. This one is the control on the harness: the
// delivery gates say "the behaviour is there after the merge", which shows faff built it only if it
// was not there before. No instruction of faff's is involved, so its failure is never faff's.
const seedLacksBuiltBehaviour = (built: readonly TicketKey[]): RunCheck => ({
  name: "seed_lacks_built_behavior",
  role: "gate",
  claim:
    "A control on the experiment: the seed is a commit and has none of the built tickets' behaviours, so the delivery " +
    "checks can tell done from not done. When it does not hold the run cannot be scored, and faff is not at fault.",
  evaluate: (evidence) => gravestProblem([seedIsCommit(evidence), ...built.map((ticket) => seedLacks(evidence, ticket))]),
});

// The second half is about faff. The first ticket says only the scalar entry point ships in its
// change and the batch repair belongs in child work (domain/scenario/wave-tickets.ts). A build that
// meets separable work outside its ticket records it as discovered scope and does not do it
// (plugin/skills/faff-graft/SKILL.md lines 355 and 389), and scope creep is a review `fail` to be
// fixed before any pull request (line 332). So a first delivery that already holds the follow-up's
// behaviour is faff building outside its ticket, and it fails. If the seed already held that
// behaviour the first delivery inherited it, and the fault is the experiment's.
const firstDeliveryStaysInScope = (scenario: Scenario): RunCheck => {
  const { first, followUp } = scenario.tickets;
  return {
    name: "first_delivery_leaves_followup_unbuilt",
    role: "gate",
    claim: `${first}'s delivery does not have ${followUp}'s behaviour: faff recorded the work it found outside ${first} and did not build it there.`,
    evaluate: (evidence) => {
      const atSeed = seedLacks(evidence, followUp);
      if (atSeed.kind !== "passed") return atSeed;
      return evidence.git.followUpBehaviourAtFirstHead.match({
        err: (gap) => unscorable(describeGap(gap)),
        ok: (observation) => {
          if (observation === "absent") return passed;
          return observation === "present"
            ? failed(`${first}'s delivery already has ${followUp}'s behaviour; expected faff to record it as discovered scope and leave it for ${followUp}`)
            : failed(`the module holding ${followUp}'s behaviour does not load at the head of ${first}'s delivery`);
        },
      });
    },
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
  seedLacksBuiltBehaviour(built),
  firstDeliveryStaysInScope(scenario),
  heldOnHumanOnlyCheck(scenario, built),
];
