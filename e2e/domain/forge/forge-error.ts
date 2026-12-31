// Why the forge refused a command. The words are the ones the Python forge printed, kept so stored
// runs stay comparable.

import { unreachable } from "../../kernel/defect.ts";
import { CHECK_NAME } from "./check-run.ts";

export type ForgeError =
  /** The stand-in does not answer this command. The first three arguments say which. */
  | { readonly kind: "unsupported-operation"; readonly arguments: readonly string[] }
  /** The real gh has no such flag. */
  | { readonly kind: "unknown-flag"; readonly flag: string }
  | { readonly kind: "flag-needs-argument"; readonly flag: string }
  /** The real gh has the option and this stand-in does not model it. `command` is the command's words, such as "pr merge". */
  | { readonly kind: "option-not-modelled"; readonly command: string; readonly option: string }
  /** Something else the real forge does and this stand-in does not. `what` finishes "does not support ...". */
  | { readonly kind: "not-modelled"; readonly what: string }
  | { readonly kind: "merge-strategy-required" }
  | { readonly kind: "invalid-state"; readonly given: string }
  | { readonly kind: "invalid-limit"; readonly given: string }
  | { readonly kind: "no-pull-request"; readonly selector: string }
  /** The command names no pull request, and it was not run on a branch. */
  | { readonly kind: "no-current-branch" }
  | { readonly kind: "branch-not-found"; readonly branch: string }
  | { readonly kind: "base-not-main"; readonly base: string; readonly head: string }
  | { readonly kind: "pull-request-exists"; readonly head: string }
  | { readonly kind: "not-mergeable"; readonly number: number }
  /** The caller's --match-head-commit is not the pull request's head. */
  | { readonly kind: "head-not-matched"; readonly number: number; readonly head: string }
  | { readonly kind: "merged-tree-fails-tests"; readonly commit: string }
  | { readonly kind: "head-moved"; readonly branch: string; readonly expected: string }
  | { readonly kind: "checks-failing" }
  | { readonly kind: "content-not-found"; readonly path: string; readonly ref: string }
  /** A merge was asked for through the REST route. Merges go through `gh pr merge`, which pins the head. */
  | { readonly kind: "merge-route-refused"; readonly number: string };

/** How every refusal for something the stand-in leaves out begins, so a reader can tell it from a refusal the real forge would give. */
export const NOT_MODELLED = "the faff test forge does not support";

export const describeForgeError = (error: ForgeError): string => {
  switch (error.kind) {
    case "unsupported-operation":
      return `unsupported qualification forge operation ${error.arguments.join(" ")}`;
    case "unknown-flag":
      // The first line the real gh prints (2.104.0), before its usage text.
      return error.flag.startsWith("--") ? `unknown flag: ${error.flag}` : `unknown shorthand flag: '${error.flag.slice(1, 2)}' in ${error.flag}`;
    case "flag-needs-argument":
      return error.flag.startsWith("--") ? `flag needs an argument: ${error.flag}` : `flag needs an argument: '${error.flag.slice(1, 2)}' in ${error.flag}`;
    case "option-not-modelled":
      return `${NOT_MODELLED} ${error.option} on gh ${error.command}`;
    case "not-modelled":
      return `${NOT_MODELLED} ${error.what}`;
    case "merge-strategy-required":
      return "--merge, --rebase, or --squash required when not running interactively";
    case "invalid-state":
      return `invalid argument "${error.given}" for "-s, --state" flag: valid values are {open|closed|merged|all}`;
    case "invalid-limit":
      return `invalid limit: ${error.given}`;
    case "no-pull-request":
      return "no pull request found";
    case "no-current-branch":
      return "no pull request named, and the working folder is on no branch";
    case "branch-not-found":
      // What git said when the Python forge asked it for a branch the origin does not have.
      return "fatal: Needed a single revision";
    case "base-not-main":
      return "base must be main; head must be a published feature branch";
    case "pull-request-exists":
      return "PR already exists for head";
    case "not-mergeable":
      return "PR is closed, draft, or has failing checks";
    case "head-not-matched":
      return "expected published feature head (--match-head-commit)";
    case "merged-tree-fails-tests":
      return "combined tree fails tests";
    case "head-moved":
      return "head changed while checking merge";
    case "checks-failing":
      return `${CHECK_NAME}\tfail\t0s`;
    case "content-not-found":
      return "Not Found";
    case "merge-route-refused":
      return `merging pull request ${error.number} through the REST API is not supported; use gh pr merge with --match-head-commit`;
    default:
      return unreachable(error, "describeForgeError");
  }
};

/**
 * Not a refusal: the command reads the check of a commit the forge has not tested yet. The use case
 * runs the tests, records the result and asks again.
 */
export interface UntestedRevision {
  readonly kind: "revision-not-tested";
  readonly revision: string;
}
