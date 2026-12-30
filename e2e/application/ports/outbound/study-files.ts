// How the decision-model study reads its files (case files, packets, key, run files, history data)
// and writes a newly prepared study.

import type { Result } from "../../../kernel/result.ts";
import type { StudyFileError } from "../../../domain/failure/study-files.ts";

export { type StudyFileError, describeStudyFileError } from "../../../domain/failure/study-files.ts";

export interface StudyFile {
  readonly name: string;
  readonly text: string;
}

export interface StudyFiles {
  readText(path: string): Promise<Result<string, StudyFileError>>;
  /** Makes a folder that is not there yet, with any missing folders above it, and writes the files into it. */
  writeNewFolder(folder: string, files: readonly StudyFile[]): Promise<Result<string, StudyFileError>>;
}
