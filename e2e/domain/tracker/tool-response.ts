// What a call gives back, as typed values. The inbound adapter turns a response into the text an agent reads.

import { unreachable } from "../../kernel/defect.ts";
import { Maybe } from "../../kernel/maybe.ts";
import type { IssueView } from "./issue-view.ts";
import type { AttachmentRecord, CommentRecord, ObservedIssue, ReviewRecord } from "./state.ts";

export type ToolResponse =
  | { readonly kind: "issue"; readonly view: IssueView }
  | { readonly kind: "issue-list"; readonly views: readonly IssueView[]; readonly hasNextPage: boolean }
  | { readonly kind: "teams" }
  | { readonly kind: "projects" }
  | { readonly kind: "statuses" }
  | { readonly kind: "labels"; readonly names: readonly string[] }
  | { readonly kind: "label"; readonly name: string }
  | { readonly kind: "comments"; readonly comments: readonly CommentRecord[] }
  | { readonly kind: "comment"; readonly comment: CommentRecord }
  /** Attachments without their content. */
  | { readonly kind: "attachment-summaries"; readonly attachments: readonly AttachmentRecord[] }
  | { readonly kind: "attachment-summary"; readonly attachment: AttachmentRecord }
  | { readonly kind: "attachment"; readonly attachment: AttachmentRecord }
  | { readonly kind: "review"; readonly review: ReviewRecord };

/** The id of the one record a response is about, which the operations log keeps. A list has none. */
export const resultIdOf = (response: ToolResponse): Maybe<string> => {
  switch (response.kind) {
    case "issue":
      return Maybe.some(response.view.issue.id);
    case "label":
      return Maybe.some(response.name);
    case "comment":
      return Maybe.some(response.comment.id);
    case "attachment-summary":
    case "attachment":
      return Maybe.some(response.attachment.id);
    case "review":
      return Maybe.some(response.review.attachmentId);
    case "issue-list":
    case "teams":
    case "projects":
    case "statuses":
    case "labels":
    case "comments":
    case "attachment-summaries":
      return Maybe.nothing();
    default:
      return unreachable(response, "resultIdOf");
  }
};

const observed = (view: IssueView): ObservedIssue => ({ identifier: view.issue.identifier, status: view.issue.status, openBlockers: view.openBlockers });

/** The issues a response showed the agent, which the scorer reads to learn what the agent knew and when. */
export const observedIn = (response: ToolResponse): readonly ObservedIssue[] => {
  if (response.kind === "issue") return [observed(response.view)];
  if (response.kind === "issue-list") return response.views.map(observed);
  return [];
};
