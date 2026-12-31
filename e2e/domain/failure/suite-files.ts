// The failures the suite files port returns, and their words. They are kept in the domain so that a
// use case's own error, which an inbound port declares, can carry one as its cause.

import { unreachable } from "../../kernel/defect.ts";

export type FilesError =
  | { readonly kind: "not-found"; readonly path: string }
  | { readonly kind: "unreadable"; readonly path: string; readonly detail: string }
  | { readonly kind: "unwritable"; readonly path: string; readonly detail: string };

export const describeFilesError = (error: FilesError): string => {
  switch (error.kind) {
    case "not-found":
      return `${error.path} does not exist`;
    case "unreadable":
      return `${error.path} could not be read (${error.detail})`;
    case "unwritable":
      return `${error.path} could not be written (${error.detail})`;
    default:
      return unreachable(error, "describeFilesError");
  }
};
