import assert from "node:assert/strict";
import { test } from "node:test";
import { digestOf } from "./hashes.ts";
import { HASHES } from "./testing/samples.ts";

test("a digest is the SHA-256 of the canonical text, so the order of fields does not change it", () => {
  assert.equal(digestOf({ a: 1, b: "x" }, HASHES), digestOf({ b: "x", a: 1 }, HASHES));
  // sha256 of the bytes {"a":1,"b":"x"}
  assert.equal(digestOf({ b: "x", a: 1 }, HASHES), HASHES.sha256Hex('{"a":1,"b":"x"}'));
  assert.notEqual(digestOf(["a", "b"], HASHES), digestOf(["b", "a"], HASHES));
});
