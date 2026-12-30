// An issue as the tracker shows it to a caller: the record, with its relations resolved against
// the other issues and its attachments listed.

import { Result } from "../../kernel/result.ts";
import type { TicketKey } from "../scenario/ticket.ts";
import { type AttachmentRecord, type IssueRecord, type TrackerState, findIssue } from "./state.ts";
import type { ToolError } from "./tool-error.ts";
import { type IssueStatus, STATUS_WHEN_FINISHED } from "./workspace.ts";

export interface IssueReference {
  readonly id: string;
  readonly identifier: TicketKey;
  readonly title: string;
  readonly status: IssueStatus;
}

export interface IssueView {
  readonly issue: IssueRecord;
  readonly blockedBy: readonly IssueReference[];
  /** The issues that wait on this one. */
  readonly blocks: readonly IssueReference[];
  readonly relatedTo: readonly IssueReference[];
  /** The blockers that are not finished yet. */
  readonly openBlockers: readonly TicketKey[];
  readonly attachments: readonly AttachmentRecord[];
}

const referenceTo = (issue: IssueRecord): IssueReference => ({ id: issue.id, identifier: issue.identifier, title: issue.title, status: issue.status });

const references = (state: TrackerState, keys: readonly TicketKey[]): Result<readonly IssueReference[], ToolError> =>
  Result.all(keys.map((key) => findIssue(state, key).map(referenceTo)));

/** Fails only when the state names a related issue it does not hold. */
export const viewOf = (state: TrackerState, issue: IssueRecord): Result<IssueView, ToolError> => {
  const waitingOnThis = [...state.issues.values()].filter((other) => other.blockedBy.includes(issue.identifier));
  return Result.struct({
    blockedBy: references(state, issue.blockedBy),
    relatedTo: references(state, issue.relatedTo),
  }).map(({ blockedBy, relatedTo }) => ({
    issue,
    blockedBy,
    blocks: waitingOnThis.map(referenceTo),
    relatedTo,
    openBlockers: blockedBy.filter((blocker) => blocker.status !== STATUS_WHEN_FINISHED).map((blocker) => blocker.identifier),
    attachments: state.attachments.filter((attachment) => attachment.issueId === issue.id),
  }));
};
