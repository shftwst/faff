// create_issue, update_issue and create_relation: they change issues and the relations between them.

import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import type { TicketKey } from "../../scenario/ticket.ts";
import type { Timestamp } from "../../time/timestamp.ts";
import type { CallContext, Transition } from "../call-context.ts";
import { relate, relateEach, unblockingAll, withoutBlockers, withoutRelated } from "../relations.ts";
import { type IssueRecord, type TrackerState, findIssue, withIssue } from "../state.ts";
import type { CallTo, IssueChanges } from "../tool-call.ts";
import type { ToolError } from "../tool-error.ts";
import { type IssueStatus, PROJECT, STATUS_WHEN_CREATED, TEAM, isThisProject, isThisTeam, issueKey, parseStatus } from "../workspace.ts";
import { showIssue } from "./show-issue.ts";

const LOWEST_PRIORITY = 0;
const HIGHEST_PRIORITY = 4;

const statusAfter = (issue: IssueRecord, changes: IssueChanges): Result<IssueStatus, ToolError> =>
  changes.status.match({
    nothing: () => Result.ok(issue.status),
    some: (status) => parseStatus(status).toResult((): ToolError => ({ kind: "unknown-status", status })),
  });

const priorityAfter = (issue: IssueRecord, changes: IssueChanges): Result<Maybe<number>, ToolError> =>
  changes.priority.match({
    nothing: () => Result.ok(issue.priority),
    some: (priority) => (priority >= LOWEST_PRIORITY && priority <= HIGHEST_PRIORITY ? Result.ok(Maybe.some(priority)) : Result.err<ToolError>({ kind: "invalid-priority", priority })),
  });

/** The issue with its own fields changed. Relations are applied after, against the whole state. */
const withFields = (issue: IssueRecord, changes: IssueChanges, at: Timestamp): Result<IssueRecord, ToolError> => {
  if (!isThisTeam(changes.team.unwrapOr(TEAM)) || !isThisProject(changes.project.unwrapOr(PROJECT.name))) return Result.err({ kind: "unknown-team-or-project" });
  return Result.struct({ status: statusAfter(issue, changes), priority: priorityAfter(issue, changes) }).map(({ status, priority }) => ({
    ...issue,
    title: changes.title.unwrapOr(issue.title),
    description: changes.description.unwrapOr(issue.description),
    // Any label names are taken, whether or not the team has them. The real contract is unverified (see tool-catalogue.ts).
    labels: changes.labels.unwrapOr(issue.labels),
    priority,
    status,
    updatedAt: at,
  }));
};

type RelationStep = (state: TrackerState) => Result<TrackerState, ToolError>;

/** A relation list in a call replaces the issue's relations of that kind, so the old ones are dropped first. */
const relationSteps = (key: TicketKey, changes: IssueChanges): readonly RelationStep[] => [
  (state) => changes.parentId.match({ nothing: () => Result.ok(state), some: (parent) => relate(state, key, "parent", parent) }),
  (state) => changes.blockedBy.match({ nothing: () => Result.ok(state), some: (blockers) => relateEach(withoutBlockers(state, key), key, "blockedBy", blockers) }),
  (state) => changes.blocks.match({ nothing: () => Result.ok(state), some: (blocked) => relateEach(unblockingAll(state, key), key, "blocks", blocked) }),
  (state) => changes.relatedTo.match({ nothing: () => Result.ok(state), some: (related) => relateEach(withoutRelated(state, key), key, "related", related) }),
];

const changed = (state: TrackerState, issue: IssueRecord, changes: IssueChanges, at: Timestamp): Result<Transition, ToolError> =>
  withFields(issue, changes, at)
    .andThen((updated) => relationSteps(issue.identifier, changes).reduce((soFar: Result<TrackerState, ToolError>, step) => soFar.andThen(step), Result.ok(withIssue(state, updated))))
    .andThen((next) => showIssue(next, issue.identifier));

export const updateIssue = (state: TrackerState, call: CallTo<"update_issue">, context: CallContext): Result<Transition, ToolError> =>
  findIssue(state, call.id).andThen((issue) => changed(state, issue, call.changes, context.at));

const numberOf = (key: TicketKey): number => Number(key.slice(key.lastIndexOf("-") + 1));

/** One more than the highest number in use. */
const nextKey = (state: TrackerState): TicketKey => issueKey(Math.max(0, ...[...state.issues.keys()].map(numberOf).filter(Number.isInteger)) + 1);

// The Python tracker derived a new issue's id from its key. Here it is the fresh id the call was given.
export const createIssue = (state: TrackerState, call: CallTo<"create_issue">, context: CallContext): Result<Transition, ToolError> => {
  const created: IssueRecord = {
    id: context.freshId,
    identifier: nextKey(state),
    title: call.title,
    description: "",
    status: STATUS_WHEN_CREATED,
    labels: [],
    priority: Maybe.nothing(),
    parentId: Maybe.nothing(),
    blockedBy: [],
    relatedTo: [],
    createdAt: context.at,
    updatedAt: context.at,
  };
  return changed(withIssue(state, created), created, call.changes, context.at);
};

export const createRelation = (state: TrackerState, call: CallTo<"create_relation">): Result<Transition, ToolError> =>
  findIssue(state, call.issueId).andThen((issue) => relate(state, issue.identifier, call.type, call.relatedIssueId).andThen((next) => showIssue(next, issue.identifier)));
