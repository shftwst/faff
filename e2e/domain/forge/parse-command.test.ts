import assert from "node:assert/strict";
import { test } from "node:test";
import { Nothing, Some } from "../../kernel/maybe.ts";
import type { ForgeCommand } from "./command.ts";
import { describeForgeError } from "./forge-error.ts";
import { selects } from "./graphql-selection.ts";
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
  assert.deepEqual(parsed("api", "-i", `repos/fixture/timer-kit/contents/.faff/anchors/run/KIT-17/run-ledger.json?ref=${SHA}`), { kind: "contents", path: ".faff/anchors/run/KIT-17/run-ledger.json", ref: SHA });
  assert.deepEqual(parsed("api", "repos/fixture/timer-kit/contents?ref=topic"), { kind: "contents", path: "", ref: "topic" });
  assert.deepEqual(parsed("api", "repos/fixture/timer-kit/contents/package.json"), { kind: "contents", path: "package.json", ref: "main" });
});

test("only the REST route that merges a pull request is a merge, not any call that mentions the word", () => {
  assert.deepEqual(parsed("api", "-X", "PUT", "repos/fixture/timer-kit/pulls/3/merge"), { kind: "merge-route", number: "3" });
  assert.equal(parsed("api", "repos/fixture/timer-kit/merges"), "unsupported qualification forge operation api repos/fixture/timer-kit/merges");
  assert.equal(parsed("api", "repos/fixture/timer-kit/merges", "-f", "head=merge-me"), "the faff test forge does not support request fields on a REST route (gh would send them as a POST)");
  assert.equal(parsed("api", "-X", "DELETE", "repos/fixture/timer-kit/contents/a"), "the faff test forge does not support gh api with the method DELETE");
  assert.equal(parsed("api", "repos/fixture/timer-kit/contentsmerge"), "unsupported qualification forge operation api repos/fixture/timer-kit/contentsmerge");
});

const SELECTION = [{ name: "repository", fields: [{ name: "pullRequest", fields: [{ name: "headRef", fields: [{ name: "name", fields: [] }] }, { name: "baseRef", fields: [{ name: "name", fields: [] }] }] }] }];
const FAFF_QUERY =
  "query FaffLanding($owner:String!,$repo:String!,$number:Int!){repository(owner:$owner,name:$repo){nameWithOwner pullRequest(number:$number){" +
  "number state headRefName headRefOid headRef{name target{... on Commit{oid}}} baseRefName baseRef{name target{... on Commit{oid}}} mergeStateStatus mergeable reviewDecision}}}";

test("a GraphQL query for a numbered pull request is read for what it selects, and what the stand-in does not hold is refused by name", () => {
  assert.deepEqual(parsed("api", "graphql", "-F", "owner={owner}", "-F", "number=2", "-f", `query=${QUERY}`), { kind: "landing-query", number: "2", selection: SELECTION });
  const faffs = parseCommand(["api", "graphql", "-F", "owner={owner}", "-F", "repo={repo}", "-F", "number=7", "-f", `query=${FAFF_QUERY}`]).unwrapOr((error) => assert.fail(describeForgeError(error)));
  assert.equal(faffs.kind === "landing-query" && selects(faffs.selection, ["repository", "pullRequest", "baseRef", "target", "oid"]), true, "the query faff sends (land-record-plan.js) is answered, with the fragment on Commit read through");
  assert.equal(parsed("api", "graphql", "-F", "number=2", "-f", "query=query Other{viewer{login}}"), "the faff test forge does not support the GraphQL field viewer");
  assert.equal(parsed("api", "graphql", "-F", "number=2", "-f", "query=query Q{repository{pullRequest{additions}}}"), "the faff test forge does not support the GraphQL field repository.pullRequest.additions");
  assert.equal(parsed("api", "graphql", "-F", "number=2", "-f", "query=query Q{repository{pullRequest{headRef}}}"), "the faff test forge does not support the GraphQL field repository.pullRequest.headRef without a selection");
  assert.equal(parsed("api", "graphql", "-F", "number=2", "-f", "query=mutation M{x}"), "the faff test forge does not support a GraphQL operation other than a query");
  assert.equal(parsed("api", "graphql", "-F", "number=2", "-f", "query=query Q{repository{pullRequest{number}"), "the faff test forge does not support this GraphQL query (a selection is not closed)");
  assert.equal(parsed("api", "graphql", "-F", "number=two", "-f", `query=${QUERY}`), "the faff test forge does not support a GraphQL query without a whole number in its number variable");
  assert.equal(parsed("api", "graphql", "-F", "owner=someone", "-F", "number=2", "-f", `query=${QUERY}`), "the faff test forge does not support a GraphQL query about a repository other than fixture/timer-kit");
  assert.equal(parsed("api", "graphql", "-F", "number=2", "-F", "after=x", "-f", `query=${QUERY}`), "the faff test forge does not support the GraphQL variable in after=x");
  assert.equal(parsed("api", "graphql", "--paginate", "-F", "number=2", "-f", `query=${QUERY}`), "the faff test forge does not support --paginate on gh api graphql");
});

test("an option the real gh does not have is refused in gh's words, and one it has that is not modelled is refused by name", () => {
  assert.equal(parsed("api", "-I", "repos/fixture/timer-kit/contents/a"), "unknown shorthand flag: 'I' in -I");
  assert.equal(parsed("api", "--json", "x", "user"), "unknown flag: --json");
  assert.equal(parsed("pr", "view", "1", "--jq"), "flag needs an argument: --jq");
  assert.equal(parsed("pr", "view", "1", "--comments"), "the faff test forge does not support --comments on gh pr view");
  assert.equal(parsed("api", "--slurp", "user"), "the faff test forge does not support --slurp on gh api");
  assert.equal(parsed("pr", "create", "--fill"), "the faff test forge does not support --fill on gh pr create");
  assert.equal(parsed("pr", "merge", "2", "--rebase"), "the faff test forge does not support --rebase on gh pr merge");
  assert.equal(parsed("pr", "merge", "2", "--auto", "--squash"), "the faff test forge does not support --auto on gh pr merge");
  assert.equal(parsed("pr", "merge", "2"), "--merge, --rebase, or --squash required when not running interactively");
  assert.equal(parsed("pr", "merge", "2", "--squash", "--merge"), "the faff test forge does not support a merge with both --squash and --merge");
  assert.equal(parsed("pr", "list", "--state", "draft"), 'invalid argument "draft" for "-s, --state" flag: valid values are {open|closed|merged|all}');
  assert.equal(parsed("pr", "list", "--limit", "0"), "invalid limit: 0");
  assert.equal(parsed("pr", "list", "--search", "is:open author:me"), 'the faff test forge does not support --search other than "<text> in:title" (is:open author:me)');
  assert.equal(parsed("pr", "view", "1", "--repo", "someone/else"), "the faff test forge does not support a repository other than fixture/timer-kit (--repo someone/else)");
  assert.equal(parsed("repo", "view", "someone/else"), "the faff test forge does not support a repository other than fixture/timer-kit (someone/else)");
  assert.equal(parsed("auth", "status", "--show-token"), "the faff test forge does not support --show-token on gh auth status");
});

test("an option may be written with = and a repository may be named when it is the fixture's", () => {
  assert.deepEqual(parsed("pr", "view", "2", "--repo=fixture/timer-kit", "--json=state"), { kind: "pr-view", selector: "2" });
  assert.deepEqual(parsed("pr", "checks", "2", "--watch", "--interval", "15", "-R", "fixture/timer-kit"), { kind: "pr-checks", selector: "2", asJson: false });
  assert.deepEqual(parsed("repo", "view", "fixture/timer-kit", "--json", "defaultBranchRef"), { kind: "repository-view" });
  assert.deepEqual(parsed("pr", "create", "--draft=false", "--title", "T"), { kind: "pr-create", head: "none", base: "main", title: "T", body: { kind: "inline", text: "" }, isDraft: false });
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
  assert.deepEqual(parsed("pr", "list", "--head", "topic", "--state", "all", "--json", "number"), { kind: "pr-list", state: "ALL", head: "topic", base: "none", titleWords: "none", limit: 30 });
  assert.deepEqual(parsed("pr", "list", "--search", "KIT-17 in:title", "--state", "all", "-L", "5"), { kind: "pr-list", state: "ALL", head: "none", base: "none", titleWords: "KIT-17", limit: 5 });
  assert.deepEqual(parsed("pr", "list", "-B", "main"), { kind: "pr-list", state: "OPEN", head: "none", base: "main", titleWords: "none", limit: 30 });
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
