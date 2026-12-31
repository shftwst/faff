// The part of an installed run that happens inside the harness's isolated home: install the plugin,
// check what was installed, reserve the run when it is guarded, run the session and keep its records.
// Whatever goes wrong here is written into the invocation record, and the run is scored all the same.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { type InvocationRecord, invocationDocument, withError } from "../../domain/installed-run/invocation-record.ts";
import { HOME_SETTINGS_ONLY, type LaunchPlan, SESSION_TIME_LIMIT_MS, type StopGuard } from "../../domain/installed-run/launch-plan.ts";
import { type GuardError, type StopCheck, describeGuardError, refuseHandedOverRun, reservationVariables, reservedRunId, stopChecks } from "../../domain/installed-run/run-guard.ts";
import { redactText } from "../../domain/installed-run/secret-scrub.ts";
import { installedFaff, sessionEnvironment, withInstalledFaff, withVariables, withoutVariables } from "../../domain/installed-run/session-environment.ts";
import { closingResult, sessionDocument } from "../../domain/installed-run/session-record.ts";
import { stopHookCounts } from "../../domain/installed-run/stop-hook-proof.ts";
import type { Scenario } from "../../domain/scenario/scenario.ts";
import { rowDocument, timelineRow } from "../../domain/session/timeline.ts";
import { timestampOf } from "../../domain/time/timestamp.ts";
import type { BuiltFixture } from "../ports/inbound/build-fixture.ts";
import { type AgentHarness, type EntryObserver, type HarnessHome, type SessionEnd, type SessionEnding, describeHarnessError } from "../ports/outbound/agent-harness.ts";
import type { Clock } from "../ports/outbound/clock.ts";
import type { IdSource } from "../ports/outbound/id-source.ts";
import { type PluginSnapshot, type PluginSnapshots, describePluginSnapshotError } from "../ports/outbound/plugin-snapshot.ts";
import type { ProcessRunner } from "../ports/outbound/process.ts";
import { type RecordError, type RunRecorder, describeRecordError } from "../ports/outbound/run-recorder.ts";
import type { RunStore } from "../ports/outbound/run-store.ts";
import { TRACKER_SERVER } from "./build-wave-fixture.ts";
import type { RunLayout } from "./run-layout.ts";
import type { ProgramFault } from "../../domain/failure/process.ts";
import { unreachable } from "../../kernel/defect.ts";
import type { PluginSnapshotError } from "../../domain/failure/plugin-snapshot.ts";
import type { HarnessError } from "../../domain/failure/agent-harness.ts";

export interface InstalledSessionDependencies {
  readonly scenario: Scenario;
  readonly harness: AgentHarness;
  readonly snapshots: PluginSnapshots;
  readonly recorder: RunRecorder;
  readonly store: RunStore;
  readonly processes: ProcessRunner;
  readonly clock: Clock;
  readonly ids: IdSource;
}

export interface SessionContext {
  readonly layout: RunLayout;
  /** The record as it stands before the session: nothing installed, nothing run. */
  readonly record: InvocationRecord;
  readonly snapshot: PluginSnapshot;
  readonly fixture: BuiltFixture;
  readonly hostEnvironment: ReadonlyMap<string, string>;
  readonly model: string;
  readonly keepTranscripts: boolean;
  readonly guarded: boolean;
  readonly secrets: readonly string[];
}

/** A Stop check that cannot run in ten seconds twice over would stall every stop of the session. */
const STOP_CHECK_TIME_LIMIT_MS = 20_000;

interface Reservation {
  readonly runId: string;
  readonly guard: StopGuard;
  readonly environment: ReadonlyMap<string, string>;
}

const describeEnding = (ending: SessionEnding): Maybe<string> => {
  if (ending.kind === "timed-out") return Maybe.some(`the session did not finish within ${ending.afterMs} ms and was stopped`);
  if (ending.kind === "killed") return Maybe.some(`the session was killed by ${ending.signal}`);
  return Maybe.nothing();
};

/** Why the plugin under test is not in the harness's home as the snapshot has it. */
type InstallFault =
  | { readonly kind: "not-installed"; readonly cause: HarnessError }
  | { readonly kind: "content-not-digested"; readonly cause: PluginSnapshotError }
  | { readonly kind: "content-differs" };

const describeInstallFault = (fault: InstallFault): string => {
  switch (fault.kind) {
    case "not-installed":
      return describeHarnessError(fault.cause);
    case "content-not-digested":
      return describePluginSnapshotError(fault.cause);
    case "content-differs":
      return "installed content mismatch: the installed plugin is not the snapshot's plugin";
    default:
      return unreachable(fault, "describeInstallFault");
  }
};

export class InstalledSession {
  readonly #scenario: Scenario;
  readonly #harness: AgentHarness;
  readonly #snapshots: PluginSnapshots;
  readonly #recorder: RunRecorder;
  readonly #store: RunStore;
  readonly #processes: ProcessRunner;
  readonly #clock: Clock;
  readonly #ids: IdSource;

  constructor(dependencies: InstalledSessionDependencies) {
    this.#scenario = dependencies.scenario;
    this.#harness = dependencies.harness;
    this.#snapshots = dependencies.snapshots;
    this.#recorder = dependencies.recorder;
    this.#store = dependencies.store;
    this.#processes = dependencies.processes;
    this.#clock = dependencies.clock;
    this.#ids = dependencies.ids;
    Object.freeze(this);
  }

  /**
   * Gives the invocation record as the session left it. An error is in the record, with secrets
   * removed. The record is what a person reads afterwards and removing a secret works on text, so
   * this is where each failure of the session is put into words.
   */
  async run(context: SessionContext): Promise<InvocationRecord> {
    const stopped = (record: InvocationRecord, reason: string): InvocationRecord => withError(record, redactText(reason, context.secrets));
    const home = await this.#harness.openHome();
    if (home.isErr()) return stopped(context.record, describeHarnessError(home.error));
    const ended = await this.#inHome(context, home.value, stopped);
    const closed = await this.#harness.closeHome(home.value);
    return closed.match({ ok: () => ended, err: (error) => stopped(ended, describeHarnessError(error)) });
  }

  async #inHome(context: SessionContext, home: HarnessHome, stopped: (record: InvocationRecord, reason: string) => InvocationRecord): Promise<InvocationRecord> {
    const { layout } = context;
    const repository = this.#recorder.locate(layout.repository());
    const environment = sessionEnvironment({
      fixture: context.fixture.environment,
      binFolder: context.fixture.binFolder,
      host: context.hostEnvironment,
      credentialVariables: this.#harness.credentialVariables,
      home: home.environment,
    });

    const installPath = await this.#install(context.snapshot, repository, environment);
    if (installPath.isErr()) return stopped(context.record, describeInstallFault(installPath.error));
    const installed: InvocationRecord = { ...context.record, installed: true, prompts: [this.#scenario.command] };
    const withFaff = withInstalledFaff(environment, installPath.value);

    const reservation = context.guarded ? (await this.#reserve(layout, withFaff, installPath.value, repository)).map((reserved) => Maybe.some(reserved)) : Result.ok(Maybe.nothing<Reservation>());
    if (reservation.isErr()) return stopped(installed, describeGuardError(reservation.error));
    const reserved: InvocationRecord = { ...installed, reservedRunId: reservation.value.map((made) => made.runId) };
    const noted = await this.#recorder.save(layout.invocation(), invocationDocument(reserved));
    if (noted.isErr()) return stopped(reserved, describeRecordError(noted.error));

    const plan: LaunchPlan = {
      prompt: this.#scenario.command,
      model: context.model,
      workingFolder: repository,
      environment: reservation.value.map((made) => made.environment).unwrapOr(withFaff),
      trackerServer: TRACKER_SERVER,
      trackerServerConfig: this.#recorder.locate(layout.trackerServerConfig()),
      settingSources: HOME_SETTINGS_ONLY,
      keepTranscripts: context.keepTranscripts,
      guard: reservation.value.map((made) => made.guard),
      timeLimitMs: SESSION_TIME_LIMIT_MS,
    };
    const timeline = await this.#recorder.begin(layout.responses());
    if (timeline.isErr()) return stopped(reserved, describeRecordError(timeline.error));
    const session = await this.#harness.launch(plan, this.#timelineWriter(layout));
    if (session.isErr()) return stopped(reserved, describeHarnessError(session.error));
    return this.#afterSession(context, reserved, plan, session.value, stopped);
  }

  /** Gives the folder the plugin was installed into, once its content is shown to be the snapshot's. */
  async #install(snapshot: PluginSnapshot, repository: string, environment: ReadonlyMap<string, string>): Promise<Result<string, InstallFault>> {
    const installed = (await this.#harness.installPlugin({ source: snapshot.folder, workingFolder: repository, environment })).mapErr((cause): InstallFault => ({ kind: "not-installed", cause }));
    return installed.andThenAsync(async ({ installPath }) => {
      const digests = Result.struct({
        installed: await this.#snapshots.contentDigest(installPath),
        source: await this.#snapshots.contentDigest(`${snapshot.folder}/plugin`),
      }).mapErr((cause): InstallFault => ({ kind: "content-not-digested", cause }));
      return digests.andThen((digest) => (digest.installed === digest.source ? Result.ok(installPath) : Result.err<InstallFault>({ kind: "content-differs" })));
    });
  }

  /** Reserves the run's folder name and shows the installed faff can run each Stop check, before any model is started. */
  async #reserve(layout: RunLayout, environment: ReadonlyMap<string, string>, installPath: string, repository: string): Promise<Result<Reservation, GuardError>> {
    const runId = refuseHandedOverRun(environment).andThen(() => reservedRunId(this.#clock.now(), this.#ids.fresh()));
    return runId.andThenAsync(async (id) => {
      const target = layout.run(id);
      const taken = await this.#store.list(target);
      if (taken.isOk() || taken.error.kind !== "not-found") return Result.err<GuardError>({ kind: "run-folder-taken", path: target.path });
      const reserved = withVariables(environment, reservationVariables(id));
      const checks = stopChecks(this.#recorder.locate(target), installedFaff(installPath));
      const probeEnvironment = withoutVariables(reserved, this.#harness.credentialVariables);
      const supported = await checks.reduce<Promise<Result<readonly StopCheck[], GuardError>>>(
        async (earlier, check) => (await earlier).andThenAsync(() => this.#probe(check, repository, probeEnvironment)).then((probed) => probed.map(() => checks)),
        Promise.resolve(Result.ok(checks)),
      );
      return supported.map(() => ({ runId: id, environment: reserved, guard: { sessionId: this.#ids.fresh(), stopChecks: checks.map((check) => check.command) } }));
    });
  }

  async #probe(check: StopCheck, repository: string, environment: ReadonlyMap<string, string>): Promise<Result<StopCheck, GuardError>> {
    const [program, ...args] = check.command;
    const ran = await this.#processes.run({ program, args, cwd: Maybe.some(repository), env: Maybe.some(Object.fromEntries(environment)), stdin: Maybe.nothing(), timeoutMs: STOP_CHECK_TIME_LIMIT_MS });
    const unsupported = (fault: ProgramFault): GuardError => ({ kind: "stop-check-unsupported", check: check.name, fault });
    return ran.mapErr((cause) => unsupported({ kind: "not-run", cause })).andThen((exit) => (exit.code === 0 ? Result.ok(check) : Result.err(unsupported({ kind: "exited", code: exit.code }))));
  }

  /** Adds a row to the timeline for each response as it is seen, so the time on a row is the time it was seen. */
  #timelineWriter(layout: RunLayout): EntryObserver<RecordError> {
    const rules = { team: this.#scenario.team, tools: this.#harness.tools(TRACKER_SERVER) };
    return async (observed) => {
      if (observed.entry.kind !== "response") return Result.ok(observed);
      const row = timelineRow(rules, observed.entry, timestampOf(observed.at));
      if (row.isNothing()) return Result.ok(observed);
      return (await this.#recorder.append(layout.responses(), rowDocument(row.value))).map(() => observed);
    };
  }

  async #afterSession(
    context: SessionContext,
    before: InvocationRecord,
    plan: LaunchPlan,
    session: SessionEnd<RecordError>,
    stopped: (record: InvocationRecord, reason: string) => InvocationRecord,
  ): Promise<InvocationRecord> {
    const entries = session.entries.map((observed) => observed.entry);
    const ended: InvocationRecord = {
      ...before,
      returnCode: session.ending.kind === "exited" ? Maybe.some(session.ending.code) : Maybe.nothing(),
      terminal: closingResult(session.entries).map((result) => result.succeeded).unwrapOr(false),
      stopHooks: plan.guard.map((guard) => stopHookCounts(entries, guard.sessionId)),
    };
    const kept = await this.#recorder.save(context.layout.session(), sessionDocument(session.entries, context.secrets));
    const faults = Maybe.values([
      describeEnding(session.ending),
      session.observerError.map((error) => `the response timeline stopped: ${describeRecordError(error)}`),
      kept.match({ ok: () => Maybe.nothing<string>(), err: (error) => Maybe.some(describeRecordError(error)) }),
    ]);
    return faults.reduce(stopped, ended);
  }
}
