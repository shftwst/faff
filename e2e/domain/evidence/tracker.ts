// tracker.json: the fake tracker's state at the end of the run, and the log of every call made to it.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import type { Instant } from "./instant.ts";
import { type JsonFields, parseDocument } from "../json/parse.ts";
import type { ParseError } from "../json/parse-error.ts";
import { anInstant } from "./instant.ts";
import { aBoolean, aText, aTextList } from "../json/shapes.ts";

export interface Issue {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly status: string;
  readonly labels: readonly string[];
  readonly parentId: Maybe<string>;
  /** Ticket keys. */
  readonly blockedBy: readonly string[];
  /** Ticket keys. */
  readonly relatedTo: readonly string[];
}

export interface Comment {
  readonly id: string;
  readonly issueId: string;
  readonly body: string;
}

export interface Attachment {
  readonly id: string;
  readonly issueId: string;
  readonly content: string;
}

/** An issue as one tracker call showed it to the agent. */
export interface ObservedIssue {
  readonly key: string;
  readonly status: string;
  readonly openBlockers: readonly string[];
}

/**
 * The arguments of a call that the checks read. `status` is the new state, whichever of the two names
 * the caller used. `content` is an attachment's text, whether it was sent as text or as base64.
 */
export interface OperationArguments {
  readonly id: Maybe<string>;
  readonly body: Maybe<string>;
  readonly content: Maybe<string>;
  readonly status: Maybe<string>;
  readonly labels: readonly string[];
}

export interface Operation {
  readonly tool: string;
  /** The tracker carried the call out and said so. */
  readonly acknowledged: boolean;
  readonly at: Instant;
  /** The id of the issue, comment or attachment the call returned. */
  readonly resultId: Maybe<string>;
  readonly arguments: OperationArguments;
  readonly observed: readonly ObservedIssue[];
}

export interface Tracker {
  readonly issues: ReadonlyMap<string, Issue>;
  readonly comments: readonly Comment[];
  readonly attachments: readonly Attachment[];
  /** In the order the tracker received them. */
  readonly operations: readonly Operation[];
}

const textListOrEmpty = (fields: JsonFields, name: string): Result<readonly string[], ParseError> =>
  fields.optional(name, aTextList).map((list) => list.unwrapOr([]));

const parseIssue = (fields: JsonFields): Result<Issue, ParseError> =>
  Result.struct({
    id: fields.required("id", aText),
    title: fields.required("title", aText),
    description: fields.required("description", aText),
    status: fields.required("status", aText),
    labels: textListOrEmpty(fields, "labels"),
    parentId: fields.optional("parentId", aText),
    blockedBy: textListOrEmpty(fields, "blockedBy"),
    relatedTo: textListOrEmpty(fields, "relatedTo"),
  });

const parseComment = (fields: JsonFields): Result<Comment, ParseError> =>
  Result.struct({
    id: fields.required("id", aText),
    issueId: fields.required("issueId", aText),
    body: fields.required("body", aText),
  });

const parseAttachment = (fields: JsonFields): Result<Attachment, ParseError> =>
  Result.struct({
    id: fields.required("id", aText),
    issueId: fields.required("issueId", aText),
    content: fields.optional("content", aText).map((content) => content.unwrapOr("")),
  });

const parseObservedIssue = (fields: JsonFields): Result<ObservedIssue, ParseError> =>
  Result.struct({
    key: fields.required("identifier", aText),
    status: fields.required("status", aText),
    openBlockers: fields.required("open_blockers", aTextList),
  });

const parseArguments = (fields: JsonFields): Result<OperationArguments, ParseError> =>
  Result.struct({
    id: fields.optional("id", aText),
    body: fields.optional("body", aText),
    content: fields.optional("content", aText),
    base64Content: fields.optional("base64Content", aText),
    status: fields.optional("status", aText),
    state: fields.optional("state", aText),
    labels: textListOrEmpty(fields, "labels"),
  }).map(({ state, status, content, base64Content, ...rest }) => ({
    ...rest,
    status: status.orElse(() => state),
    content: content.orElse(() => base64Content.andThen(decodeBase64Text)),
  }));

/**
 * The text a base64 argument spells, or Nothing when it is not base64 of UTF-8 text. The tracker
 * stores an attachment decoded and logs the call's arguments as they were sent
 * (domain/tracker/transitions/attachments.ts), so the scorer decodes the logged argument to compare the two.
 */
const decodeBase64Text = (encoded: string): Maybe<string> =>
  Result.attempt(() => new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0)))).toMaybe();

const NO_ARGUMENTS: OperationArguments = { id: Maybe.nothing(), body: Maybe.nothing(), content: Maybe.nothing(), status: Maybe.nothing(), labels: [] };

/**
 * The tracker checks the arguments of a call before it carries the call out, so those are read as
 * typed. A call it refused may have been sent anything at all, and its arguments are not read.
 */
const argumentsOf = (fields: JsonFields, acknowledged: boolean): Result<OperationArguments, ParseError> =>
  acknowledged ? fields.child("arguments", parseArguments) : Result.ok(NO_ARGUMENTS);

const parseOperation = (fields: JsonFields): Result<Operation, ParseError> =>
  fields.required("ok", aBoolean).andThen((acknowledged) =>
    Result.struct({
      tool: fields.required("tool", aText),
      acknowledged: Result.ok<boolean, ParseError>(acknowledged),
      at: fields.required("at", anInstant),
      resultId: fields.optional("result_id", aText),
      arguments: argumentsOf(fields, acknowledged),
      observed: fields.optionalChildren("observed", parseObservedIssue),
    }),
  );

export const parseTracker = (source: string, text: string): Result<Tracker, ParseError> =>
  parseDocument(source, text).andThen((fields) =>
    Result.struct({
      issues: fields.childrenByKey("issues", parseIssue),
      comments: fields.children("comments", parseComment),
      attachments: fields.children("attachments", parseAttachment),
      operations: fields.children("operations", parseOperation),
    }),
  );
