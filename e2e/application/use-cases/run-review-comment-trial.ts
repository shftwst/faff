// Runs the review-comment scenario: the same task, with the same tools, repeated for each model.
// A single-arm run reads the prose at one commit and records the pass rates. A paired run reads it
// at two, and its summary says whether the candidate is worse than the control beyond chance.
// Every trial leaves a record in the same form.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { objectIn, present } from "../../domain/daily-suite/loose.ts";
import { jsonFile } from "../../domain/json/json-text.ts";
import { parseStream } from "../../domain/paired-trial/stream.ts";
import { type Mode, type PlannedTrial, planTrials } from "../../domain/paired-trial/trial-plan.ts";
import { type TrialIdentity, type TrialRecord, brokenRecord, progressLine, recordDocument, recordOf, recordPath } from "../../domain/paired-trial/trial-record.ts";
import { type ArmInfo, type Outcome, type Summary, judge, measureOnly, summaryDocument, summaryMarkdown } from "../../domain/paired-trial/verdict.ts";
import { type Credentials, LAB_SERVER, LOGIN_FILE, type TrialModel, credentialsFrom, hostedModel, localModel, loginFolders, redactor, secretsOf, sessionArguments, sessionEnvironment } from "../../domain/paired-trial/worker.ts";
import { type Stale, describeStale } from "../../domain/review-comment/excerpt.ts";
import { describeLabFault } from "../../domain/review-comment/lab-fault.ts";
import { scoreDocument } from "../../domain/review-comment/scorer.ts";
import { CASES, SCORER, TOOL_NAMES, expectedReply, parseCase, promptFor, summaryFor } from "../../domain/review-comment/words.ts";
import type { ScenarioOutcome, ScenarioTrialError, ScenarioTrialRequest, RunScenarioTrial } from "../ports/inbound/scenario-trial.ts";
import type { Clock } from "../ports/outbound/clock.ts";
import type { Interruption } from "../ports/outbound/interruption.ts";
import { type ProcessRunner, describeProcessError } from "../ports/outbound/process.ts";
import type { Progress } from "../ports/outbound/progress.ts";
import type { FilesError, SuiteFiles } from "../ports/outbound/suite-files.ts";
import type { TextDigest } from "../ports/outbound/text-digest.ts";
import { ReviewCommentLab } from "./review-comment-lab.ts";
import { type ArmSource, ReviewCommentSource, staleLine } from "./review-comment-source.ts";

export interface RunReviewCommentTrialDependencies {
  readonly files: SuiteFiles;
  /** Runs git and the faff CLI. */
  readonly processes: ProcessRunner;
  /** Runs a model session, and stops everything the session started when its time is up. */
  readonly sessions: ProcessRunner;
  readonly digest: TextDigest;
  readonly clock: Clock;
  readonly progress: Progress;
  readonly interruption: Interruption;
  /** The command that starts the lab's MCP server; the trial's folder is added to it. */
  readonly labServer: readonly string[];
  /** The agent harness's program. */
  readonly harness: string;
}

const TITLES: Readonly<Record<Mode, string>> = { single: "Review comment trial at one commit", paired: "Review comment paired trial" };
const SCRATCH = "faffcomment";
const filesError = (cause: FilesError): ScenarioTrialError => ({ kind: "files", cause });

const utcSecond = (epochMs: number): string => `${new Date(epochMs).toISOString().slice(0, 19)}Z`;

interface Prepared {
  readonly mode: Mode;
  readonly request: ScenarioTrialRequest;
  readonly models: readonly TrialModel[];
  readonly excerpts: ReadonlyMap<string, string>;
  readonly tree: string;
  readonly credentials: Credentials;
  readonly redact: (text: string) => string;
}

export class RunReviewCommentTrial implements RunScenarioTrial {
  readonly #files: SuiteFiles;
  readonly #sessions: ProcessRunner;
  readonly #source: ReviewCommentSource;
  readonly #processes: ProcessRunner;
  readonly #digest: TextDigest;
  readonly #clock: Clock;
  readonly #progress: Progress;
  readonly #interruption: Interruption;
  readonly #labServer: readonly string[];
  readonly #harness: string;

  constructor(dependencies: RunReviewCommentTrialDependencies) {
    this.#files = dependencies.files;
    this.#sessions = dependencies.sessions;
    this.#source = new ReviewCommentSource(dependencies.files, dependencies.processes);
    this.#processes = dependencies.processes;
    this.#digest = dependencies.digest;
    this.#clock = dependencies.clock;
    this.#progress = dependencies.progress;
    this.#interruption = dependencies.interruption;
    this.#labServer = dependencies.labServer;
    this.#harness = dependencies.harness;
    Object.freeze(this);
  }

  async execute(request: ScenarioTrialRequest): Promise<Result<ScenarioOutcome, ScenarioTrialError>> {
    const started = utcSecond(this.#clock.now());
    const mode: Mode = request.baselineRef.isSome() ? "paired" : "single";
    const arms = await this.#source.arms(request);
    if (arms.isErr()) return Result.err(arms.error);

    const credentials = credentialsFrom(request.environment, await this.#loginFiles(request.environment), this.#clock.now());
    const selected = this.#models(request, credentials);
    if (selected.models.length === 0) return Result.ok({ kind: "skipped", reason: selected.notes.length > 0 ? selected.notes.join("; ") : "no models requested" });
    for (const note of selected.notes) this.#progress.say(note);

    const armInfo = (arm: ArmSource): readonly [ArmSource["arm"], ArmInfo] => [arm.arm, { ref: arm.ref, commit: arm.commit, excerptDigest: arm.excerpt.toMaybe().map((text) => this.#digest.sha256Hex(text)) }];
    const summaryOf = (verdict: Summary["verdict"], exitCode: number, outcome: Outcome, finished: Maybe<string>): Summary => ({
      mode, started, finished, gate: request.gate, models: selected.models.map((model) => model.name), cases: request.cases, repeats: request.repeats, arms: arms.value.map(armInfo), verdict, exitCode, outcome,
    });
    const scratch = await this.#files.makeScratchFolder(`${SCRATCH}-src`);
    if (scratch.isErr()) return Result.err(filesError(scratch.error));
    const candidate = arms.value.filter((arm) => arm.arm === "candidate").map((arm) => arm.commit).join("");
    const tree = await this.#source.cliTree(request, candidate, scratch.value);
    const ran = await tree.andThenAsync(async (cliTree): Promise<Result<ScenarioOutcome, ScenarioTrialError>> => {
      const staleArms = arms.value.flatMap((arm) => arm.excerpt.match({ ok: () => [], err: (why) => [{ arm, why }] }));
      // The CLI is looked at only when both arms have their prose.
      const staleTree = staleArms.length === 0 ? cliTree.match({ ok: () => [], err: (why) => arms.value.filter((arm) => arm.arm === "candidate").map((arm) => ({ arm, why })) }) : [];
      const stale = [...staleArms, ...staleTree];
      if (stale.length > 0 || cliTree.isErr()) return this.#stale(request.out, stale, (reasons) => summaryOf("stale-scenario", 4, { rows: [], reasons, notes: [] }, Maybe.nothing()));
      const excerpts = new Map(arms.value.flatMap((arm) => present(arm.excerpt.toMaybe().map((text): readonly [string, string] => [arm.arm, text]))));
      for (const [arm, text] of excerpts) {
        const kept = await this.#files.writeText(`${request.out}/excerpts/${arm}.md`, text);
        if (kept.isErr()) return Result.err(filesError(kept.error));
      }
      if (request.skipIdentical && excerpts.size > 1 && new Set(excerpts.values()).size === 1) return Result.ok({ kind: "skipped", reason: "both arms read the same prose, so there is nothing to compare" });
      const records = await this.#runAll({ mode, request, models: selected.models, excerpts, tree: cliTree.value, credentials, redact: redactor(secretsOf(credentials)) });
      if (records.isErr()) return Result.err(records.error);
      const names = selected.models.map((model) => model.name);
      const judged = mode === "paired" ? judge(records.value, names, request.cases, request.gate) : measureOnly(records.value, names, request.cases);
      const outcome: Outcome = { ...judged, notes: [...selected.notes, ...judged.notes] };
      const failed = outcome.reasons.length > 0;
      const verdict: Summary["verdict"] = mode === "paired" ? (failed ? "regression" : "pass") : failed ? "no-trial-completed" : "measured";
      const written = await this.#writeSummary(request.out, summaryOf(verdict, failed ? 1 : 0, outcome, Maybe.some(utcSecond(this.#clock.now()))));
      return written.map((summaryFile) => ({ kind: "judged", verdict, summaryFile }));
    });
    // The exported tree is this program's own. A removal that fails leaves a stale folder and does not change the result.
    await this.#files.remove(scratch.value);
    return ran;
  }

  async #loginFiles(environment: ReadonlyMap<string, string>) {
    const read = await Promise.all(loginFolders(environment).map(async (folder) => (await this.#files.readText(`${folder}/${LOGIN_FILE}`)).toMaybe().andThen(objectIn)));
    return Maybe.values(read);
  }

  /** The models that can be run with the sign-in at hand, and a note for each group that cannot. */
  #models(request: ScenarioTrialRequest, credentials: Credentials): { readonly models: readonly TrialModel[]; readonly notes: readonly string[] } {
    const hosted = request.models.map(hostedModel);
    const local = request.localModels.map((model) => localModel(model.name, model.served));
    const noGateway = local.length > 0 && credentials.gateway.isNothing();
    const noToken = hosted.length > 0 && credentials.token.isNothing();
    return {
      models: [...(noToken ? [] : hosted), ...(noGateway ? [] : local)],
      notes: [
        ...(noGateway ? [`local models not run, LOCAL_BASE_URL is not set: ${local.map((model) => model.name).join(", ")}`] : []),
        ...(noToken ? [`hosted models not run, no claude credentials: ${hosted.map((model) => model.name).join(", ")}`] : []),
      ],
    };
  }

  async #writeSummary(out: string, summary: Summary): Promise<Result<string, ScenarioTrialError>> {
    const json = await this.#files.writeText(`${out}/summary.json`, jsonFile(summaryDocument(summary)));
    return (await json.andThenAsync(() => this.#files.writeText(`${out}/summary.md`, summaryMarkdown(TITLES[summary.mode], summary)))).mapErr(filesError);
  }

  async #stale(out: string, stale: readonly { readonly arm: ArmSource; readonly why: Stale }[], summaryWith: (reasons: readonly string[]) => Summary): Promise<Result<ScenarioOutcome, ScenarioTrialError>> {
    for (const { arm, why } of stale) {
      const kept = await this.#files.writeText(`${out}/stale-${arm.arm}.json`, jsonFile({ arm: arm.arm, status: "stale-scenario", ref: arm.ref, commit: arm.commit, reason: describeStale(why) }));
      if (kept.isErr()) return Result.err(filesError(kept.error));
      this.#progress.say(staleLine(arm.arm, why));
    }
    const reasons = stale.map(({ arm, why }) => `${arm.arm}: ${describeStale(why)}`);
    return (await this.#writeSummary(out, summaryWith(reasons))).map(() => ({ kind: "stale", reasons }));
  }

  /** Runs every planned trial, `fanout` at a time, and keeps each record as its trial ends. */
  async #runAll(prepared: Prepared): Promise<Result<readonly TrialRecord[], ScenarioTrialError>> {
    const { request, models } = prepared;
    const repeatsOf = (model: TrialModel): number => (model.local ? request.localRepeats.unwrapOr(request.repeats) : request.repeats);
    const planned = planTrials(models.map((model) => ({ model: model.name, repeats: repeatsOf(model) })), request.cases, prepared.mode);
    const records = new Map<number, TrialRecord>();
    const failures: ScenarioTrialError[] = [];
    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < planned.length && failures.length === 0 && !this.#interruption.requested()) {
        const index = next;
        next += 1;
        const trial = Maybe.fromNullable(planned[index]);
        if (trial.isNothing()) continue;
        const record = await this.#runOne(prepared, trial.value);
        const kept = await this.#files.writeText(`${request.out}/${recordPath(record)}`, jsonFile(recordDocument(record)));
        if (kept.isErr()) failures.push(filesError(kept.error));
        records.set(index, record);
        this.#progress.say(progressLine(record));
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, request.fanout) }, worker));
    // A run the operator stopped has no verdict: the trials it did not reach would read as a candidate that failed.
    if (this.#interruption.requested()) return Result.err({ kind: "interrupted", trialsKept: records.size });
    return Maybe.first(failures).match({ some: (failure) => Result.err(failure), nothing: () => Result.ok(planned.flatMap((_, index) => present(Maybe.fromNullable(records.get(index))))) });
  }

  async #runOne(prepared: Prepared, trial: PlannedTrial): Promise<TrialRecord> {
    const { request } = prepared;
    const startedAt = this.#clock.now();
    const seconds = (): number => Math.round(this.#clock.now() - startedAt) / 1000;
    const model = Maybe.fromNullable(prepared.models.find((each) => each.name === trial.model)).unwrapOr(hostedModel(trial.model));
    const excerpt = Maybe.fromNullable(prepared.excerpts.get(trial.arm)).unwrapOr("");
    const caseName = parseCase(trial.case);
    // The same words go into the prompt and into the trial the scorer reads.
    const prompt = promptFor(excerpt);
    const identity: TrialIdentity = {
      ...trial, mode: prepared.mode, modelId: model.id, promptDigest: this.#digest.sha256Hex(prompt), excerptDigest: this.#digest.sha256Hex(excerpt),
      expect: caseName.map((name) => CASES[name]).unwrapOr(""),
      // Set before the trial runs, so a trial that breaks still counts under the current scorer.
      scorer: SCORER,
    };
    const broken = (why: string): TrialRecord => brokenRecord(identity, seconds(), prepared.redact(why));
    if (caseName.isNothing()) return broken(`unknown case ${trial.case}`);
    const folder = await this.#files.makeScratchFolder(SCRATCH);
    if (folder.isErr()) return broken(`the trial's folder could not be made: ${folder.error.path}`);
    const lab = new ReviewCommentLab(this.#files, this.#processes, Maybe.fromNullable(request.environment.get("PATH")).unwrapOr(""));
    const record = await (async (): Promise<TrialRecord> => {
      const set = await lab.prepare(folder.value, prepared.tree, caseName.value, summaryFor(excerpt));
      if (set.isErr()) return broken(`the trial could not be set up: ${describeLabFault(set.error)}`);
      const home = `${folder.value}/worker`;
      const mcpConfig = `${folder.value}/lab.json`;
      const [program, ...programArgs] = this.#labServer;
      const configured = await this.#files.writeText(mcpConfig, jsonFile({ mcpServers: { [LAB_SERVER]: { command: Maybe.fromNullable(program).unwrapOr("node"), args: [...programArgs, folder.value] } } }));
      const made = await configured.andThenAsync(() => this.#files.makeFolder(home));
      if (made.isErr()) return broken(`the session's home could not be made: ${made.error.path}`);
      const environment = sessionEnvironment(request.environment, home, model, prepared.credentials);
      if (environment.isNothing()) return broken("the model's sign-in is not set");
      const ended = await this.#sessions.run({
        program: this.#harness,
        args: sessionArguments(model, mcpConfig, TOOL_NAMES, { maxTurns: request.maxTurns }),
        cwd: Maybe.some(home),
        env: Maybe.some(environment.value),
        stdin: Maybe.some(prompt),
        timeoutMs: (model.local ? request.localTimeoutSeconds : request.timeoutSeconds) * 1000,
      });
      const end = ended.match({
        ok: (exit) => Result.ok<{ readonly kind: "exited"; readonly code: number; readonly stdout: string; readonly stderr: string } | { readonly kind: "timed-out"; readonly stdout: string; readonly stderr: string }, string>({ kind: "exited", code: exit.code, stdout: exit.stdout, stderr: exit.stderr }),
        err: (error) => (error.kind === "timed-out" ? Result.ok({ kind: "timed-out" as const, stdout: error.stdout, stderr: error.stderr }) : Result.err(describeProcessError(error))),
      });
      if (end.isErr()) return broken(`the session could not be run: ${end.error}`);
      const scored = await lab.score(folder.value);
      if (scored.isErr()) return broken(`the trial could not be scored: ${describeLabFault(scored.error)}`);
      return recordOf({
        identity, end: end.value, stream: parseStream(end.value.stdout),
        judged: { passed: scored.value.passed, reason: scored.value.reason.map((reason): string => reason), ops: scored.value.ops, document: scoreDocument(scored.value) },
        expectedReply: expectedReply(caseName.value), seconds: seconds(), redact: prepared.redact,
      });
    })();
    // The trial's folder is this program's own. A removal that fails leaves a stale folder and does not change the record.
    await this.#files.remove(folder.value);
    return record;
  }
}
