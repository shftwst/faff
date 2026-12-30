// A fresh, empty folder for one program run, removed when the run is over. A model program started
// in it finds no file of the study, of the key or of an earlier run.

import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Result } from "../../../kernel/result.ts";
import { removeQuietly } from "../node/remove-quietly.ts";
import { messageOf } from "../../../kernel/thrown.ts";

export const inScratchFolder = async <T>(prefix: string, use: (folder: string) => Promise<T>): Promise<Result<T, string>> => {
  const made = await Result.attemptAsync(() => mkdtemp(path.join(tmpdir(), prefix)));
  if (made.isErr()) return Result.err(messageOf(made.error));
  try {
    return Result.ok(await use(made.value));
  } finally {
    await removeQuietly(made.value);
  }
};
