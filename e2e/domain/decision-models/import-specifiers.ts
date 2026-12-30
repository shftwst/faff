// The modules a JavaScript or TypeScript source names by a relative path, read from its text.
// An arm's identity follows these, so a change in an imported module changes the identity.

const NAMED = /\bfrom\s*["']([^"']+)["']|\bimport\s*["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']\s*\)|\brequire\(\s*["']([^"']+)["']\s*\)/g;

/** Each relative specifier once, in the order first named. A package name or a `node:` module is not a file of the arm and is left out. */
export const relativeImports = (source: string): readonly string[] => {
  const named = [...source.matchAll(NAMED)].flatMap((match) => match.slice(1).filter((specifier) => typeof specifier === "string"));
  return [...new Set(named.filter((specifier) => specifier.startsWith("./") || specifier.startsWith("../")))];
};

export const isModuleFile = (path: string): boolean => /\.(?:[cm]?[jt]s|[jt]sx)$/.test(path);
