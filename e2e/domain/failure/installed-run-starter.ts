// The failures the installed run starter port returns, and their words. They are kept in the domain so that a use case's own
// error, which an inbound port declares, can carry one as its cause.

import { unreachable } from "../../kernel/defect.ts";
import { type ProcessError, describeProcessError } from "./process.ts";

export type InstalledRunError =
  /** A program the run needs is not on this machine, so no model was started. */
  | { readonly kind: "program-unavailable"; readonly program: string }
  | { readonly kind: "driver-not-finished"; readonly cause: ProcessError; readonly log: string }
  | { readonly kind: "receipts-unreadable"; readonly path: string; readonly detail: string; readonly log: string };

export const describeInstalledRunError = (error: InstalledRunError): string => {
  switch (error.kind) {
    case "program-unavailable":
      return `${error.program} is not available on this machine; run this scenario where it is installed and signed in`;
    case "driver-not-finished":
      return `the installed run's driver did not finish (${describeProcessError(error.cause)}); inspect command.log and the artefacts kept`;
    case "receipts-unreadable":
      return `${error.path} could not be read (${error.detail})`;
    default:
      return unreachable(error, "describeInstalledRunError");
  }
};
