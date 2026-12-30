// The lists an agent reads to find its way around: teams, projects, statuses and labels. Only
// create_issue_label changes the state.

import { Result } from "../../../kernel/result.ts";
import type { Transition } from "../call-context.ts";
import type { TrackerState } from "../state.ts";
import type { CallTo } from "../tool-call.ts";
import type { ToolError } from "../tool-error.ts";

export const listTeams = (state: TrackerState): Result<Transition, ToolError> => Result.ok({ state, response: { kind: "teams" } });

export const listProjects = (state: TrackerState): Result<Transition, ToolError> => Result.ok({ state, response: { kind: "projects" } });

export const listStatuses = (state: TrackerState): Result<Transition, ToolError> => Result.ok({ state, response: { kind: "statuses" } });

/** The team's labels and every label an issue carries, each once, in code-unit order. */
export const listLabels = (state: TrackerState): Result<Transition, ToolError> => {
  const carried = [...state.issues.values()].flatMap((issue) => issue.labels);
  return Result.ok({ state, response: { kind: "labels", names: [...new Set([...state.labels, ...carried])].toSorted() } });
};

export const createLabel = (state: TrackerState, call: CallTo<"create_issue_label">): Result<Transition, ToolError> =>
  Result.ok({
    state: state.labels.includes(call.name) ? state : { ...state, labels: [...state.labels, call.name] },
    response: { kind: "label", name: call.name },
  });
