// The three ways a record can fail to parse, shown once on the reader every parser is built from.

import assert from "node:assert/strict";
import { test } from "node:test";
import { anInstant, parseInstant } from "./instant.ts";
import { JsonFields, parseDocument } from "../json/parse.ts";
import { describeParseError } from "../json/parse-error.ts";
import { errorOf } from "./testing/parse-results.ts";
import { aCount, aText, aTextList, aTextMap, anInteger } from "../json/shapes.ts";


test("text that is not JSON is an error that names the source", () => {
  const error = errorOf(parseDocument("forge.json", "{"));
  assert.deepEqual(error, { kind: "not-json", source: "forge.json" });
});

test("a document that is not an object is a wrong-type error", () => {
  assert.deepEqual(errorOf(parseDocument("forge.json", "[1]")), { kind: "wrong-type", source: "forge.json", field: "the document", expected: "an object" });
});

test("a required field that is absent or null is a missing-field error that names its path", () => {
  const fields = parseDocument("run-ledger.json", '{"owner":{"status":null}}');
  const status = fields.andThen((ledger) => ledger.child("owner", (owner) => owner.required("status", aText)));
  assert.deepEqual(errorOf(status), { kind: "missing-field", source: "run-ledger.json", field: "owner.status" });
});

test("a field in the wrong shape is a wrong-type error, required or optional", () => {
  const fields = parseDocument("tracker.json", '{"operations":[{"ok":"yes"}]}');
  const error = errorOf(fields.andThen((tracker) => tracker.children("operations", (operation) => operation.optional("ok", anInteger))));
  assert.deepEqual(error, { kind: "wrong-type", source: "tracker.json", field: "operations[0].ok", expected: "a whole number" });
  assert.equal(describeParseError({ kind: "wrong-type", source: "tracker.json", field: "operations[0].ok", expected: "a whole number" }), "tracker.json: operations[0].ok is not a whole number");
});

test("an optional field that is absent or null is Nothing, and a nested one is Nothing when its parent is absent", () => {
  const fields = JsonFields.of("x.json", { a: null, owner: { status: "done" } });
  assert.equal(fields.andThen((f) => f.optional("a", aText)).map((value) => value.isNothing()).unwrapOr(() => false), true);
  assert.equal(fields.andThen((f) => f.optional("b", aText)).map((value) => value.isNothing()).unwrapOr(() => false), true);
  assert.equal(fields.andThen((f) => f.optionalWithin("owner", "status", aText)).map((value) => value.unwrapOr("")).unwrapOr(() => ""), "done");
  assert.equal(fields.andThen((f) => f.optionalWithin("nobody", "status", aText)).map((value) => value.isNothing()).unwrapOr(() => false), true);
});

test("the shapes accept what they name and nothing else", () => {
  assert.equal(aCount.narrow(3).unwrapOr(-1), 3);
  assert.equal(aCount.narrow(-1).isNothing(), true);
  assert.equal(anInteger.narrow(1.5).isNothing(), true);
  assert.deepEqual(aTextList.narrow(["a", "b"]).unwrapOr([]), ["a", "b"]);
  assert.equal(aTextList.narrow(["a", 1]).isNothing(), true);
  assert.deepEqual([...aTextMap.narrow({ a: "x" }).unwrapOr(new Map())], [["a", "x"]]);
  assert.equal(aTextMap.narrow({ a: 1 }).isNothing(), true);
  assert.equal(anInstant.narrow("yesterday").isNothing(), true);
});

test("a time is read with its zone, to the microsecond", () => {
  assert.equal(parseInstant("2026-11-01T00:00:01+00:00").unwrapOr(0), Date.UTC(2026, 10, 1, 0, 0, 1) / 1000);
  assert.equal(parseInstant("2026-11-01T00:00:01.250Z").unwrapOr(0), Date.UTC(2026, 10, 1, 0, 0, 1) / 1000 + 0.25);
  assert.equal(parseInstant("2026-11-01T02:00:00+02:00").unwrapOr(0), Date.UTC(2026, 10, 1) / 1000);
  assert.equal(parseInstant("2026-10-31T19:30:00-0430").unwrapOr(0), Date.UTC(2026, 10, 1) / 1000);
  assert.equal(parseInstant("2026-11-01T00:00:01").isNothing(), true);
  assert.equal(parseInstant("unknown").isNothing(), true);
  // A date or time of day that does not exist names no moment; it must not roll into the next one.
  for (const text of ["2026-02-30T00:00:00Z", "2026-13-01T00:00:00Z", "2026-11-01T25:00:00Z", "2026-11-01T00:61:00Z"]) assert.equal(parseInstant(text).isNothing(), true, text);
  assert.equal(parseInstant("2028-02-29T00:00:00Z").isSome(), true);
});
