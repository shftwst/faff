// How the suite starts an installed run: a whole unattended faff run through an agent harness and a
// model, against a snapshot. The suite hands over the scenario and waits for the receipts.

import type { Result } from "../../../kernel/result.ts";
import type { Mode } from "../../../domain/scenario/mode.ts";
import type { InstalledReceipts } from "../../../domain/workflow-suite/installed-run.ts";
import type { InstalledRunError } from "../../../domain/failure/installed-run-starter.ts";

export { type InstalledRunError, describeInstalledRunError } from "../../../domain/failure/installed-run-starter.ts";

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
  /** The operator's word, given to the suite, that the run may run code it did not write with no sandbox around it. */
  readonly runUntrustedCodeUnsandboxed: boolean;
}

export interface FinishedInstalledRun {
  readonly receipts: InstalledReceipts;
  /** What the driver printed. */
  readonly log: string;
}

export interface InstalledRunStarter {
  start(request: InstalledRunRequest): Promise<Result<FinishedInstalledRun, InstalledRunError>>;
}
