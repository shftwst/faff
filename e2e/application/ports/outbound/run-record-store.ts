// Where an arm's run file is kept while the arm is collected. One process holds the file for the
// whole collection: a second collector would ask the model for the same packets again, so it is
// refused at once and never made to wait. The state-store port does not fit this: it locks one
// read-modify-write at a time and waits its turn, which would let two collectors interleave.

import { unreachable } from "../../../kernel/defect.ts";
import type { Maybe } from "../../../kernel/maybe.ts";
import type { Result } from "../../../kernel/result.ts";
import { type RunRecord, type RunRecordError, describeRunRecordError } from "../../../domain/decision-models/run-record.ts";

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

/** A run file while this process holds it. */
export interface HeldRunFile {
  /** Nothing when no run has been saved yet. */
  read(): Promise<Result<Maybe<RunRecord>, RunRecordStoreError>>;
  /** Replaces the file whole, so a reader never sees half a record. */
  write(record: RunRecord): Promise<Result<RunRecord, RunRecordStoreError>>;
}

export interface RunRecordStore {
  /** Holds the run file for this process alone while `session` runs, then lets it go. */
  holding<T>(path: string, session: (file: HeldRunFile) => Promise<T>): Promise<Result<T, RunRecordStoreError>>;
}
