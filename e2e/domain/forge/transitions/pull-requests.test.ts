import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import type { ForgeFacts } from "../facts.ts";
import type { ForgeError, UntestedRevision } from "../forge-error.ts";
import type { ForgeOutput, Transition } from "../output.ts";
import { parseCommand } from "../parse-command.ts";
import type { ForgeState } from "../state.ts";
import { baseArguments } from "../testing/inherited-anchor-queries.ts";
import { check, commit, factsWith, forgeWith, pullRequest, said, mergedInto, AT } from "../testing/forge-states.ts";
import { type StateCommand, transition } from "../transition.ts";

const [A, B, C] = [commit("a"), commit("b"), commit("c")];

/** Runs a command, written as its arguments, against a state. */
const run = (state: ForgeState, facts: ForgeFacts, ...args: readonly string[]): Result<Transition, ForgeError | UntestedRevision> =>
  parseCommand(args).andThen((command) => {
    assert.ok(command.kind !== "compare" && command.kind !== "contents" && command.kind !== "pr-merge" && command.kind !== "merge-route", `${command.kind} is not a state command`);
    assert.ok(command.kind !== "inherited-anchor-query", `${command.kind} is not a state command`);
    const narrowed: StateCommand = command;
    return transition(state, narrowed, facts);
  });

const outputOf = (outcome: Result<Transition, ForgeError | UntestedRevision>): ForgeOutput => outcome.map((done) => done.output).unwrapOr((error) => assert.fail(said(Result.err(error))));
const stateOf = (outcome: Result<Transition, ForgeError | UntestedRevision>): ForgeState => outcome.map((done) => done.state).unwrapOr((error) => assert.fail(said(Result.err(error))));

const open = forgeWith([pullRequest(1, "topic", A)], [check(A)]);

test("the fixed questions are answered without reading the state", () => {
  const facts = factsWith();
  assert.deepEqual(outputOf(run(open, facts, "auth", "status")), { kind: "authenticated" });
  assert.deepEqual(outputOf(run(open, facts, "repo", "view")), { kind: "repository" });
  assert.deepEqual(outputOf(run(open, facts, "api", "user")), { kind: "viewer" });
  assert.deepEqual(outputOf(run(open, facts, "api", "repos/fixture/timer-kit/rules/branches/main")), { kind: "branch-rules" });
  assert.deepEqual(outputOf(run(open, facts, "api", `repos/fixture/timer-kit/commits/${A}/status`)), { kind: "commit-status" });
});

test("check-runs gives the check of a tested commit, and asks for an untested one to be tested first", () => {
  assert.deepEqual(outputOf(run(open, factsWith(), "api", `repos/fixture/timer-kit/commits/${A}/check-runs`)), { kind: "check-runs", runs: [check(A)] });
  assert.equal(said(run(open, factsWith(), "api", `repos/fixture/timer-kit/commits/${B}/check-runs`)), `test ${B} first`);
});

test("pr create opens the next number at the branch tip, with the check that ran on it", () => {
  const state = forgeWith([], [check(A, "failure")]);
  const created = run(state, factsWith({ topic: A }), "pr", "create", "--head", "topic", "--title", "A title", "--body", "A body", "--draft");
  assert.deepEqual(outputOf(created), { kind: "created", url: "https://fixture.invalid/fixture/timer-kit/pull/1" });
  assert.deepEqual(stateOf(created).pullRequests, [pullRequest(1, "topic", A, { title: "A title", body: "A body", isDraft: true, conclusion: "failure" })]);
});

test("pr create takes its head from the current branch, its title from the head and its body from a file", () => {
  const facts = factsWith({ topic: A }, { currentBranch: Maybe.some("topic"), bodyFile: Maybe.some("From a file.\n") });
  const created = run(forgeWith([], [check(A)]), facts, "pr", "create", "--body-file", "body.md");
  assert.deepEqual(stateOf(created).pullRequests, [pullRequest(1, "topic", A, { title: "topic", body: "From a file.\n" })]);
});

test("pr create refuses a base other than main, a head that is the base, a second open pull request and an unpublished head", () => {
  const facts = factsWith({ topic: A, dev: B });
  assert.equal(said(run(open, facts, "pr", "create", "--head", "topic", "--base", "dev")), "base must be main; head must be a published feature branch");
  assert.equal(said(run(open, facts, "pr", "create", "--head", "main")), "base must be main; head must be a published feature branch");
  assert.equal(said(run(open, facts, "pr", "create", "--head", "topic")), "PR already exists for head");
  assert.equal(said(run(open, facts, "pr", "create", "--head", "nowhere")), "fatal: Needed a single revision");
  assert.equal(said(run(open, facts, "pr", "create")), "no pull request named, and the working folder is on no branch");
});

test("pr create asks for the head to be tested first when the forge has no check of it", () => {
  assert.equal(said(run(open, factsWith({ other: B }), "pr", "create", "--head", "other")), `test ${B} first`);
});

test("pr view finds a pull request by number, URL or branch, and the newest when a branch was opened twice", () => {
  const merged = pullRequest(1, "topic", A, { lifecycle: mergedInto(C) });
  const twice = forgeWith([merged, pullRequest(2, "topic", B)], [check(A), check(B)]);
  const facts = factsWith({ topic: B });
  const numberOf = (...selector: readonly string[]): unknown => {
    const output = outputOf(run(twice, facts, "pr", "view", ...selector));
    return output.kind === "pull-request" ? output.pullRequest.number : output.kind;
  };
  assert.deepEqual([numberOf("1"), numberOf("https://fixture.invalid/fixture/timer-kit/pull/1"), numberOf("topic")], [1, 1, 2]);
  assert.equal(said(run(twice, facts, "pr", "view", "9")), "no pull request found");
  assert.equal(said(run(twice, { ...facts, currentBranch: Maybe.some("elsewhere") }, "pr", "view")), "no pull request found");
});

test("reading an open pull request brings its head up to the live branch tip and stores it", () => {
  const moved = run(forgeWith([pullRequest(1, "topic", A)], [check(A), check(B, "failure")]), factsWith({ topic: B }), "pr", "view", "1");
  assert.deepEqual(stateOf(moved).pullRequests, [pullRequest(1, "topic", B, { conclusion: "failure" })]);
  assert.equal(said(run(open, factsWith({ topic: B }), "pr", "view", "1")), `test ${B} first`);
  assert.equal(said(run(open, factsWith(), "pr", "view", "1")), "fatal: Needed a single revision");
});

test("a merged pull request stays as it was, whatever its branch does", () => {
  const merged = pullRequest(1, "topic", A, { lifecycle: mergedInto(C) });
  const viewed = run(forgeWith([merged], [check(A)]), factsWith(), "pr", "view", "1");
  assert.deepEqual(outputOf(viewed), { kind: "pull-request", pullRequest: merged });
});

test("pr ready takes a pull request out of draft", () => {
  const draft = forgeWith([pullRequest(1, "topic", A, { isDraft: true })], [check(A)]);
  assert.deepEqual(stateOf(run(draft, factsWith({ topic: A }), "pr", "ready", "1")).pullRequests, [pullRequest(1, "topic", A)]);
  assert.equal(said(run(draft, factsWith({ topic: A }), "pr", "ready", "4")), "no pull request found");
});

test("pr checks reports as rows when asked for JSON, and as text passes or is refused", () => {
  const failing = forgeWith([pullRequest(1, "topic", A, { conclusion: "failure" })], [check(A, "failure")]);
  const facts = factsWith({ topic: A });
  assert.deepEqual(outputOf(run(open, facts, "pr", "checks", "1")), { kind: "checks-passed" });
  assert.deepEqual(outputOf(run(failing, facts, "pr", "checks", "1", "--json", "name,bucket")), { kind: "check-rows", conclusion: "failure", pullRequest: pullRequest(1, "topic", A, { conclusion: "failure" }) });
  assert.equal(said(run(failing, facts, "pr", "checks", "1")), "unit\tfail\t0s");
});

test("pr list filters by state, head and base, and counts a merged pull request as closed", () => {
  const merged = pullRequest(1, "first", A, { lifecycle: mergedInto(C) });
  const state = forgeWith([merged, pullRequest(2, "second", B)], [check(A), check(B)]);
  const facts = factsWith({ second: B });
  const numbers = (...filters: readonly string[]): readonly number[] => {
    const output = outputOf(run(state, facts, "pr", "list", ...filters));
    return output.kind === "pull-requests" ? output.pullRequests.map((each) => each.number) : [];
  };
  assert.deepEqual([numbers(), numbers("--state", "all"), numbers("--state", "merged"), numbers("--state", "closed")], [[2], [1, 2], [1], [1]]);
  assert.deepEqual([numbers("--head", "second"), numbers("--head", "first"), numbers("--base", "dev"), numbers("--state", "all", "--base", "main")], [[2], [], [], [1, 2]]);
  assert.deepEqual([numbers("--state", "all", "--search", "FIRST in:title"), numbers("--state", "all", "--search", "third in:title"), numbers("--state", "all", "--limit", "1")], [[1], [], [1]]);
});

test("a closed pull request is listed as closed, stays as it was, and is not open", () => {
  const closed = pullRequest(1, "topic", A, { lifecycle: { kind: "closed", at: AT } });
  const state = forgeWith([closed], [check(A)]);
  const listed = (wanted: string) => outputOf(run(state, factsWith({ topic: B }), "pr", "list", "--state", wanted));
  assert.deepEqual([listed("closed"), listed("open"), listed("merged")], [{ kind: "pull-requests", pullRequests: [closed] }, { kind: "pull-requests", pullRequests: [] }, { kind: "pull-requests", pullRequests: [] }]);
});

test("a pull request whose branch conflicts with main is observed as conflicting, and as mergeable again once it does not", () => {
  const conflicted = stateOf(run(open, { ...factsWith({ topic: A }), conflicting: new Set(["topic"]) }, "pr", "view", "1"));
  assert.equal(conflicted.pullRequests[0]?.mergeable, "CONFLICTING");
  assert.equal(stateOf(run(conflicted, factsWith({ topic: A }), "pr", "view", "1")).pullRequests[0]?.mergeable, "MERGEABLE");
});

test("the landing query gives the pull request with the live tip of its base branch and what the query selected", () => {
  const moved = { ...factsWith({ topic: A }), tips: new Map([["main", C], ["topic", A]]) };
  const query = "query=query Q{repository{pullRequest{number}}}";
  assert.deepEqual(outputOf(run(open, moved, "api", "graphql", "-F", "number=1", "-f", query)), {
    kind: "landing-view",
    pullRequest: pullRequest(1, "topic", A),
    baseTip: C,
    selection: [{ name: "repository", fields: [{ name: "pullRequest", fields: [{ name: "number", fields: [] }] }] }],
  });
  assert.equal(said(run(open, moved, "api", "graphql", "-F", "number=5", "-f", query)), "no pull request found");
});

test("the merge gate's base read gives the pull request's base branch with its live tip, and changes nothing", () => {
  const moved = { ...factsWith({ topic: A }), tips: new Map([["main", C], ["topic", A]]) };
  const done = run(open, moved, ...baseArguments(1));
  assert.deepEqual(outputOf(done), { kind: "base-view", pullRequest: pullRequest(1, "topic", A), baseTip: C, rebaseTip: Maybe.nothing() });
  assert.equal(stateOf(done), open);
});

test("the merge gate's base read of a stacked head gives the tip of the branch it is rebased onto, or says the forge has no such branch", () => {
  const facts = { ...factsWith({ topic: A, release: B }), tips: new Map([["main", C], ["topic", A], ["release", B]]) };
  assert.deepEqual(outputOf(run(open, facts, ...baseArguments(1, "release"))), { kind: "base-view", pullRequest: pullRequest(1, "topic", A), baseTip: C, rebaseTip: Maybe.some(Maybe.some(B)) });
  assert.deepEqual(outputOf(run(open, facts, ...baseArguments(1, "gone"))), { kind: "base-view", pullRequest: pullRequest(1, "topic", A), baseTip: C, rebaseTip: Maybe.some(Maybe.nothing()) });
});

test("the merge gate's base read is refused for a pull request that does not exist or whose base branch is gone, and matches the number only", () => {
  assert.equal(said(run(open, factsWith({ topic: A }), ...baseArguments(5))), "no pull request found");
  const named = forgeWith([pullRequest(1, "7", A)], [check(A)]);
  assert.equal(said(run(named, factsWith({ "7": A }), ...baseArguments(7))), "no pull request found");
  const noMain = { ...factsWith({ topic: A }), tips: new Map([["topic", A]]) };
  assert.equal(said(run(open, noMain, ...baseArguments(1))), "fatal: Needed a single revision");
});

test("the merge gate's base read of a merged pull request still gives the live tip of its base branch", () => {
  const merged = forgeWith([pullRequest(1, "topic", A, { lifecycle: mergedInto(B) })], [check(A)]);
  const facts = { ...factsWith({}), tips: new Map([["main", B]]) };
  assert.deepEqual(outputOf(run(merged, facts, ...baseArguments(1))), { kind: "base-view", pullRequest: pullRequest(1, "topic", A, { lifecycle: mergedInto(B) }), baseTip: B, rebaseTip: Maybe.nothing() });
});
