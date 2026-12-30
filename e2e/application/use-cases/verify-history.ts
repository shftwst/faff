// Checks the history cases against a repository: reads the two data files, then for each case asks
// git for the commit, each file's blob and its text, and holds the evidence to the pure rules.

import { Result } from "../../kernel/result.ts";
import {
  type CaseSource, type HistoryCase, type HistoryError, checkExcerpt, duplicateField, isFullCommitId, pairCasesWithSources, parseHistoryCases, parseHistorySources,
} from "../../domain/decision-models/history.ts";
import { parseJson } from "../../domain/evidence/json.ts";
import type { VerifiedHistory, VerifyHistory, VerifyHistoryError, VerifyHistoryRequest } from "../ports/inbound/verify-history.ts";
import { type GitHistory, type GitHistoryError, describeGitHistoryError } from "../ports/outbound/git-history.ts";
import { type StudyFiles, describeStudyFileError } from "../ports/outbound/study-files.ts";

export const HISTORY_CASES_FILE = "history-cases.json";
export const HISTORY_SOURCES_FILE = "history-sources.json";

export interface VerifyHistoryDependencies {
  readonly files: StudyFiles;
  readonly git: GitHistory;
}

const gitFailed = (error: GitHistoryError): VerifyHistoryError =>
  error.kind === "git-failed" ? { kind: "git-could-not-resolve", said: error.stderr } : { kind: "git-history-unreadable", detail: describeGitHistoryError(error) };

export class VerifyHistoryAgainstRepository implements VerifyHistory {
  readonly #files: StudyFiles;
  readonly #git: GitHistory;

  constructor(dependencies: VerifyHistoryDependencies) {
    this.#files = dependencies.files;
    this.#git = dependencies.git;
    Object.freeze(this);
  }

  async execute(request: VerifyHistoryRequest): Promise<Result<VerifiedHistory, VerifyHistoryError>> {
    const casesPath = `${request.dataFolder}/${HISTORY_CASES_FILE}`;
    const sourcesPath = `${request.dataFolder}/${HISTORY_SOURCES_FILE}`;
    const cases = (await this.#json(casesPath)).andThen((json) => parseHistoryCases(casesPath, json));
    const sources = (await this.#json(sourcesPath)).andThen((json) => parseHistorySources(sourcesPath, json));
    const pairs = cases.andThen((parsedCases) => sources.andThen((parsedSources) => pairCasesWithSources(parsedCases, parsedSources)));
    if (pairs.isErr()) return Result.err(pairs.error);
    let excerpts = 0;
    for (const [historyCase, source] of pairs.value) {
      const checked = await this.#checkCase(request.repository, historyCase, source);
      if (checked.isErr()) return Result.err(checked.error);
      excerpts += checked.value;
    }
    return Result.ok({ cases: pairs.value.length, excerpts, commits: new Set(pairs.value.map(([, source]) => source.commit)).size });
  }

  /** The number of excerpts of one case, all found to match. */
  async #checkCase(repository: string, historyCase: HistoryCase, source: CaseSource): Promise<Result<number, VerifyHistoryError>> {
    const caseId = historyCase.id;
    if (!isFullCommitId(source.commit)) return Result.err({ kind: "commit-id-not-full", caseId });
    const type = (await this.#git.objectType(repository, source.commit)).mapErr(gitFailed);
    if (type.isErr()) return Result.err(type.error);
    if (type.value !== "commit") return Result.err({ kind: "not-a-commit", caseId, commit: source.commit });
    if (source.excerpts.length === 0 || source.excerpts.length !== historyCase.evidence.length) return Result.err({ kind: "evidence-count-differs", caseId });
    for (const [index, excerpt] of source.excerpts.entries()) {
      const position = index + 1;
      const blob = (await this.#git.blobAt(repository, source.commit, excerpt.path)).mapErr(gitFailed);
      if (blob.isErr()) return Result.err(blob.error);
      if (blob.value !== excerpt.blob) return Result.err({ kind: "wrong-blob", caseId, evidence: position, path: excerpt.path });
      const text = (await this.#git.blobText(repository, blob.value)).mapErr(gitFailed);
      const checked = text.andThen((blobText) => checkExcerpt(caseId, position, excerpt, historyCase.evidence[index] ?? { id: "", text: "" }, blobText));
      if (checked.isErr()) return Result.err(checked.error);
    }
    return Result.ok(source.excerpts.length);
  }

  async #json(path: string): Promise<Result<unknown, VerifyHistoryError>> {
    const text = await this.#files.readText(path);
    return text
      .mapErr((error): VerifyHistoryError => ({ kind: "study-file-failed", detail: describeStudyFileError(error) }))
      .andThen((read) =>
        parseJson(path, read)
          .mapErr((error): VerifyHistoryError => ({ kind: "study-file-not-json", error }))
          .andThen((json) => duplicateField(read).match({ some: (field) => Result.err<HistoryError>({ kind: "duplicate-field", source: path, field }), nothing: () => Result.ok(json) })),
      );
  }
}
