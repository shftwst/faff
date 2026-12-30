import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../kernel/maybe.ts";
import { checkExcerpt, describeHistoryError, duplicateField, isFullCommitId, pairCasesWithSources, parseHistoryCases, parseHistorySources, pythonSplitLines } from "./history.ts";
import { errorOf, valueOf } from "./testing/samples.ts";

const BLOB = "line one\nline two\nline three\n";
const EXCERPT = { path: "src/a.txt", first: 2, last: 3, blob: "b".repeat(40) };

test("evidence must be the path, a line break, and exactly the named lines", () => {
  assert.ok(checkExcerpt("h1", 1, EXCERPT, { id: "E1", text: "src/a.txt\nline two\nline three" }, BLOB).isOk());
  const differs = { kind: "evidence-differs", caseId: "h1", evidence: 1, path: "src/a.txt", first: 2, last: 3 };
  assert.deepEqual(errorOf(checkExcerpt("h1", 1, EXCERPT, { id: "E1", text: "src/a.txt\nline two\nline 3" }, BLOB)), differs);
  assert.deepEqual(errorOf(checkExcerpt("h1", 1, EXCERPT, { id: "E1", text: "line two\nline three" }, BLOB)), differs);
  assert.deepEqual(errorOf(checkExcerpt("h1", 1, EXCERPT, { id: "E1", text: "src/a.txt\nline two\nline three\n" }, BLOB)), differs);
});

test("evidence must be named E and its position", () => {
  assert.equal(errorOf(checkExcerpt("h1", 2, EXCERPT, { id: "E1", text: "src/a.txt\nline two\nline three" }, BLOB)).kind, "evidence-differs");
});

test("a line range must lie inside the file, first line before last", () => {
  const invalid = { kind: "line-range-invalid", caseId: "h1", evidence: 1, path: "src/a.txt" };
  for (const [first, last] of [[0, 1], [3, 2], [2, 4], [4, 4]] as const) {
    assert.deepEqual(errorOf(checkExcerpt("h1", 1, { ...EXCERPT, first, last }, { id: "E1", text: "" }, BLOB)), invalid, `${first}-${last}`);
  }
  assert.ok(checkExcerpt("h1", 1, { ...EXCERPT, first: 3, last: 3 }, { id: "E1", text: "src/a.txt\nline three" }, BLOB).isOk());
});

test("lines are cut as Python's splitlines cuts them", () => {
  assert.deepEqual(pythonSplitLines("a\nb\r\nc\rd"), ["a", "b", "c", "d"]);
  assert.deepEqual(pythonSplitLines("a\n"), ["a"]);
  assert.deepEqual(pythonSplitLines("a\n\n"), ["a", ""]);
  assert.deepEqual(pythonSplitLines(""), []);
  assert.deepEqual(pythonSplitLines("a\fb\vc\u2028d\u0085e"), ["a", "b", "c", "d", "e"]);
});

test("a commit id is forty lower-case hex digits", () => {
  assert.deepEqual(["e373de2ecd3ab2047e6fc5b624b9cdb25b21af01", "e373de2", "E373DE2ECD3AB2047E6FC5B624B9CDB25B21AF01", "main"].map(isFullCommitId), [true, false, false, false]);
});

test("a field named twice in one object is found, and the same name in two objects is not", () => {
  assert.deepEqual(duplicateField('{"a": 1, "b": {"a": 2}, "c": [{"a": 3}, {"a": 4}]}'), Maybe.nothing());
  assert.deepEqual(duplicateField('{"a": 1, "b": 2, "a": 3}'), Maybe.some("a"));
  assert.deepEqual(duplicateField('{"x": {"commit": "1", "commit": "2"}}'), Maybe.some("commit"));
  assert.deepEqual(duplicateField('{"a": "a\\": 1, \\"a", "b": ["a", "a"]}'), Maybe.nothing());
  assert.deepEqual(duplicateField('{"caf\\u00e9": 1, "café": 2}'), Maybe.some("café"));
});

const CASES = [{ id: "h1", evidence: [{ id: "E1", text: "t" }] }, { id: "h2", evidence: [{ id: "E1", text: "t" }] }];
const SOURCES = { h1: { commit: "c".repeat(40), excerpts: [EXCERPT] }, h2: { commit: "c".repeat(40), excerpts: [EXCERPT] } };

test("the two history files are read, and each case is paired with its source", () => {
  const cases = valueOf(parseHistoryCases("history-cases.json", [{ ...CASES[0], claim: "ignored" }, CASES[1]]));
  const sources = valueOf(parseHistorySources("history-sources.json", SOURCES));
  const pairs = valueOf(pairCasesWithSources(cases, sources));
  assert.deepEqual(pairs.map(([historyCase, source]) => [historyCase.id, source.caseId, source.excerpts.length]), [["h1", "h1", 1], ["h2", "h2", 1]]);
});

test("case ids must be unique and the same set as the source ids", () => {
  const cases = valueOf(parseHistoryCases("history-cases.json", CASES));
  const sources = valueOf(parseHistorySources("history-sources.json", SOURCES));
  const mismatch = { kind: "case-ids-do-not-match-sources" };
  assert.deepEqual(errorOf(pairCasesWithSources([], [])), mismatch);
  assert.deepEqual(errorOf(pairCasesWithSources(cases.slice(0, 1), sources)), mismatch);
  assert.deepEqual(errorOf(pairCasesWithSources(cases, sources.slice(0, 1))), mismatch);
  assert.deepEqual(errorOf(pairCasesWithSources([...cases.slice(0, 1), ...cases.slice(0, 1)], sources)), mismatch);
});

test("a history file of the wrong shape is malformed, naming the file and the entry", () => {
  assert.deepEqual(errorOf(parseHistoryCases("history-cases.json", {})), { kind: "history-file-malformed", source: "history-cases.json", detail: "expected a list of cases" });
  assert.match(describeHistoryError(errorOf(parseHistoryCases("history-cases.json", [CASES[0], { id: "h2" }]))), /^history-cases.json: case 2 lacks/);
  assert.match(describeHistoryError(errorOf(parseHistorySources("history-sources.json", []))), /expected an object of sources/);
  assert.match(describeHistoryError(errorOf(parseHistorySources("history-sources.json", { h1: { commit: "c", excerpts: [{ ...EXCERPT, first: "2" }] } }))), /^history-sources.json: the source of h1 lacks/);
  assert.match(describeHistoryError(errorOf(parseHistorySources("history-sources.json", { h1: { commit: "c", excerpts: [{ ...EXCERPT, last: 2.5 }] } }))), /the source of h1 lacks/);
});

test("the errors read as the Python check's did", () => {
  assert.equal(describeHistoryError({ kind: "wrong-blob", caseId: "h1", evidence: 2, path: "src/a.txt" }), "h1 E2: wrong blob for src/a.txt");
  assert.equal(describeHistoryError({ kind: "evidence-differs", caseId: "h1", evidence: 1, path: "src/a.txt", first: 2, last: 3 }), "h1 E1: evidence differs from src/a.txt:2-3");
  assert.equal(describeHistoryError({ kind: "not-a-commit", caseId: "h1", commit: "abc" }), "h1: abc is not a commit");
});
