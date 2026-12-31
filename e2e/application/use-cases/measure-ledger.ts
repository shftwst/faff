// Measures one commit for the size ledger, adds its row to ledger.csv and writes its ledger.json.
// Everything is read from git at the commit, so files that are not committed are never counted.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { type LedgerEntry, MEASURED_FOLDERS, type TreeFile, hasCurrentColumns, ledgerDocument, ledgerHeader, ledgerRow, measure, previousRow, textsNeeded } from "../../domain/daily-suite/ledger.ts";
import { dateOf } from "../../domain/daily-suite/run-stamp.ts";
import type { GitFault } from "../../domain/failure/git-command.ts";
import { jsonFile } from "../../domain/json/json-text.ts";
import type { MeasureLedger, MeasureLedgerRequest, ToolError } from "../ports/inbound/daily-tools.ts";
import type { Clock } from "../ports/outbound/clock.ts";
import type { ProcessRunner } from "../ports/outbound/process.ts";
import type { FilesError, SuiteFiles } from "../ports/outbound/suite-files.ts";
import { Git } from "./git.ts";

const gitError = (cause: GitFault): ToolError => ({ kind: "git", cause });
const filesError = (cause: FilesError): ToolError => ({ kind: "files", cause });

/** One entry of `git ls-tree -r -l -z`: mode, type, object, size, then a tab and the path. A link or a submodule has no size and is left out. */
const TREE_ENTRY = /^\d+ (\w+) [0-9a-f]+ +(\d+|-)\t(.+)$/s;

export const parseTree = (listing: string): Result<readonly TreeFile[], ToolError> =>
  Result.all(
    listing
      .split("\0")
      .filter((entry) => entry !== "")
      .map((entry) =>
        Maybe.fromNullable(TREE_ENTRY.exec(entry))
          .toResult((): ToolError => ({ kind: "tree-unreadable", line: entry }))
          .map((match) => ({ type: String(match[1]), size: String(match[2]), path: String(match[3]) })),
      ),
  ).map((entries) => entries.filter((entry) => entry.type === "blob" && entry.size !== "-").map((entry) => ({ path: entry.path, bytes: Number(entry.size) })));

export class MeasureLedgerAtCommit implements MeasureLedger {
  readonly #files: SuiteFiles;
  readonly #git: Git;
  readonly #clock: Clock;

  constructor(dependencies: { readonly files: SuiteFiles; readonly processes: ProcessRunner; readonly clock: Clock }) {
    this.#files = dependencies.files;
    this.#git = new Git(dependencies.processes);
    this.#clock = dependencies.clock;
    Object.freeze(this);
  }

  async execute(request: MeasureLedgerRequest): Promise<Result<LedgerEntry, ToolError>> {
    const { repo, ref } = request;
    const resolved = (await this.#git.commit(repo, ref)).mapErr(gitError).andThen((found) => found.toResult((): ToolError => ({ kind: "commit-not-found", ref })));
    if (resolved.isErr()) return Result.err(resolved.error);
    const commit = resolved.value;
    const tree = (await this.#git.output(repo, ["ls-tree", "-r", "-l", "-z", commit, "--", ...MEASURED_FOLDERS])).mapErr(gitError).andThen(parseTree);
    if (tree.isErr()) return Result.err(tree.error);
    const texts = new Map<string, string>();
    for (const path of textsNeeded(tree.value)) {
      const shown = await this.#git.output(repo, ["show", `${commit}:${path}`]);
      if (shown.isErr()) return Result.err(gitError(shown.error));
      texts.set(path, shown.value);
    }
    const measured = measure(tree.value, texts).mapErr((cause): ToolError => ({ kind: "ledger", cause }));
    if (measured.isErr()) return Result.err(measured.error);

    const history = await this.#history(request.history);
    if (history.isErr()) return Result.err(history.error);
    const entry: LedgerEntry = { commit, measure: measured.value, previous: previousRow(history.value, commit), growthLimitPercent: request.growthLimitPercent };
    const appended = await this.#files.appendText(request.history, `${history.value === "" ? ledgerHeader() : ""}${ledgerRow(entry, dateOf(this.#clock.now()))}`);
    const written = await appended.andThenAsync(() => this.#files.writeText(request.out, jsonFile(ledgerDocument(entry))));
    return written.map(() => entry).mapErr(filesError);
  }

  /** The history's text, empty when there is none. A history with other columns is set aside as ledger.csv.old and a new one begun. */
  async #history(path: string): Promise<Result<string, ToolError>> {
    const read = (await this.#files.readText(path)).orElse((error) => (error.kind === "not-found" ? Result.ok("") : Result.err(filesError(error))));
    if (read.isErr() || read.value === "" || hasCurrentColumns(read.value)) return read;
    return (await this.#files.rename(path, `${path}.old`)).map(() => "").mapErr(filesError);
  }
}
