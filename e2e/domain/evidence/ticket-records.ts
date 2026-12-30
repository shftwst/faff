// The records faff keeps for one ticket inside the run folder.

import type { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { type JsonFields, parseDocument } from "../json/parse.ts";
import type { ParseError } from "../json/parse-error.ts";
import { aBoolean, aList, aText, anInteger } from "../json/shapes.ts";

/** merge-record.json: what faff's merge step recorded when it merged the ticket's pull request. */
export interface MergeRecord {
  /** Nothing when the record has no `merged` field. */
  readonly merged: Maybe<boolean>;
  readonly pullRequest: Maybe<number>;
  readonly headSha: Maybe<string>;
}

/** human-only-acs.json: acceptance checks only a person can verify. A ticket that has any is held before merge. */
export interface HumanOnlyRecord {
  readonly heldChecks: number;
}

export interface TicketRunRecords {
  readonly mergeRecord: Maybe<MergeRecord>;
  readonly humanOnly: Maybe<HumanOnlyRecord>;
}

const parseMergeFields = (fields: JsonFields): Result<MergeRecord, ParseError> =>
  Result.struct({
    merged: fields.optional("merged", aBoolean),
    pullRequest: fields.optional("pr", anInteger),
    headSha: fields.optional("head_sha", aText),
  });

export const parseMergeRecord = (source: string, text: string): Result<MergeRecord, ParseError> => parseDocument(source, text).andThen(parseMergeFields);

export const parseHumanOnlyRecord = (source: string, text: string): Result<HumanOnlyRecord, ParseError> =>
  parseDocument(source, text)
    .andThen((fields) => fields.optional("human_only", aList))
    .map((checks) => ({ heldChecks: checks.unwrapOr([]).length }));
