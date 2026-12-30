// The failures the state store port returns, and their words. They are kept in the domain so that a use case's own
// error, which an inbound port declares, can carry one as its cause.

import { unreachable } from "../../kernel/defect.ts";
import { type ParseError, describeParseError } from "../json/parse-error.ts";

export type StateStoreError =
  /** Nothing has been stored yet: the fixture did not create the state. */
  | { readonly kind: "state-missing"; readonly path: string }
  | { readonly kind: "state-exists"; readonly path: string }
  | { readonly kind: "state-malformed"; readonly error: ParseError }
  | { readonly kind: "state-unreadable"; readonly path: string; readonly detail: string }
  | { readonly kind: "state-unwritable"; readonly path: string; readonly detail: string }
  | { readonly kind: "lock-unavailable"; readonly path: string; readonly detail: string };

export const describeStateStoreError = (error: StateStoreError): string => {
  switch (error.kind) {
    case "state-missing":
      return `${error.path} does not exist`;
    case "state-exists":
      return `${error.path} already exists`;
    case "state-malformed":
      return describeParseError(error.error);
    case "state-unreadable":
      return `${error.path} could not be read (${error.detail})`;
    case "state-unwritable":
      return `${error.path} could not be written (${error.detail})`;
    case "lock-unavailable":
      return `${error.path} could not be locked (${error.detail})`;
    default:
      return unreachable(error, "describeStateStoreError");
  }
};
