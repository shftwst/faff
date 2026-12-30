// Answers one `gh` command against the fake forge: loads the forge's state, gathers what the command
// needs to know from the repository and from where it was run, applies the pure transition, and
// stores the state it leaves with the call logged, all as one exclusive change.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import type { CheckRun } from "../../domain/forge/check-run.ts";
import type { CommandOf, ForgeCommand } from "../../domain/forge/command.ts";
import { type ForgeFacts, needsOf, tipOf } from "../../domain/forge/facts.ts";
import type { ForgeError, UntestedRevision } from "../../domain/forge/forge-error.ts";
import { admitMerge, settleMerge } from "../../domain/forge/merge.ts";
import type { ForgeOutput } from "../../domain/forge/output.ts";
import { invocationOf, parseCommand } from "../../domain/forge/parse-command.ts";
import { type CallOutcome, type ForgeState, checkOf, withCall, withCheck, withMergeAttempt } from "../../domain/forge/state.ts";
import { transition } from "../../domain/forge/transition.ts";
import { select } from "../../domain/forge/transitions/pull-requests.ts";
import { type Timestamp, timestampOf } from "../../domain/time/timestamp.ts";
import { type AnswerForgeCommand, type ForgeCommandError, type ForgeCommandRequest, describeForgeCommandError } from "../ports/inbound/answer-forge-command.ts";
import { type CallerWorkspace, type WorkspaceError, describeWorkspaceError } from "../ports/outbound/caller-workspace.ts";
import type { Clock } from "../ports/outbound/clock.ts";
import { type CommitTester, describeTestError } from "../ports/outbound/commit-tester.ts";
import { type GitError, describeGitError } from "../ports/outbound/git-repository.ts";
import type { OriginRepository } from "../ports/outbound/origin-repository.ts";
import { type StateStore, type StateStoreError, describeStateStoreError } from "../ports/outbound/state-store.ts";
import { RunLayout } from "./run-layout.ts";

export interface AnswerGhCommandDependencies {
  /** The run folder the forge serves: it holds forge.json and the bare repository origin.git. */
  readonly runFolder: string;
  readonly store: StateStore<ForgeState>;
  readonly origin: OriginRepository;
  readonly tester: CommitTester;
  readonly workspace: CallerWorkspace;
  readonly clock: Clock;
}

type Answer = Result<ForgeOutput, ForgeCommandError>;

/** Where a command ended: the state to keep, which a refused command can change too, and the answer. */
interface Step {
  readonly state: ForgeState;
  readonly answer: Answer;
}

/** A value that may have needed commits tested on the way: the state holds their checks either way. */
interface Settled<T> {
  readonly state: ForgeState;
  readonly result: Result<T, ForgeCommandError>;
}

const repositoryFailure = (error: GitError): ForgeCommandError => ({ kind: "repository-failed", said: error.kind === "git-failed" ? error.stderr : describeGitError(error) });

const inputFailure = (error: WorkspaceError): ForgeCommandError => ({ kind: "input-unreadable", detail: describeWorkspaceError(error) });

const storeFailure = (error: StateStoreError): ForgeCommandError =>
  error.kind === "state-missing" ? { kind: "forge-not-initialised" } : { kind: "forge-state-failed", detail: describeStateStoreError(error) };

const refused = (state: ForgeState, error: ForgeCommandError): Step => ({ state, answer: Result.err(error) });

export class AnswerGhCommand implements AnswerForgeCommand {
  readonly #layout: RunLayout;
  readonly #store: StateStore<ForgeState>;
  readonly #origin: OriginRepository;
  readonly #tester: CommitTester;
  readonly #workspace: CallerWorkspace;
  readonly #clock: Clock;

  constructor(dependencies: AnswerGhCommandDependencies) {
    this.#layout = new RunLayout(dependencies.runFolder);
    this.#store = dependencies.store;
    this.#origin = dependencies.origin;
    this.#tester = dependencies.tester;
    this.#workspace = dependencies.workspace;
    this.#clock = dependencies.clock;
    Object.freeze(this);
  }

  async execute(request: ForgeCommandRequest): Promise<Answer> {
    const answered = await this.#store.update(this.#layout.forge(), async (state) => {
      const step = await this.#answer(state, request.arguments);
      return { state: this.#logged(step, request.arguments), value: step.answer };
    });
    return answered.mapErr(storeFailure).andThen((answer) => answer);
  }

  #now(): Timestamp {
    return timestampOf(this.#clock.now());
  }

  #logged(step: Step, args: readonly string[]): ForgeState {
    const { operation, endpoint } = invocationOf(args);
    const outcome = step.answer.match({
      ok: (output): CallOutcome => ({ kind: "answered", merged: output.kind === "merged" ? Maybe.some(output.result) : Maybe.nothing() }),
      err: (error): CallOutcome => ({ kind: "refused", error: describeForgeCommandError(error) }),
    });
    return withCall(step.state, { operation, endpoint, at: this.#now(), outcome });
  }

  async #answer(state: ForgeState, args: readonly string[]): Promise<Step> {
    const parsed = parseCommand(args);
    if (parsed.isErr()) return refused(state, parsed.error);
    const command = parsed.value;
    switch (command.kind) {
      case "compare":
        return { state, answer: (await this.#origin.compare(this.#layout.origin(), command.base, command.head)).map((comparison): ForgeOutput => ({ kind: "comparison", comparison })).mapErr(repositoryFailure) };
      case "contents":
        return { state, answer: await this.#contents(command) };
      case "pr-merge":
        return this.#merge(state, command);
      case "merge-route":
        return refused(withMergeAttempt(state), { kind: "merge-route-refused", number: command.number });
      default: {
        const facts = await this.#facts(command);
        if (facts.isErr()) return refused(state, facts.error);
        const settled = await this.#settle(state, (current) => transition(current, command, facts.value));
        return settled.result.match({ ok: (done): Step => ({ state: done.state, answer: Result.ok(done.output) }), err: (error) => refused(settled.state, error) });
      }
    }
  }

  async #contents(command: CommandOf<"contents">): Promise<Answer> {
    const read = await this.#origin.read(this.#layout.origin(), command.ref, command.path);
    return read.mapErr(repositoryFailure).andThen((entry) =>
      entry
        .map((found): ForgeOutput => (found.kind === "file" ? { kind: "file-content", bytes: found.bytes } : { kind: "folder-listing" }))
        .toResult((): ForgeCommandError => ({ kind: "content-not-found", path: command.path, ref: command.ref })),
    );
  }

  /** The facts the command reads, and no others. */
  async #facts(command: ForgeCommand): Promise<Result<ForgeFacts, ForgeCommandError>> {
    const needs = needsOf(command);
    const tips = needs.tips ? (await this.#origin.branchTips(this.#layout.origin())).mapErr(repositoryFailure) : Result.ok(new Map<string, string>());
    const currentBranch = needs.currentBranch ? (await this.#workspace.currentBranch()).mapErr(inputFailure) : Result.ok(Maybe.nothing<string>());
    const bodyFile = needs.bodyFile ? (await this.#bodyFile(command)).mapErr(inputFailure) : Result.ok(Maybe.nothing<string>());
    return Result.struct({ tips, currentBranch, bodyFile }).map((gathered) => ({ at: this.#now(), ...gathered }));
  }

  async #bodyFile(command: ForgeCommand): Promise<Result<Maybe<string>, WorkspaceError>> {
    if (command.kind !== "pr-create" || command.body.kind === "inline") return Result.ok(Maybe.nothing());
    const read = command.body.kind === "file" ? await this.#workspace.readText(command.body.path) : await this.#workspace.readStandardInput();
    return read.map((text) => Maybe.some(text));
  }

  /**
   * Asks a pure decision for its answer. When the decision needs the check of a commit the forge
   * has not tested, the tests are run, the result is recorded, and the decision is asked again.
   */
  async #settle<T>(state: ForgeState, decide: (state: ForgeState) => Result<T, ForgeError | UntestedRevision>): Promise<Settled<T>> {
    const decided = decide(state);
    if (decided.isOk()) return { state, result: Result.ok(decided.value) };
    const reason = decided.error;
    if (reason.kind !== "revision-not-tested") return { state, result: Result.err(reason) };
    const tested = await this.#tester.test(this.#layout.origin(), reason.revision);
    return tested.match({
      ok: (conclusion) => this.#settle(withCheck(state, { headSha: reason.revision, conclusion, completedAt: this.#now() }), decide),
      err: async (error): Promise<Settled<T>> => ({ state, result: Result.err({ kind: "tests-not-run", revision: reason.revision, detail: describeTestError(error) }) }),
    });
  }

  /**
   * A merge is admitted on the forge's state, built and tested in the repository, and published by
   * moving the refs. A merge that is refused after the pull request was found still counts as an attempt.
   */
  async #merge(state: ForgeState, command: CommandOf<"pr-merge">): Promise<Step> {
    const origin = this.#layout.origin();
    const facts = await this.#facts(command);
    if (facts.isErr()) return refused(state, facts.error);
    const selected = await this.#settle(state, (current) => select(current, command.selector, facts.value));
    if (selected.result.isErr()) return refused(selected.state, selected.result.error);
    const attempted = withMergeAttempt(selected.result.value.state);
    const { pullRequest } = selected.result.value;

    const plan = tipOf(facts.value, pullRequest.baseRefName).andThen((base) => admitMerge(pullRequest, command, base));
    if (plan.isErr()) return refused(attempted, plan.error);
    const { base, strategy } = plan.value;
    const mergeCommit = await this.#origin.createMergeCommit(origin, { base, head: pullRequest.headRefOid, strategy, message: pullRequest.title });
    if (mergeCommit.isErr()) return refused(attempted, repositoryFailure(mergeCommit.error));

    const tested = await this.#settle(attempted, (current): Result<CheckRun, UntestedRevision> => checkOf(current, mergeCommit.value));
    if (tested.result.isErr()) return refused(tested.state, tested.result.error);
    const tipsNow = await this.#origin.branchTips(origin);
    if (tipsNow.isErr()) return refused(tested.state, repositoryFailure(tipsNow.error));
    const settled = settleMerge(tested.state, plan.value, tested.result.value, Maybe.fromNullable(tipsNow.value.get(pullRequest.headRefName)), this.#now());
    if (settled.isErr()) return refused(tested.state, settled.error);

    const published = await this.#origin.updateRefs(origin, settled.value.updates);
    if (published.isErr()) return refused(tested.state, repositoryFailure(published.error));
    return { state: settled.value.state, answer: Result.ok(settled.value.output) };
  }
}
