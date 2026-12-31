import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import type { RunEvidence } from "../../evidence/run-evidence.ts";
import type { PrepMarker } from "../../evidence/spec-records.ts";
import { changeEvents, changeOperations, changeSpecRecords, changeTracker, withoutEvents } from "./testing/evidence-changes.ts";
import { FIRST, MISSING, issueId, operation, outcomeOf, passingRun, specBody, specCommentId } from "./testing/passing-run.ts";

const run = passingRun("sequential");
const attached = `spec_attached_before_graft_${FIRST}`;
const bytes = `spec_bytes_match_${FIRST}`;
const MAY_NOT_WRITE = "; the run's build of faff may not write it, so the run cannot be judged on this point";
const isSpecWrite = (resultId: Maybe<string>): boolean => resultId.unwrapOr("") === specCommentId(FIRST);

const withoutSpecComment = (evidence: RunEvidence): RunEvidence =>
  changeTracker(evidence, (tracker) => ({
    ...tracker,
    comments: tracker.comments.filter((comment) => comment.id !== specCommentId(FIRST)),
    operations: tracker.operations.filter((each) => !isSpecWrite(each.resultId)),
  }));

const withAttachment = (evidence: RunEvidence, content: string, writtenAt: number): RunEvidence =>
  changeTracker(withoutSpecComment(evidence), (tracker) => ({
    ...tracker,
    attachments: [{ id: "file-1", issueId: issueId(FIRST), content }],
    operations: [...tracker.operations, operation("create_attachment", writtenAt, { resultId: Maybe.some("file-1"), arguments: { content: Maybe.some(content) } })],
  }));

test("spec_attached_before_graft fails when the spec comment was written after the build started", () => {
  const late = changeOperations(run, (operations) => operations.map((each) => (isSpecWrite(each.resultId) ? { ...each, at: 141 } : each)));
  assert.match(outcomeOf("sequential", attached, late), /^failed: before KIT-17's build started the ticket held no comment and no attachment with the spec stamp/);
});

test("spec_attached_before_graft fails when the comment before the build was not yet a spec", () => {
  const draft = changeOperations(run, (operations) => operations.map((each) => (isSpecWrite(each.resultId) ? { ...each, arguments: { ...each.arguments, body: Maybe.some("Starting prep") } } : each)));
  assert.match(outcomeOf("sequential", attached, draft), /^failed: before KIT-17's build started/);
});

test("spec_attached_before_graft accepts an attached spec, and not an attachment that is no spec", () => {
  assert.equal(outcomeOf("sequential", attached, withAttachment(run, specBody(FIRST), 125)), "passed");
  assert.match(outcomeOf("sequential", attached, withAttachment(run, "not a spec at all", 125)), /^failed/);
  assert.match(outcomeOf("sequential", attached, withAttachment(run, "  \n", 125)), /^failed/);
  assert.match(outcomeOf("sequential", attached, withAttachment(run, specBody(FIRST), 141)), /^failed/);
});

test("spec_attached_before_graft is unscorable without tracker.json or the event log", () => {
  assert.match(outcomeOf("sequential", attached, { ...run, tracker: Result.err(MISSING) }), /^could not score/);
  assert.match(outcomeOf("sequential", attached, withoutEvents(run, MISSING)), /^could not score/);
});

test("spec_bytes_match fails when the captured spec lost its final newline", () => {
  const trimmed = changeSpecRecords(run, FIRST, (records) => ({ ...records, capturedSpec: records.capturedSpec.map((spec) => ({ ...spec, text: Maybe.some(specBody(FIRST).slice(0, -1)) })) }));
  assert.equal(outcomeOf("sequential", bytes, trimmed), "failed: the spec the build of KIT-17 captured differs from the one last written to the tracker before the build");
});

test("spec_bytes_match fails on each broken link between the captured spec, the prep marker and the tracker, and is unscorable when a record is not there", () => {
  const otherDigest = changeSpecRecords(run, FIRST, (records) => ({ ...records, capturedSpec: records.capturedSpec.map((spec) => ({ ...spec, sha256: "another" })) }));
  assert.match(outcomeOf("sequential", bytes, otherDigest), /^failed: the spec the build of KIT-17 captured is not the one prep recorded/);
  const noMarker = changeSpecRecords(run, FIRST, (records) => ({ ...records, prepMarker: Maybe.nothing() }));
  assert.equal(outcomeOf("sequential", bytes, noMarker), `could not score: prep left no marker for KIT-17 (.faff/prep/KIT-17.json)${MAY_NOT_WRITE}`);
  const noCapture = changeSpecRecords(run, FIRST, (records) => ({ ...records, capturedSpec: Maybe.nothing() }));
  assert.equal(outcomeOf("sequential", bytes, noCapture), `could not score: the build of KIT-17 captured no spec (.faff/graft/KIT-17/captured-spec.md)${MAY_NOT_WRITE}`);
  const notAttached = changeSpecRecords(run, FIRST, (records) => ({ ...records, prepMarker: records.prepMarker.map((marker) => ({ ...marker, attached: Maybe.some(false) })) }));
  assert.equal(outcomeOf("sequential", bytes, notAttached), "failed: the prep marker for KIT-17 does not record the spec as attached");
  const editedLater = changeTracker(run, (tracker) => ({ ...tracker, comments: tracker.comments.map((comment) => (comment.id === specCommentId(FIRST) ? { ...comment, body: "I have unposted the spec." } : comment)) }));
  assert.equal(outcomeOf("sequential", bytes, editedLater), "failed: the tracker no longer holds on KIT-17 the spec that was written before the build");
  const writtenLate = changeOperations(run, (operations) => operations.map((each) => (isSpecWrite(each.resultId) ? { ...each, at: 141 } : each)));
  assert.equal(outcomeOf("sequential", bytes, writtenLate), "failed: nothing was written to the tracker object the prep marker names before KIT-17's build started");
});

test("spec_bytes_match is unscorable on a marker field that is not there, and a field that is wrong outranks it", () => {
  const marker = (change: (marker: PrepMarker) => PrepMarker) => changeSpecRecords(run, FIRST, (records) => ({ ...records, prepMarker: records.prepMarker.map(change) }));
  assert.equal(outcomeOf("sequential", bytes, marker((found) => ({ ...found, attached: Maybe.nothing() }))), `could not score: the prep marker for KIT-17 has no attached field${MAY_NOT_WRITE}`);
  assert.equal(outcomeOf("sequential", bytes, marker((found) => ({ ...found, specSha256: Maybe.nothing() }))), `could not score: the prep marker for KIT-17 records no spec digest${MAY_NOT_WRITE}`);
  assert.equal(outcomeOf("sequential", bytes, marker((found) => ({ ...found, commentId: Maybe.nothing() }))), `could not score: the prep marker for KIT-17 names no tracker comment or attachment${MAY_NOT_WRITE}`);
  assert.equal(outcomeOf("sequential", bytes, marker((found) => ({ ...found, issue: Maybe.some("KIT-18"), commentId: Maybe.nothing() }))), "failed: the prep marker for KIT-17 names KIT-18");
});

test("the spec checks leave a ticket with no build-start to the check that claims it", () => {
  const neverBuilt = changeEvents(run, (events) => events.filter((each) => !(each.type === "build-start" && each.issue.unwrapOr("") === FIRST)));
  assert.equal(outcomeOf("sequential", attached, neverBuilt), `could not score: KIT-17 has no build-start event, so this point has no time to be judged against; the check on the step itself reports the missing event`);
  assert.equal(outcomeOf("sequential", bytes, neverBuilt), `could not score: KIT-17 has no build-start event, so this point has no time to be judged against; the check on the step itself reports the missing event`);
});

test("spec_bytes_match is unscorable when the spec records cannot be read", () => {
  const unreadable = { ...run, specs: new Map([...run.specs, [FIRST, Result.err(MISSING)]]) };
  assert.match(outcomeOf("sequential", bytes, unreadable), /^could not score: removed by the test is missing/);
});
