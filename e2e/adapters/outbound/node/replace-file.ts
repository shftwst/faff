// Writes a file whole: the text goes to a new file beside it, is forced to disk, and is renamed
// over the old one, so a reader never sees half a file. The file is readable by its owner alone,
// as a run folder is. Every record, state and report the harnesses keep is written this way.

import { open, rename } from "node:fs/promises";
import path from "node:path";
import { Result } from "../../../kernel/result.ts";
import { removeQuietly } from "./remove-quietly.ts";

export const replaceFile = async (filePath: string, text: string): Promise<Result<string, unknown>> => {
  const partial = path.join(path.dirname(filePath), `.${path.basename(filePath)}.${process.pid}.${crypto.randomUUID()}.partial`);
  const written = await Result.attemptAsync(async () => {
    const handle = await open(partial, "wx", 0o600);
    try {
      await handle.writeFile(text);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(partial, filePath);
  });
  if (written.isErr()) await removeQuietly(partial);
  return written.map(() => filePath);
};
