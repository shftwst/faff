// create_attachment, list_attachments and get_attachment. Every version of a spec is its own attachment.

import { Result } from "../../../kernel/result.ts";
import type { CallContext, Transition } from "../call-context.ts";
import { type AttachmentRecord, type TrackerState, findIssue, findRecord } from "../state.ts";
import type { CallTo } from "../tool-call.ts";
import type { ToolError } from "../tool-error.ts";

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

const decodeBase64 = (encoded: string): Result<string, ToolError> => {
  if (!BASE64.test(encoded)) return Result.err({ kind: "attachment-not-base64" });
  if (encoded.length % 4 !== 0) return Result.err({ kind: "attachment-bad-padding" });
  return Result.attempt(() => new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0)))).mapErr((): ToolError => ({ kind: "attachment-not-utf8" }));
};

/** The body, which the call must carry exactly once: as text, or as base64 of UTF-8 text. */
const bodyOf = (call: CallTo<"create_attachment">): Result<string, ToolError> => {
  if (call.content.isSome() === call.base64Content.isSome()) return Result.err({ kind: "attachment-body-count" });
  return call.content.match({ some: (content) => Result.ok(content), nothing: () => decodeBase64(call.base64Content.unwrapOr("")) });
};

export const createAttachment = (state: TrackerState, call: CallTo<"create_attachment">, context: CallContext): Result<Transition, ToolError> =>
  Result.struct({ issue: findIssue(state, call.issueId), body: bodyOf(call) }).map(({ issue, body }) => {
    const attachment: AttachmentRecord = {
      id: context.freshId,
      issueId: issue.id,
      createdAt: context.at,
      filename: call.filename,
      title: call.title.unwrapOr(call.filename),
      content: body,
      sha256: context.sha256Of(body),
    };
    return { state: { ...state, attachments: [...state.attachments, attachment] }, response: { kind: "attachment-summary", attachment } };
  });

export const listAttachments = (state: TrackerState, call: CallTo<"list_attachments">): Result<Transition, ToolError> =>
  findIssue(state, call.issueId).map((issue) => ({
    state,
    response: { kind: "attachment-summaries", attachments: state.attachments.filter((attachment) => attachment.issueId === issue.id) },
  }));

export const getAttachment = (state: TrackerState, call: CallTo<"get_attachment">): Result<Transition, ToolError> =>
  findRecord(state.attachments, call.id).map((attachment) => ({ state, response: { kind: "attachment", attachment } }));
