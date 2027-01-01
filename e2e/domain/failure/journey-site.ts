// The failures the journey site port returns, and their words. They are kept in the domain so that a use case's own
// error, which an inbound port declares, can carry one as its cause.

import { unreachable } from "../../kernel/defect.ts";

export type SiteError =
  | { readonly kind: "not-made"; readonly path: string; readonly detail: string }
  | { readonly kind: "unreadable"; readonly path: string; readonly detail: string }
  | { readonly kind: "unwritable"; readonly path: string; readonly detail: string }
  /** Taking the permissions off a file did not stop this user reading it, as for root. */
  | { readonly kind: "still-readable"; readonly path: string };

export const describeSiteError = (error: SiteError): string => {
  switch (error.kind) {
    case "not-made":
      return `${error.path} could not be made (${error.detail})`;
    case "unreadable":
      return `${error.path} could not be read (${error.detail})`;
    case "unwritable":
      return `${error.path} could not be written (${error.detail})`;
    case "still-readable":
      return `${error.path} can still be read with its permissions taken off, so this user cannot be shown an unreadable file`;
    default:
      return unreachable(error, "describeSiteError");
  }
};
