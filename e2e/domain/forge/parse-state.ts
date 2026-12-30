// Reads the forge's state file back into a state. The fields of each record are named in
// record-documents.ts, which writes them.

import { unreachable } from "../../kernel/defect.ts";
import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { type JsonFields, parseDocument } from "../json/parse.ts";
import type { ParseError } from "../json/parse-error.ts";
import { type Shape, aBoolean, aList, aText, aTextList, anInteger, anObject } from "../json/shapes.ts";
import type { CheckConclusion, CheckRun } from "./check-run.ts";
import { type Mergeability, OPEN, type PullRequestLifecycle, type PullRequestRecord, type PullRequestState } from "./pull-request.ts";
import type { CallOutcome, CallRecord, ForgeState, MergeIntent, MergeResult } from "./state.ts";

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

const STATES: readonly PullRequestState[] = ["OPEN", "MERGED", "CLOSED"];

const aPullRequestState: Shape<PullRequestState> = {
  expected: "OPEN, MERGED or CLOSED",
  narrow: (value) => aText.narrow(value).andThen((text) => Maybe.fromNullable(STATES.find((state) => state === text))),
};

const MERGEABILITIES: readonly Mergeability[] = ["MERGEABLE", "CONFLICTING"];

const aMergeability: Shape<Mergeability> = {
  expected: "MERGEABLE or CONFLICTING",
  narrow: (value) => aText.narrow(value).andThen((text) => Maybe.fromNullable(MERGEABILITIES.find((each) => each === text))),
};

/** A merged pull request must say when, into which commit, and from which base. A closed one must say when. */
const parseLifecycle = (fields: JsonFields, state: PullRequestState): Result<PullRequestLifecycle, ParseError> => {
  switch (state) {
    case "OPEN":
      return Result.ok(OPEN);
    case "MERGED":
      return Result.struct({
        at: fields.required("mergedAt", aText),
        commitOid: fields.child("mergeCommit", (commit) => commit.required("oid", aText)),
        baseBeforeMerge: fields.required("baseBeforeMerge", aText),
      }).map((merge): PullRequestLifecycle => ({ kind: "merged", ...merge }));
    case "CLOSED":
      return fields.required("closedAt", aText).map((at): PullRequestLifecycle => ({ kind: "closed", at }));
    default:
      return unreachable(state, "parseLifecycle");
  }
};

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
    checks: Result.struct({ headOid: fields.required("testedHeadOid", aText), conclusion: fields.required("statusCheckRollup", aRollup) }),
    mergeable: fields.required("mergeable", aMergeability),
    lifecycle: fields.required("state", aPullRequestState).andThen((state) => parseLifecycle(fields, state)),
  });

const parseMergeIntent = (fields: JsonFields): Result<MergeIntent, ParseError> =>
  Result.struct({
    number: fields.required("number", anInteger),
    at: fields.required("at", aText),
    baseRefName: fields.required("baseRefName", aText),
    baseBeforeMerge: fields.required("baseBeforeMerge", aText),
    headRefName: fields.required("headRefName", aText),
    headOid: fields.required("headOid", aText),
    mergeCommit: fields.required("mergeCommit", aText),
    deleteBranch: fields.required("deleteBranch", aBoolean),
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
      pendingMerge: fields.optionalChild("pending_merge", parseMergeIntent),
    }),
  );
