// Did each build end with one review block on its ticket, posted during the build, that says the review passed.

import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import type { Instant } from "../../evidence/instant.ts";
import { eventsOf } from "../../evidence/run-evidence.ts";
import type { Comment, Tracker } from "../../evidence/tracker.ts";
import type { Scenario } from "../../scenario/scenario.ts";
import type { TicketKey } from "../../scenario/ticket.ts";
import { type Outcome, failed, passed } from "../check.ts";
import { deliveryOf, describeLink } from "../deliveries.ts";
import { openingMarker, reviewBlockIn, reviewRegion, statesPass } from "../review-block.ts";
import { firstBuildStart } from "../timeline.ts";
import { COMMENT_WRITES, acknowledged } from "../tracker-reads.ts";
import { type RunCheck, issueOf, requiring } from "./support.ts";

/** The text last written to each comment by an acknowledged call between the two instants. */
const commentsWrittenBetween = (tracker: Tracker, from: Instant, until: Instant): ReadonlyMap<string, string> =>
  new Map(
    acknowledged(tracker)
      .filter((operation) => COMMENT_WRITES.has(operation.tool) && from <= operation.at && operation.at <= until)
      .flatMap((operation) => Maybe.values([operation.resultId]).map((id) => [id, operation.arguments.body.unwrapOr("")] as const)),
  );

const opensReviewFor = (comment: Comment, ticket: TicketKey): boolean =>
  Maybe.first(reviewBlockIn(comment.body).markers)
    .map((marker) => marker.text === openingMarker(ticket))
    .unwrapOr(false);

const judgeReviewComment = (ticket: TicketKey, comment: Comment, writtenDuringBuild: ReadonlyMap<string, string>): Outcome => {
  const writtenAsItStands = Maybe.fromNullable(writtenDuringBuild.get(comment.id))
    .map((text) => text === comment.body)
    .unwrapOr(false);
  if (!writtenAsItStands) return failed(`the review comment on ${ticket} does not hold the text written to it between its build start and its merge`);
  const block = reviewBlockIn(comment.body);
  return reviewRegion(block, ticket).match({
    nothing: () => failed(`the review comment on ${ticket} holds ${block.markers.length} review markers; expected one opening and one closing marker for ${ticket}`),
    some: (region) => (statesPass(region) ? passed : failed(`the review block on ${ticket} does not say the review passed`)),
  });
};

const postedTerminalReview = (scenario: Scenario, ticket: TicketKey): RunCheck => ({
  name: `posted_terminal_review_${ticket}`,
  role: "gate",
  claim:
    `Exactly one comment on ${ticket} carries its review block, the comment's text was written between the build start and ` +
    `the merge, and the block says the review passed.`,
  evaluate: requiring(
    (evidence) => Result.struct({ tracker: evidence.tracker, events: eventsOf(evidence), delivery: deliveryOf(evidence, ticket) }),
    ({ tracker, events, delivery }) => {
      const issue = issueOf(tracker, scenario, ticket);
      if (issue.isErr()) return issue.error;
      const buildStart = firstBuildStart(events, ticket);
      if (buildStart.isNothing()) return failed(`${ticket} has no build-start event, so no review can be placed in its build`);
      if (delivery.kind !== "one") return failed(describeLink(delivery, ticket));
      const mergedAt = delivery.pullRequest.mergedAt;
      if (mergedAt.isNothing()) return failed(`pull request ${delivery.pullRequest.number} for ${ticket} is not merged, so no review can be placed before its merge`);
      const reviews = tracker.comments.filter((comment) => comment.issueId === issue.value.id && opensReviewFor(comment, ticket));
      const [review, ...others] = reviews;
      return Maybe.fromNullable(review)
        .filter(() => others.length === 0)
        .match({
          nothing: () => failed(`${reviews.length} comments on ${ticket} open a review block; expected 1`),
          some: (comment) => judgeReviewComment(ticket, comment, commentsWrittenBetween(tracker, buildStart.value, mergedAt.value)),
        });
    },
  ),
});

export const reviewChecks = (scenario: Scenario, built: readonly TicketKey[]): readonly RunCheck[] => built.map((ticket) => postedTerminalReview(scenario, ticket));
