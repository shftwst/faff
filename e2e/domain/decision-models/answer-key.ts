// The answer key: for each packet, the case it came from, the expected answer and the reason, the
// file the case was in, and whether it is a calibration or a holdout case. It is kept away from
// every process that asks a model.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { aText, anObject } from "../json/shapes.ts";
import type { Document } from "../json/document.ts";
import { type Hashes, digestOf } from "./hashes.ts";
import { orderedDocument } from "../json/json-text.ts";
import { type Label, parseLabel } from "./label.ts";

export const KEY_SCHEMA = 1;

export const SPLITS = ["calibration", "holdout"] as const;
export type Split = (typeof SPLITS)[number];

export interface KeyRow {
  readonly packetId: string;
  readonly caseId: string;
  readonly group: string;
  readonly expected: Label;
  readonly basis: string;
  /** The name of the file the case came from, without its extension. */
  readonly corpus: string;
  readonly split: Split;
}

export interface AnswerKey {
  /** The digest of the packets file this key grades. */
  readonly suite: string;
  readonly rows: readonly KeyRow[];
}

const rowDocument = (row: KeyRow): Document => ({ id: row.caseId, group: row.group, expected: row.expected, basis: row.basis, corpus: row.corpus, split: row.split });

export const keyRowsDocument = (rows: readonly KeyRow[]): Document => orderedDocument(rows.map((row) => [row.packetId, rowDocument(row)]));

/** The digest the packets file and every run file carry, so a changed key is noticed. */
export const keyDigest = (rows: readonly KeyRow[], hashes: Hashes): string => digestOf(keyRowsDocument(rows), hashes);

export const answerKeyDocument = (key: AnswerKey): Document => ({ schema: KEY_SCHEMA, suite: key.suite, keys: keyRowsDocument(key.rows) });

export interface AnswerKeyError {
  readonly kind: "answer-key-malformed";
  readonly source: string;
  readonly detail: string;
}

export const describeAnswerKeyError = (error: AnswerKeyError): string => `${error.source} is not an answer key: ${error.detail}`;

const parseSplit = (value: unknown): Maybe<Split> => Maybe.fromNullable(SPLITS.find((split) => split === value));

const ROW_FIELDS = 6;

const parseRow = (packetId: string, value: unknown): Maybe<KeyRow> =>
  anObject
    .narrow(value)
    // A row with a field beyond these six was not written by `prepare`, and the key digest would not cover the extra field.
    .filter((row) => Object.keys(row).length === ROW_FIELDS)
    .andThen((row) =>
      Result.struct({
        caseId: aText.narrow(row["id"]).toResult(() => "id"),
        group: aText.narrow(row["group"]).toResult(() => "group"),
        expected: parseLabel(row["expected"]).toResult(() => "expected"),
        basis: aText.narrow(row["basis"]).toResult(() => "basis"),
        corpus: aText.narrow(row["corpus"]).toResult(() => "corpus"),
        split: parseSplit(row["split"]).toResult(() => "split"),
      })
        .map((fields) => ({ packetId, ...fields }))
        .toMaybe(),
    );

export const parseAnswerKey = (source: string, json: unknown): Result<AnswerKey, AnswerKeyError> => {
  const malformed = (detail: string): Result<AnswerKey, AnswerKeyError> => Result.err({ kind: "answer-key-malformed", source, detail });
  const fields = anObject.narrow(json);
  if (fields.isNothing()) return malformed("it is not an object");
  if (fields.value["schema"] !== KEY_SCHEMA) return malformed(`its schema is not ${KEY_SCHEMA}`);
  const suite = aText.narrow(fields.value["suite"]);
  if (suite.isNothing()) return malformed("it has no suite");
  const filed = anObject.narrow(fields.value["keys"]).map((keys) => Object.entries(keys));
  if (filed.isNothing() || filed.value.length === 0) return malformed("it holds no keys");
  const rows: KeyRow[] = [];
  for (const [packetId, raw] of filed.value) {
    const row = parseRow(packetId, raw);
    if (row.isNothing()) return malformed(`the key for packet ${packetId} is not exactly an id, group, expected answer, basis, corpus and split`);
    rows.push(row.value);
  }
  return Result.ok({ suite: suite.value, rows });
};
