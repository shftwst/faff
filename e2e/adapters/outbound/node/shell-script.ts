// Small POSIX shell programs the fixture leaves in a run folder: launchers and a git hook.

import { chmod, writeFile } from "node:fs/promises";

const SAFE_UNQUOTED = /^[\w@%+=:,./-]+$/;

/** A word as the shell reads it literally. */
export const shellQuoted = (word: string): string => (SAFE_UNQUOTED.test(word) ? word : `'${word.replaceAll("'", "'\"'\"'")}'`);

/** Writes an executable script that stops at its first failing command. */
export const writeScript = async (file: string, body: string): Promise<void> => {
  await writeFile(file, `#!/bin/sh\nset -eu\n${body}\n`);
  await chmod(file, 0o755);
};
