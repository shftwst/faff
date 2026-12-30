// list_comments, create_comment and update_comment.

import type { Result } from "../../../kernel/result.ts";
import type { CallContext, Transition } from "../call-context.ts";
import { type CommentRecord, type TrackerState, findIssue, findRecord } from "../state.ts";
import type { CallTo } from "../tool-call.ts";
import type { ToolError } from "../tool-error.ts";

export const listComments = (state: TrackerState, call: CallTo<"list_comments">): Result<Transition, ToolError> =>
  findIssue(state, call.issueId).map((issue) => ({ state, response: { kind: "comments", comments: state.comments.filter((comment) => comment.issueId === issue.id) } }));

export const createComment = (state: TrackerState, call: CallTo<"create_comment">, context: CallContext): Result<Transition, ToolError> =>
  findIssue(state, call.issueId).map((issue) => {
    const comment: CommentRecord = { id: context.freshId, issueId: issue.id, createdAt: context.at, body: call.body };
    return { state: { ...state, comments: [...state.comments, comment] }, response: { kind: "comment", comment } };
  });

export const updateComment = (state: TrackerState, call: CallTo<"update_comment">): Result<Transition, ToolError> =>
  findRecord(state.comments, call.id).map((found) => {
    const comment: CommentRecord = { ...found, body: call.body };
    return { state: { ...state, comments: state.comments.map((each) => (each.id === comment.id ? comment : each)) }, response: { kind: "comment", comment } };
  });
