// get_issue and list_issues: they show issues and change nothing.

import { Result } from "../../../kernel/result.ts";
import type { Transition } from "../call-context.ts";
import { viewOf } from "../issue-view.ts";
import type { IssueRecord, TrackerState } from "../state.ts";
import type { CallTo, IssueFilter } from "../tool-call.ts";
import type { ToolError } from "../tool-error.ts";
import { PROJECT, TEAM, isThisProject, isThisTeam } from "../workspace.ts";
import { showIssue } from "./show-issue.ts";

export const getIssue = (state: TrackerState, call: CallTo<"get_issue">): Result<Transition, ToolError> => showIssue(state, call.id);

const mentions = (issue: IssueRecord, query: string): boolean => `${issue.identifier} ${issue.title} ${issue.description}`.toLowerCase().includes(query.toLowerCase());

const passes = (filter: IssueFilter, issue: IssueRecord): boolean =>
  filter.status.unwrapOr(issue.status) === issue.status &&
  isThisTeam(filter.team.unwrapOr(TEAM)) &&
  isThisProject(filter.project.unwrapOr(PROJECT.name)) &&
  filter.label.map((label) => issue.labels.includes(label)).unwrapOr(true) &&
  mentions(issue, filter.query.unwrapOr(""));

export const listIssues = (state: TrackerState, call: CallTo<"list_issues">): Result<Transition, ToolError> => {
  const matching = [...state.issues.values()].filter((issue) => passes(call.filter, issue));
  const limit = Math.max(0, call.filter.limit.unwrapOr(matching.length));
  return Result.all(matching.slice(0, limit).map((issue) => viewOf(state, issue))).map((views) => ({
    state,
    response: { kind: "issue-list", views, hasNextPage: matching.length > limit },
  }));
};
