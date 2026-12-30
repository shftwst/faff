// Collects one arm: checks the packets, works out the arm's identity, takes the run file for
// itself, and asks the model for each packet not yet decided, saving before and after each attempt.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { ARM_SCHEMA, type ArmIdentity, type ArmSourceHashes, adapterDigest, checkSameArm } from "../../domain/decision-models/arm.ts";
import { type DecisionFailure, describeDecisionFailure } from "../../domain/decision-models/decision-failure.ts";
import type { Hashes } from "../../domain/decision-models/hashes.ts";
import { type PacketManifest, parseManifest, suiteDigest } from "../../domain/decision-models/manifest.ts";
import { type RunRecord, newRunRecord, nextStepFor, withAttemptStarted, withDecision, withFailure } from "../../domain/decision-models/run-record.ts";
import { parseJson } from "../../domain/evidence/json.ts";
import { aTextList } from "../../domain/evidence/shapes.ts";
import type { ArmProgress, RunArm, RunArmError, RunArmRequest } from "../ports/inbound/run-arm.ts";
import { type ArmSources, type ArmSourcesError, describeArmSourcesError } from "../ports/outbound/arm-sources.ts";
import type { Clock } from "../ports/outbound/clock.ts";
import type { DecisionModel, DecisionModels } from "../ports/outbound/decision-model.ts";
import { type HeldRunFile, type RunRecordStore, type RunRecordStoreError, describeRunRecordStoreError } from "../ports/outbound/run-record-store.ts";
import { type StudyFiles, describeStudyFileError } from "../ports/outbound/study-files.ts";

export interface RunArmDependencies {
  readonly files: StudyFiles;
  readonly store: RunRecordStore;
  readonly models: DecisionModels;
  readonly sources: ArmSources;
  readonly hashes: Hashes;
  readonly clock: Clock;
}

/** What the request settles before any file is held: which model answers, and the command line when it is an adapter program. */
interface Arm {
  readonly model: DecisionModel;
  readonly command: Maybe<readonly string[]>;
}

const storeFailed = (error: RunRecordStoreError): RunArmError =>
  error.kind === "held-by-another-process" ? { kind: "run-file-held", path: error.path } : { kind: "run-file-unusable", detail: describeRunRecordStoreError(error) };
const sourcesFailed = (error: ArmSourcesError): RunArmError => ({ kind: "arm-sources-unreadable", detail: describeArmSourcesError(error) });

/** A command line given as JSON: a list of at least one text, each with something in it. */
const parseCommand = (text: string): Maybe<readonly string[]> =>
  parseJson("--command", text)
    .toMaybe()
    .andThen(aTextList.narrow)
    .filter((argv) => argv.length > 0 && argv.every((argument) => argument.trim() !== ""));

export class CollectArm implements RunArm {
  readonly #files: StudyFiles;
  readonly #store: RunRecordStore;
  readonly #models: DecisionModels;
  readonly #sources: ArmSources;
  readonly #hashes: Hashes;
  readonly #clock: Clock;

  constructor(dependencies: RunArmDependencies) {
    this.#files = dependencies.files;
    this.#store = dependencies.store;
    this.#models = dependencies.models;
    this.#sources = dependencies.sources;
    this.#hashes = dependencies.hashes;
    this.#clock = dependencies.clock;
    Object.freeze(this);
  }

  async execute(request: RunArmRequest): Promise<Result<ArmProgress, RunArmError>> {
    const manifest = await this.#manifestAt(request.packetsPath);
    if (manifest.isErr()) return Result.err(manifest.error);
    if (request.model.trim() === "") return Result.err({ kind: "model-missing" });
    const arm = this.#armFor(request);
    if (arm.isErr()) return Result.err(arm.error);
    if (!(request.timeoutSeconds > 0)) return Result.err({ kind: "timeout-not-positive" });
    const identity = await this.#identityOf(request, manifest.value, arm.value.command);
    if (identity.isErr()) return Result.err(identity.error);
    const held = await this.#store.holding(request.outPath, (file) => this.#collect(file, request, manifest.value, identity.value, arm.value.model));
    return held.mapErr(storeFailed).andThen((progress) => progress);
  }

  async #manifestAt(path: string): Promise<Result<PacketManifest, RunArmError>> {
    const text = await this.#files.readText(path);
    return text
      .mapErr((error): RunArmError => ({ kind: "packets-unreadable", detail: describeStudyFileError(error) }))
      .andThen((read) => parseJson(path, read).mapErr((error): RunArmError => ({ kind: "packets-not-json", error })))
      .andThen((json) => parseManifest(path, json, this.#hashes));
  }

  #armFor(request: RunArmRequest): Result<Arm, RunArmError> {
    if (request.provider !== "external") {
      const model = this.#models.builtIn(request.provider);
      return request.command.isSome() ? Result.err({ kind: "command-not-allowed" }) : Result.ok({ model, command: Maybe.nothing() });
    }
    return request.command
      .andThen(parseCommand)
      .map((argv) => ({ model: this.#models.external(argv, request.timeoutSeconds * 1000), command: Maybe.some(argv) }))
      .toResult(() => ({ kind: "command-required" }));
  }

  async #identityOf(request: RunArmRequest, manifest: PacketManifest, command: Maybe<readonly string[]>): Promise<Result<ArmIdentity, RunArmError>> {
    const harness = await this.#sources.harness(request.provider);
    const ofCommand = await command.match({ some: (argv) => this.#sources.command(argv), nothing: async () => Result.ok<ArmSourceHashes["command"], ArmSourcesError>([]) });
    return harness
      .andThen((harnessHashes) => ofCommand.map((commandHashes) => ({ harness: harnessHashes, command: commandHashes })))
      .mapErr(sourcesFailed)
      .map((sources) => ({
        schema: ARM_SCHEMA,
        suite: suiteDigest(manifest, this.#hashes),
        provider: request.provider,
        model: request.model,
        adapter: adapterDigest(command, request.adapterRevision, sources, this.#hashes),
        adapterRevision: request.adapterRevision,
        keyDigest: manifest.keyDigest,
      }));
  }

  async #collect(file: HeldRunFile, request: RunArmRequest, manifest: PacketManifest, identity: ArmIdentity, model: DecisionModel): Promise<Result<ArmProgress, RunArmError>> {
    const saved = (await file.read()).mapErr(storeFailed);
    if (saved.isErr()) return Result.err(saved.error);
    const started = saved.value.match({
      nothing: () => Result.ok<RunRecord, RunArmError>(newRunRecord(identity)),
      some: (record) => checkSameArm(record.arm, identity).map(() => record).mapErr((mismatch): RunArmError => ({ kind: "run-file-of-another-arm", path: request.outPath, mismatch })),
    });
    if (started.isErr()) return Result.err(started.error);
    let record = started.value;
    for (const { id, packet } of manifest.packets) {
      const step = nextStepFor(record, id, request.retryFailed);
      if (step.kind === "already-decided") continue;
      if (step.kind === "retry-needs-authority") return Result.err({ kind: "retry-needs-authority", packetId: id, earlierAttempts: step.earlierAttempts });
      // Saved before the model is asked, so an interrupted call leaves an attempt that never finished.
      const opened = (await file.write(withAttemptStarted(record, id))).mapErr(storeFailed);
      if (opened.isErr()) return Result.err(opened.error);
      const askedAt = this.#clock.now();
      const answered = await model.decide({ model: request.model, packet });
      // Held here as well as in each adapter: an answer under another model's name never enters the run file.
      const decided = answered.andThen((decision) => (decision.model === request.model ? Result.ok(decision) : Result.err<DecisionFailure>({ kind: "decision-invalid", error: { kind: "model-differs", asked: request.model }, stderr: "" })));
      const elapsedMs = Math.round(this.#clock.now() - askedAt);
      const closed = decided.match({
        ok: (decision) => withDecision(opened.value, id, decision, elapsedMs),
        err: (failure) => withFailure(opened.value, describeDecisionFailure(failure), elapsedMs),
      });
      const written = (await file.write(closed)).mapErr(storeFailed);
      if (written.isErr()) return Result.err(written.error);
      if (decided.isErr()) return Result.err({ kind: "model-failed", packetId: id, failure: decided.error });
      record = written.value;
    }
    return Result.ok({ completed: record.results.length, attempts: record.attempts.length });
  }
}
