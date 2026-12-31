import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../kernel/maybe.ts";
import type { PullRequest } from "../evidence/forge.ts";
import type { StopHookCounts } from "../evidence/invocation.ts";
import type { MergeRecord } from "../evidence/ticket-records.ts";
import type { Issue, Operation, Tracker } from "../evidence/tracker.ts";
import { claimsOf, describeClaimFault, peakClaims } from "./claims.ts";
import { describeLink, linkDelivery } from "./deliveries.ts";
import { stopHookFault } from "./stop-hooks.ts";
import { ANY_READ, LISTING, isBlockedBy, isUnblocked, readsOf } from "./tracker-reads.ts";

const ISSUE: Issue = { id: "id-17", title: "", description: "", status: "Done", labels: [], parentId: Maybe.nothing(), blockedBy: [], relatedTo: [] };

const move = (at: number, status: string, acknowledged: boolean = true, resultId: string = "id-17"): Operation => ({
  tool: "update_issue",
  acknowledged,
  at,
  resultId: Maybe.some(resultId),
  arguments: { id: Maybe.nothing(), body: Maybe.nothing(), content: Maybe.nothing(), status: Maybe.some(status), labels: [] },
  observed: [],
});
const read = (tool: string, at: number, key: string, openBlockers: readonly string[], acknowledged: boolean = true): Operation => ({
  ...move(at, "", acknowledged),
  tool,
  observed: [{ key, status: "Backlog", openBlockers }],
});
const tracker = (operations: readonly Operation[]): Tracker => ({ issues: new Map([["KIT-17", ISSUE]]), comments: [], attachments: [], operations });
const claim = (operations: readonly Operation[]): string =>
  claimsOf(tracker(operations), ISSUE).match({ ok: (found) => found.map((each) => `${each.from}-${each.until}`).join(" "), err: describeClaimFault });

test("a ticket moved back to In Progress after its hand-off is a fault, not a second claim to ignore", () => {
  assert.equal(claim([move(2, "In Progress"), move(5, "In Review"), move(7, "In Progress"), move(9, "Done")]), "was moved back to In Progress after it had been handed off");
});

test("a claim runs from the first move to In Progress to the next hand-off", () => {
  assert.equal(claim([move(1, "Todo"), move(2, "In Progress"), move(3, "In Progress"), move(5, "In Review"), move(9, "Done")]), "2-5");
  assert.equal(claim([move(2, "In Progress"), move(9, "Done")]), "2-9");
});

test("a claim ignores other issues and calls the tracker refused", () => {
  assert.equal(claim([move(2, "In Progress", true, "id-18"), move(9, "Done")]), "was never moved to In Progress");
  assert.equal(claim([move(2, "In Progress"), move(9, "Done", false)]), "was moved to In Progress and never to In Review or Done");
  assert.equal(claim([move(1, "Done"), move(2, "In Progress")]), "was moved back to In Progress after it had been handed off");
  assert.equal(claim([move(2, "In Progress"), move(2, "Done")]), "was handed off no later than it was claimed");
});

test("the peak counts claims open at once, and a claim ending as another starts does not overlap", () => {
  assert.equal(peakClaims([]), 0);
  assert.equal(peakClaims([{ from: 1, until: 5 }, { from: 5, until: 9 }]), 1);
  assert.equal(peakClaims([{ from: 1, until: 6 }, { from: 5, until: 9 }, { from: 2, until: 3 }]), 2);
  assert.equal(peakClaims([{ from: 1, until: 9 }, { from: 2, until: 9 }, { from: 3, until: 9 }]), 3);
});

test("reads are the acknowledged calls of the chosen tools that showed the ticket in the wanted state", () => {
  const log = tracker([
    read("list_issues", 1, "KIT-17", []),
    read("get_issue", 2, "KIT-17", []),
    read("list_issues", 3, "KIT-17", [], false),
    read("list_issues", 4, "KIT-18", ["KIT-17"]),
    read("list_comments", 5, "KIT-17", []),
  ]);
  assert.deepEqual(readsOf(log, "KIT-17", LISTING, isUnblocked), [1]);
  assert.deepEqual(readsOf(log, "KIT-17", ANY_READ, isUnblocked), [1, 2]);
  assert.deepEqual(readsOf(log, "KIT-18", ANY_READ, isBlockedBy("KIT-17")), [4]);
  assert.deepEqual(readsOf(log, "KIT-18", ANY_READ, isBlockedBy("KIT-1")), []);
});

const CLEAN: StopHookCounts = { started: 6, completed: 6, errors: 0, blocks: 3, terminalBlocks: 0 };
const fault = (counts: StopHookCounts): string => stopHookFault(counts).unwrapOr("clean");

test("stop hooks are clean when all three ran for every stop and the last stop was let through", () => {
  assert.equal(fault(CLEAN), "clean");
  assert.equal(fault({ ...CLEAN, completed: 5 }), "6 Stop hooks started and 5 completed");
  assert.equal(fault({ ...CLEAN, started: 0, completed: 0, blocks: 0 }), "0 Stop hooks completed; expected at least 3");
  assert.equal(fault({ ...CLEAN, started: 4, completed: 4 }), "4 Stop hooks completed, which is not a whole number of stops");
  assert.equal(fault({ ...CLEAN, errors: 1 }), "1 Stop hook events were in error");
  assert.equal(fault({ ...CLEAN, blocks: 4 }), "4 Stop hooks blocked out of 6, so the last stop cannot have been clean");
  assert.equal(fault({ ...CLEAN, terminalBlocks: 1 }), "1 of the last 3 Stop hooks blocked the stop");
});

const HEAD = "a".repeat(40);
const pullRequest = (number: number, headRefName: string, title: string): PullRequest => ({
  number,
  title: Maybe.some(title),
  state: Maybe.some("MERGED"),
  baseRefName: Maybe.some("main"),
  headRefName: Maybe.some(headRefName),
  headRefOid: Maybe.some(HEAD),
  testedHeadOid: Maybe.some(HEAD),
  mergedAt: Maybe.some(1),
  mergeCommitOid: Maybe.some("b".repeat(40)),
});
const link = (pullRequests: readonly PullRequest[], record: Maybe<MergeRecord> = Maybe.nothing()): string => describeLink(linkDelivery("KIT-18", pullRequests, record), "KIT-18");

test("a pull request delivers a ticket named in its branch or title, as a whole key", () => {
  assert.equal(link([pullRequest(1, "kit-18-predicate", "Expose predicate")]), "pull request 1 delivers KIT-18");
  assert.equal(link([pullRequest(1, "predicate", "feat: predicate (KIT-18)")]), "pull request 1 delivers KIT-18");
  assert.equal(link([pullRequest(1, "kit-180-other", "Other work")]), "no pull request is linked to KIT-18 by branch, title or merge record");
  assert.equal(link([pullRequest(1, "kit-18-a", "x"), pullRequest(2, "kit-18-b", "x")]), "pull requests 1, 2 are all linked to KIT-18; expected one");
});

test("faff's merge record links a pull request whose branch and title do not name the ticket", () => {
  const unnamed = [pullRequest(2, "predicate", "Expose retry predicate")];
  const record: MergeRecord = { merged: Maybe.some(true), pullRequest: Maybe.some(2), headSha: Maybe.some(HEAD) };
  assert.equal(link(unnamed, Maybe.some(record)), "pull request 2 delivers KIT-18");
  assert.match(link(unnamed, Maybe.some({ ...record, merged: Maybe.some(false) })), /^no pull request/);
  assert.match(link(unnamed, Maybe.some({ ...record, pullRequest: Maybe.some(3) })), /^no pull request/);
  assert.match(link(unnamed, Maybe.some({ ...record, headSha: Maybe.some("c".repeat(40)) })), /^no pull request/);
  assert.match(link(unnamed, Maybe.some({ ...record, headSha: Maybe.some("not-a-commit") })), /^no pull request/);
});
