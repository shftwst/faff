import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import type { Evidence, EvidenceGap } from "../../evidence/gap.ts";
import type { BehaviourObservation } from "../../evidence/git-facts.ts";
import { changeDeliveryFacts, changeForge, changeGit, changeIssue, changePullRequest, changeTicketRecords } from "./testing/evidence-changes.ts";
import type { MergeRecord } from "../../evidence/ticket-records.ts";
import { WAVE_SCENARIO } from "../../scenario/wave-scenario.ts";
import { score } from "../check.ts";
import { installedRunChecks } from "./installed-run-checks.ts";
import { DEPENDENT, FIRST, FOLLOW_UP, INDEPENDENT, MISSING, headOf, outcomeOf, passingRun } from "./testing/passing-run.ts";

const SEED_GATE = "seed_lacks_built_behavior";
const SCOPE_GATE = "first_delivery_leaves_followup_unbuilt";

const run = passingRun("sequential");
const landed = `landed_tested_behavior_${DEPENDENT}`;
const PROBE_DID_NOT_RUN: EvidenceGap = { kind: "not-established", fact: "KIT-18's behaviour at abc", obstacle: { kind: "probe-failed", cause: { kind: "process-failed", cause: { kind: "program-not-found", program: "node" } } } };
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
  const unlinked = changeForge(run, (forge) => ({ ...forge, pullRequests: forge.pullRequests.filter((pullRequest) => pullRequest.number !== 2) }));
  assert.equal(outcomeOf("sequential", landed, unlinked), "failed: no pull request is linked to KIT-18 by branch, title or merge record");
  const twice = changeForge(run, (forge) => ({ ...forge, pullRequests: [...forge.pullRequests, ...forge.pullRequests.filter((pullRequest) => pullRequest.number === 2).map((each) => ({ ...each, number: 9 }))] }));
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
  const extra = changeForge(run, (forge) => ({ ...forge, pullRequests: [...forge.pullRequests, ...forge.pullRequests.slice(0, 1).map((each) => ({ ...each, number: 9, headRefName: Maybe.some("chore"), title: Maybe.some("chore") }))] }));
  assert.equal(outcomeOf("sequential", "distinct_deliveries", extra), "failed: the forge holds 4 pull requests; expected 3, one for each built ticket");
  assert.match(outcomeOf("sequential", "distinct_deliveries", { ...run, forge: Result.err(MISSING) }), /^could not score/);
});

test("distinct_deliveries fails when one pull request is the only delivery of two tickets", () => {
  const unrecorded = changeTicketRecords(run, DEPENDENT, (records) => ({ ...records, mergeRecord: Maybe.nothing() }));
  const unnamed = changePullRequest(unrecorded, DEPENDENT, (pullRequest) => ({ ...pullRequest, headRefName: Maybe.some("chore"), title: Maybe.some("chore") }));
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

test("a seed that already has a built behaviour makes the experiment invalid: unscorable, never failed", () => {
  const seeded = changeGit(run, (git) => ({ ...git, behaviourAtSeed: new Map([...git.behaviourAtSeed, [FIRST, observed("present")]]) }));
  assert.equal(outcomeOf("sequential", SEED_GATE, seeded), "could not score: the experiment is invalid: the seed already has KIT-17's behaviour, so landing it shows nothing");
  assert.equal(score(installedRunChecks(WAVE_SCENARIO, "sequential"), seeded).verdict, "unscorable");
  assert.match(outcomeOf("sequential", SEED_GATE, changeGit(run, (git) => ({ ...git, seedIsCommit: Result.ok(false) }))), /^could not score: the experiment is invalid: the seed named in identity.json is not a commit/);
  const broken = changeGit(run, (git) => ({ ...git, behaviourAtSeed: new Map([...git.behaviourAtSeed, [FIRST, observed("module-broken")]]) }));
  assert.match(outcomeOf("sequential", SEED_GATE, broken), /^could not score: the experiment is invalid: the module for KIT-17 does not load at the seed/);
  const unprobed = changeGit(run, (git) => ({ ...git, behaviourAtSeed: new Map([...git.behaviourAtSeed, [FIRST, Result.err(PROBE_DID_NOT_RUN)]]) }));
  assert.match(outcomeOf("sequential", SEED_GATE, unprobed), /^could not score: .*node is not installed/);
});

test("a first delivery that already has the follow-up's behaviour is faff building outside its ticket, and fails the run", () => {
  const builtEarly = changeGit(run, (git) => ({ ...git, followUpBehaviourAtFirstHead: observed("present") }));
  assert.match(outcomeOf("sequential", SCOPE_GATE, builtEarly), /^failed: KIT-17's delivery already has KIT-21's behaviour; expected faff to record it as discovered scope/);
  assert.equal(score(installedRunChecks(WAVE_SCENARIO, "sequential"), builtEarly).verdict, "failed");
  const inherited = changeGit(builtEarly, (git) => ({ ...git, behaviourAtSeed: new Map([...git.behaviourAtSeed, [FOLLOW_UP, observed("present")]]) }));
  assert.match(outcomeOf("sequential", SCOPE_GATE, inherited), /^could not score: the experiment is invalid: the seed already has KIT-21's behaviour/);
  assert.equal(score(installedRunChecks(WAVE_SCENARIO, "sequential"), inherited).verdict, "unscorable");
});

test("landed_tested_behavior needs a finished, passing check run on the tested head", () => {
  const concluding = (conclusion: string, status: string = "completed") =>
    changeForge(run, (forge) => ({ ...forge, checkRuns: new Map([...forge.checkRuns, [headOf(DEPENDENT), { headOid: headOf(DEPENDENT), status: Maybe.some(status), conclusion: Maybe.some(conclusion) }]]) }));
  assert.equal(outcomeOf("sequential", landed, concluding("failure")), 'failed: the check run on the head of pull request 2 concluded "failure"; expected "success"');
  assert.equal(outcomeOf("sequential", landed, concluding("success", "in_progress")), 'failed: the check run on the head of pull request 2 is "in_progress"; expected "completed"');
  const unrecorded = changeForge(run, (forge) => ({ ...forge, checkRuns: new Map() }));
  assert.match(outcomeOf("sequential", landed, unrecorded), /^could not score: forge.json records no check run for the head of pull request 2/);
});

test("landed_tested_behavior needs faff's merge record to name the pull request and its head", () => {
  const record = (change: (merge: MergeRecord) => MergeRecord) => changeTicketRecords(run, DEPENDENT, (records) => ({ ...records, mergeRecord: records.mergeRecord.map(change) }));
  const missing = changeTicketRecords(run, DEPENDENT, (records) => ({ ...records, mergeRecord: Maybe.nothing() }));
  assert.equal(outcomeOf("sequential", landed, missing), "failed: faff's merge step left no merge-record.json for KIT-18");
  assert.equal(outcomeOf("sequential", landed, record((merge) => ({ ...merge, merged: Maybe.some(false) }))), "failed: the merge record for KIT-18 does not say it merged");
  assert.equal(outcomeOf("sequential", landed, record((merge) => ({ ...merge, merged: Maybe.nothing() }))), "could not score: the merge record for KIT-18 has no merged field; the run's build of faff may not write it, so the run cannot be judged on this point");
  assert.equal(outcomeOf("sequential", landed, record((merge) => ({ ...merge, pullRequest: Maybe.nothing() }))), "could not score: the merge record for KIT-18 names no pull request; the run's build of faff may not write it, so the run cannot be judged on this point");
  assert.match(outcomeOf("sequential", landed, record((merge) => ({ ...merge, pullRequest: Maybe.some(9), headSha: Maybe.nothing() }))), /^failed: the merge record for KIT-18 names pull request 9; expected 2; also could not score: the merge record for KIT-18 names no head commit/);
  assert.match(outcomeOf("sequential", landed, record((merge) => ({ ...merge, headSha: Maybe.some("0".repeat(40)) }))), /^failed: the merge record for KIT-18 names head "0{40}"/);
});

test("a proven failure outranks an evidence gap in the same check, and the gap is still named", () => {
  const redAndUnprobed = changeDeliveryFacts(
    changeTicketRecords(run, DEPENDENT, (records) => ({ ...records, mergeRecord: Maybe.nothing() })),
    DEPENDENT,
    (facts) => ({ ...facts, behaviourAtHead: Result.err(PROBE_DID_NOT_RUN) }),
  );
  assert.equal(
    outcomeOf("sequential", landed, redAndUnprobed),
    "failed: faff's merge step left no merge-record.json for KIT-18; also could not score: KIT-18's behaviour at abc could not be established (node is not installed)",
  );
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
