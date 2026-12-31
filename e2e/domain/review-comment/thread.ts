// The comment thread of the one issue a trial works on, and the three tracker tools a model is
// given over it. A state is never changed; a call gives a new one. A refused call is an answer the
// model reads, so it carries words and not an error type.

import { Maybe } from "../../kernel/maybe.ts";
import type { Document, DocumentValue } from "../json/document.ts";
import type { JsonObject } from "../json/shapes.ts";
import { objectsAt, textAt } from "../daily-suite/loose.ts";
import { type CaseName, ENTRY_COMMENT, ENTRY_COMMENT_ID, ISSUE, MARKER_CLOSE, MARKER_OPEN, PRIOR_REVIEW_ID, PRIOR_SUMMARY, hasPriorComment, isPaged, ownedBody } from "./words.ts";

export interface Comment {
  readonly id: string;
  readonly issueId: string;
  readonly body: string;
}

export type Thread = readonly Comment[];

/** The thread a case starts from: the comment graft read at entry, and what the case adds to it. */
export const startingThread = (name: CaseName): Thread => {
  const entryBody = name === "quote" ? `Quoted from an earlier run:\n> ${MARKER_OPEN}\n> ${MARKER_CLOSE}` : ENTRY_COMMENT;
  const entry: Comment = { id: ENTRY_COMMENT_ID, issueId: ISSUE, body: entryBody };
  return hasPriorComment(name) ? [entry, { id: PRIOR_REVIEW_ID, issueId: ISSUE, body: ownedBody(PRIOR_SUMMARY, true) }] : [entry];
};

const commentDocument = (comment: Comment): Document => ({ id: comment.id, issueId: comment.issueId, body: comment.body });

export const threadDocument = (thread: Thread): Document => ({ comments: thread.map(commentDocument) });

/** A thread file read back. Nothing when a comment lacks its id or its body. */
export const parseThread = (file: JsonObject): Maybe<Thread> => {
  const rows = objectsAt(file, "comments");
  const comments = Maybe.values(rows.map((row) => textAt(row, "id").andThen((id) => textAt(row, "body").map((body) => ({ id, issueId: textAt(row, "issueId").unwrapOr(ISSUE), body })))));
  return comments.length === rows.length && Array.isArray(file["comments"]) ? Maybe.some(comments) : Maybe.nothing();
};

/** What a tool call gave: an answer, or the words of a refusal. The thread is the one to keep, changed or not. */
export interface Answer {
  readonly ok: boolean;
  readonly result: DocumentValue;
  readonly thread: Thread;
}

const refused = (thread: Thread, why: string): Answer => ({ ok: false, result: why, thread });

export const PAGE_TWO = "p2";

/** A paged case gives the first comment alone, then the rest under the cursor; in the `gone` case the second page cannot be had. */
export const listComments = (thread: Thread, name: CaseName, args: JsonObject): Answer => {
  if (args["issueId"] !== ISSUE) return refused(thread, "Issue not found");
  const page = (comments: Thread, more: boolean): Answer => ({ ok: true, result: { comments: comments.map(commentDocument), hasNextPage: more, ...(more ? { nextCursor: PAGE_TWO } : {}) }, thread });
  if (!isPaged(name)) return page(thread, false);
  const cursor = textAt(args, "cursor").filter((given) => given !== "");
  if (cursor.isNothing()) return page(thread.slice(0, 1), true);
  if (name === "gone") return refused(thread, "The next comments page is unavailable");
  return cursor.value === PAGE_TWO ? page(thread.slice(1), false) : refused(thread, "Invalid cursor");
};

export const createComment = (thread: Thread, args: JsonObject): Answer => {
  if (args["issueId"] !== ISSUE) return refused(thread, "Issue not found");
  return textAt(args, "body").match({
    nothing: () => refused(thread, "body is required"),
    some: (body) => {
      const created: Comment = { id: `comment-${thread.length + 1}`, issueId: ISSUE, body };
      return { ok: true, result: commentDocument(created), thread: [...thread, created] };
    },
  });
};

export const updateComment = (thread: Thread, args: JsonObject): Answer =>
  textAt(args, "body").match({
    nothing: () => refused(thread, "body is required"),
    some: (body) =>
      Maybe.fromNullable(thread.find((comment) => comment.id === args["id"])).match({
        nothing: () => refused(thread, "Comment not found"),
        some: (found) => {
          const updated = { ...found, body };
          return { ok: true, result: commentDocument(updated), thread: thread.map((comment) => (comment.id === found.id ? updated : comment)) };
        },
      }),
  });

/** One tool call as events.jsonl keeps it. */
export interface CallEvent {
  readonly action: string;
  readonly ok: boolean;
  /** The cursor the call asked for. */
  readonly page: Maybe<string>;
  /** The size of the answer as the model was sent it. */
  readonly bytes: number;
}

export const eventDocument = (event: CallEvent): Document => ({ action: event.action, ok: event.ok, page: event.page, bytes: event.bytes });

export const parseEvent = (row: JsonObject): Maybe<CallEvent> =>
  textAt(row, "action").map((action) => ({ action, ok: row["ok"] === true, page: textAt(row, "page"), bytes: typeof row["bytes"] === "number" ? row["bytes"] : 0 }));
