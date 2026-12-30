// The relations between issues: parent, blocked by, blocks and related. Each rule gives a new state.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import type { TicketKey } from "../scenario/ticket.ts";
import { type IssueRecord, type TrackerState, findIssue, withIssue } from "./state.ts";
import type { ToolError } from "./tool-error.ts";

const including = (keys: readonly TicketKey[], key: TicketKey): readonly TicketKey[] => (keys.includes(key) ? keys : [...keys, key]);

const blockedBy = (issue: IssueRecord, blocker: TicketKey): IssueRecord => ({ ...issue, blockedBy: including(issue.blockedBy, blocker) });

const relatedTo = (issue: IssueRecord, other: TicketKey): IssueRecord => ({ ...issue, relatedTo: including(issue.relatedTo, other) });

/**
 * Adds one relation from the issue with key `from` to the issue `to` names by identifier or id.
 * `kind` is the caller's word: parent, blockedBy, blocks or related.
 */
export const relate = (state: TrackerState, from: TicketKey, kind: string, to: string): Result<TrackerState, ToolError> =>
  Result.struct({ issue: findIssue(state, from), other: findIssue(state, to) }).andThen(({ issue, other }) => {
    if (issue.identifier === other.identifier) return Result.err<ToolError>({ kind: "self-relationship", issue: issue.identifier });
    switch (kind) {
      case "parent":
        return Result.ok(withIssue(state, { ...issue, parentId: Maybe.some(other.id) }));
      case "blockedBy":
        return Result.ok(withIssue(state, blockedBy(issue, other.identifier)));
      case "blocks":
        return Result.ok(withIssue(state, blockedBy(other, issue.identifier)));
      case "related":
        return Result.ok(withIssue(withIssue(state, relatedTo(issue, other.identifier)), relatedTo(other, issue.identifier)));
      default:
        return Result.err<ToolError>({ kind: "unknown-relationship-type", type: kind });
    }
  });

/** Adds a relation of one kind to each of the issues named, stopping at the first that cannot be added. */
export const relateEach = (state: TrackerState, from: TicketKey, kind: string, to: readonly string[]): Result<TrackerState, ToolError> =>
  to.reduce((soFar: Result<TrackerState, ToolError>, other) => soFar.andThen((current) => relate(current, from, kind, other)), Result.ok(state));

/** The state with every issue passed through `change`. */
const withEveryIssue = (state: TrackerState, change: (issue: IssueRecord) => IssueRecord): TrackerState => ({
  ...state,
  issues: new Map([...state.issues].map(([key, issue]) => [key, change(issue)] as const)),
});

/** No issue is blocked by this one any more. */
export const unblockingAll = (state: TrackerState, key: TicketKey): TrackerState =>
  withEveryIssue(state, (issue) => ({ ...issue, blockedBy: issue.blockedBy.filter((blocker) => blocker !== key) }));

/** This issue is blocked by nothing. */
export const withoutBlockers = (state: TrackerState, key: TicketKey): TrackerState =>
  withEveryIssue(state, (issue) => (issue.identifier === key ? { ...issue, blockedBy: [] } : issue));

/** This issue is related to nothing, and nothing is related to it. */
export const withoutRelated = (state: TrackerState, key: TicketKey): TrackerState =>
  withEveryIssue(state, (issue) => ({ ...issue, relatedTo: issue.identifier === key ? [] : issue.relatedTo.filter((other) => other !== key) }));
