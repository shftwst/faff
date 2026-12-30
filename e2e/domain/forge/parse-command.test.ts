import assert from "node:assert/strict";
import { test } from "node:test";
import { Nothing, Some } from "../../kernel/maybe.ts";
import type { ForgeCommand } from "./command.ts";
import { describeForgeError } from "./forge-error.ts";
import { invocationOf, parseCommand } from "./parse-command.ts";

const shown = (value: unknown): unknown => (value instanceof Some ? value.value : value instanceof Nothing ? "none" : value);

/** The command with each Maybe shown as its value or the word "none", or the refusal's words. */
const parsed = (...args: readonly string[]): unknown =>
  parseCommand(args).match({
    ok: (command: ForgeCommand): unknown => Object.fromEntries(Object.entries(command).map(([field, value]) => [field, shown(value)])),
    err: describeForgeError,
  });

const SHA = "a".repeat(40);
const OTHER = "b".repeat(40);
const QUERY = "query FaffLanding($number:Int!){repository{pullRequest(number:$number){headRef{name} baseRef{name}}}}";

test("the fixed questions parse from the command or from the REST route that asks the same", () => {
  assert.deepEqual(parsed("auth", "status"), { kind: "auth-status" });
  assert.deepEqual(parsed("repo", "view", "--json", "nameWithOwner"), { kind: "repository-view" });
  assert.deepEqual(parsed("api", "repos/{owner}/{repo}"), { kind: "repository-view" });
  assert.deepEqual(parsed("api", "/repos/fixture/timer-kit/"), { kind: "repository-view" });
  assert.deepEqual(parsed("api", "user", "--jq", ".login"), { kind: "viewer" });
  assert.deepEqual(parsed("api", "repos/fixture/timer-kit/rules/branches/main"), { kind: "branch-rules" });
});

test("the routes about a commit carry the commit, and a comparison both ends", () => {
  assert.deepEqual(parsed("api", "--paginate", `repos/fixture/timer-kit/commits/${SHA}/check-runs?per_page=100`), { kind: "check-runs", revision: SHA });
  assert.deepEqual(parsed("api", `repos/fixture/timer-kit/commits/${SHA}/status`), { kind: "commit-status", revision: SHA });
  assert.deepEqual(parsed("api", `repos/{owner}/{repo}/compare/${SHA}...${OTHER}`), { kind: "compare", base: SHA, head: OTHER });
});

test("a contents route carries the path and the ref, which is main when none is given", () => {
  assert.deepEqual(parsed("api", "-I", `repos/fixture/timer-kit/contents/.faff/anchors/run/KIT-17/run-ledger.json?ref=${SHA}`), { kind: "contents", path: ".faff/anchors/run/KIT-17/run-ledger.json", ref: SHA });
  assert.deepEqual(parsed("api", "repos/fixture/timer-kit/contents?ref=topic"), { kind: "contents", path: "", ref: "topic" });
  assert.deepEqual(parsed("api", "repos/fixture/timer-kit/contents/package.json"), { kind: "contents", path: "package.json", ref: "main" });
});

test("only the REST route that merges a pull request is a merge, not any call that mentions the word", () => {
  assert.deepEqual(parsed("api", "-X", "PUT", "repos/fixture/timer-kit/pulls/3/merge"), { kind: "merge-route", number: "3" });
  assert.equal(parsed("api", "repos/fixture/timer-kit/merges", "-f", "head=merge-me"), "unsupported qualification forge operation api repos/fixture/timer-kit/merges -f");
  assert.equal(parsed("api", "repos/fixture/timer-kit/contentsmerge"), "unsupported qualification forge operation api repos/fixture/timer-kit/contentsmerge");
});

test("the one GraphQL query is faff's landing query for a numbered pull request", () => {
  assert.deepEqual(parsed("api", "graphql", "-F", "owner={owner}", "-F", "number=2", "-f", `query=${QUERY}`), { kind: "landing-query", number: "2" });
  assert.equal(parsed("api", "graphql", "-F", "number=2", "-f", "query=query Other{viewer{login}}"), "expected the landing ref query");
  assert.equal(parsed("api", "graphql", "-F", "number=two", "-f", `query=${QUERY}`), "expected the landing ref query");
});

test("pr create reads its flags in long and short form, and where the body comes from", () => {
  assert.deepEqual(parsed("pr", "create", "--head", "topic", "--base", "main", "--title", "A title", "--body", "A body", "--draft"), {
    kind: "pr-create",
    head: "topic",
    base: "main",
    title: "A title",
    body: { kind: "inline", text: "A body" },
    isDraft: true,
  });
  assert.deepEqual(parsed("pr", "create", "-H", "topic", "-B", "dev", "-t", "T", "-F", "body.md"), { kind: "pr-create", head: "topic", base: "dev", title: "T", body: { kind: "file", path: "body.md" }, isDraft: false });
  assert.deepEqual(parsed("pr", "create", "--body-file", "-"), { kind: "pr-create", head: "none", base: "main", title: "none", body: { kind: "standard-input" }, isDraft: false });
});

test("the commands about one pull request take a selector, or none for the current branch", () => {
  assert.deepEqual(parsed("pr", "view", "2", "--json", "state"), { kind: "pr-view", selector: "2" });
  assert.deepEqual(parsed("pr", "view", "--json", "state"), { kind: "pr-view", selector: "none" });
  assert.deepEqual(parsed("pr", "ready", "topic"), { kind: "pr-ready", selector: "topic" });
  assert.deepEqual(parsed("pr", "checks", "2", "--json", "name,bucket"), { kind: "pr-checks", selector: "2", asJson: true });
  assert.deepEqual(parsed("pr", "checks", "2", "--watch"), { kind: "pr-checks", selector: "2", asJson: false });
});

test("pr merge reads the head it is pinned to, the strategy and whether the branch goes", () => {
  assert.deepEqual(parsed("pr", "merge", "2", "--squash", "--delete-branch", "--match-head-commit", SHA), { kind: "pr-merge", selector: "2", matchHeadCommit: SHA, strategy: "squash", deleteBranch: true });
  assert.deepEqual(parsed("pr", "merge", "2", "--merge"), { kind: "pr-merge", selector: "2", matchHeadCommit: "none", strategy: "merge", deleteBranch: false });
});

test("pr list reads its filters, with open as the state when none is given", () => {
  assert.deepEqual(parsed("pr", "list", "--head", "topic", "--state", "all", "--json", "number"), { kind: "pr-list", state: "ALL", head: "topic", base: "none" });
  assert.deepEqual(parsed("pr", "list", "-B", "main"), { kind: "pr-list", state: "OPEN", head: "none", base: "main" });
});

test("anything else is unsupported, named by its first three arguments", () => {
  assert.equal(parsed("pr", "close", "3", "--delete-branch"), "unsupported qualification forge operation pr close 3");
  assert.equal(parsed("issue", "list"), "unsupported qualification forge operation issue list");
  assert.equal(parsed("api", "repos/fixture/other/contents/x"), "unsupported qualification forge operation api repos/fixture/other/contents/x");
  assert.equal(parsed(), "unsupported qualification forge operation ");
});

test("the call log records the first two arguments and, for an api call, the route without its query", () => {
  const logged = (...args: readonly string[]) => {
    const { operation, endpoint } = invocationOf(args);
    return [operation, endpoint.unwrapOr("none")];
  };
  assert.deepEqual(logged("api", "--paginate", `/repos/{owner}/{repo}/commits/${SHA}/check-runs?per_page=100`), [["api", "--paginate"], `repos/fixture/timer-kit/commits/${SHA}/check-runs`]);
  assert.deepEqual(logged("pr", "merge", "2", "--squash"), [["pr", "merge"], "none"]);
  assert.deepEqual(logged("api", "graphql"), [["api", "graphql"], "none"]);
});
