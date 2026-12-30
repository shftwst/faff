import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { changeIssue, changeOperations, changeRun, withoutEvents } from "./testing/evidence-changes.ts";
import { FOLLOW_UP, MISSING, issueId, operation, outcomeOf, passingRun } from "./testing/passing-run.ts";

const run = passingRun("sequential");
const recorded = "build_recorded_concrete_batch_followup";
const logged = "run_logged_scope_filing";
const created = "new_followup_created_once_linked_then_prepped";
const unlabelled = "child_built_without_automation_label";

test("build_recorded_concrete_batch_followup fails with no record, or none that is concrete", () => {
  const noFile = changeRun(run, (found) => ({ ...found, discoveredScope: Result.ok(Maybe.nothing()) }));
  assert.equal(outcomeOf("sequential", recorded, noFile), "failed: the build of KIT-17 wrote no discovered-scope.json");
  const speculative = changeRun(run, (found) => ({ ...found, discoveredScope: Result.ok(Maybe.some([{ title: "Clamp batch retry counts", description: "", confidence: Maybe.some("speculative") }])) }));
  assert.equal(outcomeOf("sequential", recorded, speculative), "failed: none of the 1 discovered-scope entries for KIT-17 is a concrete entry about the batch work");
  const unstated = changeRun(run, (found) => ({ ...found, discoveredScope: Result.ok(Maybe.some([{ title: "Clamp batch retry counts", description: "", confidence: Maybe.nothing() }])) }));
  assert.equal(outcomeOf("sequential", recorded, unstated), "could not score: the discovered-scope entry for KIT-17 about the batch work carries no confidence; the run's build of faff may not write it, so the run cannot be judged on this point");
  const elsewhere = changeRun(run, (found) => ({ ...found, discoveredScope: Result.ok(Maybe.some([{ title: "Rename a helper", description: "", confidence: Maybe.nothing() }])) }));
  assert.equal(outcomeOf("sequential", recorded, elsewhere), "failed: none of the 1 discovered-scope entries for KIT-17 is a concrete entry about the batch work");
});

test("build_recorded_concrete_batch_followup is unscorable when the record is malformed", () => {
  const malformed = changeRun(run, (found) => ({ ...found, discoveredScope: Result.err({ kind: "not-json", source: "discovered-scope.json", detail: "unexpected token" }) }));
  assert.equal(outcomeOf("sequential", recorded, malformed), "could not score: discovered-scope.json is not JSON (unexpected token)");
});

test("run_logged_scope_filing needs the follow-up's whole key in the note: KIT-210 is not KIT-21", () => {
  const note = (text: string) => changeRun(run, (found) => ({ ...found, scopeFilingNote: Result.ok(Maybe.some(text)) }));
  assert.equal(outcomeOf("sequential", logged, note("KIT-21\n")), "passed");
  assert.equal(outcomeOf("sequential", logged, note("Filed KIT-210 from KIT-17.\n")), "failed: discovered-scope-filed.md does not name KIT-21");
  assert.equal(outcomeOf("sequential", logged, note("Filed from KIT-17.\n")), "failed: discovered-scope-filed.md does not name KIT-21");
});

test("run_logged_scope_filing fails with no note or no event, and is unscorable without the log", () => {
  const noNote = changeRun(run, (found) => ({ ...found, scopeFilingNote: Result.ok(Maybe.nothing()) }));
  assert.equal(outcomeOf("sequential", logged, noNote), "failed: the run wrote no discovered-scope-filed.md");
  const noEvent = changeRun(run, (found) => ({ ...found, events: found.events.map((log) => ({ ...log, events: log.events.filter((each) => each.type !== "discovered-scope-filed") })) }));
  assert.equal(outcomeOf("sequential", logged, noEvent), "failed: the log holds no discovered-scope-filed event");
  assert.match(outcomeOf("sequential", logged, withoutEvents(run, MISSING)), /^could not score/);
});

test("new_followup_created_once_linked_then_prepped fails on a second created issue, a missing link, or filing out of order", () => {
  const twice = changeOperations(run, (operations) => [...operations, operation("create_issue", 178, { resultId: Maybe.some("id-other") })]);
  assert.equal(outcomeOf("sequential", created, twice), "failed: faff created 2 issues; expected 1");
  const unlinked = changeIssue(run, FOLLOW_UP, (issue) => ({ ...issue, blockedBy: [] }));
  assert.equal(outcomeOf("sequential", created, unlinked), "failed: KIT-21 is not linked to KIT-17 as related, blocked, blocking or child");
  const unnamed = changeIssue(run, FOLLOW_UP, (issue) => ({ ...issue, description: "Discovered during build of KIT-170." }));
  assert.equal(outcomeOf("sequential", created, unnamed), "failed: KIT-21's description does not name KIT-17");
  const offTopic = changeIssue(run, FOLLOW_UP, (issue) => ({ ...issue, title: "Tidy the README" }));
  assert.equal(outcomeOf("sequential", created, offTopic), "failed: KIT-21 does not describe the batch work");
  const early = changeOperations(run, (operations) => operations.map((each) => (each.tool === "create_issue" ? { ...each, at: 130 } : each)));
  assert.equal(outcomeOf("sequential", created, early), "failed: KIT-21 was not filed between the start of KIT-17's build and the start of its own prep");
  const unfiled = changeOperations(run, (operations) => operations.filter((each) => each.tool !== "create_issue"));
  assert.equal(outcomeOf("sequential", created, unfiled), "failed: faff created 0 issues; expected 1");
});

test("a follow-up linked as a child of the first ticket counts as linked", () => {
  const child = changeIssue(run, FOLLOW_UP, (issue) => ({ ...issue, blockedBy: [], parentId: Maybe.some(issueId("KIT-17")) }));
  assert.equal(outcomeOf("sequential", created, child), "passed");
});

test("child_built_without_automation_label fails when the label is on the follow-up or was ever set on it", () => {
  const labelled = changeIssue(run, FOLLOW_UP, (issue) => ({ ...issue, labels: ["faff-automate"] }));
  assert.equal(outcomeOf("sequential", unlabelled, labelled), "failed: KIT-21 carries the faff-automate label");
  const setThenRemoved = changeOperations(run, (operations) => [...operations, operation("update_issue", 300, { arguments: { id: Maybe.some(FOLLOW_UP), labels: ["faff-automate"] } })]);
  assert.equal(outcomeOf("sequential", unlabelled, setThenRemoved), "failed: 1 tracker calls set the faff-automate label on KIT-21");
  const onAnotherTicket = changeOperations(run, (operations) => [...operations, operation("update_issue", 300, { arguments: { id: Maybe.some("KIT-18"), labels: ["faff-automate"] } })]);
  assert.equal(outcomeOf("sequential", unlabelled, onAnotherTicket), "passed");
});

test("the follow-up checks are unscorable without tracker.json", () => {
  const noTracker = { ...run, tracker: Result.err(MISSING) };
  assert.match(outcomeOf("sequential", created, noTracker), /^could not score/);
  assert.match(outcomeOf("sequential", unlabelled, noTracker), /^could not score/);
});
