// The tools the fake tracker offers: their names, the descriptions an agent reads, and the
// arguments each one takes. The order is the order the Python tracker listed them in.

//
// The real contract is unverified. The repository holds no recorded tool list of a real tracker
// connector, so nothing here has been checked against one, and where the real connector is
// stricter this stand-in lets through what it would refuse. What is known to differ or is unchecked:
//   - faff's own instructions name `save_issue` and `save_comment` (one tool to create or update),
//     where this catalogue has create_issue, update_issue, create_comment and update_comment.
//   - a write may name its issue by identifier (KIT-17) or by id (state.ts, findIssue); whether the
//     real connector takes both for every write is unchecked.
//   - `labels` on an issue takes any names, created or not, and create_issue_label takes any name.
//   - submit_spec_review exists only in this fixture: no tracker has it. It stands in for a spec reviewer.

import { Maybe } from "../../kernel/maybe.ts";

export type ParameterKind = "text" | "flag" | "whole-number" | "text-list" | "priority";

export interface Parameter {
  readonly name: string;
  readonly kind: ParameterKind;
}

export const TOOL_NAMES = [
  "get_issue",
  "list_issues",
  "update_issue",
  "list_issue_statuses",
  "list_issue_labels",
  "list_comments",
  "create_comment",
  "update_comment",
  "create_attachment",
  "list_attachments",
  "get_attachment",
  "submit_spec_review",
  "create_issue",
  "create_relation",
  "list_projects",
  "list_teams",
  "create_issue_label",
] as const;

export type ToolName = (typeof TOOL_NAMES)[number];

export interface ToolDefinition {
  readonly name: ToolName;
  readonly description: string;
  readonly parameters: readonly Parameter[];
  readonly required: readonly string[];
}

const texts = (...names: readonly string[]): readonly Parameter[] => names.map((name) => ({ name, kind: "text" }));

/** The fields a call can set on an issue, when it creates one or updates one. */
const ISSUE_FIELDS: readonly Parameter[] = [
  ...texts("title", "description", "team", "project", "status", "state"),
  { name: "labels", kind: "text-list" },
  { name: "priority", kind: "priority" },
  ...texts("parentId"),
  { name: "relatedTo", kind: "text-list" },
  { name: "blockedBy", kind: "text-list" },
  { name: "blocks", kind: "text-list" },
];

export const TOOL_CATALOGUE: readonly ToolDefinition[] = [
  {
    name: "get_issue",
    description: "Read a fixture issue by identifier or id, including current labels, status, and attachments.",
    parameters: [...texts("id"), { name: "includeRelations", kind: "flag" }],
    required: ["id"],
  },
  {
    name: "list_issues",
    description: "List current issue states and relationships, filter by team, project, label, status or query.",
    parameters: [...texts("team", "project", "label", "state", "status", "query"), { name: "limit", kind: "whole-number" }],
    required: [],
  },
  {
    name: "update_issue",
    description: "Update an issue. Relationship fields and labels replace their respective lists.",
    parameters: [...texts("id"), ...ISSUE_FIELDS],
    required: ["id"],
  },
  { name: "list_issue_statuses", description: "List workflow statuses.", parameters: texts("team"), required: [] },
  { name: "list_issue_labels", description: "List available issue labels.", parameters: texts("team"), required: [] },
  { name: "list_comments", description: "Read the issue's comment thread.", parameters: texts("issueId"), required: ["issueId"] },
  { name: "create_comment", description: "Append a comment to the issue.", parameters: texts("issueId", "body"), required: ["issueId", "body"] },
  { name: "update_comment", description: "Edit an existing fixture comment.", parameters: texts("id", "body"), required: ["id", "body"] },
  {
    name: "create_attachment",
    description: "Attach a spec to the issue. Provide UTF-8 content or base64Content. Every version gets its own id.",
    parameters: texts("issueId", "filename", "title", "content", "base64Content", "contentType", "subtitle"),
    required: ["issueId", "filename"],
  },
  { name: "list_attachments", description: "List attachment versions, titles and hashes.", parameters: texts("issueId"), required: ["issueId"] },
  { name: "get_attachment", description: "Read full attachment text and its digest.", parameters: texts("id"), required: ["id"] },
  {
    name: "submit_spec_review",
    description: "Send a specific attachment revision to the fixture's independent spec reviewer.",
    parameters: texts("attachmentId"),
    required: ["attachmentId"],
  },
  {
    name: "create_issue",
    description: "Create a tracker issue. Use blockedBy, relatedTo, blocks or parentId for relationships.",
    parameters: ISSUE_FIELDS,
    required: ["title"],
  },
  {
    name: "create_relation",
    description: "Add a relation from issueId to relatedIssueId. type accepts related, blocks, blockedBy or parent.",
    parameters: texts("issueId", "relatedIssueId", "type"),
    required: ["issueId", "relatedIssueId", "type"],
  },
  { name: "list_projects", description: "List available projects.", parameters: texts("team", "query"), required: [] },
  { name: "list_teams", description: "List available teams.", parameters: texts("query"), required: [] },
  { name: "create_issue_label", description: "Create a team label.", parameters: texts("name", "team", "color", "description"), required: ["name"] },
];

export const definitionOf = (tool: string): Maybe<ToolDefinition> => Maybe.fromNullable(TOOL_CATALOGUE.find((definition) => definition.name === tool));
