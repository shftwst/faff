// Was each ticket's spec on the tracker before its build started, and is it the spec the build used.

import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import type { Instant } from "../../evidence/instant.ts";
import { eventsOf, specRecordsOf } from "../../evidence/run-evidence.ts";
import type { Issue, Operation, Tracker } from "../../evidence/tracker.ts";
import type { Scenario } from "../../scenario/scenario.ts";
import type { TicketKey } from "../../scenario/ticket.ts";
import { failed, passed } from "../check.ts";
import { isSpecComment } from "../spec-comment.ts";
import { firstBuildStart } from "../timeline.ts";
import { COMMENT_WRITES, acknowledged } from "../tracker-reads.ts";
import { type RunCheck, issueOf, requiring } from "./support.ts";

const ATTACHMENT_WRITE = "create_attachment";

const returned = (operation: Operation, ids: ReadonlySet<string>): boolean => operation.resultId.map((id) => ids.has(id)).unwrapOr(false);

// The Python scorer let any attachment that was not blank stand for the spec. An attached spec is
// the same document as a posted one, so it is held to the same test: faff's spec stamp naming the
// ticket, which `faff prep attach` puts under the first heading of every spec it attaches
// (plugin/skills/faff/references/kernel.md line 300), and a filled definition of done.
const attachedSpecBefore = (tracker: Tracker, issue: Issue, ticket: TicketKey, writes: readonly Operation[]): boolean => {
  const files = new Set(tracker.attachments.filter((file) => file.issueId === issue.id && isSpecComment(file.content, ticket)).map((file) => file.id));
  return writes.some((write) => write.tool === ATTACHMENT_WRITE && returned(write, files));
};

/** Each of the ticket's comments as it stood after the last of the given writes to it. */
const commentTextsAfter = (tracker: Tracker, issue: Issue, writes: readonly Operation[]): readonly string[] => {
  const comments = new Set(tracker.comments.filter((comment) => comment.issueId === issue.id).map((comment) => comment.id));
  const latest = new Map(
    writes
      .filter((write) => COMMENT_WRITES.has(write.tool) && returned(write, comments))
      .map((write) => [write.resultId.unwrapOr(""), write.arguments.body.unwrapOr("")] as const),
  );
  return [...latest.values()];
};

const specAttachedBeforeGraft = (scenario: Scenario, ticket: TicketKey): RunCheck => ({
  name: `spec_attached_before_graft_${ticket}`,
  role: "gate",
  claim:
    `Before ${ticket}'s build started, the ticket held a spec: a comment or an attachment with faff's spec stamp and a ` +
    `filled definition of done.`,
  evaluate: requiring(
    (evidence) => Result.struct({ tracker: evidence.tracker, events: eventsOf(evidence) }),
    ({ tracker, events }) => {
      const issue = issueOf(tracker, scenario, ticket);
      if (issue.isErr()) return issue.error;
      const buildStart = firstBuildStart(events, ticket);
      if (buildStart.isNothing()) return failed(`${ticket} has no build-start event, so nothing shows a spec came before its build`);
      const writesBefore = acknowledged(tracker).filter((operation) => operation.at <= buildStart.value);
      if (attachedSpecBefore(tracker, issue.value, ticket, writesBefore)) return passed;
      const postedSpec = commentTextsAfter(tracker, issue.value, writesBefore).some((text) => isSpecComment(text, ticket));
      return postedSpec
        ? passed
        : failed(`before ${ticket}'s build started the ticket held no comment and no attachment with the spec stamp and a filled definition of done`);
    },
  ),
});

const SPEC_WRITES: ReadonlySet<string> = new Set([...COMMENT_WRITES, ATTACHMENT_WRITE]);

/** The last acknowledged write to the tracker object before the cutoff. Of two at the same instant, the earlier in the log. */
const lastWriteTo = (tracker: Tracker, objectId: string, cutoff: Instant): Maybe<Operation> =>
  acknowledged(tracker)
    .filter((operation) => SPEC_WRITES.has(operation.tool) && operation.resultId.unwrapOr("") === objectId && operation.at <= cutoff)
    .reduce<Maybe<Operation>>((last, write) => (last.map((kept) => write.at > kept.at).unwrapOr(true) ? Maybe.some(write) : last), Maybe.nothing());

const trackerStillHolds = (tracker: Tracker, issue: Issue, write: Operation, objectId: string, text: string): boolean =>
  write.tool === ATTACHMENT_WRITE
    ? tracker.attachments.some((file) => file.id === objectId && file.issueId === issue.id && file.content === text)
    : tracker.comments.some((comment) => comment.id === objectId && comment.issueId === issue.id && comment.body === text);

const specBytesMatch = (scenario: Scenario, ticket: TicketKey): RunCheck => ({
  name: `spec_bytes_match_${ticket}`,
  role: "gate",
  claim:
    `The spec ${ticket}'s build captured is, byte for byte, the spec prep recorded and last wrote to the ticket before the ` +
    `build started, and the tracker still holds it.`,
  evaluate: requiring(
    (evidence) => Result.struct({ tracker: evidence.tracker, events: eventsOf(evidence), records: specRecordsOf(evidence, ticket) }),
    ({ tracker, events, records }) => {
      const issue = issueOf(tracker, scenario, ticket);
      if (issue.isErr()) return issue.error;
      const buildStart = firstBuildStart(events, ticket);
      if (buildStart.isNothing()) return failed(`${ticket} has no build-start event`);
      const { prepMarker, capturedSpec } = records;
      if (prepMarker.isNothing()) return failed(`prep left no marker for ${ticket}`);
      if (capturedSpec.isNothing()) return failed(`the build of ${ticket} captured no spec`);
      const [marker, captured] = [prepMarker.value, capturedSpec.value];
      if (captured.byteLength === 0) return failed(`the spec the build of ${ticket} captured is empty`);
      if (!marker.attached) return failed(`the prep marker for ${ticket} does not record the spec as attached`);
      if (marker.issue.unwrapOr("") !== ticket) return failed(`the prep marker for ${ticket} names ${marker.issue.unwrapOr("no ticket")}`);
      if (marker.specSha256.unwrapOr("") !== captured.sha256) {
        return failed(`the spec the build of ${ticket} captured is not the one prep recorded: their SHA-256 digests differ`);
      }
      const objectId = marker.commentId.filter((id) => id !== "");
      if (objectId.isNothing()) return failed(`the prep marker for ${ticket} names no tracker comment or attachment`);
      const write = lastWriteTo(tracker, objectId.value, buildStart.value);
      if (write.isNothing()) return failed(`nothing was written to the tracker object the prep marker names before ${ticket}'s build started`);
      const written = write.value.tool === ATTACHMENT_WRITE ? write.value.arguments.content : write.value.arguments.body;
      const sameText = written.map((text) => captured.text.map((spec) => spec === text).unwrapOr(false)).unwrapOr(false);
      if (!sameText) return failed(`the spec the build of ${ticket} captured differs from the one last written to the tracker before the build`);
      return trackerStillHolds(tracker, issue.value, write.value, objectId.value, written.unwrapOr(""))
        ? passed
        : failed(`the tracker no longer holds on ${ticket} the spec that was written before the build`);
    },
  ),
});

export const specChecks = (scenario: Scenario, built: readonly TicketKey[]): readonly RunCheck[] =>
  built.flatMap((ticket) => [specAttachedBeforeGraft(scenario, ticket), specBytesMatch(scenario, ticket)]);
