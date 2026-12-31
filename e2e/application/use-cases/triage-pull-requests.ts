// Sorts the open pull requests by risk. The data comes from `gh`, or from a file saved by an
// earlier call so the sorting can be repeated without asking again.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { present } from "../../domain/daily-suite/loose.ts";
import { type PullRequest, parseChangedFiles, parsePullRequest, triage, triageDocument, triageMarkdown, watchedProse } from "../../domain/daily-suite/pr-triage.ts";
import { WATCH_FILE, parseWatchList } from "../../domain/daily-suite/scenario.ts";
import { COMPACT, jsonFile, jsonText } from "../../domain/json/json-text.ts";
import { anObject } from "../../domain/json/shapes.ts";
import type { ToolError, TriagePullRequests, TriageRequest, Triaged } from "../ports/inbound/daily-tools.ts";
import type { ProcessRunner } from "../ports/outbound/process.ts";
import type { FilesError, SuiteFiles } from "../ports/outbound/suite-files.ts";

const filesError = (cause: FilesError): ToolError => ({ kind: "files", cause });

const GH_TIMEOUT_MS = 120_000;
const LIST_FIELDS = "number,title,headRefName,baseRefName,mergeable,isDraft,updatedAt";
const FILES_AS_TSV = ".[]|[.filename,.additions,.deletions]|@tsv";
const CHECK_STATE = '[.statusCheckRollup[]|(.conclusion // .state)]|if any(.=="FAILURE") then "failing" elif length==0 then "none" else "passing" end';

const pullRequestDocument = (pullRequest: PullRequest) => ({
  number: pullRequest.number,
  title: pullRequest.title,
  headRefName: pullRequest.head,
  baseRefName: pullRequest.base,
  mergeable: pullRequest.conflicting ? "CONFLICTING" : "MERGEABLE",
  checks: pullRequest.checks,
  files: pullRequest.files.map((file) => ({ path: file.path, additions: file.additions, deletions: file.deletions })),
});

const parseList = (path: string, text: string): Result<readonly PullRequest[], ToolError> =>
  Result.attempt<unknown>(() => JSON.parse(text))
    .toMaybe()
    .andThen((parsed) => (Array.isArray(parsed) ? Maybe.some<readonly unknown[]>(parsed) : Maybe.nothing()))
    .map((rows) => rows.flatMap((row) => present(anObject.narrow(row).andThen(parsePullRequest))))
    .toResult((): ToolError => ({ kind: "not-json", path, wanted: "a JSON list of pull requests" }));

export class TriageOpenPullRequests implements TriagePullRequests {
  readonly #files: SuiteFiles;
  readonly #processes: ProcessRunner;

  constructor(dependencies: { readonly files: SuiteFiles; readonly processes: ProcessRunner }) {
    this.#files = dependencies.files;
    this.#processes = dependencies.processes;
    Object.freeze(this);
  }

  async execute(request: TriageRequest): Promise<Result<Triaged, ToolError>> {
    const pullRequests = await request.input.match({
      some: async (path) => (await this.#files.readText(path)).mapErr(filesError).andThen((text) => parseList(path, text)),
      nothing: () => this.#fetch(request.repo),
    });
    if (pullRequests.isErr()) return Result.err(pullRequests.error);
    const saved = await request.save.match({
      some: async (path) => (await this.#files.writeText(path, `${jsonText(pullRequests.value.map(pullRequestDocument), COMPACT)}\n`)).mapErr(filesError),
      nothing: async (): Promise<Result<string, ToolError>> => Result.ok(""),
    });
    if (saved.isErr()) return Result.err(saved.error);
    const regions = (await this.#files.readText(request.regions)).mapErr(filesError);
    if (regions.isErr()) return Result.err(regions.error);
    const scenarios = await this.#watchedProse(request.scenarios);
    if (scenarios.isErr()) return Result.err(scenarios.error);
    const rows = triage(pullRequests.value, regions.value, scenarios.value);
    const markdown = triageMarkdown(rows);
    for (const [path, text] of [...present(request.markdownOut.map((out) => [out, markdown] as const)), ...present(request.jsonOut.map((out) => [out, jsonFile(triageDocument(rows))] as const))]) {
      const written = await this.#files.writeText(path, text);
      if (written.isErr()) return Result.err(filesError(written.error));
    }
    return Result.ok({ rows, markdown });
  }

  /** The prose each paired scenario watches, so a pull request can be matched to the scenario that tests it. */
  async #watchedProse(folder: string): Promise<Result<ReadonlyMap<string, readonly string[]>, ToolError>> {
    const listed = (await this.#files.list(folder)).orElse((error) => (error.kind === "not-found" ? Result.ok([]) : Result.err(filesError(error))));
    if (listed.isErr()) return Result.err(listed.error);
    const watched = new Map<string, readonly string[]>();
    for (const item of listed.value.filter((each) => each.isFolder)) {
      const text = await this.#files.readText(`${folder}/${item.name}/${WATCH_FILE}`);
      if (text.isOk()) watched.set(item.name, watchedProse(parseWatchList(text.value)));
    }
    return Result.ok(watched);
  }

  async #gh(repo: string, args: readonly string[]): Promise<Result<string, ToolError>> {
    const ran = await this.#processes.run({ program: "gh", args, cwd: Maybe.some(repo), env: Maybe.nothing(), stdin: Maybe.nothing(), timeoutMs: GH_TIMEOUT_MS });
    return ran.mapErr((cause): ToolError => ({ kind: "gh-not-run", cause })).andThen((exit) => (exit.code === 0 ? Result.ok(exit.stdout) : Result.err<ToolError>({ kind: "gh-refused", args, code: exit.code, stderr: exit.stderr })));
  }

  async #fetch(repo: string): Promise<Result<readonly PullRequest[], ToolError>> {
    const listed = await this.#gh(repo, ["pr", "list", "--state", "open", "--limit", "500", "--json", LIST_FIELDS]);
    if (listed.isErr()) return Result.err(listed.error);
    const rows = Result.attempt<unknown>(() => JSON.parse(listed.value)).toMaybe().andThen((parsed) => (Array.isArray(parsed) ? Maybe.some<readonly unknown[]>(parsed) : Maybe.nothing())).unwrapOr([]);
    const pullRequests: PullRequest[] = [];
    for (const row of rows.flatMap((each) => present(anObject.narrow(each)))) {
      const listedPullRequest = parsePullRequest(row);
      if (listedPullRequest.isNothing()) continue;
      const number = String(listedPullRequest.value.number);
      const files = await this.#gh(repo, ["api", `repos/{owner}/{repo}/pulls/${number}/files?per_page=100`, "--paginate", "--jq", FILES_AS_TSV]);
      if (files.isErr()) return Result.err(files.error);
      const checks = await this.#gh(repo, ["pr", "view", number, "--json", "statusCheckRollup", "--jq", CHECK_STATE]);
      if (checks.isErr()) return Result.err(checks.error);
      const state = checks.value.trim();
      pullRequests.push({ ...listedPullRequest.value, files: parseChangedFiles(files.value), checks: state === "failing" ? "failing" : state === "none" ? "none" : "passing" });
    }
    return Result.ok(pullRequests);
  }
}
