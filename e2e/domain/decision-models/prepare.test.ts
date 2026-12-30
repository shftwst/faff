import assert from "node:assert/strict";
import { test } from "node:test";
import { keyDigest } from "./answer-key.ts";
import { parseCases } from "./case.ts";
import { digestOf } from "./hashes.ts";
import { OPTION_DEFINITIONS, QUESTION } from "./label.ts";
import { suiteDigest } from "./manifest.ts";
import { packetDocument, packetId } from "./packet.ts";
import { calibrationGroups, corpusNameOf, prepareStudy } from "./prepare.ts";
import { pythonShuffled } from "./shuffle.ts";
import { HASHES, caseRow, errorOf, reviewCase, valueOf } from "./testing/samples.ts";

const CASES = [
  reviewCase("c1", "g1", "supported"),
  reviewCase("c2", "g1", "contradicted"),
  reviewCase("c3", "g2", "insufficient"),
  reviewCase("c4", "g3", "supported"),
  reviewCase("c5", "g4", "contradicted"),
  reviewCase("c6", "g5", "insufficient"),
  reviewCase("c7", "g6", "supported"),
];

test("a case file is read into cases, and extra fields of a case are ignored", () => {
  const rows = [{ ...caseRow(reviewCase("c1", "g1", "supported")), note: "ignored" }];
  assert.deepEqual(valueOf(parseCases("cases.json", rows)), [reviewCase("c1", "g1", "supported")]);
});

test("each way a case file can be wrong is its own error, naming the file and the case", () => {
  const good = caseRow(reviewCase("c1", "g1", "supported"));
  const invalid = (row: unknown) => errorOf(parseCases("cases.json", [good, row]));
  assert.deepEqual(errorOf(parseCases("cases.json", [])), { kind: "not-a-case-list", source: "cases.json" });
  assert.deepEqual(errorOf(parseCases("cases.json", { cases: [] })), { kind: "not-a-case-list", source: "cases.json" });
  assert.deepEqual(invalid("text"), { kind: "case-invalid", source: "cases.json", position: 2, problem: { kind: "not-an-object" } });
  for (const field of ["id", "group", "claim", "basis"] as const) {
    assert.deepEqual(invalid({ ...good, [field]: "  " }), { kind: "case-invalid", source: "cases.json", position: 2, problem: { kind: "field-missing", field } });
  }
  assert.deepEqual(invalid({ ...good, expected: "maybe" }), { kind: "case-invalid", source: "cases.json", position: 2, problem: { kind: "expected-not-a-label" } });
  const withEvidence = (evidence: unknown) => {
    const error = invalid({ ...good, evidence });
    return error.kind === "case-invalid" ? error.problem : error;
  };
  assert.deepEqual(withEvidence([]), { kind: "evidence-missing" });
  assert.deepEqual(withEvidence("none"), { kind: "evidence-missing" });
  assert.deepEqual(withEvidence([{ id: "E1", text: "t" }, { id: "E2", text: "t", oracle: "hidden" }]), { kind: "evidence-malformed", entry: 2 });
  assert.deepEqual(withEvidence([{ id: "E1", text: "" }]), { kind: "evidence-malformed", entry: 1 });
  assert.deepEqual(withEvidence([{ id: "E1", text: "a" }, { id: "E1", text: "b" }]), { kind: "evidence-id-repeated" });
});

test("a packet holds the question, the options, the claim and the evidence, and nothing of the answer", () => {
  const study = valueOf(prepareStudy([{ name: "cases", cases: CASES }], "seed", HASHES));
  const [first] = CASES;
  assert.ok(first !== undefined);
  const packet = study.manifest.packets.find((entry) => entry.packet.claim === first.claim);
  assert.deepEqual(packet?.packet, { question: QUESTION, options: OPTION_DEFINITIONS, claim: first.claim, evidence: first.evidence });
  assert.deepEqual(Object.keys(packetDocument(packet?.packet ?? study.manifest.packets[0]!.packet)), ["question", "options", "claim", "evidence"]);
  const text = JSON.stringify(study.manifest);
  for (const reviewed of CASES) assert.ok(!text.includes(reviewed.basis) && !text.includes(`"${reviewed.id}"`), reviewed.id);
});

test("packets are filed under their hashes and presented in the seeded order of the sorted hashes", () => {
  const study = valueOf(prepareStudy([{ name: "cases", cases: CASES }], "seed", HASHES));
  const ids = study.manifest.packets.map((entry) => entry.id);
  for (const entry of study.manifest.packets) assert.equal(entry.id, packetId(entry.packet, HASHES));
  assert.deepEqual(ids, pythonShuffled([...ids].sort(), "seed", HASHES.sha512));
  const other = valueOf(prepareStudy([{ name: "cases", cases: CASES }], "another seed", HASHES));
  assert.notDeepEqual(other.manifest.packets.map((entry) => entry.id), ids);
});

test("the key keeps the cases in file order and binds the packets and the key to each other", () => {
  const study = valueOf(prepareStudy([{ name: "first", cases: CASES.slice(0, 3) }, { name: "second", cases: CASES.slice(3) }], "seed", HASHES));
  assert.deepEqual(study.key.rows.map((row) => [row.caseId, row.corpus]), [["c1", "first"], ["c2", "first"], ["c3", "first"], ["c4", "second"], ["c5", "second"], ["c6", "second"], ["c7", "second"]]);
  assert.equal(study.manifest.keyDigest, keyDigest(study.key.rows, HASHES));
  assert.equal(study.key.suite, suiteDigest(study.manifest, HASHES));
});

test("a third of the groups calibrate, rounded down and never none, chosen by the digest of seed and group", () => {
  const groups = ["g1", "g2", "g3", "g4", "g5", "g6", "g7"];
  const byRank = [...groups].sort((left, right) => (digestOf(["seed", left], HASHES) < digestOf(["seed", right], HASHES) ? -1 : 1));
  assert.deepEqual([...calibrationGroups(groups, "seed", HASHES)], byRank.slice(0, 2));
  assert.equal(calibrationGroups(["g1", "g2"], "seed", HASHES).size, 1);
  assert.equal(calibrationGroups(groups.slice(0, 6), "seed", HASHES).size, 2);
});

test("every case of a group lands in the same split", () => {
  const study = valueOf(prepareStudy([{ name: "cases", cases: CASES }], "seed", HASHES));
  const calibration = calibrationGroups(["g1", "g2", "g3", "g4", "g5", "g6"], "seed", HASHES);
  for (const row of study.key.rows) assert.equal(row.split, calibration.has(row.group) ? "calibration" : "holdout", row.caseId);
});

test("a repeated packet, a repeated case id and a study of one group are refused", () => {
  const [first, second] = CASES;
  assert.ok(first !== undefined && second !== undefined);
  const samePacket = reviewCase("c9", "g9", "contradicted", { claim: first.claim, evidence: first.evidence });
  assert.deepEqual(errorOf(prepareStudy([{ name: "a", cases: [first] }, { name: "b", cases: [samePacket] }], "seed", HASHES)), { kind: "duplicate-packet", caseId: "c9", corpus: "b" });
  assert.deepEqual(errorOf(prepareStudy([{ name: "a", cases: [first, reviewCase("c1", "g2", "supported", { claim: "Another claim." })] }], "seed", HASHES)), { kind: "duplicate-case-id", caseId: "c1" });
  assert.deepEqual(errorOf(prepareStudy([{ name: "a", cases: [first, second] }], "seed", HASHES)), { kind: "too-few-groups", groups: 1 });
});

test("a corpus is named after its file, without folder or extension", () => {
  assert.deepEqual(["verification/decision-models/controls.json", "history-cases.json", "/abs/private.cases.json", "plain", ".hidden"].map(corpusNameOf), ["controls", "history-cases", "private.cases", "plain", ".hidden"]);
});
