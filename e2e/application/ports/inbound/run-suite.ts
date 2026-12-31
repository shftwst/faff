// What the application offers: run the workflow suite against committed revisions of a checkout,
// and say which scenarios a run would take.

import { unreachable } from "../../../kernel/defect.ts";
import type { Maybe } from "../../../kernel/maybe.ts";
import type { Result } from "../../../kernel/result.ts";
import { type SnapshotError, describeSnapshotError } from "../../../domain/failure/revision-snapshots.ts";
import { type StoreError, describeStoreError } from "../../../domain/failure/run-store.ts";
import { type WorkspaceError, describeWorkspaceError } from "../../../domain/failure/suite-workspace.ts";
import type { Scenario } from "../../../domain/workflow-suite/catalogue.ts";
import { type CatalogueError, describeCatalogueError } from "../../../domain/workflow-suite/parse-catalogue.ts";
import { type SelectionError, describeSelectionError } from "../../../domain/workflow-suite/profile.ts";
import { type OptionsError, type SuiteOptions, describeOptionsError } from "../../../domain/workflow-suite/suite-options.ts";
import type { SuiteReport } from "../../../domain/workflow-suite/suite-report.ts";

/** The catalogue file: the folder it is in and its name there. */
export interface CatalogueFile {
  readonly folder: string;
  readonly name: string;
}

export interface WorkflowSuiteRequest {
  /** The checkout whose committed revisions are tested. Nothing in it is changed. */
  readonly source: string;
  readonly catalogue: CatalogueFile;
  readonly options: SuiteOptions;
  /** A folder that does not exist yet, for the run. Nothing means a new folder among the main checkout's local runs. */
  readonly output: Maybe<string>;
  /** The environment the run's commands inherit. */
  readonly environment: ReadonlyMap<string, string>;
  /** The operator's word that an installed run may run code it did not write with no sandbox around it. It is passed on to the driver, which decides. */
  readonly runUntrustedCodeUnsandboxed: boolean;
}

export interface WorkflowSuiteRun {
  readonly runFolder: string;
  readonly report: SuiteReport;
}

/** The run could not begin, or could not keep its report. A case that goes wrong is not an error: it is a result in the report. */
export type WorkflowSuiteError =
  | { readonly kind: "catalogue-unreadable"; readonly file: string; readonly cause: StoreError }
  | { readonly kind: "catalogue-invalid"; readonly cause: CatalogueError }
  | { readonly kind: "options-invalid"; readonly cause: OptionsError }
  | { readonly kind: "selection-invalid"; readonly cause: SelectionError }
  | { readonly kind: "revision-unavailable"; readonly arm: string; readonly revision: string }
  | { readonly kind: "checkout-unreadable"; readonly cause: SnapshotError }
  | { readonly kind: "run-folder-unusable"; readonly runFolder: string; readonly cause: WorkspaceError }
  | { readonly kind: "report-not-written"; readonly runFolder: string; readonly cause: WorkspaceError };

export const describeWorkflowSuiteError = (error: WorkflowSuiteError): string => {
  switch (error.kind) {
    case "catalogue-unreadable":
      return `the catalogue ${error.file} could not be read: ${describeStoreError(error.cause)}`;
    case "catalogue-invalid":
      return `the catalogue cannot be run: ${describeCatalogueError(error.cause)}`;
    case "options-invalid":
      return describeOptionsError(error.cause);
    case "selection-invalid":
      return describeSelectionError(error.cause);
    case "revision-unavailable":
      return `revision ${error.revision} (${error.arm}) is not available locally; fetch the branch or tag first`;
    case "checkout-unreadable":
      return `git could not answer for the checkout: ${describeSnapshotError(error.cause)}`;
    case "run-folder-unusable":
      return `the run folder ${error.runFolder} cannot be used: ${describeWorkspaceError(error.cause)}`;
    case "report-not-written":
      return `the report in ${error.runFolder} could not be written: ${describeWorkspaceError(error.cause)}`;
    default:
      return unreachable(error, "describeWorkflowSuiteError");
  }
};

export interface RunSuite {
  /** The scenarios a run with these options would take, in order. Starts nothing. */
  select(request: WorkflowSuiteRequest): Promise<Result<readonly Scenario[], WorkflowSuiteError>>;
  execute(request: WorkflowSuiteRequest): Promise<Result<WorkflowSuiteRun, WorkflowSuiteError>>;
}
