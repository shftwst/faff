import assert from "node:assert/strict";
import { test } from "node:test";
import { NodeHashes } from "./node-hashes.ts";

const hashes = new NodeHashes();

test("the digest of a text is the digest of its UTF-8 bytes, in lower-case hex", () => {
  // sha256 of the three bytes "abc"
  assert.equal(hashes.sha256Hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  assert.equal(hashes.sha256HexOfBytes(new TextEncoder().encode("é")), hashes.sha256Hex("é"));
  assert.notEqual(hashes.sha256HexOfBytes(Uint8Array.from([0xff])), hashes.sha256Hex("�"));
});

test("SHA-512 gives 64 bytes", () => {
  assert.equal(hashes.sha512(Uint8Array.from([1, 2, 3])).length, 64);
});
