// Begins a run: works out what is under test and what it is compared with, checks it out, gathers
// the facts the plan needs, and keeps the plan in the run folder for the calls that follow.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { type PlanPaths, type ScenarioFacts, parseTiers, planRun } from "../../domain/daily-suite/plan.ts";
import { weekdayOf } from "../../domain/daily-suite/run-stamp.ts";
import type { RunContext } from "../../domain/daily-suite/run-state.ts";
import { SCENARIOS_FOLDER, SCENARIO_FILE, WATCH_FILE, fingerprintText, parseScenario, parseWatchList } from "../../domain/daily-suite/scenario.ts";
import { type CandidateBasis, MAIN, type RunTarget, candidateNote, headRef, mergeRef } from "../../domain/daily-suite/target.ts";
import type { GitFault } from "../../domain/failure/git-command.ts";
import type { BeginRun, BeginRunRequest, BegunRun, DailyRunError } from "../ports/inbound/daily-run.ts";
import type { Clock } from "../ports/outbound/clock.ts";
import type { ProcessRunner } from "../ports/outbound/process.ts";
import type { SuiteFiles } from "../ports/outbound/suite-files.ts";
import type { TextDigest } from "../ports/outbound/text-digest.ts";
import { Git } from "./git.ts";
import { RunFiles, filesError } from "./run-files.ts";

export interface BeginDailyRunDependencies {
  readonly files: SuiteFiles;
  readonly processes: ProcessRunner;
  readonly digest: TextDigest;
  readonly clock: Clock;
}

interface Resolved {
  readonly target: { readonly commit: string; readonly control: Maybe<string> };
  readonly note: Maybe<string>;
}

const gitError = (cause: GitFault): DailyRunError => ({ kind: "git", cause });

/** The identity a merge made here is committed under. It never leaves the host, so it is not signed whatever the host's git settings say. */
const MERGE_IDENTITY = ["-c", "user.name=faff-e2e", "-c", "user.email=faff-e2e@localhost", "-c", "commit.gpgsign=false"];

/** The state marks that say a commit has already been through a tier or an installed run. */
const SHA_MARKS = ["offline", "ledger", "wave-sequential", "wave-parallel"];

export class BeginDailyRun implements BeginRun {
  readonly #files: SuiteFiles;
  readonly #runFiles: RunFiles;
  readonly #git: Git;
  readonly #digest: TextDigest;
  readonly #clock: Clock;

  constructor(dependencies: BeginDailyRunDependencies) {
    this.#files = dependencies.files;
    this.#runFiles = new RunFiles(dependencies.files);
    this.#git = new Git(dependencies.processes);
    this.#digest = dependencies.digest;
    this.#clock = dependencies.clock;
    Object.freeze(this);
  }

  async execute(request: BeginRunRequest): Promise<Result<BegunRun, DailyRunError>> {
    const wanted = parseTiers(request.tiers).mapErr((cause): DailyRunError => ({ kind: "tiers-invalid", cause }));
    if (wanted.isErr()) return Result.err(wanted.error);
    if (!request.fetched) return this.#fetchFailed(request);

    const resolved = await this.#resolve(request);
    if (resolved.isErr()) return Result.err(resolved.error);
    const { repo } = request;
    const checkedOut = await this.#checkOut(repo, resolved.value.target.commit);
    if (checkedOut.isErr()) return Result.err(checkedOut.error);
    const commit = checkedOut.value;
    const recorded = await this.#runFiles.recordStep(request.run, { tier: "setup", name: "fetch", status: "pass", exit: 0, seconds: 0 });
    if (recorded.isErr()) return Result.err(recorded.error);

    const { control } = resolved.value.target;
    const scenarios = await this.#scenarios(request, commit, control);
    if (scenarios.isErr()) return Result.err(scenarios.error);
    const context: RunContext = { candidate: request.candidate, commit: Maybe.some(commit), control, note: resolved.value.note, tiers: Maybe.some(request.tiers) };
    const steps = planRun({
      settings: request.settings,
      wanted: wanted.value,
      candidate: request.candidate,
      commit,
      control,
      weekday: weekdayOf(this.#clock.now()),
      paths: this.#paths(request),
      seen: await this.#seen(request.root, commit),
      scenarios: scenarios.value,
    });
    return (await this.#runFiles.saveState(request.run, { context, steps, next: 0, outcomes: new Map() })).map(() => ({ commit: Maybe.some(commit), plannedSteps: steps.length }));
  }

  #paths(request: BeginRunRequest): PlanPaths {
    return { root: request.root, run: request.run, repo: request.repo, suite: request.suite };
  }

  async #fetchFailed(request: BeginRunRequest): Promise<Result<BegunRun, DailyRunError>> {
    const recorded = await this.#runFiles.recordStep(request.run, { tier: "setup", name: "fetch", status: "fail", exit: 1, seconds: 0 });
    const context: RunContext = { candidate: request.candidate, commit: Maybe.nothing(), control: Maybe.nothing(), note: Maybe.nothing(), tiers: Maybe.some(request.tiers) };
    const saved = await recorded.andThenAsync(() => this.#runFiles.saveState(request.run, { context, steps: [], next: 0, outcomes: new Map() }));
    return saved.map(() => ({ commit: Maybe.nothing(), plannedSteps: 0 }));
  }

  async #commit(repo: string, name: string, what: string): Promise<Result<string, DailyRunError>> {
    return (await this.#git.commit(repo, name)).mapErr(gitError).andThen((found) => found.toResult((): DailyRunError => ({ kind: "commit-not-found", name, what })));
  }

  async #resolve(request: BeginRunRequest): Promise<Result<Resolved, DailyRunError>> {
    const { repo } = request;
    const main = await this.#commit(repo, MAIN, "main as it was fetched");
    if (main.isErr()) return Result.err(main.error);
    // A run against main tests main's head and has no second commit: its pass rates are compared with the baseline file.
    if (request.candidate.isNothing()) return Result.ok({ target: { commit: main.value, control: Maybe.nothing() }, note: Maybe.nothing() });
    const pullRequest = request.candidate.value;
    const resolved = await this.#resolveCandidate(repo, pullRequest, main.value);
    return resolved.map(({ target, basis }) => ({ target: { commit: target.commit, control: Maybe.some(target.control) }, note: Maybe.some(candidateNote(pullRequest, basis, target)) }));
  }

  async #mergeBase(repo: string, left: string, right: string): Promise<Result<string, DailyRunError>> {
    return (await this.#git.output(repo, ["merge-base", left, right])).mapErr(gitError).map((printed) => printed.trim());
  }

  /** GitHub keeps a merge of a pull request into its base while the two do not conflict. That merge is what would reach the base, so it is tested, and its first parent is the control. */
  async #resolveCandidate(repo: string, pullRequest: string, main: string): Promise<Result<{ readonly target: RunTarget; readonly basis: CandidateBasis }, DailyRunError>> {
    const head = await this.#commit(repo, headRef(pullRequest), `the head of PR #${pullRequest}`);
    if (head.isErr()) return Result.err(head.error);
    const merge = await this.#currentMerge(repo, pullRequest, head.value);
    if (merge.isErr()) return Result.err(merge.error);
    if (merge.value.isNothing()) return (await this.#mergeBase(repo, MAIN, head.value)).map((control) => ({ target: { commit: head.value, control }, basis: { kind: "conflicts-with-base" } }));
    const { commit, base } = merge.value.value;
    if (base === main) return Result.ok({ target: { commit, control: base }, basis: { kind: "merged-into-base" } });
    const olderMain = await this.#git.succeeds(repo, ["merge-base", "--is-ancestor", base, MAIN]);
    if (olderMain.isErr()) return Result.err(gitError(olderMain.error));
    if (!olderMain.value) return Result.ok({ target: { commit, control: base }, basis: { kind: "merged-into-another-branch" } });
    return this.#mergeIntoMain(repo, head.value, main);
  }

  /** GitHub's merge of the pull request, when it is a merge of the head as it is now. It keeps the last merge it could make, so one of an older head says nothing about this one. */
  async #currentMerge(repo: string, pullRequest: string, head: string): Promise<Result<Maybe<{ readonly commit: string; readonly base: string }>, DailyRunError>> {
    const merge = await this.#git.commit(repo, mergeRef(pullRequest));
    if (merge.isErr()) return Result.err(gitError(merge.error));
    if (merge.value.isNothing()) return Result.ok(Maybe.nothing());
    const commit = merge.value.value;
    const parents = await this.#git.output(repo, ["rev-parse", `${commit}^1`, `${commit}^2`]);
    if (parents.isErr()) return Result.ok(Maybe.nothing());
    const [base, merged] = parents.value.trim().split("\n");
    return Result.ok(Maybe.fromNullable(base).filter(() => merged === head).map((found) => ({ commit, base: found })));
  }

  /** GitHub's merge is against an older main, so the head is merged into today's main in the checkout. */
  async #mergeIntoMain(repo: string, head: string, main: string): Promise<Result<{ readonly target: RunTarget; readonly basis: CandidateBasis }, DailyRunError>> {
    const onMain = await this.#git.output(repo, ["checkout", "--quiet", "--detach", "--force", MAIN]);
    if (onMain.isErr()) return Result.err(gitError(onMain.error));
    const merged = await this.#git.succeeds(repo, [...MERGE_IDENTITY, "merge", "--quiet", "--no-edit", head]);
    if (merged.isErr()) return Result.err(gitError(merged.error));
    if (merged.value) return (await this.#commit(repo, "HEAD", "the merge made here")).map((commit) => ({ target: { commit, control: main }, basis: { kind: "merged-into-main-here" } }));
    const aborted = await this.#git.output(repo, ["merge", "--abort"]);
    if (aborted.isErr()) return Result.err(gitError(aborted.error));
    return (await this.#mergeBase(repo, MAIN, head)).map((control) => ({ target: { commit: head, control }, basis: { kind: "conflicts-with-main" } }));
  }

  /** Leaves the checkout at the commit with nothing else in it, and gives back the commit it is at. */
  async #checkOut(repo: string, commit: string): Promise<Result<string, DailyRunError>> {
    const checkedOut = await this.#git.output(repo, ["checkout", "--quiet", "--detach", "--force", commit]);
    const cleaned = await checkedOut.andThenAsync(() => this.#git.output(repo, ["clean", "-fdxq"]));
    if (cleaned.isErr()) return Result.err(gitError(cleaned.error));
    return this.#commit(repo, "HEAD", "the commit checked out");
  }

  async #seen(root: string, commit: string): Promise<ReadonlySet<string>> {
    const marks = await Promise.all(SHA_MARKS.map(async (key) => ({ key, held: (await this.#runFiles.text(`${root}/state/${key}.sha`)).filter((text) => text.trim() === commit).isSome() })));
    return new Set(marks.filter((mark) => mark.held).map((mark) => mark.key));
  }

  async #scenarios(request: BeginRunRequest, commit: string, control: Maybe<string>): Promise<Result<readonly ScenarioFacts[], DailyRunError>> {
    const folder = `${request.suite}/${SCENARIOS_FOLDER}`;
    const listed = await this.#files.list(folder);
    // A suite with no scenarios folder has no scenarios.
    const names = listed.orElse((error) => (error.kind === "not-found" ? Result.ok([]) : Result.err(filesError(error)))).map((items) => items.filter((item) => item.isFolder).map((item) => item.name));
    if (names.isErr()) return Result.err(names.error);
    const facts: ScenarioFacts[] = [];
    for (const name of names.value) {
      const read = await this.#scenario(request, `${folder}/${name}`, name, commit, control);
      if (read.isErr()) return Result.err(read.error);
      facts.push(read.value);
    }
    return Result.ok(facts);
  }

  async #objects(repo: string, commit: string, paths: readonly string[]): Promise<Result<readonly (readonly [string, Maybe<string>])[], DailyRunError>> {
    const found = await Promise.all(paths.map(async (path) => (await this.#git.object(repo, commit, path)).map((object) => [path, object] as const)));
    return Result.all(found).mapErr(gitError);
  }

  async #scenario(request: BeginRunRequest, folder: string, name: string, commit: string, control: Maybe<string>): Promise<Result<ScenarioFacts, DailyRunError>> {
    const definition = (await this.#files.readText(`${folder}/${SCENARIO_FILE}`)).mapErr(filesError);
    if (definition.isErr()) return Result.err(definition.error);
    const scenario = parseScenario(`${name}/${SCENARIO_FILE}`, definition.value).mapErr((cause): DailyRunError => ({ kind: "scenario-invalid", scenario: name, cause }));
    if (scenario.isErr()) return Result.err(scenario.error);
    const watchText = await this.#runFiles.textOrEmpty(`${folder}/${WATCH_FILE}`);
    if (watchText.isErr()) return Result.err(watchText.error);
    const watched = parseWatchList(watchText.value);
    const { repo, suite } = request;
    const watchedObjects = await this.#objects(repo, commit, watched);
    if (watchedObjects.isErr()) return Result.err(watchedObjects.error);
    const codeObjects = await this.#objects(suite, "HEAD", scenario.value.code);
    if (codeObjects.isErr()) return Result.err(codeObjects.error);
    // True when a pull request leaves every file the scenario reads as it is at the base.
    const untouched = control.isSome() && watched.length > 0 ? (await this.#git.succeeds(repo, ["diff", "--quiet", control.value, commit, "--", ...watched])).mapErr(gitError) : Result.ok(false);
    if (untouched.isErr()) return Result.err(untouched.error);
    const fingerprint = this.#digest.sha256Hex(fingerprintText({ watched: watchedObjects.value, code: codeObjects.value, definition: `${definition.value}\n${watchText.value}`, settings: request.settings }));
    return Result.ok({
      name,
      runner: scenario.value.runner,
      untouched: untouched.value,
      fingerprint,
      lastFingerprint: (await this.#runFiles.text(`${request.root}/state/scenario-${name}.fingerprint`)).map((text) => text.trim()),
    });
  }
}
