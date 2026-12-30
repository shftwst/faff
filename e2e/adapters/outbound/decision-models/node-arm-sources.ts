// Hashes what an arm runs, by the rule in domain/decision-models/arm.ts: the harness's own modules
// found by following relative imports from the entry modules, and for an external command the
// program as PATH resolves it, each argument that is an absolute path to a file, and the modules
// those import. A module of another language, or one named by a package name, is not followed.

import { createHash } from "node:crypto";
import { access, constants, readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { ArmSources, ArmSourcesError } from "../../../application/ports/outbound/arm-sources.ts";
import type { Provider, SourceHash } from "../../../domain/decision-models/arm.ts";
import { isModuleFile, relativeImports } from "../../../domain/decision-models/import-specifiers.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { messageOf } from "../node/system-error.ts";

export interface HarnessEntryModules {
  /** The folder the harness's module names are given from. */
  readonly root: string;
  /** The modules every arm runs, as paths. */
  readonly shared: readonly string[];
  /** The adapter modules of each provider, as paths. */
  readonly byProvider: Readonly<Record<Provider, readonly string[]>>;
}

const isFile = async (candidate: string): Promise<boolean> => (await Result.attemptAsync(() => stat(candidate))).match({ ok: (found) => found.isFile(), err: () => false });

const RESOLVED_ENDINGS = ["", ".ts", ".js", ".mjs", ".cjs", ".json"];

const firstFile = async (candidates: readonly string[]): Promise<Maybe<string>> => {
  for (const candidate of candidates) if (await isFile(candidate)) return Maybe.some(candidate);
  return Maybe.nothing();
};

const isRunnable = async (candidate: string): Promise<boolean> => (await isFile(candidate)) && (await Result.attemptAsync(() => access(candidate, constants.X_OK))).isOk();

/** The file the system would start for a program name: the name itself when it holds a slash, else the first runnable match on PATH. */
const programFile = async (program: string, searchPath: string): Promise<Maybe<string>> => {
  if (program.includes("/")) return path.isAbsolute(program) && (await isFile(program)) ? Maybe.some(program) : Maybe.nothing();
  for (const folder of searchPath.split(path.delimiter).filter((entry) => entry !== "")) {
    const candidate = path.join(folder, program);
    if (await isRunnable(candidate)) return Maybe.some(candidate);
  }
  return Maybe.nothing();
};

interface HashedFile {
  readonly path: string;
  readonly sha256: string;
}

/** The files and every module they import by a relative path, each once, in the order found. */
const withImports = async (files: readonly string[]): Promise<Result<readonly HashedFile[], ArmSourcesError>> => {
  const hashed: HashedFile[] = [];
  const seen = new Set<string>();
  const waiting = [...files];
  for (let next = waiting.shift(); next !== undefined; next = waiting.shift()) {
    const file = path.resolve(next);
    if (seen.has(file)) continue;
    seen.add(file);
    const bytes = await Result.attemptAsync(() => readFile(file));
    if (bytes.isErr()) return Result.err({ kind: "source-unreadable", path: file, detail: messageOf(bytes.error) });
    hashed.push({ path: file, sha256: createHash("sha256").update(bytes.value).digest("hex") });
    if (!isModuleFile(file)) continue;
    for (const specifier of relativeImports(bytes.value.toString("utf8"))) {
      const base = path.resolve(path.dirname(file), specifier);
      const imported = await firstFile(RESOLVED_ENDINGS.map((ending) => base + ending));
      if (imported.isSome()) waiting.push(imported.value);
    }
  }
  return Result.ok(hashed);
};

export class NodeArmSources implements ArmSources {
  readonly #entries: HarnessEntryModules;
  readonly #searchPath: string;

  /** `searchPath` is the PATH an external command is looked up on. */
  constructor(entries: HarnessEntryModules, searchPath: string) {
    this.#entries = entries;
    this.#searchPath = searchPath;
    Object.freeze(this);
  }

  async harness(provider: Provider): Promise<Result<readonly SourceHash[], ArmSourcesError>> {
    const hashed = await withImports([...this.#entries.shared, ...this.#entries.byProvider[provider]]);
    return hashed.map((files) =>
      files
        .map((file) => ({ name: path.relative(this.#entries.root, file.path).split(path.sep).join("/"), sha256: file.sha256 }))
        .toSorted((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0)),
    );
  }

  async command(argv: readonly string[]): Promise<Result<readonly SourceHash[], ArmSourcesError>> {
    const [program = "", ...rest] = argv;
    const started = await programFile(program, this.#searchPath);
    const named: string[] = [];
    for (const argument of rest) if (path.isAbsolute(argument) && (await isFile(argument))) named.push(argument);
    const hashed = await withImports([...started.match({ some: (file) => [file], nothing: () => [] }), ...named]);
    return hashed.map((files) => files.map((file) => ({ name: file.path, sha256: file.sha256 })));
  }
}
