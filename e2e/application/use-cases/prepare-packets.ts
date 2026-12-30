// Prepares a study: reads the case files, builds the blinded packets and the key by the pure rules,
// and writes both into a new folder.

import { Result } from "../../kernel/result.ts";
import { answerKeyDocument } from "../../domain/decision-models/answer-key.ts";
import { parseCases } from "../../domain/decision-models/case.ts";
import type { Hashes } from "../../domain/decision-models/hashes.ts";
import { FILE, jsonText } from "../../domain/decision-models/json-text.ts";
import { manifestDocument } from "../../domain/decision-models/manifest.ts";
import { type Corpus, corpusNameOf, prepareStudy } from "../../domain/decision-models/prepare.ts";
import { parseJson } from "../../domain/evidence/json.ts";
import type { DocumentValue } from "../../domain/wire/document.ts";
import type { PreparePackets, PreparePacketsError, PreparePacketsRequest, PreparedPackets } from "../ports/inbound/prepare-packets.ts";
import { type StudyFileError, type StudyFiles, describeStudyFileError } from "../ports/outbound/study-files.ts";

export const PACKETS_FILE = "packets.json";
export const KEY_FILE = "key.json";

export interface PreparePacketsDependencies {
  readonly files: StudyFiles;
  readonly hashes: Hashes;
}

const fileFailed = (error: StudyFileError): PreparePacketsError => ({ kind: "study-file-failed", detail: describeStudyFileError(error) });

const fileText = (document: DocumentValue): string => `${jsonText(document, FILE)}\n`;

export class PreparePacketsFromCorpora implements PreparePackets {
  readonly #files: StudyFiles;
  readonly #hashes: Hashes;

  constructor(dependencies: PreparePacketsDependencies) {
    this.#files = dependencies.files;
    this.#hashes = dependencies.hashes;
    Object.freeze(this);
  }

  async execute(request: PreparePacketsRequest): Promise<Result<PreparedPackets, PreparePacketsError>> {
    const corpora: Corpus[] = [];
    for (const path of request.corpusPaths) {
      const corpus = await this.#corpusAt(path);
      if (corpus.isErr()) return Result.err(corpus.error);
      corpora.push(corpus.value);
    }
    const study = prepareStudy(corpora, request.seed, this.#hashes);
    return study.andThenAsync(async ({ manifest, key }) => {
      const written = await this.#files.writeNewFolder(request.outFolder, [
        { name: PACKETS_FILE, text: fileText(manifestDocument(manifest)) },
        { name: KEY_FILE, text: fileText(answerKeyDocument(key)) },
      ]);
      return written.mapErr(fileFailed).map(() => ({ cases: key.rows.length }));
    });
  }

  async #corpusAt(path: string): Promise<Result<Corpus, PreparePacketsError>> {
    const text = await this.#files.readText(path);
    return text
      .mapErr(fileFailed)
      .andThen((read) => parseJson(path, read).mapErr((error): PreparePacketsError => ({ kind: "corpus-not-json", error })))
      .andThen((json) => parseCases(path, json))
      .map((cases) => ({ name: corpusNameOf(path), cases }));
  }
}
