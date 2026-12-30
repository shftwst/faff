// submit_spec_review: a tool of this fixture alone (no real tracker has it), the tracker's scripted spec reviewer. It approves any attachment that has
// content, asks for a revision of an empty one, and gives the same review again for the same content.

import { Maybe } from "../../../kernel/maybe.ts";
import type { Result } from "../../../kernel/result.ts";
import type { Transition } from "../call-context.ts";
import { type AttachmentRecord, type ReviewRecord, type TrackerState, findRecord } from "../state.ts";
import type { CallTo } from "../tool-call.ts";
import type { ToolError } from "../tool-error.ts";

const reviewOf = (attachment: AttachmentRecord, round: number): ReviewRecord => {
  const hasContent = attachment.content.trim() !== "";
  return {
    issueId: attachment.issueId,
    attachmentId: attachment.id,
    sha256: attachment.sha256,
    verdict: hasContent ? "approve" : "revise",
    objections: hasContent ? [] : ["Supply a nonempty spec."],
    round,
  };
};

export const submitSpecReview = (state: TrackerState, call: CallTo<"submit_spec_review">): Result<Transition, ToolError> =>
  findRecord(state.attachments, call.attachmentId).map((attachment) => {
    const earlier = state.reviews.filter((review) => review.issueId === attachment.issueId);
    return Maybe.fromNullable(earlier.find((review) => review.sha256 === attachment.sha256)).match({
      some: (review): Transition => ({ state, response: { kind: "review", review } }),
      nothing: (): Transition => {
        const review = reviewOf(attachment, earlier.length + 1);
        return { state: { ...state, reviews: [...state.reviews, review] }, response: { kind: "review", review } };
      },
    });
  });
