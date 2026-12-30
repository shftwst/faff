// The failures the git history port returns, and their words. They are kept in the domain so that a use case's own
// error, which an inbound port declares, can carry one as its cause.

import { unreachable } from "../../kernel/defect.ts";

export type GitHistoryError =
  | { readonly kind: "git-not-run"; readonly detail: string }
  /** git ran and could not answer, for example because the checkout does not hold the object. */
  | { readonly kind: "git-failed"; readonly query: string; readonly stderr: string }
  | { readonly kind: "blob-not-utf8"; readonly blob: string };

export const describeGitHistoryError = (error: GitHistoryError): string => {
  switch (error.kind) {
    case "git-not-run":
      return `git could not be run (${error.detail})`;
    case "git-failed":
      return `git ${error.query} failed: ${error.stderr.trim()}`;
    case "blob-not-utf8":
      return `blob ${error.blob} is not UTF-8 text`;
    default:
      return unreachable(error, "describeGitHistoryError");
  }
};
