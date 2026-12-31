// Runs the workflow suite: pins the revisions, snapshots them into a fresh run folder, runs each
// planned case, and keeps the report current after every case.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import type { Catalogue, Scenario } from "../../domain/workflow-suite/catalogue.ts";
import { parseCatalogue } from "../../domain/workflow-suite/parse-catalogue.ts";
import { HARNESS_FOLDER, SHARED_TESTS_FOLDER, type SuitePlan, planSuite } from "../../domain/workflow-suite/plan.ts";
import { selectScenarios } from "../../domain/workflow-suite/profile.ts";
import { reportDocument } from "../../domain/workflow-suite/report-document.ts";
import { reportMarkdown } from "../../domain/workflow-suite/report-markdown.ts";
import { DEFAULT_REVISION, checkOptions, requestedRevisions, revisionNames, runStamp } from "../../domain/workflow-suite/suite-options.ts";
import type { HarnessPin, Pin, SnapshotsFault, SuiteReport, SuiteStop } from "../../domain/workflow-suite/suite-report.ts";
import type { RunSuite, WorkflowSuiteError, WorkflowSuiteRequest, WorkflowSuiteRun } from "../ports/inbound/run-suite.ts";
import type { Clock } from "../ports/outbound/clock.ts";
import type { InstalledRunStarter } from "../ports/outbound/installed-run-starter.ts";
import type { Interruption } from "../ports/outbound/interruption.ts";
import type { ProcessRunner } from "../ports/outbound/process.ts";
import type { Progress } from "../ports/outbound/progress.ts";
import type { RevisionSnapshots, SnapshotError } from "../ports/outbound/revision-snapshots.ts";
import type { RunStore } from "../ports/outbound/run-store.ts";
import type { SuiteWorkspace, WorkspaceError } from "../ports/outbound/suite-workspace.ts";
import type { TextDigest } from "../ports/outbound/text-digest.ts";
import { type CaseHost, WorkflowCaseRunner } from "./workflow-case-runner.ts";

export interface RunWorkflowSuiteDependencies {
  readonly store: RunStore;
  readonly processes: ProcessRunner;
  readonly snapshots: RevisionSnapshots;
  readonly workspace: SuiteWorkspace;
  readonly installedRuns: InstalledRunStarter;
  readonly digest: TextDigest;
  readonly clock: Clock;
  readonly interruption: Interruption;
  readonly progress: Progress;
}

/** Where the catalogue that produced a run is kept inside the harness snapshot. */
const CATALOGUE_COPY = `${HARNESS_FOLDER}/test/workflow-suite/scenarios.json`;
/** Runs with no folder of their own go here, under the main checkout, where git ignores them. */
const LOCAL_RUNS = ".local-verification/workflow-suite/runs";

interface Selected {
  readonly catalogue: Catalogue;
  readonly catalogueText: string;
  readonly scenarios: readonly Scenario[];
}

const checkoutUnreadable = (cause: SnapshotError): WorkflowSuiteError => ({ kind: "checkout-unreadable", cause });
const notSnapshotted = (cause: SnapshotError): SnapshotsFault => ({ kind: "revision-not-snapshotted", cause });
const notWritten = (cause: WorkspaceError): SnapshotsFault => ({ kind: "files-not-written", cause });

export class RunWorkflowSuite implements RunSuite {
  readonly #store: RunStore;
  readonly #snapshots: RevisionSnapshots;
  readonly #workspace: SuiteWorkspace;
  readonly #digest: TextDigest;
  readonly #clock: Clock;
  readonly #interruption: Interruption;
  readonly #progress: Progress;
  readonly #cases: WorkflowCaseRunner;

  constructor(dependencies: RunWorkflowSuiteDependencies) {
    this.#store = dependencies.store;
    this.#snapshots = dependencies.snapshots;
    this.#workspace = dependencies.workspace;
    this.#digest = dependencies.digest;
    this.#clock = dependencies.clock;
    this.#interruption = dependencies.interruption;
    this.#progress = dependencies.progress;
    this.#cases = new WorkflowCaseRunner(dependencies);
    Object.freeze(this);
  }

  async select(request: WorkflowSuiteRequest): Promise<Result<readonly Scenario[], WorkflowSuiteError>> {
    return (await this.#selected(request)).map((selected) => selected.scenarios);
  }

  async execute(request: WorkflowSuiteRequest): Promise<Result<WorkflowSuiteRun, WorkflowSuiteError>> {
    const selected = await this.#selected(request);
    if (selected.isErr()) return Result.err(selected.error);
    const { catalogue, catalogueText, scenarios } = selected.value;
    const pins = await this.#pins(request);
    if (pins.isErr()) return Result.err(pins.error);
    const harness = await this.#harnessPin(request.source, catalogueText);
    if (harness.isErr()) return Result.err(harness.error);
    const runFolder = await this.#freshRunFolder(request);
    if (runFolder.isErr()) return Result.err(runFolder.error);
    this.#progress.say(`Run folder: ${runFolder.value}`);

    const { options } = request;
    const plan = planSuite(scenarios, { arms: pins.value.map((pin) => pin.arm), models: options.models, repeat: options.repeat, timeoutMs: options.timeoutSeconds * 1000 });
    const begun: SuiteReport = {
      finished: false,
      pins: pins.value,
      harness: harness.value,
      scope: plan.scope,
      selectedScenarios: scenarios.map((scenario) => scenario.id),
      coverageGaps: catalogue.coverageGaps,
      results: [],
      stopped: Maybe.nothing(),
    };
    const first = await this.#keep(runFolder.value, begun);
    if (first.isErr()) return Result.err(first.error);

    const setUp = await this.#snapshotAll(request.source, runFolder.value, begun, catalogueText);
    const ended = await setUp.match({
      ok: () => this.#runCases(runFolder.value, plan, begun, { environment: request.environment, runUntrustedCodeUnsandboxed: request.runUntrustedCodeUnsandboxed }),
      err: async (cause): Promise<Result<SuiteReport, WorkflowSuiteError>> => Result.ok({ ...begun, stopped: Maybe.some<SuiteStop>({ kind: "snapshots-not-made", cause }) }),
    });
    return ended
      .map((report): SuiteReport => ({ ...report, finished: true }))
      .andThenAsync(async (report) => (await this.#keep(runFolder.value, report)).map(() => ({ runFolder: runFolder.value, report })));
  }

  async #selected(request: WorkflowSuiteRequest): Promise<Result<Selected, WorkflowSuiteError>> {
    const { folder, name } = request.catalogue;
    const read = await this.#store.readText({ runFolder: folder, path: name });
    return read
      .mapErr((cause): WorkflowSuiteError => ({ kind: "catalogue-unreadable", file: `${folder}/${name}`, cause }))
      .andThen((catalogueText) =>
        parseCatalogue(name, catalogueText)
          .mapErr((cause): WorkflowSuiteError => ({ kind: "catalogue-invalid", cause }))
          .andThen((catalogue) =>
            checkOptions(request.options)
              .mapErr((cause): WorkflowSuiteError => ({ kind: "options-invalid", cause }))
              .andThen((options) => selectScenarios(catalogue, options.profile, options.scenarioNames).mapErr((cause): WorkflowSuiteError => ({ kind: "selection-invalid", cause })))
              .map((scenarios) => ({ catalogue, catalogueText, scenarios })),
          ),
      );
  }

  async #pins(request: WorkflowSuiteRequest): Promise<Result<readonly Pin[], WorkflowSuiteError>> {
    const pins: Pin[] = [];
    for (const { arm, revision } of requestedRevisions(request.options)) {
      const commit = await this.#commitNamed(request.source, arm, revision);
      if (commit.isErr()) return Result.err(commit.error);
      pins.push({ arm, requested: revision, commit: commit.value });
    }
    return Result.ok(pins);
  }

  /** Tries each name a revision may go by. A git that fails or runs out of time is an error value, not a missing revision. */
  async #commitNamed(source: string, arm: string, revision: string): Promise<Result<string, WorkflowSuiteError>> {
    for (const name of revisionNames(revision)) {
      const resolved = await this.#snapshots.resolveCommit(source, name);
      if (resolved.isErr()) return Result.err(checkoutUnreadable(resolved.error));
      if (resolved.value.isSome()) return Result.ok(resolved.value.value);
    }
    return Result.err({ kind: "revision-unavailable", arm, revision });
  }

  async #harnessPin(source: string, catalogueText: string): Promise<Result<HarnessPin, WorkflowSuiteError>> {
    const commit = await this.#commitNamed(source, HARNESS_FOLDER, DEFAULT_REVISION);
    if (commit.isErr()) return Result.err(commit.error);
    const uncommitted = await this.#snapshots.uncommittedPaths(source);
    return uncommitted.mapErr(checkoutUnreadable).map((uncommittedPaths) => ({ commit: commit.value, uncommittedPaths, catalogueSha256: this.#digest.sha256Hex(catalogueText) }));
  }

  async #freshRunFolder(request: WorkflowSuiteRequest): Promise<Result<string, WorkflowSuiteError>> {
    const wanted = await request.output.match({
      some: async (output): Promise<Result<string, WorkflowSuiteError>> => Result.ok(output),
      nothing: async () => (await this.#snapshots.mainCheckout(request.source)).mapErr(checkoutUnreadable).map((main) => `${main}/${LOCAL_RUNS}/${runStamp(this.#clock.now())}`),
    });
    return wanted.andThenAsync(async (runFolder) =>
      (await this.#workspace.create(runFolder)).mapErr((cause): WorkflowSuiteError => ({ kind: "run-folder-unusable", runFolder, cause })),
    );
  }

  /** The harness first, with the catalogue that produced this run beside it, then each arm with the harness's test files copied over its own. */
  async #snapshotAll(source: string, runFolder: string, report: SuiteReport, catalogueText: string): Promise<Result<string, SnapshotsFault>> {
    const inRun = (path: string) => ({ runFolder, path });
    const harness = await this.#snapshots.snapshot(source, report.harness.commit, inRun(HARNESS_FOLDER));
    if (harness.isErr()) return Result.err(notSnapshotted(harness.error));
    const catalogue = await this.#workspace.writeText(inRun(CATALOGUE_COPY), catalogueText);
    if (catalogue.isErr()) return Result.err(notWritten(catalogue.error));
    for (const pin of report.pins) {
      const arm = await this.#snapshots.snapshot(source, pin.commit, inRun(pin.arm));
      if (arm.isErr()) return Result.err(notSnapshotted(arm.error));
      const tests = await this.#workspace.copyFolder(inRun(`${HARNESS_FOLDER}/${SHARED_TESTS_FOLDER}`), inRun(`${pin.arm}/${SHARED_TESTS_FOLDER}`));
      if (tests.isErr()) return Result.err(notWritten(tests.error));
    }
    return Result.ok(runFolder);
  }

  async #runCases(runFolder: string, plan: SuitePlan, begun: SuiteReport, host: CaseHost): Promise<Result<SuiteReport, WorkflowSuiteError>> {
    let report = begun;
    for (const planned of plan.cases) {
      if (this.#interruption.requested()) return Result.ok({ ...report, stopped: Maybe.some<SuiteStop>({ kind: "interrupted" }) });
      const result = await this.#cases.run(runFolder, planned, host);
      report = { ...report, results: [...report.results, result] };
      const kept = await this.#keep(runFolder, report);
      if (kept.isErr()) return Result.err(kept.error);
      this.#progress.say(`${result.arm} ${result.scenario} ${result.model.unwrapOr("no model")} #${result.trial}: ${result.status} (${result.detail})`);
    }
    return Result.ok(report);
  }

  async #keep(runFolder: string, report: SuiteReport): Promise<Result<SuiteReport, WorkflowSuiteError>> {
    const json = await this.#workspace.writeJson({ runFolder, path: "report.json" }, reportDocument(report));
    const markdown = await json.andThenAsync(() => this.#workspace.writeText({ runFolder, path: "REPORT.md" }, reportMarkdown(report)));
    return markdown.map(() => report).mapErr((cause): WorkflowSuiteError => ({ kind: "report-not-written", runFolder, cause }));
  }
}
