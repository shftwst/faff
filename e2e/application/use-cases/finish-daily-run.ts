// Finishes a run: writes its summary, compares it with the baseline, tells the launcher whom to
// notify, and then brings the record store, the labels and the findings up to date, writes the
// weekly roll-ups on the weekly day, the gauges, and the off-host copy. What follows the summary
// cannot change the run's result, so a failure there is reported beside it.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { type Measured, compare, comparisonMarkdown, confirmCommand, droppedScenarios, ledgerCounters, measure, parseBaseline, worseKinds } from "../../domain/daily-suite/baseline.ts";
import { DEFAULT_THRESHOLDS } from "../../domain/daily-suite/findings.ts";
import { describeLabelCounts } from "../../domain/daily-suite/labels.ts";
import { type CopyOutcome, describeCopyOutcome } from "../../domain/daily-suite/off-host.ts";
import { objectIn, textAt } from "../../domain/daily-suite/loose.ts";
import { PR_CHECKS_HEADER, prCheckRow } from "../../domain/daily-suite/pr-check.ts";
import { weekdayOf } from "../../domain/daily-suite/run-stamp.ts";
import { type RunContext, STEP_LOG_FILE } from "../../domain/daily-suite/run-state.ts";
import { parseStepLog } from "../../domain/daily-suite/step.ts";
import { type RedCause, type RunSummary, historyHeader, historyRow, stepCauses, stepDetail, summarise, summaryDocument, summaryMarkdown, tellsTheOperator } from "../../domain/daily-suite/summary.ts";
import { jsonFile } from "../../domain/json/json-text.ts";
import { type DailyRunError, type FinishRun, type FinishRunRequest, type FinishedRun, type Notification, type RolledUp, describeDailyRunError } from "../ports/inbound/daily-run.ts";
import type { Clock } from "../ports/outbound/clock.ts";
import type { LabelGateway } from "../ports/outbound/label-gateway.ts";
import type { MetricsSink } from "../ports/outbound/metrics-sink.ts";
import type { ProcessRunner } from "../ports/outbound/process.ts";
import type { SuiteFiles } from "../ports/outbound/suite-files.ts";
import { CopyOffHost } from "./copy-off-host.ts";
import { type Labelled, LabelTrials } from "./label-trials.ts";
import { RecordStore } from "./record-store.ts";
import { RunFiles, filesError, nameOf } from "./run-files.ts";
import { LATEST_FINDINGS, WriteFindings } from "./write-findings.ts";
import { WriteMetrics } from "./write-metrics.ts";
import { WriteRollups } from "./write-rollups.ts";

export interface FinishDailyRunDependencies {
  readonly files: SuiteFiles;
  readonly gateway: LabelGateway;
  readonly clock: Clock;
  /** Where the gauges are left for the host's collector. */
  readonly metrics: MetricsSink;
  /** Runs git for the off-host copy's commit. */
  readonly processes: ProcessRunner;
}

/** Where the baseline files are on the host, under the suite's root. */
export const BASELINES = "host/baselines";
export const NOTIFICATIONS_FILE = "notifications.tsv";
const FINDINGS_WINDOW_DAYS = 14;
const LABEL_LIMIT = 2000;
const UNKNOWN_COMMIT = "unknown";

interface Compared {
  readonly markdown: string;
  /** Why the comparison makes the run red. Empty when it does not. */
  readonly causes: readonly RedCause[];
}

export class FinishDailyRun implements FinishRun {
  readonly #files: SuiteFiles;
  readonly #runFiles: RunFiles;
  readonly #records: RecordStore;
  readonly #labels: LabelTrials;
  readonly #findings: WriteFindings;
  readonly #rollups: WriteRollups;
  readonly #metrics: WriteMetrics;
  readonly #offHost: CopyOffHost;
  readonly #clock: Clock;

  constructor(dependencies: FinishDailyRunDependencies) {
    this.#files = dependencies.files;
    this.#runFiles = new RunFiles(dependencies.files);
    this.#records = new RecordStore(dependencies.files);
    this.#labels = new LabelTrials(dependencies.files, dependencies.gateway, dependencies.clock);
    this.#findings = new WriteFindings(dependencies.files, dependencies.clock);
    this.#rollups = new WriteRollups(dependencies.files);
    this.#metrics = new WriteMetrics(dependencies.files, dependencies.metrics, dependencies.clock);
    this.#offHost = new CopyOffHost(dependencies.files, dependencies.processes);
    this.#clock = dependencies.clock;
    Object.freeze(this);
  }

  async execute(request: FinishRunRequest): Promise<Result<FinishedRun, DailyRunError>> {
    const { root, run } = request;
    // A run whose state cannot be read is still summarised from its step log, so a broken run shows as one.
    const context = (await this.#runFiles.state(run)).map((state) => state.context).unwrapOr(() => this.#runFiles.contextFromName(run));
    const summary = await this.#summarise(run, context);
    if (summary.isErr()) return Result.err(summary.error);
    const compared = await this.#compare(request, context);
    if (compared.isErr()) return Result.err(compared.error);
    const causes: readonly RedCause[] = [...stepCauses(summary.value), ...compared.value.map((each) => each.causes).unwrapOr([])];
    // Written again with the causes, now that the comparison has been made from the first writing.
    const kept = await this.#files.writeText(`${run}/summary.json`, jsonFile(summaryDocument(summary.value, causes, context.tiers)));
    if (kept.isErr()) return Result.err(filesError(kept.error));
    const text = summaryMarkdown(summary.value, context.note) + compared.value.map((each) => each.markdown).unwrapOr("");
    const written = (await this.#files.writeText(`${run}/summary.md`, text)).mapErr(filesError);
    if (written.isErr()) return Result.err(written.error);
    const worse = compared.value.map((each) => each.causes.length > 0).unwrapOr(false);
    const logged = await context.candidate.match({
      some: (pullRequest) => this.#keepPullRequestCheck(root, pullRequest, summary.value, context, worse),
      nothing: () => this.#keepHistory(root, run, summary.value),
    });
    if (logged.isErr()) return Result.err(logged.error);

    const red = causes.length > 0;
    const after = await this.#afterwards(request, context);
    // A red that comes only from a scenario's pass rate is recorded and not announced: one is expected now and then, and a trend is another job's to watch.
    const notifications: readonly Notification[] = [...(causes.some(tellsTheOperator) ? [{ kind: "red", file: `${run}/summary.md` } as const] : []), ...after.notifications];
    // The launcher runs the operator's notify command for each line of this file.
    const told = await this.#files.writeText(`${run}/${NOTIFICATIONS_FILE}`, notifications.map((each) => `${each.kind}\t${each.file}\n`).join(""));
    return told.mapErr(filesError).map(() => ({ red, causes, summary: text, notifications, afterwards: after.problems }));
  }

  async #summarise(run: string, context: RunContext): Promise<Result<RunSummary, DailyRunError>> {
    const log = await this.#runFiles.textOrEmpty(`${run}/${STEP_LOG_FILE}`);
    if (log.isErr()) return Result.err(log.error);
    const { steps, unreadable } = parseStepLog(log.value);
    const detailed = await Promise.all(steps.map(async (step) => ({ ...step, detail: stepDetail(step.name, await this.#runFiles.evidence(run, step.name)) })));
    const summary = summarise(nameOf(run), context.commit.unwrapOr(UNKNOWN_COMMIT), detailed, unreadable);
    return (await this.#files.writeText(`${run}/summary.json`, jsonFile(summaryDocument(summary, stepCauses(summary), context.tiers)))).map(() => summary).mapErr(filesError);
  }

  /** The comparison with the baseline file the settings name. Nothing when they name none. */
  async #compare(request: FinishRunRequest, context: RunContext): Promise<Result<Maybe<Compared>, DailyRunError>> {
    const { root, run, settings } = request;
    if (settings.baselineFile.isNothing()) return Result.ok(Maybe.nothing());
    const path = `${root}/${BASELINES}/${settings.baselineFile.value}`;
    const base = await this.#baseline(request);
    // A baseline that is named and cannot be read means the comparison did not happen, which is not a pass.
    if (base.isNothing()) return Result.ok(Maybe.some({ markdown: `\n## Against the baseline\n\nThe baseline file \`${path}\` is missing or is not a JSON object, so this run was compared with nothing and is counted as failed.\n`, causes: ["baseline-unreadable"] }));
    const summary = await this.#runFiles.object(`${run}/summary.json`);
    const now = measure(nameOf(run), summary.unwrapOr({}), await this.#runFiles.stepFiles(root, run, summary.unwrapOr({})), await this.#runFiles.object(`${run}/ledger.json`));
    // A pull request is sized against its own base, measured in this run, not against the baseline commit.
    const ownBase = context.candidate.isSome() ? await this.#runFiles.object(`${run}/ledger-base.json`) : Maybe.nothing();
    const against: Measured = ownBase.match({ some: (ledger) => ({ ...base.value, ledger: ledgerCounters(ledger) }), nothing: () => base.value });
    const rows = compare(against, now);
    // A drop names the paired trial that confirms it, for a person to run.
    const confirm = droppedScenarios(against, now).map((scenario) => confirmCommand(scenario, context.commit.unwrapOr("<the commit tested>"), against.commit.unwrapOr("<the baseline commit>")));
    return Result.ok(Maybe.some({ markdown: comparisonMarkdown(against, rows, ownBase.map((ledger) => textAt(ledger, "sha")), confirm), causes: worseKinds(rows).map((kind): RedCause => (kind === "scenario" ? "scenario-pass-rate" : "worse-than-baseline")).filter((cause, at, all) => all.indexOf(cause) === at) }));
  }

  /** The baseline file the settings name, read. Nothing when they name none, or it is missing or is not a JSON object. */
  async #baseline(request: FinishRunRequest): Promise<Maybe<Measured>> {
    return request.settings.baselineFile.match({
      nothing: async () => Maybe.nothing<Measured>(),
      some: async (file) => (await this.#runFiles.text(`${request.root}/${BASELINES}/${file}`)).andThen(objectIn).map(parseBaseline),
    });
  }

  async #keepHistory(root: string, run: string, summary: RunSummary): Promise<Result<string, DailyRunError>> {
    const history = `${root}/history.csv`;
    const before = await this.#runFiles.textOrEmpty(history);
    if (before.isErr()) return Result.err(before.error);
    const appended = await this.#files.appendText(history, `${before.value === "" ? historyHeader() : ""}${historyRow(summary)}`);
    const linked = await appended.andThenAsync(() => this.#files.pointLink(`${root}/latest`, run));
    return linked.mapErr(filesError);
  }

  async #keepPullRequestCheck(root: string, pullRequest: string, summary: RunSummary, context: RunContext, worse: boolean): Promise<Result<string, DailyRunError>> {
    const checks = `${root}/pr-checks.csv`;
    const before = await this.#runFiles.textOrEmpty(checks);
    if (before.isErr()) return Result.err(before.error);
    return (await this.#files.appendText(checks, `${before.value === "" ? PR_CHECKS_HEADER : ""}${prCheckRow(pullRequest, summary, context.note, worse)}`)).mapErr(filesError);
  }

  async #afterwards(request: FinishRunRequest, context: RunContext): Promise<{ readonly notifications: readonly Notification[]; readonly problems: readonly string[] }> {
    const { root, run, settings } = request;
    const problem = (doing: string) => (error: DailyRunError): readonly string[] => [`${doing}: ${describeDailyRunError(error)}`];
    const none = (): readonly string[] => [];

    const ingested = await this.#records.ingest(root);
    // A local decision model marks trials where the agent said it worked around a rule. It cannot fail the run.
    const model = settings.gatewaySet ? settings.labelModel : Maybe.nothing<string>();
    const labelled = await model.match({
      nothing: async () => Maybe.nothing<Result<Labelled, DailyRunError>>(),
      some: async (name) => Maybe.some(await this.#labels.execute({ root, model: name, threshold: settings.labelThreshold, limit: LABEL_LIMIT, budgetSeconds: settings.labelBudgetSeconds })),
    });
    const baseline = await this.#baseline(request);
    const report = await this.#findings.execute({ root, days: FINDINGS_WINDOW_DAYS, thresholds: DEFAULT_THRESHOLDS, baseline });
    // The roll-ups are written here and not as a step of the plan, because a step ends before this run's own rows are in the store.
    const rolledUp = context.candidate.isNothing() && weekdayOf(this.#clock.now()) === settings.weeklyDay ? Maybe.some(await this.#rollups.execute({ root })) : Maybe.nothing<Result<RolledUp, DailyRunError>>();
    const gauges = await this.#metrics.execute({ root, folder: settings.metricsFolder, tokenCap: settings.weeklyTokenCap, baseline: settings.baselineFile.andThen((file) => baseline.map((measured) => ({ file, measured }))) });
    // Last of what is written, so the copy holds this run's rows, findings and roll-ups.
    const copied = await this.#offHost.execute({ root, run, repository: settings.offHostRepository, path: settings.offHostPath });
    const pruned = await this.#prune(root, run, settings.keepRuns);

    const lines = [
      ...ingested.match({ ok: (count) => [`records: ${count} new run(s) read`], err: none }),
      ...labelled.match({ nothing: none, some: (done) => done.match({ ok: (each) => [...each.failures, describeLabelCounts(each.counts)], err: none }) }),
      ...report.match({ ok: (written) => [`findings: ${written.classified.findings.length} total, ${written.fresh.length} new, written to ${root}/${LATEST_FINDINGS}`], err: none }),
      ...rolledUp.match({ nothing: none, some: (done) => done.match({ ok: (written) => [`roll-ups: ${written.weeks.length} week(s) written to ${written.folder}`], err: none }) }),
      ...gauges.match({ ok: (file) => file.match({ some: (written) => [`gauges: written to ${written}`], nothing: none }), err: none }),
      ...copied.match({ ok: (outcome: CopyOutcome) => [describeCopyOutcome(outcome)], err: none }),
      ...pruned.match({ ok: (removed) => [`runs: ${removed} old run folder(s) removed`], err: none }),
    ];
    const problems = [
      ...ingested.match({ ok: none, err: problem("the record store was not brought up to date") }),
      ...labelled.match({ nothing: none, some: (done) => done.match({ ok: none, err: problem("the trials were not labelled") }) }),
      ...report.match({ ok: none, err: problem("the findings were not written") }),
      ...rolledUp.match({ nothing: none, some: (done) => done.match({ ok: none, err: problem("the weekly roll-ups were not written") }) }),
      ...gauges.match({ ok: none, err: problem("the gauges were not written") }),
      ...copied.match({ ok: none, err: problem("the off-host copy was not made") }),
      ...pruned.match({ ok: none, err: problem("old run folders were not removed") }),
    ];
    const logged = await this.#files.writeText(`${run}/records.log`, [...lines, ...problems, ""].join("\n"));
    const fresh = report.map((written) => written.fresh.length > 0).unwrapOr(() => false);
    return {
      notifications: fresh ? [{ kind: "findings", file: `${root}/${LATEST_FINDINGS}` }] : [],
      problems: [...problems, ...logged.match({ ok: none, err: (error) => problem("records.log was not written")(filesError(error)) })],
    };
  }

  /** Keeps the newest run folders and removes the rest. This run is kept whatever its name. */
  async #prune(root: string, run: string, keep: number): Promise<Result<number, DailyRunError>> {
    const listed = (await this.#files.list(`${root}/runs`)).mapErr(filesError);
    if (listed.isErr()) return Result.err(listed.error);
    const folders = listed.value.filter((item) => item.isFolder).map((item) => item.name);
    const old = folders.slice(0, Math.max(0, folders.length - keep)).filter((name) => name !== nameOf(run));
    for (const name of old) {
      const removed = await this.#files.remove(`${root}/runs/${name}`);
      if (removed.isErr()) return Result.err(filesError(removed.error));
    }
    return Result.ok(old.length);
  }
}
