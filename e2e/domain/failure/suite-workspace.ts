// The failures the suite workspace port returns, and their words. They are kept in the domain so that a use case's own
// error, which an inbound port declares, can carry one as its cause.

import { unreachable } from "../../kernel/defect.ts";

export type WorkspaceError =
  | { readonly kind: "already-exists"; readonly path: string }
  | { readonly kind: "unwritable"; readonly path: string; readonly detail: string };

export const describeWorkspaceError = (error: WorkspaceError): string => {
  switch (error.kind) {
    case "already-exists":
      return `${error.path} already exists`;
    case "unwritable":
      return `${error.path} could not be written (${error.detail})`;
    default:
      return unreachable(error, "describeWorkspaceError");
  }
};
