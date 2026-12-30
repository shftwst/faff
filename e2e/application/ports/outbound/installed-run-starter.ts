// How the suite starts an installed run: a whole unattended faff run through an agent harness and a
// model, against a snapshot. The suite hands over the scenario and waits for the receipts.

import { unreachable } from "../../../kernel/defect.ts";
import type { Result } from "../../../kernel/result.ts";
import type { Mode } from "../../../domain/scenario/mode.ts";
import type { InstalledReceipts } from "../../../domain/workflow-suite/installed-run.ts";
import { type ProcessError, describeProcessError } from "./process.ts";

/** Folders are paths on this machine. */
export interface InstalledRunRequest {
  readonly mode: Mode;
  readonly model: string;
  /** The snapshot of the revision under test. */
  readonly snapshotFolder: string;
  /** The snapshot the driver and its fixtures are taken from. */
  readonly harnessFolder: string;
  /** Where the run leaves its receipts. */
  readonly artefactsFolder: string;
  readonly environment: Readonly<Record<string, string>>;
  readonly timeoutMs: number;
}

export interface FinishedInstalledRun {
  readonly receipts: InstalledReceipts;
  /** What the driver printed. */
  readonly log: string;
}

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

export interface InstalledRunStarter {
  start(request: InstalledRunRequest): Promise<Result<FinishedInstalledRun, InstalledRunError>>;
}
