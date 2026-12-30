import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../../kernel/maybe.ts";
import { pythonJson } from "./python-json.ts";

test("objects and lists are written with a space after each comma and colon, in the order given", () => {
  assert.equal(pythonJson({ b: 1, a: [1, "two", true, false], empty: {}, none: [] }), '{"b": 1, "a": [1, "two", true, false], "empty": {}, "none": []}');
});

test("every character outside printable ASCII is written as an escape, as Python does by default", () => {
  assert.equal(pythonJson("café über naïve \u007f"), '"caf\\u00e9 \\u00fcber na\\u00efve \\u007f"');
  assert.equal(pythonJson("tab\there \"quoted\" back\\slash\n"), '"tab\\there \\"quoted\\" back\\\\slash\\n"');
  assert.equal(pythonJson("\u{1d11e}"), '"\\ud834\\udd1e"');
});

test("a Maybe is written as its value or as null, at any depth", () => {
  assert.equal(pythonJson({ parentId: Maybe.nothing(), mergeCommit: Maybe.some({ oid: "abc" }), list: [Maybe.some(1), Maybe.nothing()] }), '{"parentId": null, "mergeCommit": {"oid": "abc"}, "list": [1, null]}');
});

test("what JSON cannot hold is written as null, and a field with no value is left out", () => {
  assert.equal(pythonJson({ nan: Number.NaN, gone: undefined, nothing: null }), '{"nan": null, "nothing": null}');
});

test("the text is JSON that parses back to the same value", () => {
  const value = { issues: [{ id: "KIT-17", labels: ["faff-automate"], priority: 2.5, title: "Clamp négatif" }], pageInfo: { hasNextPage: false } };
  assert.deepEqual(JSON.parse(pythonJson(value)), value);
});
