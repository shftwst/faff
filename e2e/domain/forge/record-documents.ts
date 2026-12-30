// How each of the forge's records is written, in the state file and in what a command prints alike.
// The field names and their order are the Python forge's, which took them from the real command.

import type { Document } from "../json/document.ts";
import { CHECK_NAME, type CheckRun } from "./check-run.ts";
import { type PullRequestRecord, mergeStateOf, stateOf } from "./pull-request.ts";
import { VIEWER } from "./repository.ts";
import type { MergeResult } from "./state.ts";

export const pullRequestDocument = (pullRequest: PullRequestRecord): Document => ({
  number: pullRequest.number,
  url: pullRequest.url,
  baseRefName: pullRequest.baseRefName,
  headRefName: pullRequest.headRefName,
  baseRefOid: pullRequest.baseRefOid,
  headRefOid: pullRequest.headRefOid,
  title: pullRequest.title,
  body: pullRequest.body,
  state: stateOf(pullRequest),
  author: { login: VIEWER },
  createdAt: pullRequest.createdAt,
  mergedAt: pullRequest.merge.map((merge) => merge.at),
  mergeCommit: pullRequest.merge.map((merge): Document => ({ oid: merge.commitOid })),
  reviewDecision: "",
  isDraft: pullRequest.isDraft,
  mergeable: "MERGEABLE",
  testedHeadOid: pullRequest.testedHeadOid,
  statusCheckRollup: [{ __typename: "CheckRun", name: CHECK_NAME, status: "COMPLETED", conclusion: pullRequest.conclusion.toUpperCase() }],
  mergeStateStatus: mergeStateOf(pullRequest),
  ...pullRequest.merge.match({ some: (merge): Document => ({ baseBeforeMerge: merge.baseBeforeMerge }), nothing: (): Document => ({}) }),
});

export const checkRunDocument = (run: CheckRun): Document => ({
  head_sha: run.headSha,
  name: CHECK_NAME,
  status: "completed",
  conclusion: run.conclusion,
  completed_at: run.completedAt,
});

export const mergeResultDocument = (result: MergeResult): Document => ({ merged: true, sha: result.sha, head_sha: result.headSha, number: result.number });
