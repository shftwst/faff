// The study's files held in memory, for tests of the use cases.

import type { StudyFile, StudyFileError, StudyFiles } from "../../../../application/ports/outbound/study-files.ts";
import { Maybe } from "../../../../kernel/maybe.ts";
import { Result } from "../../../../kernel/result.ts";

export class MemoryStudyFiles implements StudyFiles {
  readonly #texts: Map<string, string>;

  constructor(texts: Readonly<Record<string, string>> = {}) {
    this.#texts = new Map(Object.entries(texts));
  }

  /** The text now held at a path, for a test to look at. */
  textAt(path: string): Maybe<string> {
    return Maybe.fromNullable(this.#texts.get(path));
  }

  async readText(path: string): Promise<Result<string, StudyFileError>> {
    return this.textAt(path).toResult(() => ({ kind: "file-not-found", path }));
  }

  async writeNewFolder(folder: string, files: readonly StudyFile[]): Promise<Result<string, StudyFileError>> {
    if ([...this.#texts.keys()].some((path) => path.startsWith(`${folder}/`))) return Result.err({ kind: "folder-exists", path: folder });
    for (const file of files) this.#texts.set(`${folder}/${file.name}`, file.text);
    return Result.ok(folder);
  }
}
