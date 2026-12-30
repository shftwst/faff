// The files under a folder, found without following a link to another folder.

import { readdir } from "node:fs/promises";
import path from "node:path";

export interface TreeFile {
  /** The names from the folder down to the file. */
  readonly parts: readonly string[];
  readonly path: string;
  /** True of a link as well as of a file: the caller decides what a link counts as. */
  readonly isLink: boolean;
}

const byName = (one: { readonly name: string }, other: { readonly name: string }): number => (one.name < other.name ? -1 : one.name > other.name ? 1 : 0);

/** Every file and link under `root`, each folder's entries in name order. `enter` says whether to look inside a folder. */
export const filesUnder = async (root: string, enter: (parts: readonly string[]) => boolean, parts: readonly string[] = []): Promise<readonly TreeFile[]> => {
  const entries = (await readdir(path.join(root, ...parts), { withFileTypes: true })).toSorted(byName);
  const found = await Promise.all(
    entries.map(async (entry): Promise<readonly TreeFile[]> => {
      const here = [...parts, entry.name];
      if (entry.isDirectory()) return enter(here) ? filesUnder(root, enter, here) : [];
      return entry.isFile() || entry.isSymbolicLink() ? [{ parts: here, path: path.join(root, ...here), isLink: entry.isSymbolicLink() }] : [];
    }),
  );
  return found.flat();
};
