// The study's files on the local disk.

import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { StudyFile, StudyFileError, StudyFiles } from "../../../application/ports/outbound/study-files.ts";
import { Result } from "../../../kernel/result.ts";
import { codeOf } from "../node/system-error.ts";
import { replaceFile } from "../node/replace-file.ts";
import { messageOf } from "../../../kernel/thrown.ts";

export class NodeStudyFiles implements StudyFiles {
  constructor() {
    Object.freeze(this);
  }

  async readText(filePath: string): Promise<Result<string, StudyFileError>> {
    const read = await Result.attemptAsync(() => readFile(filePath, "utf8"));
    return read.mapErr((thrown): StudyFileError => (codeOf(thrown) === "ENOENT" ? { kind: "file-not-found", path: filePath } : { kind: "file-unreadable", path: filePath, detail: messageOf(thrown) }));
  }

  async writeNewFolder(folder: string, files: readonly StudyFile[]): Promise<Result<string, StudyFileError>> {
    const made = await Result.attemptAsync(async () => {
      await mkdir(path.dirname(folder), { recursive: true });
      await mkdir(folder);
    });
    if (made.isErr()) return Result.err(codeOf(made.error) === "EEXIST" ? { kind: "folder-exists", path: folder } : { kind: "file-unwritable", path: folder, detail: messageOf(made.error) });
    for (const file of files) {
      const filePath = path.join(folder, file.name);
      const written = await replaceFile(filePath, file.text);
      if (written.isErr()) return Result.err({ kind: "file-unwritable", path: filePath, detail: messageOf(written.error) });
    }
    return Result.ok(folder);
  }
}
