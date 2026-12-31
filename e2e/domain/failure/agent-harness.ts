// The failures the agent harness port returns, and their words. They are kept in the domain so that a use case's own
// error, which an inbound port declares, can carry one as its cause.

import { unreachable } from "../../kernel/defect.ts";
import { type ProcessError, describeProcessError } from "./process.ts";

export type HarnessError =
  | { readonly kind: "home-not-made"; readonly detail: string }
  | { readonly kind: "home-not-removed"; readonly folder: string; readonly detail: string }
  /** The harness ran the command and it failed. `said` is the end of what the harness printed. */
  | { readonly kind: "plugin-command-failed"; readonly step: "install" | "list"; readonly said: string }
  /** The harness could not be run for the command at all. */
  | { readonly kind: "plugin-command-not-run"; readonly step: "install" | "list"; readonly cause: ProcessError }
  | { readonly kind: "plugin-list-unreadable"; readonly detail: string }
  /** The harness listed its plugins and faff was not among the enabled ones. `enabled` is what it did list. */
  | { readonly kind: "plugin-not-enabled"; readonly plugin: string; readonly enabled: readonly string[] }
  | { readonly kind: "session-not-started"; readonly cause: ProcessError };

export const describeHarnessError = (error: HarnessError): string => {
  switch (error.kind) {
    case "home-not-made":
      return `the harness's isolated home could not be made (${error.detail})`;
    case "home-not-removed":
      return `the harness's isolated home ${error.folder} could not be removed (${error.detail}); it may hold the session's transcript`;
    case "plugin-command-failed":
      return `Plugin administration failed at ${error.step}: ${error.said}`;
    case "plugin-command-not-run":
      return `Plugin administration failed at ${error.step}: ${describeProcessError(error.cause)}`;
    case "plugin-list-unreadable":
      return `the harness's plugin list could not be read (${error.detail})`;
    case "plugin-not-enabled":
      return `the plugin list has no enabled ${error.plugin}; enabled: ${error.enabled.length === 0 ? "none" : error.enabled.join(", ")}`;
    case "session-not-started":
      return `the session could not be started (${describeProcessError(error.cause)})`;
    default:
      return unreachable(error, "describeHarnessError");
  }
};
