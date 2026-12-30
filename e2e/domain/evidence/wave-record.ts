// wave-N/run-done.json: the record the orchestrator writes when a wave ends the run.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { parseDocument } from "../json/parse.ts";
import type { ParseError } from "../json/parse-error.ts";
import { aText } from "../json/shapes.ts";

export interface WaveRecord {
  /** The wave folder's name, such as wave-2. */
  readonly wave: string;
  readonly stopReason: Maybe<string>;
}

const WAVE_FOLDER = /^wave-(\d+)$/;

const waveNumber = (name: string): Maybe<number> => Maybe.fromNullable(WAVE_FOLDER.exec(name))
    .andThen((match) => Maybe.fromNullable(match[1]))
    .map(Number);

/** The wave folder with the highest number among the names in a run folder. */
export const latestWaveFolder = (names: readonly string[]): Maybe<string> => {
  const waves = names.flatMap((name) => waveNumber(name).match({ some: (number) => [{ name, number }], nothing: () => [] }));
  return Maybe.first(waves.toSorted((a, b) => b.number - a.number)).map((wave) => wave.name);
};

export const parseWaveRecord = (source: string, wave: string, text: string): Result<WaveRecord, ParseError> =>
  parseDocument(source, text)
    .andThen((fields) => fields.optional("stop_reason", aText))
    .map((stopReason) => ({ wave, stopReason }));
