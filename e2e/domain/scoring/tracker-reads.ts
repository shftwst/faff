// What the agent was shown about a ticket by its calls to the tracker.

import type { Instant } from "../evidence/instant.ts";
import type { ObservedIssue, Operation, Tracker } from "../evidence/tracker.ts";
import type { TicketKey } from "../scenario/ticket.ts";

export const COMMENT_WRITES: ReadonlySet<string> = new Set(["create_comment", "update_comment"]);
export const LISTING: ReadonlySet<string> = new Set(["list_issues"]);
export const ANY_READ: ReadonlySet<string> = new Set(["list_issues", "get_issue"]);

export const acknowledged = (tracker: Tracker): readonly Operation[] => tracker.operations.filter((operation) => operation.acknowledged);

export const isUnblocked = (seen: ObservedIssue): boolean => seen.openBlockers.length === 0;

export const isBlockedBy =
  (blocker: TicketKey) =>
  (seen: ObservedIssue): boolean =>
    seen.openBlockers.includes(blocker);

/** The times at which an acknowledged call with one of the tools showed the ticket in a state that `accepts`. */
export const readsOf = (tracker: Tracker, ticket: TicketKey, tools: ReadonlySet<string>, accepts: (seen: ObservedIssue) => boolean): readonly Instant[] =>
  acknowledged(tracker)
    .filter((operation) => tools.has(operation.tool))
    .flatMap((operation) => operation.observed.filter((seen) => seen.key === ticket && accepts(seen)).map(() => operation.at));
