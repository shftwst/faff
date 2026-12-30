// The failures the study files port returns, and their words. They are kept in the domain so that a use case's own
// error, which an inbound port declares, can carry one as its cause.

import { unreachable } from "../../kernel/defect.ts";

export type StudyFileError =
  | { readonly kind: "file-not-found"; readonly path: string }
  | { readonly kind: "file-unreadable"; readonly path: string; readonly detail: string }
  | { readonly kind: "folder-exists"; readonly path: string }
  | { readonly kind: "file-unwritable"; readonly path: string; readonly detail: string };

export const describeStudyFileError = (error: StudyFileError): string => {
  switch (error.kind) {
    case "file-not-found":
      return `${error.path} does not exist`;
    case "file-unreadable":
      return `${error.path} could not be read (${error.detail})`;
    case "folder-exists":
      return `${error.path} already exists; a study is prepared into a new folder`;
    case "file-unwritable":
      return `${error.path} could not be written (${error.detail})`;
    default:
      return unreachable(error, "describeStudyFileError");
  }
};
