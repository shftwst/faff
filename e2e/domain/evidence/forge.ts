// forge.json: the fake forge's pull requests at the end of the run.

import type { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import type { Instant } from "./instant.ts";
import { type JsonFields, parseDocument } from "../json/parse.ts";
import type { ParseError } from "../json/parse-error.ts";
import { anInstant } from "./instant.ts";
import { aText, anInteger } from "../json/shapes.ts";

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
}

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
  parseDocument(source, text).andThen((fields) => Result.struct({ pullRequests: fields.children("prs", parsePullRequest) }));
