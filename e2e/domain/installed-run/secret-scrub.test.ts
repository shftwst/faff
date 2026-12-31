import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../kernel/maybe.ts";
import { describeKeptFilesFault, historyFault, isSweptFile, redactDocument, redactText, secretsIn } from "./secret-scrub.ts";

test("the secrets are the values of the named variables that are set and not empty", () => {
  const environment = new Map([["TOKEN", "t0ken"], ["KEY", ""], ["OTHER", "not a secret"]]);
  assert.deepEqual(secretsIn(environment, ["TOKEN", "KEY", "ABSENT"]), ["t0ken"]);
});

test("every occurrence of every secret is replaced, and a secret is not read as a pattern", () => {
  assert.equal(redactText("a k$1 b k$1 c t0ken", ["k$1", "t0ken"]), "a [redacted] b [redacted] c [redacted]");
  assert.equal(redactText("nothing here", []), "nothing here");
});

test("a document is redacted in its texts and its keys, at any depth, and its other values are kept", () => {
  const document = { result: "said key-1", count: 3, nested: [{ "key-1": true, note: Maybe.some("key-1 again"), none: Maybe.nothing<string>() }] };
  assert.deepEqual(JSON.parse(JSON.stringify(redactDocument(document, ["key-1"]), (_key, value) => (value?.kind === "some" ? value.value : value?.kind === "nothing" ? null : value))), {
    result: "said [redacted]",
    count: 3,
    nested: [{ "[redacted]": true, note: "[redacted] again", none: null }],
  });
});

test("a file inside a git folder is not swept, and any other file is", () => {
  assert.deepEqual([["tracker.json"], ["repo", ".faff", "runs", "r", "note.md"], ["repo", ".git", "config"], ["origin.git", "objects", "ab"], ["worktrees", "kit-17", ".git"]].map(isSweptFile), [true, true, false, false, false]);
});

test("a secret found in any history is the fault, ahead of a search that did not run, and clean or absent histories are no fault", () => {
  const clean = { kind: "clean", repository: "repo/.git" } as const;
  const failed = { kind: "not-established", repository: "origin.git", detail: "git exited with 128" } as const;
  assert.equal(historyFault([clean, { kind: "no-repository", repository: "origin.git" }]).isNothing(), true);
  assert.equal(historyFault([clean, failed]).map(describeKeptFilesFault).unwrapOr(""), "the git history of origin.git could not be searched for secrets (git exited with 128), so it is not known to be clean");
  assert.equal(historyFault([failed, { kind: "holds-secret", repository: "repo/.git" }]).map(describeKeptFilesFault).unwrapOr(""), "a secret is in the git history of repo/.git");
});
