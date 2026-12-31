// How the driver writes its own records into a run folder while the run goes on.

import type { Result } from "../../../kernel/result.ts";
import type { Document } from "../../../domain/json/document.ts";
import type { RunFile } from "./run-store.ts";
import type { RecordError } from "../../../domain/failure/run-recorder.ts";

export { type RecordError, describeRecordError } from "../../../domain/failure/run-recorder.ts";

export interface RunRecorder {
  /** The path of a file on this machine, for a program that is started outside this one. */
  locate(file: RunFile): string;
  /** Makes the run folder, readable by this user alone. Fails when it is already there: a run never shares a folder. */
  open(runFolder: RunFile): Promise<Result<RunFile, RecordError>>;
  /** Writes the whole record in one step, so a reader never sees half of one. An earlier version is replaced. */
  save(file: RunFile, document: Document): Promise<Result<RunFile, RecordError>>;
  /** Makes an empty file that lines are then added to. Fails when it is already there. */
  begin(file: RunFile): Promise<Result<RunFile, RecordError>>;
  /** Adds one document as a line of JSON at the end of a file. */
  append(file: RunFile, document: Document): Promise<Result<RunFile, RecordError>>;
}
