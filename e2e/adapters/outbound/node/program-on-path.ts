// Finds the file a program name stands for, as the system would when starting it.

import { access, constants, stat } from "node:fs/promises";
import path from "node:path";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";

export const isFile = async (candidate: string): Promise<boolean> => (await Result.attemptAsync(() => stat(candidate))).match({ ok: (found) => found.isFile(), err: () => false });

const isRunnable = async (candidate: string): Promise<boolean> => (await isFile(candidate)) && (await Result.attemptAsync(() => access(candidate, constants.X_OK))).isOk();

/** The first runnable file called `program` in the folders of `searchPath`, a PATH. An empty entry is passed over and never read as the working folder. */
export const programOnPath = async (program: string, searchPath: string): Promise<Maybe<string>> => {
  for (const folder of searchPath.split(path.delimiter).filter((entry) => entry !== "")) {
    const candidate = path.join(folder, program);
    if (await isRunnable(candidate)) return Maybe.some(candidate);
  }
  return Maybe.nothing();
};
