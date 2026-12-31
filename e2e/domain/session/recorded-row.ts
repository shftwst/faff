// A row of responses.jsonl read back from a stored run.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import type { Instant } from "../evidence/instant.ts";
import { type JsonFields, parseDocument } from "../json/parse.ts";
import type { ParseError } from "../json/parse-error.ts";
import { anInstant } from "../evidence/instant.ts";
import { type Shape, aBoolean, aText, aTextList, anObject } from "../json/shapes.ts";
import type { TimelineCall, VerifiedBuild } from "./timeline.ts";

export interface RecordedRow {
  readonly at: Instant;
  readonly response: string;
  readonly parent: Maybe<string>;
  readonly model: Maybe<string>;
  readonly calls: readonly TimelineCall[];
  readonly usage: ReadonlyMap<string, number>;
}

/** Token counters by name. A value that is not a whole number, a boolean among them, makes the row unreadable. */
const counters: Shape<ReadonlyMap<string, number>> = {
  expected: "an object of whole numbers",
  narrow: (value) =>
    anObject.narrow(value).andThen((object) => {
      const pairs = Object.entries(object).flatMap(([key, entry]) => (typeof entry === "number" && Number.isInteger(entry) ? [[key, entry] as const] : []));
      return pairs.length === Object.keys(object).length ? Maybe.some(new Map(pairs)) : Maybe.nothing();
    }),
};

const verifiedBuild = (verified: boolean, issue: Maybe<string>): Maybe<VerifiedBuild> => (verified ? Maybe.some({ issue }) : Maybe.nothing());

const parseCall = (fields: JsonFields): Result<TimelineCall, ParseError> =>
  Result.struct({
    id: fields.optional("id", aText),
    name: fields.optional("name", aText),
    issues: fields.optional("issues", aTextList).map((issues) => issues.unwrapOr([])),
    categories: fields.optional("categories", aTextList).map((categories) => categories.unwrapOr([])),
    verified: fields.optional("verify_build", aBoolean).map((verified) => verified.unwrapOr(false)),
    verifiedIssue: fields.optional("verify_issue", aText),
    waveCheckpoint: fields.optional("wave_checkpoint", aBoolean).map((checkpoint) => checkpoint.unwrapOr(false)),
  }).map(({ verified, verifiedIssue, ...call }) => ({ ...call, verifyBuild: verifiedBuild(verified, verifiedIssue) }));

export const parseRecordedRow = (source: string, text: string): Result<RecordedRow, ParseError> =>
  parseDocument(source, text).andThen((fields) =>
    Result.struct({
      at: fields.required("at", anInstant),
      response: fields.required("response", aText),
      parent: fields.optional("parent", aText),
      model: fields.optional("model", aText),
      calls: fields.optionalChildren("tools", parseCall),
      usage: fields.optional("usage", counters).map((usage) => usage.unwrapOr(new Map())),
    }),
  );
