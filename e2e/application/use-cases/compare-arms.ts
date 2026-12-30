// Compares two arms: reads the key and both run files, then asks the pure rules.

import type { Result } from "../../kernel/result.ts";
import { parseAnswerKey } from "../../domain/decision-models/answer-key.ts";
import { type Comparison, compareArms } from "../../domain/decision-models/comparison.ts";
import type { Hashes } from "../../domain/decision-models/hashes.ts";
import { parseRunRecord } from "../../domain/decision-models/run-record.ts";
import { parseJson } from "../../domain/evidence/json.ts";
import type { CompareArms, CompareArmsError, CompareArmsRequest } from "../ports/inbound/compare-arms.ts";
import { type StudyFiles, describeStudyFileError } from "../ports/outbound/study-files.ts";

export interface CompareArmsDependencies {
  readonly files: StudyFiles;
  readonly hashes: Hashes;
}

export class CompareTwoArms implements CompareArms {
  readonly #files: StudyFiles;
  readonly #hashes: Hashes;

  constructor(dependencies: CompareArmsDependencies) {
    this.#files = dependencies.files;
    this.#hashes = dependencies.hashes;
    Object.freeze(this);
  }

  async execute(request: CompareArmsRequest): Promise<Result<Comparison, CompareArmsError>> {
    const key = (await this.#json(request.keyPath)).andThen((json) => parseAnswerKey(request.keyPath, json));
    const a = (await this.#json(request.aPath)).andThen((json) => parseRunRecord(request.aPath, json));
    const b = (await this.#json(request.bPath)).andThen((json) => parseRunRecord(request.bPath, json));
    return key.andThen((parsedKey) => a.andThen((runA) => b.andThen((runB) => compareArms(parsedKey, runA, runB, request.threshold, request.split, this.#hashes))));
  }

  async #json(path: string): Promise<Result<unknown, CompareArmsError>> {
    const text = await this.#files.readText(path);
    return text.mapErr((error): CompareArmsError => ({ kind: "study-file-failed", detail: describeStudyFileError(error) })).andThen((read) => parseJson(path, read).mapErr((error): CompareArmsError => ({ kind: "study-file-not-json", error })));
  }
}
