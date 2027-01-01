// What a command is told about the world outside the forge's own state, gathered before the
// transition runs so the transition reads no repository, clock or file itself.

import { unreachable } from "../../kernel/defect.ts";
import { Maybe } from "../../kernel/maybe.ts";
import type { Result } from "../../kernel/result.ts";
import type { Timestamp } from "../time/timestamp.ts";
import type { ForgeCommand } from "./command.ts";
import type { ForgeError } from "./forge-error.ts";
import type { Mergeability } from "./pull-request.ts";

export interface ForgeFacts {
  readonly at: Timestamp;
  /** The commit each branch of the origin repository points at. */
  readonly tips: ReadonlyMap<string, string>;
  /** The branches whose tip does not merge into the tip of the main branch without a conflict. */
  readonly conflicting: ReadonlySet<string>;
  /** The branch checked out where the command was run. Gathered only for a command that names no pull request or head. */
  readonly currentBranch: Maybe<string>;
  /** The text of the file a command reads a pull request body from. Gathered only when the command names one. */
  readonly bodyFile: Maybe<string>;
}

export const tipOf = (facts: ForgeFacts, branch: string): Result<string, ForgeError> =>
  Maybe.fromNullable(facts.tips.get(branch)).toResult(() => ({ kind: "branch-not-found", branch }));

export const mergeabilityOf = (facts: ForgeFacts, branch: string): Mergeability => (facts.conflicting.has(branch) ? "CONFLICTING" : "MERGEABLE");

/** A command that names no pull request or branch means the branch the command was run on. */
export const namedOrCurrent = (named: Maybe<string>, facts: ForgeFacts): Result<string, ForgeError> =>
  named.orElse(() => facts.currentBranch).toResult(() => ({ kind: "no-current-branch" }));

/** Which of the facts a command reads, so only those are gathered. */
export interface FactNeeds {
  readonly tips: boolean;
  readonly currentBranch: boolean;
  /** Whether the body of a new pull request is to be read from a file or from standard input. */
  readonly bodyFile: boolean;
}

export const needsOf = (command: ForgeCommand): FactNeeds => {
  switch (command.kind) {
    case "pr-create":
      return { tips: true, currentBranch: command.head.isNothing(), bodyFile: command.body.kind !== "inline" };
    case "pr-view":
    case "pr-ready":
    case "pr-checks":
    case "pr-merge":
      return { tips: true, currentBranch: command.selector.isNothing(), bodyFile: false };
    case "pr-list":
    case "landing-query":
    case "inherited-base-query":
      return { tips: true, currentBranch: false, bodyFile: false };
    case "auth-status":
    case "repository-view":
    case "viewer":
    case "branch-rules":
    case "commit-status":
    case "check-runs":
    case "compare":
    case "contents":
    case "inherited-anchor-query":
    case "merge-route":
      return { tips: false, currentBranch: false, bodyFile: false };
    default:
      return unreachable(command, "needsOf");
  }
};
