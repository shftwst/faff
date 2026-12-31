// One call to the tracker, from the name and arguments the agent sent to the state it leaves behind.
// Every call is logged, carried out or not; a refused call changes nothing else.

import { unreachable } from "../../kernel/defect.ts";
import { Result } from "../../kernel/result.ts";
import { aList, anObject } from "../json/shapes.ts";
import type { CallContext, Transition } from "./call-context.ts";
import { parseToolCall } from "./parse-tool-call.ts";
import type { OperationOutcome, TrackerState } from "./state.ts";
import type { ToolCall } from "./tool-call.ts";
import { type ToolError, describeToolError } from "./tool-error.ts";
import { type ToolResponse, observedIn, resultIdOf } from "./tool-response.ts";
import { createAttachment, getAttachment, listAttachments } from "./transitions/attachments.ts";
import { createComment, listComments, updateComment } from "./transitions/comments.ts";
import { getIssue, listIssues } from "./transitions/read-issues.ts";
import { createLabel, listLabels, listProjects, listStatuses, listTeams } from "./transitions/reference-lists.ts";
import { submitSpecReview } from "./transitions/spec-review.ts";
import { createIssue, createRelation, updateIssue } from "./transitions/write-issues.ts";

/** The state a typed call leaves and its answer, or why the tracker refuses it. */
export const transition = (state: TrackerState, call: ToolCall, context: CallContext): Result<Transition, ToolError> => {
  switch (call.tool) {
    case "get_issue":
      return getIssue(state, call);
    case "list_issues":
      return listIssues(state, call);
    case "create_issue":
      return createIssue(state, call, context);
    case "update_issue":
      return updateIssue(state, call, context);
    case "create_relation":
      return createRelation(state, call);
    case "list_teams":
      return listTeams(state);
    case "list_projects":
      return listProjects(state);
    case "list_issue_statuses":
      return listStatuses(state);
    case "list_issue_labels":
      return listLabels(state);
    case "create_issue_label":
      return createLabel(state, call);
    case "list_comments":
      return listComments(state, call);
    case "create_comment":
      return createComment(state, call, context);
    case "update_comment":
      return updateComment(state, call);
    case "create_attachment":
      return createAttachment(state, call, context);
    case "list_attachments":
      return listAttachments(state, call);
    case "get_attachment":
      return getAttachment(state, call);
    case "submit_spec_review":
      return submitSpecReview(state, call);
    default:
      return unreachable(call, "transition");
  }
};

/** A call as it arrives: nothing about it has been checked yet. */
export interface CallRequest {
  readonly tool: string;
  readonly arguments: unknown;
}

export interface HandledCall {
  /** The state to keep, which always holds one more logged operation. */
  readonly state: TrackerState;
  readonly outcome: Result<ToolResponse, ToolError>;
}

/** The log keeps its own frozen copy of what the agent sent, so nothing the caller does to its value afterwards changes the record. */
const frozenCopy = (value: unknown): unknown =>
  aList
    .narrow(value)
    .map((items): unknown => Object.freeze(items.map(frozenCopy)))
    .orElse(() => anObject.narrow(value).map((fields): unknown => Object.freeze(Object.fromEntries(Object.entries(fields).map(([name, inner]) => [name, frozenCopy(inner)])))))
    .unwrapOr(value);

const logged = (state: TrackerState, request: CallRequest, context: CallContext, outcome: OperationOutcome): TrackerState => ({
  ...state,
  operations: [...state.operations, Object.freeze({ tool: request.tool, arguments: frozenCopy(request.arguments), at: context.at, sequence: state.operations.length + 1, outcome })],
});

export const handleCall = (state: TrackerState, request: CallRequest, context: CallContext): HandledCall =>
  parseToolCall(request.tool, request.arguments)
    .andThen((call) => transition(state, call, context))
    .match({
      ok: ({ state: next, response }): HandledCall => ({
        state: logged(next, request, context, { kind: "carried-out", observed: observedIn(response), resultId: resultIdOf(response) }),
        outcome: Result.ok(response),
      }),
      err: (error): HandledCall => ({
        state: logged(state, request, context, { kind: "refused", error: describeToolError(error) }),
        outcome: Result.err(error),
      }),
    });
