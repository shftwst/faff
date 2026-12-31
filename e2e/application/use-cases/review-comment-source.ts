// What a review-comment run reads from git before any trial: the two commits, the prose each arm
// reads, and the faff tree whose CLI the trials run.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { present } from "../../domain/daily-suite/loose.ts";
import type { GitFault } from "../../domain/failure/git-command.ts";
import type { Arm } from "../../domain/paired-trial/trial-plan.ts";
import { EXPORTED_FOLDER, GRAFT_PATH, REQUIRED_SOURCE_FILES, REVIEW_PATH, type Stale, describeStale, excerptOf } from "../../domain/review-comment/excerpt.ts";
import type { ScenarioSource, ScenarioTrialError } from "../ports/inbound/scenario-trial.ts";
import type { ProcessRunner } from "../ports/outbound/process.ts";
import type { SuiteFiles } from "../ports/outbound/suite-files.ts";
import { Git } from "./git.ts";

export interface ArmSource {
  readonly arm: Arm;
  readonly ref: string;
  readonly commit: string;
  /** The prose the arm reads, or why it cannot be had at the commit. */
  readonly excerpt: Result<string, Stale>;
}

const gitError = (cause: GitFault): ScenarioTrialError => ({ kind: "git", cause });

const EXPORT = 'git -C "$1" archive --format=tar "$2" -- "$3" | tar -x -f - -C "$4"';
const EXPORT_TIMEOUT_MS = 300_000;

export class ReviewCommentSource {
  readonly #git: Git;
  readonly #processes: ProcessRunner;
  readonly #files: SuiteFiles;

  constructor(files: SuiteFiles, processes: ProcessRunner) {
    this.#git = new Git(processes);
    this.#processes = processes;
    this.#files = files;
    Object.freeze(this);
  }

  /** The arms a source names, control first: the candidate always, the control when a baseline is given. */
  async arms(source: ScenarioSource): Promise<Result<readonly ArmSource[], ScenarioTrialError>> {
    const refs: readonly (readonly [Arm, string])[] = [...present(source.baselineRef.map((ref): readonly [Arm, string] => ["control", ref])), ["candidate", source.candidateRef]];
    const arms: ArmSource[] = [];
    for (const [arm, ref] of refs) {
      const commit = (await this.#git.commit(source.repo, ref)).mapErr(gitError).andThen((found) => found.toResult((): ScenarioTrialError => ({ kind: "ref-unresolved", ref, repo: source.repo })));
      if (commit.isErr()) return Result.err(commit.error);
      const excerpt = await this.#excerpt(source.repo, commit.value);
      if (excerpt.isErr()) return Result.err(excerpt.error);
      arms.push({ arm, ref, commit: commit.value, excerpt: excerpt.value });
    }
    return Result.ok(arms);
  }

  async #show(repo: string, commit: string, path: string): Promise<Result<Result<string, Stale>, ScenarioTrialError>> {
    const present = await this.#git.object(repo, commit, path);
    if (present.isErr()) return Result.err(gitError(present.error));
    if (present.value.isNothing()) return Result.ok(Result.err({ kind: "file-missing", path, ref: commit }));
    return (await this.#git.output(repo, ["show", `${commit}:${path}`])).mapErr(gitError).map((text) => Result.ok(text));
  }

  async #excerpt(repo: string, commit: string): Promise<Result<Result<string, Stale>, ScenarioTrialError>> {
    const graft = await this.#show(repo, commit, GRAFT_PATH);
    if (graft.isErr()) return Result.err(graft.error);
    const review = await this.#show(repo, commit, REVIEW_PATH);
    if (review.isErr()) return Result.err(review.error);
    return Result.ok(graft.value.andThen((graftText) => review.value.andThen((reviewText) => excerptOf(graftText, reviewText, commit))));
  }

  /** The faff tree the trials run the CLI from: the one named, or the candidate commit unpacked into `scratch` without touching the checkout. */
  async cliTree(source: ScenarioSource, commit: string, scratch: string): Promise<Result<Result<string, Stale>, ScenarioTrialError>> {
    if (source.cliSource.isSome()) {
      const tree = source.cliSource.value;
      const missing: string[] = [];
      for (const path of REQUIRED_SOURCE_FILES) if ((await this.#files.readText(`${tree}/${path}`)).isErr()) missing.push(path);
      return Result.ok(Maybe.first(missing).match({ some: (path) => Result.err<Stale>({ kind: "file-missing", path, ref: `--cli-source ${tree}` }), nothing: () => Result.ok(tree) }));
    }
    for (const path of REQUIRED_SOURCE_FILES) {
      const present = await this.#git.object(source.repo, commit, path);
      if (present.isErr()) return Result.err(gitError(present.error));
      if (present.value.isNothing()) return Result.ok(Result.err({ kind: "file-missing", path, ref: commit }));
    }
    const exported = await this.#processes.run({ program: "bash", args: ["-o", "pipefail", "-c", EXPORT, "bash", source.repo, commit, EXPORTED_FOLDER, scratch], cwd: Maybe.nothing(), env: Maybe.nothing(), stdin: Maybe.nothing(), timeoutMs: EXPORT_TIMEOUT_MS });
    const failed = (detail: string): ScenarioTrialError => ({ kind: "export-failed", ref: commit, detail });
    return exported.mapErr((error) => failed(error.kind)).andThen((exit) => (exit.code === 0 ? Result.ok(Result.ok(scratch)) : Result.err(failed(exit.stderr.trim().slice(0, 300)))));
  }
}

export const staleLine = (arm: string, stale: Stale): string => `stale-scenario ${arm}: ${describeStale(stale)}`;
