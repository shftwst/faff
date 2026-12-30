// How the decision-model study reads its files (case files, packets, key, run files, history data)
// and writes a newly prepared study.

import { unreachable } from "../../../kernel/defect.ts";
import type { Result } from "../../../kernel/result.ts";

export type StudyFileError =
  | { readonly kind: "file-not-found"; readonly path: string }
  | { readonly kind: "file-unreadable"; readonly path: string; readonly detail: string }
  | { readonly kind: "folder-exists"; readonly path: string }
  | { readonly kind: "file-unwritable"; readonly path: string; readonly detail: string };

export const describeStudyFileError = (error: StudyFileError): string => {
  switch (error.kind) {
    case "file-not-found":
      return `${error.path} does not exist`;
    case "file-unreadable":
      return `${error.path} could not be read (${error.detail})`;
    case "folder-exists":
      return `${error.path} already exists; a study is prepared into a new folder`;
    case "file-unwritable":
      return `${error.path} could not be written (${error.detail})`;
    default:
      return unreachable(error, "describeStudyFileError");
  }
};

export interface StudyFile {
  readonly name: string;
  readonly text: string;
}

export interface StudyFiles {
  readText(path: string): Promise<Result<string, StudyFileError>>;
  /** Makes a folder that is not there yet, with any missing folders above it, and writes the files into it. */
  writeNewFolder(folder: string, files: readonly StudyFile[]): Promise<Result<string, StudyFileError>>;
}
