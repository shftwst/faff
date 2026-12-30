// How every call that is about one issue ends: by showing that issue as the state now has it.

import type { Result } from "../../../kernel/result.ts";
import type { Transition } from "../call-context.ts";
import { viewOf } from "../issue-view.ts";
import { type TrackerState, findIssue } from "../state.ts";
import type { ToolError } from "../tool-error.ts";

/** `reference` is the issue's identifier or its id. */
export const showIssue = (state: TrackerState, reference: string): Result<Transition, ToolError> =>
  findIssue(state, reference)
    .andThen((issue) => viewOf(state, issue))
    .map((view) => ({ state, response: { kind: "issue", view } }));
