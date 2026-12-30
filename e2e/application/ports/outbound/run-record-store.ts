// Where an arm's run file is kept while the arm is collected. One process holds the file for the
// whole collection: a second collector would ask the model for the same packets again, so it is
// refused at once and never made to wait. The state-store port does not fit this: it locks one
// read-modify-write at a time and waits its turn, which would let two collectors interleave.

import type { Maybe } from "../../../kernel/maybe.ts";
import type { Result } from "../../../kernel/result.ts";
import type { RunRecord } from "../../../domain/decision-models/run-record.ts";
import type { RunRecordStoreError } from "../../../domain/failure/run-record-store.ts";

export { type RunRecordStoreError, describeRunRecordStoreError } from "../../../domain/failure/run-record-store.ts";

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
