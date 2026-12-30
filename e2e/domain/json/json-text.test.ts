import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../kernel/maybe.ts";
import { CANONICAL, COMPACT, FILE, PRINTED, READABLE, WIRE, jsonFile, jsonLine, jsonText } from "./json-text.ts";

const VALUE = { b: [1, "é"], a: { y: Maybe.nothing<number>(), x: Maybe.some(0.5) }, empty: [], none: {} };

test("each layout writes the same value in the form Python's json.dumps gave it", () => {
  assert.equal(jsonText(VALUE, COMPACT), '{"b":[1,"é"],"a":{"y":null,"x":0.5},"empty":[],"none":{}}');
  assert.equal(jsonText(VALUE, CANONICAL), '{"a":{"x":0.5,"y":null},"b":[1,"é"],"empty":[],"none":{}}');
  assert.equal(jsonText(VALUE, WIRE), '{"b": [1, "\\u00e9"], "a": {"y": null, "x": 0.5}, "empty": [], "none": {}}');
  assert.equal(jsonText(VALUE, READABLE), '{"b": [1, "é"], "a": {"y": null, "x": 0.5}, "empty": [], "none": {}}');
  assert.equal(jsonText(VALUE, FILE), '{\n  "b": [\n    1,\n    "é"\n  ],\n  "a": {\n    "y": null,\n    "x": 0.5\n  },\n  "empty": [],\n  "none": {}\n}');
  assert.equal(jsonText({ note: "é" }, PRINTED), '{\n  "note": "\\u00e9"\n}');
});

test("text is escaped as Python escaped it: control characters always, other characters only when ASCII is asked for", () => {
  assert.equal(jsonText('a"b\\c\n\t\u0001', COMPACT), '"a\\"b\\\\c\\n\\t\\u0001"');
  assert.equal(jsonText("\u007f\u2028😀", COMPACT), '"\u007f\u2028😀"');
  assert.equal(jsonText("\u007f\u2028😀", WIRE), '"\\u007f\\u2028\\ud83d\\ude00"');
});

test("a kept file is the indented text with a newline, and a line of a file of lines is the compact text with one", () => {
  assert.equal(jsonFile({ a: [Maybe.nothing<string>()] }), '{\n  "a": [\n    null\n  ]\n}\n');
  assert.equal(jsonFile({ a: [Maybe.nothing<string>()], b: "é" }), `${JSON.stringify({ a: [null], b: "é" }, null, 2)}\n`);
  assert.equal(jsonLine({ a: 1, b: Maybe.some("x") }), '{"a":1,"b":"x"}\n');
});

test("a whole-valued number is written without a decimal point, and a fraction as JavaScript writes it", () => {
  assert.equal(jsonText([1, 1.0, 0, 0.065, 1e21, 0.00001], COMPACT), "[1,1,0,0.065,1e+21,0.00001]");
});
