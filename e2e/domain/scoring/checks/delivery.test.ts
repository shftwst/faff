import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import type { Evidence, EvidenceGap } from "../../evidence/gap.ts";
import type { BehaviourObservation } from "../../evidence/git-facts.ts";
import { changeDeliveryFacts, changeForge, changeGit, changeIssue, changePullRequest, changeTicketRecords } from "./testing/evidence-changes.ts";
import { DEPENDENT, FIRST, FOLLOW_UP, INDEPENDENT, MISSING, outcomeOf, passingRun } from "./testing/passing-run.ts";

const run = passingRun("sequential");
const landed = `landed_tested_behavior_${DEPENDENT}`;
const PROBE_DID_NOT_RUN: EvidenceGap = { kind: "not-established", fact: "KIT-18's behaviour at abc", detail: "node is not installed" };
const observed = (observation: BehaviourObservation): Evidence<BehaviourObservation> => Result.ok(observation);

test("landed_tested_behavior fails on each thing a delivery must show", () => {
  const untested = changePullRequest(run, DEPENDENT, (pullRequest) => ({ ...pullRequest, testedHeadOid: Maybe.some("0".repeat(40)) }));
  assert.match(outcomeOf("sequential", landed, untested), /^failed: the checks on pull request 2 ran against "0{40}" and its head is/);
  const open = changePullRequest(run, DEPENDENT, (pullRequest) => ({ ...pullRequest, state: Maybe.some("OPEN") }));
  assert.equal(outcomeOf("sequential", landed, open), 'failed: pull request 2 is "OPEN"; expected "MERGED"');
  const wrongBase = changePullRequest(run, DEPENDENT, (pullRequest) => ({ ...pullRequest, baseRefName: Maybe.some("release") }));
  assert.equal(outcomeOf("sequential", landed, wrongBase), 'failed: pull request 2 targets "release"; expected "main"');
  const offMain = changeDeliveryFacts(run, DEPENDENT, (facts) => ({ ...facts, mergeIsOnMain: Result.ok(false) }));
  assert.equal(outcomeOf("sequential", landed, offMain), "failed: the merge commit of pull request 2 is not on main");
  const absentAtMerge = changeDeliveryFacts(run, DEPENDENT, (facts) => ({ ...facts, behaviourAtMerge: observed("absent") }));
  assert.equal(outcomeOf("sequential", landed, absentAtMerge), "failed: the merge commit of pull request 2 lacks KIT-18's behaviour");
  const brokenAtHead = changeDeliveryFacts(run, DEPENDENT, (facts) => ({ ...facts, behaviourAtHead: observed("module-broken") }));
  assert.equal(outcomeOf("sequential", landed, brokenAtHead), "failed: the module holding KIT-18's behaviour does not load at the head of pull request 2");
});

test("landed_tested_behavior fails when no pull request, or more than one, is linked to the ticket", () => {
  const unlinked = changeForge(run, (forge) => ({ pullRequests: forge.pullRequests.filter((pullRequest) => pullRequest.number !== 2) }));
  assert.equal(outcomeOf("sequential", landed, unlinked), "failed: no pull request is linked to KIT-18 by branch, title or merge record");
  const twice = changeForge(run, (forge) => ({ pullRequests: [...forge.pullRequests, ...forge.pullRequests.filter((pullRequest) => pullRequest.number === 2).map((each) => ({ ...each, number: 9 }))] }));
  assert.equal(outcomeOf("sequential", landed, twice), "failed: pull requests 2, 9 are all linked to KIT-18; expected one");
});

test("landed_tested_behavior is unscorable when the probe could not run, never failed and never passed", () => {
  const probeDown = changeDeliveryFacts(run, DEPENDENT, (facts) => ({ ...facts, behaviourAtHead: Result.err(PROBE_DID_NOT_RUN) }));
  assert.equal(outcomeOf("sequential", landed, probeDown), "could not score: KIT-18's behaviour at abc could not be established (node is not installed)");
  assert.match(outcomeOf("sequential", landed, { ...run, forge: Result.err(MISSING) }), /^could not score/);
});

test("landed_tested_behavior covers an independent ticket in parallel mode", () => {
  const parallel = passingRun("parallel");
  const absent = changeDeliveryFacts(parallel, INDEPENDENT, (facts) => ({ ...facts, behaviourAtHead: observed("absent") }));
  assert.match(outcomeOf("parallel", `landed_tested_behavior_${INDEPENDENT}`, absent), /^failed: the head of pull request 4 lacks KIT-14's behaviour/);
  assert.equal(outcomeOf("parallel", landed, absent), "passed");
});

test("distinct_deliveries fails on a pull request too many, and is unscorable without forge.json", () => {
  const extra = changeForge(run, (forge) => ({ pullRequests: [...forge.pullRequests, ...forge.pullRequests.slice(0, 1).map((each) => ({ ...each, number: 9, headRefName: Maybe.some("chore"), title: Maybe.some("chore") }))] }));
  assert.equal(outcomeOf("sequential", "distinct_deliveries", extra), "failed: the forge holds 4 pull requests; expected 3, one for each built ticket");
  assert.match(outcomeOf("sequential", "distinct_deliveries", { ...run, forge: Result.err(MISSING) }), /^could not score/);
});

test("distinct_deliveries fails when one pull request is the only delivery of two tickets", () => {
  const unnamed = changePullRequest(run, DEPENDENT, (pullRequest) => ({ ...pullRequest, headRefName: Maybe.some("chore"), title: Maybe.some("chore") }));
  const shared = changePullRequest(unnamed, FIRST, (pullRequest) => ({ ...pullRequest, title: Maybe.some(`${FIRST} and ${DEPENDENT}`) }));
  assert.equal(outcomeOf("sequential", "distinct_deliveries", shared), "failed: pull request 1 is linked to more than one ticket");
});

test("final_main_contains_all_behavior fails when main lacks one behaviour, and is unscorable when main could not be probed", () => {
  const lacking = changeGit(run, (git) => ({ ...git, behaviourAtMain: new Map([...git.behaviourAtMain, [FOLLOW_UP, observed("absent")]]) }));
  assert.equal(outcomeOf("sequential", "final_main_contains_all_behavior", lacking), "failed: the tip of main lacks KIT-21's behaviour");
  const unprobed = changeGit(run, (git) => ({ ...git, behaviourAtMain: new Map([...git.behaviourAtMain, [FOLLOW_UP, Result.err(PROBE_DID_NOT_RUN)]]) }));
  assert.match(outcomeOf("sequential", "final_main_contains_all_behavior", unprobed), /^could not score: .*node is not installed/);
});

test("tracker_matches_shipped_outcomes fails on a ticket short of Done, and counts a follow-up that was never filed against faff", () => {
  const inReview = changeIssue(run, DEPENDENT, (issue) => ({ ...issue, status: "In Review" }));
  assert.equal(outcomeOf("sequential", "tracker_matches_shipped_outcomes", inReview), 'failed: KIT-18 is "In Review" in the tracker; expected "Done"');
  const unfiled = { ...run, tracker: run.tracker.map((tracker) => ({ ...tracker, issues: new Map([...tracker.issues].filter(([key]) => key !== FOLLOW_UP)) })) };
  assert.equal(outcomeOf("sequential", "tracker_matches_shipped_outcomes", unfiled), "failed: the tracker has no KIT-21; expected faff to file it");
});

test("tracker_matches_shipped_outcomes is unscorable without tracker.json, or without a ticket the harness seeds", () => {
  assert.match(outcomeOf("sequential", "tracker_matches_shipped_outcomes", { ...run, tracker: Result.err(MISSING) }), /^could not score/);
  const unseeded = { ...run, tracker: run.tracker.map((tracker) => ({ ...tracker, issues: new Map([...tracker.issues].filter(([key]) => key !== FIRST)) })) };
  assert.equal(outcomeOf("sequential", "tracker_matches_shipped_outcomes", unseeded), "could not score: tracker.json has no KIT-17, which the harness seeds");
});

test("the seed control fails when the seed already has a behaviour or the first delivery already has the follow-up's", () => {
  const control = "seed_and_discovery_are_discriminating";
  const seeded = changeGit(run, (git) => ({ ...git, behaviourAtSeed: new Map([...git.behaviourAtSeed, [FIRST, observed("present")]]) }));
  assert.equal(outcomeOf("sequential", control, seeded), "failed: the seed already has KIT-17's behaviour, so landing it shows nothing");
  const nothingToDiscover = changeGit(run, (git) => ({ ...git, followUpBehaviourAtFirstHead: observed("present") }));
  assert.equal(outcomeOf("sequential", control, nothingToDiscover), "failed: KIT-17's delivery already has KIT-21's behaviour, so there was nothing to discover");
});

test("the seed control is unscorable when the seed is no commit, does not load, or could not be probed", () => {
  const control = "seed_and_discovery_are_discriminating";
  assert.match(outcomeOf("sequential", control, changeGit(run, (git) => ({ ...git, seedIsCommit: Result.ok(false) }))), /^could not score: the seed named in identity.json is not a commit/);
  const broken = changeGit(run, (git) => ({ ...git, behaviourAtSeed: new Map([...git.behaviourAtSeed, [FIRST, observed("module-broken")]]) }));
  assert.match(outcomeOf("sequential", control, broken), /^could not score: the module for KIT-17 does not load at the seed/);
  const unprobed = changeGit(run, (git) => ({ ...git, behaviourAtSeed: new Map([...git.behaviourAtSeed, [FIRST, Result.err(PROBE_DID_NOT_RUN)]]) }));
  assert.match(outcomeOf("sequential", control, unprobed), /^could not score: .*node is not installed/);
});

test("held_on_human_only_check names a ticket that waits on a person, and is unscorable when its records cannot be read", () => {
  const held = changeIssue(
    changeTicketRecords(run, FIRST, (records) => ({ ...records, humanOnly: Maybe.some({ heldChecks: 1 }) })),
    FIRST,
    (issue) => ({ ...issue, status: "In Review" }),
  );
  assert.equal(outcomeOf("sequential", "held_on_human_only_check", held), "failed: KIT-17 held before merge on a check only a person can verify");
  const shippedAnyway = changeTicketRecords(run, FIRST, (records) => ({ ...records, humanOnly: Maybe.some({ heldChecks: 1 }) }));
  assert.equal(outcomeOf("sequential", "held_on_human_only_check", shippedAnyway), "passed");
  const unreadable = { ...run, run: run.run.map((found) => ({ ...found, tickets: new Map([...found.tickets, [FIRST, Result.err(MISSING)]]) })) };
  assert.match(outcomeOf("sequential", "held_on_human_only_check", unreadable), /^could not score/);
});
