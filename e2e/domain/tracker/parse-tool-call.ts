// Turns a tool name and the arguments an agent sent into a typed call, or says why they do not fit.
//
// The Python tracker checked argument names and, for most tools, nothing else: a number sent as a
// title was stored and broke every later listing. Here each argument's type is checked before the
// call reaches the state. An argument sent as JSON null counts as not sent.

import { unreachable } from "../../kernel/defect.ts";
import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { JsonFields } from "../evidence/json.ts";
import type { ParseError } from "../evidence/parse-error.ts";
import { type JsonObject, aBoolean, aText, aTextList, anInteger, anObject } from "../evidence/shapes.ts";
import type { IssueChanges, IssueFilter, ToolCall } from "./tool-call.ts";
import { type ParameterKind, type ToolDefinition, type ToolName, definitionOf } from "./tool-catalogue.ts";
import type { ToolError } from "./tool-error.ts";

const fits = (kind: ParameterKind, value: unknown): boolean => {
  switch (kind) {
    case "text":
      return aText.narrow(value).isSome();
    case "flag":
      return aBoolean.narrow(value).isSome();
    case "whole-number":
    case "priority":
      return anInteger.narrow(value).isSome();
    case "text-list":
      return aTextList.narrow(value).isSome();
    default:
      return unreachable(kind, "fits");
  }
};

const isSent = (object: JsonObject, name: string): boolean => Maybe.fromNullable(object[name]).isSome();

/** The arguments as fields to read, once their names and types fit the tool's definition. */
const checkedArguments = (definition: ToolDefinition, sent: unknown): Result<JsonFields, ToolError> => {
  const invalid = (): ToolError => ({ kind: "invalid-arguments", tool: definition.name });
  return anObject
    .narrow(sent)
    .toResult(invalid)
    .andThen((object) => {
      const unknownName = Object.keys(object).some((name) => !definition.parameters.some((parameter) => parameter.name === name));
      const requiredMissing = definition.required.some((name) => !isSent(object, name));
      if (unknownName || requiredMissing) return Result.err(invalid());
      const wrongType = Maybe.fromNullable(definition.parameters.find((parameter) => isSent(object, parameter.name) && !fits(parameter.kind, object[parameter.name])));
      if (wrongType.isSome()) return Result.err<ToolError>({ kind: "wrong-value-type", tool: definition.name, argument: wrongType.value.name });
      return JsonFields.of("arguments", object).mapErr(invalid);
    });
};

const issueChanges = (fields: JsonFields): Result<IssueChanges, ParseError> =>
  Result.struct({
    title: fields.optional("title", aText),
    description: fields.optional("description", aText),
    team: fields.optional("team", aText),
    project: fields.optional("project", aText),
    status: fields.optional("status", aText),
    state: fields.optional("state", aText),
    labels: fields.optional("labels", aTextList),
    priority: fields.optional("priority", anInteger),
    parentId: fields.optional("parentId", aText),
    blockedBy: fields.optional("blockedBy", aTextList),
    blocks: fields.optional("blocks", aTextList),
    relatedTo: fields.optional("relatedTo", aTextList),
  }).map(({ state, status, ...rest }) => ({ ...rest, status: status.orElse(() => state) }));

/** A listing prefers `state` where an update prefers `status`, as the Python tracker did. */
const issueFilter = (fields: JsonFields): Result<IssueFilter, ParseError> =>
  Result.struct({
    team: fields.optional("team", aText),
    project: fields.optional("project", aText),
    label: fields.optional("label", aText),
    status: fields.optional("status", aText),
    state: fields.optional("state", aText),
    query: fields.optional("query", aText),
    limit: fields.optional("limit", anInteger),
  }).map(({ state, status, ...rest }) => ({ ...rest, status: state.orElse(() => status) }));

type Build = (fields: JsonFields) => Result<ToolCall, ParseError>;

const BUILDERS: Readonly<Record<ToolName, Build>> = {
  get_issue: (fields) => fields.required("id", aText).map((id) => ({ tool: "get_issue", id })),
  list_issues: (fields) => issueFilter(fields).map((filter) => ({ tool: "list_issues", filter })),
  create_issue: (fields) => Result.struct({ title: fields.required("title", aText), changes: issueChanges(fields) }).map((read) => ({ tool: "create_issue", ...read })),
  update_issue: (fields) => Result.struct({ id: fields.required("id", aText), changes: issueChanges(fields) }).map((read) => ({ tool: "update_issue", ...read })),
  create_relation: (fields) =>
    Result.struct({ issueId: fields.required("issueId", aText), relatedIssueId: fields.required("relatedIssueId", aText), type: fields.required("type", aText) }).map((read) => ({
      tool: "create_relation",
      ...read,
    })),
  list_teams: () => Result.ok({ tool: "list_teams" }),
  list_projects: () => Result.ok({ tool: "list_projects" }),
  list_issue_statuses: () => Result.ok({ tool: "list_issue_statuses" }),
  list_issue_labels: () => Result.ok({ tool: "list_issue_labels" }),
  create_issue_label: (fields) => fields.required("name", aText).map((name) => ({ tool: "create_issue_label", name })),
  list_comments: (fields) => fields.required("issueId", aText).map((issueId) => ({ tool: "list_comments", issueId })),
  create_comment: (fields) => Result.struct({ issueId: fields.required("issueId", aText), body: fields.required("body", aText) }).map((read) => ({ tool: "create_comment", ...read })),
  update_comment: (fields) => Result.struct({ id: fields.required("id", aText), body: fields.required("body", aText) }).map((read) => ({ tool: "update_comment", ...read })),
  create_attachment: (fields) =>
    Result.struct({
      issueId: fields.required("issueId", aText),
      filename: fields.required("filename", aText),
      title: fields.optional("title", aText),
      content: fields.optional("content", aText),
      base64Content: fields.optional("base64Content", aText),
    }).map((read) => ({ tool: "create_attachment", ...read })),
  list_attachments: (fields) => fields.required("issueId", aText).map((issueId) => ({ tool: "list_attachments", issueId })),
  get_attachment: (fields) => fields.required("id", aText).map((id) => ({ tool: "get_attachment", id })),
  submit_spec_review: (fields) => fields.required("attachmentId", aText).map((attachmentId) => ({ tool: "submit_spec_review", attachmentId })),
};

/** The check above has already passed, so a builder fails only if it reads an argument in a way its definition does not describe. */
const builderError = (tool: ToolName, error: ParseError): ToolError => {
  switch (error.kind) {
    case "not-json":
      return { kind: "invalid-arguments", tool };
    case "missing-field":
      return { kind: "invalid-arguments", tool };
    case "wrong-type":
      return { kind: "wrong-value-type", tool, argument: error.field };
    default:
      return unreachable(error, "builderError");
  }
};

export const parseToolCall = (tool: string, sent: unknown): Result<ToolCall, ToolError> =>
  definitionOf(tool)
    .toResult((): ToolError => ({ kind: "unknown-tool", tool }))
    .andThen((definition) =>
      checkedArguments(definition, sent)
        .andThen((fields) => BUILDERS[definition.name](fields).mapErr((error) => builderError(definition.name, error))),
    );
