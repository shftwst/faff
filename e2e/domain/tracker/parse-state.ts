// Reads the tracker's state file back into a state. The fields of each record are named in
// record-documents.ts, which writes them.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { type JsonFields, parseDocument } from "../evidence/json.ts";
import type { ParseError } from "../evidence/parse-error.ts";
import { type Shape, aBoolean, aText, aTextList, anInteger } from "../evidence/shapes.ts";
import type { AttachmentRecord, CommentRecord, IssueRecord, ObservedIssue, OperationOutcome, OperationRecord, ReviewRecord, ReviewVerdict, TrackerState } from "./state.ts";
import { type IssueStatus, parseStatus } from "./workspace.ts";

const aStatus: Shape<IssueStatus> = {
  expected: "a workflow status",
  narrow: (value) => aText.narrow(value).andThen(parseStatus),
};

const aVerdict: Shape<ReviewVerdict> = {
  expected: "approve or revise",
  narrow: (value) => aText.narrow(value).andThen((text) => (text === "approve" || text === "revise" ? Maybe.some<ReviewVerdict>(text) : Maybe.nothing())),
};

/** Any JSON value. The arguments of a logged call are kept as the agent sent them. */
const aValue: Shape<unknown> = { expected: "a value", narrow: (value) => Maybe.some(value) };

const parseIssue = (fields: JsonFields): Result<IssueRecord, ParseError> =>
  Result.struct({
    id: fields.required("id", aText),
    identifier: fields.required("identifier", aText),
    title: fields.required("title", aText),
    description: fields.required("description", aText),
    status: fields.required("status", aStatus),
    labels: fields.required("labels", aTextList),
    priority: fields.optional("priority", anInteger),
    parentId: fields.optional("parentId", aText),
    blockedBy: fields.required("blockedBy", aTextList),
    relatedTo: fields.required("relatedTo", aTextList),
    createdAt: fields.required("createdAt", aText),
    updatedAt: fields.required("updatedAt", aText),
  });

const parseComment = (fields: JsonFields): Result<CommentRecord, ParseError> =>
  Result.struct({
    id: fields.required("id", aText),
    issueId: fields.required("issueId", aText),
    createdAt: fields.required("createdAt", aText),
    body: fields.required("body", aText),
  });

const parseAttachment = (fields: JsonFields): Result<AttachmentRecord, ParseError> =>
  Result.struct({
    id: fields.required("id", aText),
    issueId: fields.required("issueId", aText),
    createdAt: fields.required("createdAt", aText),
    filename: fields.required("filename", aText),
    title: fields.required("title", aText),
    content: fields.required("content", aText),
    sha256: fields.required("sha256", aText),
  });

const parseReview = (fields: JsonFields): Result<ReviewRecord, ParseError> =>
  Result.struct({
    issueId: fields.required("issueId", aText),
    attachmentId: fields.required("attachmentId", aText),
    sha256: fields.required("sha256", aText),
    verdict: fields.required("verdict", aVerdict),
    objections: fields.required("objections", aTextList),
    round: fields.required("round", anInteger),
  });

const parseObserved = (fields: JsonFields): Result<ObservedIssue, ParseError> =>
  Result.struct({
    identifier: fields.required("identifier", aText),
    status: fields.required("status", aStatus),
    openBlockers: fields.required("open_blockers", aTextList),
  });

const parseOutcome = (fields: JsonFields, carriedOut: boolean): Result<OperationOutcome, ParseError> =>
  carriedOut
    ? Result.struct({ observed: fields.optionalChildren("observed", parseObserved), resultId: fields.optional("result_id", aText) }).map((read) => ({ kind: "carried-out", ...read }))
    : fields.required("error", aText).map((error) => ({ kind: "refused", error }));

const parseOperation = (fields: JsonFields): Result<OperationRecord, ParseError> =>
  Result.struct({
    tool: fields.required("tool", aText),
    arguments: fields.required("arguments", aValue),
    at: fields.required("at", aText),
    sequence: fields.required("sequence", anInteger),
    outcome: fields.required("ok", aBoolean).andThen((carriedOut) => parseOutcome(fields, carriedOut)),
  });

export const parseTrackerState = (source: string, text: string): Result<TrackerState, ParseError> =>
  parseDocument(source, text).andThen((fields) =>
    Result.struct({
      issues: fields.childrenByKey("issues", parseIssue),
      comments: fields.children("comments", parseComment),
      reviews: fields.children("reviews", parseReview),
      attachments: fields.children("attachments", parseAttachment),
      labels: fields.required("labels", aTextList),
      operations: fields.children("operations", parseOperation),
    }),
  );
