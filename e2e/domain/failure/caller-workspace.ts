// The failures the caller workspace port returns, and their words. They are kept in the domain so that a use case's own
// error, which an inbound port declares, can carry one as its cause.

import { unreachable } from "../../kernel/defect.ts";
import { type GitError, describeGitError } from "./git-repository.ts";

export type WorkspaceError = { readonly kind: "git"; readonly cause: GitError } | { readonly kind: "unreadable"; readonly what: string; readonly detail: string };

export const describeWorkspaceError = (error: WorkspaceError): string => {
  switch (error.kind) {
    case "git":
      return describeGitError(error.cause);
    case "unreadable":
      return `${error.what} could not be read (${error.detail})`;
    default:
      return unreachable(error, "describeWorkspaceError");
  }
};
