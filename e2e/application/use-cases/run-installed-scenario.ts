// Runs faff's unattended run once, as installed, against the seeded scenario: snapshot the faff
// under test, build the fixture, run the session in an isolated home, score what it left, and sweep
// secrets from the run folder before it is kept.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { type InvocationRecord, type ScrubRecord, invocationDocument, startedInvocation } from "../../domain/installed-run/invocation-record.ts";
import { scoreDocument, workflowDocument } from "../../domain/installed-run/score-records.ts";
import { type HistorySearch, type KeptFilesFault, historyFault, secretsIn } from "../../domain/installed-run/secret-scrub.ts";
import { GATEWAY_KEY } from "../../domain/installed-run/session-environment.ts";
import type { Scenario } from "../../domain/scenario/scenario.ts";
import type { Document } from "../../domain/json/document.ts";
import type { BuildFixture, BuiltFixture } from "../ports/inbound/build-fixture.ts";
import type { InstalledRunOutcome, RunInstalledScenario, RunInstalledScenarioError, RunInstalledScenarioRequest } from "../ports/inbound/run-installed-scenario.ts";
import type { ScoreRun } from "../ports/inbound/score-run.ts";
import type { AgentHarness } from "../ports/outbound/agent-harness.ts";
import type { Clock } from "../ports/outbound/clock.ts";
import type { IdSource } from "../ports/outbound/id-source.ts";
import type { PluginSnapshot, PluginSnapshots } from "../ports/outbound/plugin-snapshot.ts";
import type { ProcessRunner } from "../ports/outbound/process.ts";
import type { RunRecorder } from "../ports/outbound/run-recorder.ts";
import type { RunFile, RunStore } from "../ports/outbound/run-store.ts";
import { type SecretSweep, describeSweepError } from "../ports/outbound/secret-sweep.ts";
import { InstalledSession } from "./installed-session.ts";
import { RunLayout } from "./run-layout.ts";
import type { ProgramFault } from "../../domain/failure/process.ts";
import type { UntrustedCodePlacement } from "../../domain/untrusted-code/placement.ts";

export interface RunInstalledScenarioDependencies {
  readonly scenario: Scenario;
  readonly harness: AgentHarness;
  readonly fixture: BuildFixture;
  readonly scorer: ScoreRun;
  readonly snapshots: PluginSnapshots;
  readonly recorder: RunRecorder;
  readonly store: RunStore;
  readonly sweep: SecretSweep;
  readonly processes: ProcessRunner;
  readonly clock: Clock;
  readonly ids: IdSource;
  /** Where the forge and the scorer run the code the agent writes, as decided before the run. */
  readonly untrustedCode: UntrustedCodePlacement;
}

/** The fake forge answers `gh --jq` with the jq on this machine, and faff asks for it throughout a run. */
const FORGE_FILTER = "jq";
const PREREQUISITE_TIME_LIMIT_MS = 10_000;

/** Where a checkout of faff keeps its command line. */
const faffIn = (checkout: string): string => `${checkout}/plugin/skills/faff/bin/faff`;

export class RunInstalledScenarioUseCase implements RunInstalledScenario {
  readonly #harness: AgentHarness;
  readonly #fixture: BuildFixture;
  readonly #scorer: ScoreRun;
  readonly #snapshots: PluginSnapshots;
  readonly #recorder: RunRecorder;
  readonly #sweep: SecretSweep;
  readonly #processes: ProcessRunner;
  readonly #session: InstalledSession;
  readonly #untrustedCode: UntrustedCodePlacement;

  constructor(dependencies: RunInstalledScenarioDependencies) {
    this.#harness = dependencies.harness;
    this.#fixture = dependencies.fixture;
    this.#scorer = dependencies.scorer;
    this.#snapshots = dependencies.snapshots;
    this.#recorder = dependencies.recorder;
    this.#sweep = dependencies.sweep;
    this.#processes = dependencies.processes;
    this.#session = new InstalledSession(dependencies);
    this.#untrustedCode = dependencies.untrustedCode;
    Object.freeze(this);
  }

  async execute(request: RunInstalledScenarioRequest): Promise<Result<InstalledRunOutcome, RunInstalledScenarioError>> {
    const signedIn = this.#signInReachesTheSession(request.hostEnvironment);
    if (signedIn.isErr()) return Result.err(signedIn.error);
    const ready = await this.#forgeFilterWorks();
    if (ready.isErr()) return Result.err(ready.error);
    const snapshot = await this.#snapshots.take(request.source, request.ref);
    if (snapshot.isErr()) return Result.err({ kind: "snapshot-not-taken", cause: snapshot.error });
    const outcome = await this.#withSnapshot(request, snapshot.value);
    const discarded = await this.#snapshots.discard(snapshot.value);
    const leftBehind = discarded.match({ ok: () => [], err: (error) => [error] });
    return outcome.map((run) => ({ ...run, leftBehind }));
  }

  /** A run without it builds a run folder and then ends at the harness's first answer, "not logged in", with nothing to score. */
  #signInReachesTheSession(hostEnvironment: ReadonlyMap<string, string>): Result<readonly string[], RunInstalledScenarioError> {
    const variables = this.#harness.credentialVariables;
    const held = secretsIn(hostEnvironment, variables);
    return variables.length === 0 || held.length > 0 ? Result.ok(variables) : Result.err({ kind: "sign-in-missing", variables });
  }

  /** A run without it would start a model and then fail at faff's first filtered `gh` call. */
  async #forgeFilterWorks(): Promise<Result<string, RunInstalledScenarioError>> {
    const ran = await this.#processes.run({ program: FORGE_FILTER, args: ["--version"], cwd: Maybe.nothing(), env: Maybe.nothing(), stdin: Maybe.nothing(), timeoutMs: PREREQUISITE_TIME_LIMIT_MS });
    const missing = (fault: ProgramFault): RunInstalledScenarioError => ({ kind: "prerequisite-missing", program: FORGE_FILTER, neededFor: "the fake forge's answers to gh --jq", fault });
    return ran.mapErr((cause) => missing({ kind: "not-run", cause })).andThen((exit) => (exit.code === 0 ? Result.ok(FORGE_FILTER) : Result.err(missing({ kind: "exited", code: exit.code }))));
  }

  async #withSnapshot(request: RunInstalledScenarioRequest, snapshot: PluginSnapshot): Promise<Result<InstalledRunOutcome, RunInstalledScenarioError>> {
    const { runFolder } = request;
    const layout = new RunLayout(runFolder);
    const opened = await this.#recorder.open(layout.root());
    if (opened.isErr()) return Result.err({ kind: "run-folder-not-made", runFolder, cause: opened.error });
    const fixture = await this.#fixture.execute({ mode: request.mode, runFolder, programs: { ...request.fakes, faff: faffIn(snapshot.folder) }, review: request.review });
    if (fixture.isErr()) return Result.err({ kind: "fixture-not-built", runFolder, cause: fixture.error });
    const started = startedInvocation({
      model: request.model,
      reviewModel: request.review.model,
      judgeModel: request.review.judgeModel,
      mode: request.mode,
      runMetrics: request.keepTranscripts,
      guardedRun: request.guarded,
      revision: snapshot.revision,
      untrustedCode: this.#untrustedCode,
    });
    const noted = await this.#save(layout, layout.invocation(), invocationDocument(started));
    if (noted.isErr()) return Result.err(noted.error);
    return this.#runAndKeep(request, layout, snapshot, fixture.value, started);
  }

  /** From here on the agent may have written a secret into the run folder, so the sweep runs whatever else fails. */
  async #runAndKeep(request: RunInstalledScenarioRequest, layout: RunLayout, snapshot: PluginSnapshot, fixture: BuiltFixture, started: InvocationRecord): Promise<Result<InstalledRunOutcome, RunInstalledScenarioError>> {
    const { runFolder } = request;
    const secrets = secretsIn(request.hostEnvironment, [...this.#harness.credentialVariables, GATEWAY_KEY]);
    const ended = await this.#session.run({
      layout,
      record: started,
      snapshot,
      fixture,
      hostEnvironment: request.hostEnvironment,
      model: request.model,
      keepTranscripts: request.keepTranscripts,
      guarded: request.guarded,
      secrets,
    });
    const recorded = await this.#save(layout, layout.invocation(), invocationDocument(ended));
    const scored = (await this.#scorer.execute({ mode: request.mode, runFolder })).mapErr((cause): RunInstalledScenarioError => ({ kind: "not-scored", runFolder, cause }));
    const scoreKept = await scored.andThenAsync(async (run) => {
      const score = await this.#save(layout, layout.score(), scoreDocument(run.score, run.faff));
      return score.andThenAsync(() => this.#save(layout, layout.workflow(), workflowDocument(run.score)));
    });
    const scrub = await this.#scrub(layout, secrets);
    const closed = await this.#save(layout, layout.invocation(), invocationDocument({ ...ended, scrub: Maybe.some(scrub) }));
    if (scrub.fault.isSome()) return Result.err({ kind: "kept-files-unsafe", runFolder, fault: scrub.fault.value });
    return Result.struct({ recorded, scoreKept, closed, scored }).map(({ scored: run }) => ({
      runFolder,
      revision: snapshot.revision,
      installed: ended.installed,
      terminal: ended.terminal,
      returnCode: ended.returnCode,
      sessionError: ended.error,
      verdict: run.score.verdict,
      untrustedCode: this.#untrustedCode,
      scrubbed: scrub.changed,
      leftBehind: [],
    }));
  }

  async #save(layout: RunLayout, file: RunFile, document: Document): Promise<Result<RunFile, RunInstalledScenarioError>> {
    return (await this.#recorder.save(file, document)).mapErr((cause): RunInstalledScenarioError => ({ kind: "record-not-saved", runFolder: layout.root().runFolder, cause }));
  }

  /** Sweeps the kept files, then searches the history of the working copy and of its origin. */
  async #scrub(layout: RunLayout, secrets: readonly string[]): Promise<ScrubRecord> {
    if (secrets.length === 0) return { changed: [], fault: Maybe.nothing() };
    const swept = await this.#sweep.redactFiles(layout.root(), secrets);
    const searches = await Promise.all([layout.repositoryGitFolder(), layout.origin()].map((gitFolder) => this.#searchHistory(gitFolder, secrets)));
    const notSwept = swept.match({ ok: () => Maybe.nothing<KeptFilesFault>(), err: (error) => Maybe.some<KeptFilesFault>({ kind: "files-not-swept", detail: describeSweepError(error) }) });
    return { changed: swept.unwrapOr(() => []), fault: notSwept.orElse(() => historyFault(searches)) };
  }

  async #searchHistory(gitFolder: RunFile, secrets: readonly string[]): Promise<HistorySearch> {
    const repository = gitFolder.path;
    return (await this.#sweep.searchHistory(gitFolder, secrets)).match<HistorySearch>({
      ok: (answer) => ({ kind: answer, repository }),
      err: (error) => ({ kind: "not-established", repository, detail: describeSweepError(error) }),
    });
  }
}
