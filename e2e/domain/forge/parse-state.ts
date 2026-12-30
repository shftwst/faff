// Reads the forge's state file back into a state. The fields of each record are named in
// record-documents.ts, which writes them.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { type JsonFields, parseDocument } from "../evidence/json.ts";
import type { ParseError } from "../evidence/parse-error.ts";
import { type Shape, aBoolean, aList, aText, aTextList, anInteger, anObject } from "../evidence/shapes.ts";
import type { CheckConclusion, CheckRun } from "./check-run.ts";
import type { Merge, PullRequestRecord, PullRequestState } from "./pull-request.ts";
import type { CallOutcome, CallRecord, ForgeState, MergeResult } from "./state.ts";

const conclusionNamed = (text: string): Maybe<CheckConclusion> => {
  const lower = text.toLowerCase();
  return lower === "success" || lower === "failure" ? Maybe.some<CheckConclusion>(lower) : Maybe.nothing();
};

const aConclusion: Shape<CheckConclusion> = { expected: "success or failure", narrow: (value) => aText.narrow(value).andThen(conclusionNamed) };

/** The status check rollup of a pull request: a list whose one entry is the forge's check run. */
const aRollup: Shape<CheckConclusion> = {
  expected: "a list holding one check run with a conclusion",
  narrow: (value) =>
    aList
      .narrow(value)
      .andThen((runs) => Maybe.first(runs))
      .andThen(anObject.narrow)
      .andThen((run) => aConclusion.narrow(run["conclusion"])),
};

const aPullRequestState: Shape<PullRequestState> = {
  expected: "OPEN or MERGED",
  narrow: (value) => aText.narrow(value).andThen((text) => (text === "OPEN" || text === "MERGED" ? Maybe.some<PullRequestState>(text) : Maybe.nothing())),
};

/** A merged pull request must say when, into which commit, and from which base. */
const parseMerge = (fields: JsonFields, state: PullRequestState): Result<Maybe<Merge>, ParseError> =>
  state === "OPEN"
    ? Result.ok(Maybe.nothing())
    : Result.struct({
        at: fields.required("mergedAt", aText),
        commitOid: fields.child("mergeCommit", (commit) => commit.required("oid", aText)),
        baseBeforeMerge: fields.required("baseBeforeMerge", aText),
      }).map((merge) => Maybe.some(merge));

const parsePullRequest = (fields: JsonFields): Result<PullRequestRecord, ParseError> =>
  Result.struct({
    number: fields.required("number", anInteger),
    url: fields.required("url", aText),
    baseRefName: fields.required("baseRefName", aText),
    headRefName: fields.required("headRefName", aText),
    baseRefOid: fields.required("baseRefOid", aText),
    headRefOid: fields.required("headRefOid", aText),
    title: fields.required("title", aText),
    body: fields.required("body", aText),
    createdAt: fields.required("createdAt", aText),
    isDraft: fields.required("isDraft", aBoolean),
    testedHeadOid: fields.required("testedHeadOid", aText),
    conclusion: fields.required("statusCheckRollup", aRollup),
    merge: fields.required("state", aPullRequestState).andThen((state) => parseMerge(fields, state)),
  });

const parseCheckRun = (fields: JsonFields): Result<CheckRun, ParseError> =>
  Result.struct({
    headSha: fields.required("head_sha", aText),
    conclusion: fields.required("conclusion", aConclusion),
    completedAt: fields.required("completed_at", aText),
  });

const parseMergeResult = (fields: JsonFields): Result<MergeResult, ParseError> =>
  Result.struct({
    number: fields.required("number", anInteger),
    sha: fields.required("sha", aText),
    headSha: fields.required("head_sha", aText),
  });

const parseCallOutcome = (fields: JsonFields, status: number): Result<CallOutcome, ParseError> =>
  status === 0
    ? fields.optionalChild("result", parseMergeResult).map((merged) => ({ kind: "answered", merged }))
    : fields.required("error", aText).map((error) => ({ kind: "refused", error }));

const parseCall = (fields: JsonFields): Result<CallRecord, ParseError> =>
  Result.struct({
    operation: fields.required("op", aTextList),
    endpoint: fields.optional("endpoint", aText),
    at: fields.required("at", aText),
    outcome: fields.required("status", anInteger).andThen((status) => parseCallOutcome(fields, status)),
  });

export const parseForgeState = (source: string, text: string): Result<ForgeState, ParseError> =>
  parseDocument(source, text).andThen((fields) =>
    Result.struct({
      pullRequests: fields.children("prs", parsePullRequest),
      calls: fields.children("calls", parseCall),
      mergeAttempts: fields.required("merge_attempts", anInteger),
      checks: fields.childrenByKey("checks", parseCheckRun),
    }),
  );
