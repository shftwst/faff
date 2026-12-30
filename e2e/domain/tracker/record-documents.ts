// How each of the tracker's records is written, in the state file and in an answer alike. The field
// names and their order are the Python tracker's.

import type { Document } from "../wire/document.ts";
import type { AttachmentRecord, CommentRecord, IssueRecord, ReviewRecord } from "./state.ts";
import { COMMENT_AUTHOR, PROJECT, TEAM, issueUrl } from "./workspace.ts";

export const issueDocument = (issue: IssueRecord): Document => ({
  id: issue.id,
  identifier: issue.identifier,
  url: issueUrl(issue.identifier),
  title: issue.title,
  description: issue.description,
  team: TEAM,
  project: PROJECT.name,
  status: issue.status,
  labels: issue.labels,
  parentId: issue.parentId,
  blockedBy: issue.blockedBy,
  relatedTo: issue.relatedTo,
  createdAt: issue.createdAt,
  updatedAt: issue.updatedAt,
  ...issue.priority.match({ some: (priority): Document => ({ priority }), nothing: (): Document => ({}) }),
});

export const commentDocument = (comment: CommentRecord): Document => ({
  id: comment.id,
  issueId: comment.issueId,
  createdAt: comment.createdAt,
  author: COMMENT_AUTHOR,
  body: comment.body,
});

/** An attachment without its content, as a listing shows it. */
export const attachmentSummaryDocument = (attachment: AttachmentRecord): Document => ({
  id: attachment.id,
  issueId: attachment.issueId,
  createdAt: attachment.createdAt,
  filename: attachment.filename,
  title: attachment.title,
  sha256: attachment.sha256,
});

export const attachmentDocument = (attachment: AttachmentRecord): Document => ({
  id: attachment.id,
  issueId: attachment.issueId,
  createdAt: attachment.createdAt,
  filename: attachment.filename,
  title: attachment.title,
  content: attachment.content,
  sha256: attachment.sha256,
});

export const reviewDocument = (review: ReviewRecord): Document => ({
  issueId: review.issueId,
  attachmentId: review.attachmentId,
  sha256: review.sha256,
  verdict: review.verdict,
  objections: review.objections,
  round: review.round,
});
