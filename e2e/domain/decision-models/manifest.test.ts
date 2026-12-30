import assert from "node:assert/strict";
import { test } from "node:test";
import { answerKeyDocument, parseAnswerKey } from "./answer-key.ts";
import { FILE, jsonText } from "../json/json-text.ts";
import { manifestDocument, parseManifest } from "./manifest.ts";
import { prepareStudy } from "./prepare.ts";
import { HASHES, errorOf, reviewCase, valueOf } from "./testing/samples.ts";

const STUDY = valueOf(prepareStudy([{ name: "cases", cases: [reviewCase("c1", "g1", "supported"), reviewCase("c2", "g2", "contradicted"), reviewCase("c3", "g3", "insufficient")] }], "seed", HASHES));

/** The packets file as it is on disk, read back as JSON a test may change. */
const manifestJson = (): { schema: number; key_digest: string; packets: Record<string, Record<string, unknown>> } => JSON.parse(jsonText(manifestDocument(STUDY.manifest), FILE));
const keyJson = (): { schema: number; suite: string; keys: Record<string, Record<string, unknown>> } => JSON.parse(jsonText(answerKeyDocument(STUDY.key), FILE));
const firstId = STUDY.manifest.packets[0]?.id ?? "";

test("the packets file and the key read back as what was written", () => {
  assert.deepEqual(valueOf(parseManifest("packets.json", manifestJson(), HASHES)), STUDY.manifest);
  assert.deepEqual(valueOf(parseAnswerKey("key.json", keyJson())), STUDY.key);
});

test("the packets file has schema 1, the key digest, then the packets under their ids", () => {
  const written = manifestJson();
  assert.deepEqual(Object.keys(written), ["schema", "key_digest", "packets"]);
  assert.deepEqual([written.schema, written.key_digest], [1, STUDY.manifest.keyDigest]);
  assert.deepEqual(Object.keys(written.packets), STUDY.manifest.packets.map((entry) => entry.id));
  assert.deepEqual(Object.keys(keyJson().keys[STUDY.key.rows[0]?.packetId ?? ""] ?? {}), ["id", "group", "expected", "basis", "corpus", "split"]);
});

test("a packet changed after it was prepared no longer matches its hash", () => {
  const changed = manifestJson();
  changed.packets[firstId] = { ...changed.packets[firstId], claim: `${String(changed.packets[firstId]?.["claim"])} More.` };
  assert.deepEqual(errorOf(parseManifest("packets.json", changed, HASHES)), { kind: "packet-hash-mismatch", source: "packets.json", packetId: firstId });
});

test("a packet given a field beyond the public four is refused, though its public fields still hash to its id", () => {
  const leaked = manifestJson();
  leaked.packets[firstId] = { ...leaked.packets[firstId], expected: "supported" };
  assert.deepEqual(errorOf(parseManifest("packets.json", leaked, HASHES)), { kind: "packet-hash-mismatch", source: "packets.json", packetId: firstId });
  const inEvidence = manifestJson();
  inEvidence.packets[firstId] = { ...inEvidence.packets[firstId], evidence: [{ id: "E1", text: "what was observed for c1", grader: "hidden" }] };
  assert.equal(errorOf(parseManifest("packets.json", inEvidence, HASHES)).kind, "packet-hash-mismatch");
});

test("a packets file of the wrong shape is malformed, and the error says how", () => {
  const detailOf = (json: unknown) => {
    const error = errorOf(parseManifest("packets.json", json, HASHES));
    return error.kind === "manifest-malformed" ? error.detail : error.kind;
  };
  assert.equal(detailOf([]), "it is not an object");
  assert.equal(detailOf({ ...manifestJson(), schema: 2 }), "its schema is not 1");
  assert.equal(detailOf({ schema: 1, packets: manifestJson().packets }), "it has no key_digest");
  assert.equal(detailOf({ ...manifestJson(), packets: {} }), "it holds no packets");
  assert.equal(detailOf({ ...manifestJson(), note: "added by hand" }), "it has a field this harness does not know (note)");
  assert.equal(detailOf({ ...manifestJson(), packets: { abc: { question: "q", claim: "c", evidence: [], options: { supported: "s", contradicted: "c" } } } }), "packet abc lacks a question, the three options, a claim or evidence");
});

test("an answer key of the wrong shape is malformed", () => {
  const detailOf = (json: unknown) => errorOf(parseAnswerKey("key.json", json)).detail;
  const row = Object.values(keyJson().keys)[0] ?? {};
  assert.equal(detailOf("text"), "it is not an object");
  assert.equal(detailOf({ ...keyJson(), schema: 3 }), "its schema is not 1");
  assert.equal(detailOf({ schema: 1, keys: keyJson().keys }), "it has no suite");
  assert.equal(detailOf({ ...keyJson(), keys: {} }), "it holds no keys");
  for (const broken of [{ ...row, expected: "changed" }, { ...row, split: "test" }, { ...row, extra: 1 }, { id: "c1" }]) {
    assert.match(detailOf({ ...keyJson(), keys: { p1: broken } }), /^the key for packet p1 is not exactly/);
  }
});
