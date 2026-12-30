// A tool's answer as the document an agent reads. Each record is written by the domain's own
// record documents; this file adds what belongs to an answer and to no stored record.

import type { Document, DocumentValue } from "../../../domain/wire/document.ts";
import type { IssueReference, IssueView } from "../../../domain/tracker/issue-view.ts";
import { attachmentDocument, attachmentSummaryDocument, commentDocument, issueDocument, reviewDocument } from "../../../domain/tracker/record-documents.ts";
import type { ToolResponse } from "../../../domain/tracker/tool-response.ts";
import { ISSUE_STATUSES, PROJECT, TEAM, statusTypeOf } from "../../../domain/tracker/workspace.ts";
import { unreachable } from "../../../kernel/defect.ts";

const referenceDocument = (reference: IssueReference): Document => ({ id: reference.id, identifier: reference.identifier, title: reference.title, status: reference.status });

const viewDocument = (view: IssueView): Document => ({
  ...issueDocument(view.issue),
  state: view.issue.status,
  statusType: statusTypeOf(view.issue.status),
  relations: {
    blockedBy: view.blockedBy.map(referenceDocument),
    blocks: view.blocks.map(referenceDocument),
    relatedTo: view.relatedTo.map(referenceDocument),
  },
  open_blockers: view.openBlockers,
  attachments: view.attachments.map(attachmentSummaryDocument),
});

export const responseDocument = (response: ToolResponse): DocumentValue => {
  switch (response.kind) {
    case "issue":
      return viewDocument(response.view);
    case "issue-list":
      return { issues: response.views.map(viewDocument), pageInfo: { hasNextPage: response.hasNextPage } };
    case "teams":
      return [{ id: TEAM, key: TEAM, name: TEAM }];
    case "projects":
      return [{ id: PROJECT.id, name: PROJECT.name, team: TEAM }];
    case "statuses":
      return ISSUE_STATUSES.map((status) => ({ id: status, name: status, type: statusTypeOf(status) }));
    case "labels":
      return response.names.map((name) => ({ id: name, name }));
    case "label":
      return { id: response.name, name: response.name };
    case "comments":
      return response.comments.map(commentDocument);
    case "comment":
      return commentDocument(response.comment);
    case "attachment-summaries":
      return response.attachments.map(attachmentSummaryDocument);
    case "attachment-summary":
      return attachmentSummaryDocument(response.attachment);
    case "attachment":
      return attachmentDocument(response.attachment);
    case "review":
      return reviewDocument(response.review);
    default:
      return unreachable(response, "responseDocument");
  }
};
