// A call to the tracker with its arguments checked and typed: one variant for each tool.

import type { Maybe } from "../../kernel/maybe.ts";

/** The fields a call can set on an issue. Nothing means the call leaves the field as it is. */
export interface IssueChanges {
  readonly title: Maybe<string>;
  readonly description: Maybe<string>;
  readonly team: Maybe<string>;
  readonly project: Maybe<string>;
  /** The new status, whether the caller named the argument `status` or `state`. */
  readonly status: Maybe<string>;
  readonly labels: Maybe<readonly string[]>;
  readonly priority: Maybe<number>;
  /** The identifier or id of the parent issue. */
  readonly parentId: Maybe<string>;
  /** Each list replaces the issue's relations of that kind. An entry is an issue's identifier or id. */
  readonly blockedBy: Maybe<readonly string[]>;
  readonly blocks: Maybe<readonly string[]>;
  readonly relatedTo: Maybe<readonly string[]>;
}

export interface IssueFilter {
  readonly team: Maybe<string>;
  readonly project: Maybe<string>;
  readonly label: Maybe<string>;
  /** The status to keep, whether the caller named the argument `state` or `status`. */
  readonly status: Maybe<string>;
  readonly query: Maybe<string>;
  readonly limit: Maybe<number>;
}

export type ToolCall =
  | { readonly tool: "get_issue"; readonly id: string }
  | { readonly tool: "list_issues"; readonly filter: IssueFilter }
  | { readonly tool: "create_issue"; readonly title: string; readonly changes: IssueChanges }
  | { readonly tool: "update_issue"; readonly id: string; readonly changes: IssueChanges }
  | { readonly tool: "create_relation"; readonly issueId: string; readonly relatedIssueId: string; readonly type: string }
  | { readonly tool: "list_teams" }
  | { readonly tool: "list_projects" }
  | { readonly tool: "list_issue_statuses" }
  | { readonly tool: "list_issue_labels" }
  | { readonly tool: "create_issue_label"; readonly name: string }
  | { readonly tool: "list_comments"; readonly issueId: string }
  | { readonly tool: "create_comment"; readonly issueId: string; readonly body: string }
  | { readonly tool: "update_comment"; readonly id: string; readonly body: string }
  | { readonly tool: "create_attachment"; readonly issueId: string; readonly filename: string; readonly title: Maybe<string>; readonly content: Maybe<string>; readonly base64Content: Maybe<string> }
  | { readonly tool: "list_attachments"; readonly issueId: string }
  | { readonly tool: "get_attachment"; readonly id: string }
  | { readonly tool: "submit_spec_review"; readonly attachmentId: string };

export type CallTo<Tool extends ToolCall["tool"]> = Extract<ToolCall, { readonly tool: Tool }>;
