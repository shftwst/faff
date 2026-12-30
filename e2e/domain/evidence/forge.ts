// forge.json: the fake forge's pull requests at the end of the run.

import type { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import type { Instant } from "./instant.ts";
import { type JsonFields, parseDocument } from "../json/parse.ts";
import type { ParseError } from "../json/parse-error.ts";
import { anInstant } from "./instant.ts";
import { aText, anInteger, anObject } from "../json/shapes.ts";

/** One check run as the forge recorded it against a commit. The words are the forge's own, in lower case. */
export interface CheckRun {
  readonly headOid: string;
  readonly status: Maybe<string>;
  readonly conclusion: Maybe<string>;
}

export interface PullRequest {
  readonly number: number;
  readonly title: Maybe<string>;
  readonly state: Maybe<string>;
  readonly baseRefName: Maybe<string>;
  readonly headRefName: Maybe<string>;
  readonly headRefOid: Maybe<string>;
  /** The head commit the forge's checks ran against. */
  readonly testedHeadOid: Maybe<string>;
  readonly mergedAt: Maybe<Instant>;
  readonly mergeCommitOid: Maybe<string>;
}

export interface Forge {
  readonly pullRequests: readonly PullRequest[];
  /** The check run recorded for each commit, by commit id. Empty when the forge file keeps no such record. */
  readonly checkRuns: ReadonlyMap<string, CheckRun>;
}

const lowerCase = (text: Maybe<string>): Maybe<string> => text.map((value) => value.toLowerCase());

// The forge file keeps `checks`: an object keyed by commit id whose values hold `head_sha`,
// `status` and `conclusion` (written by domain/forge/record-documents.ts, checkRunDocument).
const parseCheckRun = (fields: JsonFields): Result<CheckRun, ParseError> =>
  Result.struct({
    headOid: fields.required("head_sha", aText),
    status: fields.optional("status", aText).map(lowerCase),
    conclusion: fields.optional("conclusion", aText).map(lowerCase),
  });

const parseCheckRuns = (fields: JsonFields): Result<ReadonlyMap<string, CheckRun>, ParseError> =>
  fields.optional("checks", anObject).andThen((recorded) =>
    recorded.match({
      nothing: (): Result<ReadonlyMap<string, CheckRun>, ParseError> => Result.ok(new Map()),
      some: () => fields.childrenByKey("checks", parseCheckRun),
    }),
  );

const parsePullRequest = (fields: JsonFields): Result<PullRequest, ParseError> =>
  Result.struct({
    number: fields.required("number", anInteger),
    title: fields.optional("title", aText),
    state: fields.optional("state", aText),
    baseRefName: fields.optional("baseRefName", aText),
    headRefName: fields.optional("headRefName", aText),
    headRefOid: fields.optional("headRefOid", aText),
    testedHeadOid: fields.optional("testedHeadOid", aText),
    mergedAt: fields.optional("mergedAt", anInstant),
    mergeCommitOid: fields.optionalWithin("mergeCommit", "oid", aText),
  });

export const parseForge = (source: string, text: string): Result<Forge, ParseError> =>
  parseDocument(source, text).andThen((fields) => Result.struct({ pullRequests: fields.children("prs", parsePullRequest), checkRuns: parseCheckRuns(fields) }));
