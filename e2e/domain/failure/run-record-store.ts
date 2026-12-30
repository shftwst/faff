// The failures the run record store port returns, and their words. They are kept in the domain so that a use case's own
// error, which an inbound port declares, can carry one as its cause.

import { unreachable } from "../../kernel/defect.ts";
import { type RunRecordError, describeRunRecordError } from "../decision-models/run-record.ts";

export type RunRecordStoreError =
  | { readonly kind: "held-by-another-process"; readonly path: string }
  | { readonly kind: "lock-unavailable"; readonly path: string; readonly detail: string }
  | { readonly kind: "run-file-unreadable"; readonly path: string; readonly detail: string }
  | { readonly kind: "run-file-malformed"; readonly error: RunRecordError }
  | { readonly kind: "run-file-unwritable"; readonly path: string; readonly detail: string };

export const describeRunRecordStoreError = (error: RunRecordStoreError): string => {
  switch (error.kind) {
    case "held-by-another-process":
      return `another process owns this run file (${error.path})`;
    case "lock-unavailable":
      return `${error.path} could not be locked (${error.detail})`;
    case "run-file-unreadable":
      return `${error.path} could not be read (${error.detail})`;
    case "run-file-malformed":
      return describeRunRecordError(error.error);
    case "run-file-unwritable":
      return `${error.path} could not be written (${error.detail})`;
    default:
      return unreachable(error, "describeRunRecordStoreError");
  }
};
