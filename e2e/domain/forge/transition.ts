// One command against the forge's state, for every command that needs nothing but the state and
// the facts gathered for it. Comparing two commits, reading a file and merging each need more from
// the repository, and a refused merge still counts as an attempt, so the use case walks through
// those itself.

import { unreachable } from "../../kernel/defect.ts";
import { Result } from "../../kernel/result.ts";
import type { ForgeCommand } from "./command.ts";
import type { ForgeFacts } from "./facts.ts";
import type { ForgeError, UntestedRevision } from "./forge-error.ts";
import type { Transition } from "./output.ts";
import { type ForgeState, checkOf } from "./state.ts";
import { inheritedBaseView, landingView, listPullRequests, markReady, openPullRequest, reportChecks, viewPullRequest } from "./transitions/pull-requests.ts";

export type StateCommand = Exclude<ForgeCommand, { readonly kind: "compare" | "contents" | "inherited-anchor-query" | "pr-merge" | "merge-route" }>;

/** The state the command leaves and what to print, why the forge refuses it, or the commit that must be tested first. */
export const transition = (state: ForgeState, command: StateCommand, facts: ForgeFacts): Result<Transition, ForgeError | UntestedRevision> => {
  switch (command.kind) {
    case "auth-status":
      return Result.ok({ state, output: { kind: "authenticated" } });
    case "repository-view":
      return Result.ok({ state, output: { kind: "repository" } });
    case "viewer":
      return Result.ok({ state, output: { kind: "viewer" } });
    case "branch-rules":
      return Result.ok({ state, output: { kind: "branch-rules" } });
    case "commit-status":
      return Result.ok({ state, output: { kind: "commit-status" } });
    case "check-runs":
      return checkOf(state, command.revision).map((run) => ({ state, output: { kind: "check-runs", runs: [run] } }));
    case "landing-query":
      return landingView(state, command, facts);
    case "inherited-base-query":
      return inheritedBaseView(state, command, facts);
    case "pr-create":
      return openPullRequest(state, command, facts);
    case "pr-list":
      return listPullRequests(state, command, facts);
    case "pr-view":
      return viewPullRequest(state, command, facts);
    case "pr-ready":
      return markReady(state, command, facts);
    case "pr-checks":
      return reportChecks(state, command, facts);
    default:
      return unreachable(command, "transition");
  }
};
