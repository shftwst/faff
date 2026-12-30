// How each of the forge's records is written, in the state file and in what a command prints alike.
// The field names and their order are the Python forge's, which took them from the real command.

import type { Document } from "../json/document.ts";
import { CHECK_NAME, type CheckRun } from "./check-run.ts";
import { type PullRequestRecord, mergeOf, mergeStateOf, stateOf } from "./pull-request.ts";
import { VIEWER } from "./repository.ts";
import type { MergeIntent, MergeResult } from "./state.ts";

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
  mergedAt: mergeOf(pullRequest).map((merge) => merge.at),
  mergeCommit: mergeOf(pullRequest).map((merge): Document => ({ oid: merge.commitOid })),
  reviewDecision: "",
  isDraft: pullRequest.isDraft,
  mergeable: pullRequest.mergeable,
  testedHeadOid: pullRequest.checks.headOid,
  statusCheckRollup: [{ __typename: "CheckRun", name: CHECK_NAME, status: "COMPLETED", conclusion: pullRequest.checks.conclusion.toUpperCase() }],
  mergeStateStatus: mergeStateOf(pullRequest),
  ...mergeOf(pullRequest).match({ some: (merge): Document => ({ baseBeforeMerge: merge.baseBeforeMerge }), nothing: (): Document => ({}) }),
  // Only a pull request closed without merging carries this field, so the file of a run that closed none is as it was.
  ...(pullRequest.lifecycle.kind === "closed" ? { closedAt: pullRequest.lifecycle.at } : {}),
});

export const checkRunDocument = (run: CheckRun): Document => ({
  head_sha: run.headSha,
  name: CHECK_NAME,
  status: "completed",
  conclusion: run.conclusion,
  completed_at: run.completedAt,
});

export const mergeResultDocument = (result: MergeResult): Document => ({ merged: true, sha: result.sha, head_sha: result.headSha, number: result.number });

export const mergeIntentDocument = (intent: MergeIntent): Document => ({
  number: intent.number,
  at: intent.at,
  baseRefName: intent.baseRefName,
  baseBeforeMerge: intent.baseBeforeMerge,
  headRefName: intent.headRefName,
  headOid: intent.headOid,
  mergeCommit: intent.mergeCommit,
  deleteBranch: intent.deleteBranch,
});
