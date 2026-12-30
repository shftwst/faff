// Everything the fake tracker holds: issues, their comments, attachments and spec reviews, the
// team's labels, and a log of every call made to it. A state is never changed; a call gives a new one.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import type { TicketKey } from "../scenario/ticket.ts";
import type { Timestamp } from "../time/timestamp.ts";
import type { ToolError } from "./tool-error.ts";
import type { IssueStatus } from "./workspace.ts";

export interface IssueRecord {
  readonly id: string;
  readonly identifier: TicketKey;
  readonly title: string;
  readonly description: string;
  readonly status: IssueStatus;
  readonly labels: readonly string[];
  /** 0 to 4. Nothing until a call sets one. */
  readonly priority: Maybe<number>;
  /** The id of the parent issue. */
  readonly parentId: Maybe<string>;
  readonly blockedBy: readonly TicketKey[];
  readonly relatedTo: readonly TicketKey[];
  readonly createdAt: Timestamp;
  readonly updatedAt: Timestamp;
}

export interface CommentRecord {
  readonly id: string;
  readonly issueId: string;
  readonly createdAt: Timestamp;
  readonly body: string;
}

export interface AttachmentRecord {
  readonly id: string;
  readonly issueId: string;
  readonly createdAt: Timestamp;
  readonly filename: string;
  readonly title: string;
  readonly content: string;
  /** Of the content's UTF-8 bytes, in hex. */
  readonly sha256: string;
}

export type ReviewVerdict = "approve" | "revise";

export interface ReviewRecord {
  readonly issueId: string;
  readonly attachmentId: string;
  /** The digest of the attachment content that was reviewed. */
  readonly sha256: string;
  readonly verdict: ReviewVerdict;
  readonly objections: readonly string[];
  /** 1 for the issue's first review. */
  readonly round: number;
}

/** An issue as one call showed it to the agent. */
export interface ObservedIssue {
  readonly identifier: TicketKey;
  readonly status: IssueStatus;
  readonly openBlockers: readonly TicketKey[];
}

export type OperationOutcome =
  | { readonly kind: "carried-out"; readonly observed: readonly ObservedIssue[]; readonly resultId: Maybe<string> }
  | { readonly kind: "refused"; readonly error: string };

export interface OperationRecord {
  readonly tool: string;
  /** The arguments exactly as the agent sent them, valid or not. */
  readonly arguments: unknown;
  readonly at: Timestamp;
  /** 1 for the first call the tracker received. */
  readonly sequence: number;
  readonly outcome: OperationOutcome;
}

export interface TrackerState {
  /** In the order the issues were created. */
  readonly issues: ReadonlyMap<TicketKey, IssueRecord>;
  readonly comments: readonly CommentRecord[];
  readonly reviews: readonly ReviewRecord[];
  readonly attachments: readonly AttachmentRecord[];
  readonly labels: readonly string[];
  readonly operations: readonly OperationRecord[];
}

/** The issue with this identifier or this id, for reads and writes alike. The real contract is unverified (see tool-catalogue.ts). */
export const findIssue = (state: TrackerState, reference: string): Result<IssueRecord, ToolError> =>
  Maybe.fromNullable([...state.issues.values()].find((issue) => issue.id === reference || issue.identifier === reference)).toResult(() => ({ kind: "unknown-issue", reference }));

/** The state with this issue added, or put in place of the issue that has its identifier. */
export const withIssue = (state: TrackerState, issue: IssueRecord): TrackerState => ({ ...state, issues: new Map(state.issues).set(issue.identifier, issue) });

/** The comment or attachment with this id. */
export const findRecord = <Record extends { readonly id: string }>(records: readonly Record[], id: string): Result<Record, ToolError> =>
  Maybe.fromNullable(records.find((record) => record.id === id)).toResult(() => ({ kind: "unknown-record", id }));
