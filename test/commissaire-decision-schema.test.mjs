// FAFF-1546: the v0.4 evidence schemas for Commissaire's decision record, a required decision added
// during a run, the admission's list of required decisions and the verdicts' record of the check.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createPublicKey, createHash, verify } from "node:crypto";
import { createRequire } from "node:module";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { validateAgainstSchema as subsetValidate } from "../plugin/skills/faff/contracts/validate-schema.mjs";

const require = createRequire(import.meta.url);
const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const BIN = join(REPO, "plugin", "skills", "faff", "bin", "faff");
const lib = (name) => require(`../plugin/skills/faff/bin/lib/${name}.js`);
const { EFFECT_KINDS, LEGACY_CONCLUSION_KIND, declaredEffectViolations } = lib("effects");
const { KIND_AUTHOR } = lib("commissaire");
const { validateAgainstSchema: engineValidate } = lib("contract-engine");
const { classifySchemaChange } = lib("evidence");
const { canonicalStringify } = lib("producer-auth");

const NEW_KINDS = ["decision", "required-decision"];
const NAMESPACE = "commissaire-decision-v1@shftwst.dev";
const TREES = [
  ["verification/evidence/v0.4", join(REPO, "verification", "evidence", "v0.4")],
  ["plugin/skills/faff/contracts/evidence-v0.4", join(REPO, "plugin", "skills", "faff", "contracts", "evidence-v0.4")],
];
const V03_TREES = [
  join(REPO, "verification", "evidence", "v0.3"),
  join(REPO, "plugin", "skills", "faff", "contracts", "evidence-v0.3"),
];
const SRC = TREES[0][1];

const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
const composed = (root) => readJson(join(root, "schema", "declared-effect.schema.json"));
const kindsOf = (root) => composed(root).discriminator.mapping["3"].discriminator.mapping;
const perKind = (root, kind) => readJson(join(root, "schema", "commissaire", `${kind}.schema.json`));
const example = (name) => readJson(join(SRC, "schema", "examples", "commissaire", `${name}.example.json`));
const invalidExample = (name) => readJson(join(SRC, "schema", "examples", "commissaire", `${name}.invalid.example.json`));
const clone = (value) => structuredClone(value);

const VALID_EXAMPLES = ["admission", "required-decision", "decision", "effect-decision-verdict", "conformed_to_contract"];

// Both subset validators must give the same verdict; returns whether the record is valid.
function valid(record, schema = composed(SRC)) {
  const subset = subsetValidate(record, schema).length === 0;
  const engine = engineValidate(record, schema).length === 0;
  assert.equal(subset, engine, "contract-engine.js and validate-schema.mjs agree");
  return subset;
}

// --- the trees and the list of kinds ----------------------------------------------------

test("decision schemas: both v0.4 trees hold the two new schemas and v0.3 holds neither", () => {
  for (const [label, root] of TREES) {
    for (const kind of NEW_KINDS) {
      assert.ok(existsSync(join(root, "schema", "commissaire", `${kind}.schema.json`)), `${label} ${kind}`);
      assert.ok(kind in kindsOf(root), `${label} mapping ${kind}`);
    }
  }
  for (const root of V03_TREES) {
    for (const kind of NEW_KINDS) {
      assert.ok(!existsSync(join(root, "schema", "commissaire", `${kind}.schema.json`)), `${root} ${kind}`);
      assert.ok(!(kind in kindsOf(root)), `${root} mapping ${kind}`);
    }
    assert.equal(Object.keys(kindsOf(root)).length, 8);
  }
});

test("decision schemas: the composed v0.4 mapping is KIND_AUTHOR's keys then the legacy conclusion name, each with its author", () => {
  for (const [label, root] of TREES) {
    const mapping = kindsOf(root);
    assert.deepEqual(Object.keys(mapping), [...Object.keys(KIND_AUTHOR), LEGACY_CONCLUSION_KIND], label);
    for (const [kind, schema] of Object.entries(mapping)) {
      const author = KIND_AUTHOR[kind === LEGACY_CONCLUSION_KIND ? "conformed_to_contract" : kind];
      assert.deepEqual(schema.properties.author.enum, [author], `${label} ${kind}`);
    }
  }
  assert.equal(KIND_AUTHOR.decision, "producer");
  assert.equal(KIND_AUTHOR["required-decision"], "producer");
  const keys = Object.keys(KIND_AUTHOR);
  assert.deepEqual(keys.slice(-2), NEW_KINDS);
  assert.equal(keys[keys.length - 3], "conformed_to_contract");
});

// --- closed objects ---------------------------------------------------------------------

// An object node is closed when it forbids extra keys, or discriminates into variants that all do.
function openNodes(node, at, found = []) {
  if (!node || typeof node !== "object") return found;
  const types = [].concat(node.type ?? []);
  if (types.includes("object")) {
    const closedItself = node.additionalProperties === false;
    const variants = node.discriminator ? Object.values(node.discriminator.mapping) : [];
    const closedByVariants = variants.length > 0 && variants.every((v) => v.additionalProperties === false);
    if (!closedItself && !closedByVariants) found.push(at);
  }
  for (const [name, child] of Object.entries(node.properties ?? {})) openNodes(child, `${at}.${name}`, found);
  if (node.items) openNodes(node.items, `${at}[]`, found);
  if (node.discriminator) for (const [key, variant] of Object.entries(node.discriminator.mapping)) openNodes(variant, `${at}<${key}>`, found);
  return found;
}

test("decision schemas: every object node in the new and changed parts is closed", () => {
  for (const [label, root] of TREES) {
    assert.deepEqual(openNodes(perKind(root, "decision"), "decision"), [], label);
    assert.deepEqual(openNodes(perKind(root, "required-decision"), "required-decision"), [], label);
    assert.deepEqual(openNodes(perKind(root, "admission").properties.payload.properties.required_decisions, "required_decisions"), [], label);
    for (const kind of ["effect-decision-verdict", "conformed_to_contract"]) {
      assert.deepEqual(openNodes(perKind(root, kind).properties.payload.properties.decision_check, `${kind}.decision_check`), [], label);
    }
  }
});

test("decision schemas: the admission entry equals the required-decision payload, the two decision_check shapes are equal and effect_kinds is EFFECT_KINDS", () => {
  for (const [label, root] of TREES) {
    const requirement = perKind(root, "required-decision").properties.payload;
    assert.deepEqual(perKind(root, "admission").properties.payload.properties.required_decisions.items, requirement, label);
    assert.deepEqual(
      perKind(root, "effect-decision-verdict").properties.payload.properties.decision_check,
      perKind(root, "conformed_to_contract").properties.payload.properties.decision_check,
      label,
    );
    assert.deepEqual(requirement.discriminator.mapping["effect-and-verdict"].properties.effect_kinds.items.enum, [...EFFECT_KINDS], label);
  }
});

// --- accept and reject ------------------------------------------------------------------

const decisionWith = (edit) => {
  const record = example("decision");
  edit(record.payload);
  return record;
};
const requirementWith = (edit) => {
  const record = example("required-decision");
  edit(record.payload);
  return record;
};
const admissionWith = (edit) => {
  const record = example("admission");
  edit(record.payload.required_decisions);
  return record;
};
const checkWith = (edit) => {
  const record = example("effect-decision-verdict");
  edit(record.payload.decision_check.requirements);
  return record;
};
const waive = (payload, waiver = { scope: ["src/example.js::missing null check"], expires_at: null }) => {
  payload.meaning = "waive";
  payload.waiver = waiver;
};
const MEANINGS = ["approve", "reject", "amend", "waive"];
const PROOF_METHODS = ["signature", "signature-with-presence"];
const proofCase = (meaning, method, edit = () => {}) => () => decisionWith((p) => {
  if (meaning === "waive") waive(p); else p.meaning = meaning;
  p.authentication.method = method;
  edit(p.authentication);
});
// The schema repeats the proof's shape for each meaning and method, so every proof rule is tried on each.
const PROOF_ACCEPTS = MEANINGS.flatMap((meaning) => PROOF_METHODS.map((method) => [`${meaning} with ${method} and a proof`, proofCase(meaning, method)]));
const PROOF_REJECTS = MEANINGS.flatMap((meaning) => PROOF_METHODS.flatMap((method) => [
  [`${meaning} with ${method}: proof namespace git`, proofCase(meaning, method, (a) => { a.proof.namespace = "git"; })],
  [`${meaning} with ${method}: proof namespace file`, proofCase(meaning, method, (a) => { a.proof.namespace = "file"; })],
  [`${meaning} with ${method}: proof format other than sshsig`, proofCase(meaning, method, (a) => { a.proof.format = "pgp"; })],
  [`${meaning} with ${method}: no proof`, proofCase(meaning, method, (a) => { delete a.proof; })],
  [`${meaning} with ${method}: proof signature with a line break`, proofCase(meaning, method, (a) => { a.proof.signature = `${a.proof.signature.slice(0, 40)}\n${a.proof.signature.slice(40)}`; })],
  [`${meaning} with ${method}: proof signature armoured`, proofCase(meaning, method, (a) => { a.proof.signature = `-----BEGIN SSH SIGNATURE-----\n${a.proof.signature}\n-----END SSH SIGNATURE-----`; })],
]));

const ACCEPTS = [
  ["meaning approve", () => decisionWith((p) => { p.meaning = "approve"; })],
  ["meaning reject", () => decisionWith((p) => { p.meaning = "reject"; })],
  ["meaning amend", () => decisionWith((p) => { p.meaning = "amend"; })],
  ["meaning waive with a waiver", () => decisionWith((p) => waive(p))],
  ["subject kind review-verdict", () => decisionWith((p) => { p.subject.kind = "review-verdict"; })],
  ["role finance_manager", () => decisionWith((p) => { p.decider.role = "finance_manager"; })],
  ["subject kind finance_manager", () => decisionWith((p) => { p.subject.kind = "finance_manager"; })],
  ["role spec", () => decisionWith((p) => { p.decider.role = "spec"; })],
  ["role review-verdict", () => decisionWith((p) => { p.decider.role = "review-verdict"; })],
  ["principal holdout-evaluator@ci.example", () => decisionWith((p) => { p.decider.principal = "holdout-evaluator@ci.example"; })],
  ["declared authentication with no proof", () => decisionWith((p) => { p.authentication = { method: "declared" }; })],
  ["signature-with-presence with a proof", () => decisionWith((p) => { p.authentication.method = "signature-with-presence"; })],
  ["independence null", () => decisionWith((p) => { p.independence = null; })],
  ...["separate-call", "separate-custody", "diverse-and-qualified", "different-operator"].map((level) => [`independence ${level}`, () => decisionWith((p) => { p.independence = level; })]),
  ["decided_at without fractions", () => decisionWith((p) => { p.context.decided_at = "2026-01-01T00:00:00Z"; })],
  ["a waiver with an expiry", () => decisionWith((p) => waive(p, { scope: ["a"], expires_at: "2026-02-01T00:00:00.000Z" }))],
  ["required meaning approve with effect-and-verdict and merge", () => requirementWith((p) => { p.meaning = "approve"; p.holds = "effect-and-verdict"; p.effect_kinds = ["merge"]; })],
  ["required meaning amend", () => requirementWith((p) => { p.meaning = "amend"; })],
  ["required minimum credential", () => requirementWith((p) => { p.minimum_authentication = "credential"; })],
  ["required minimum signature-with-presence", () => requirementWith((p) => { p.minimum_authentication = "signature-with-presence"; })],
  ["required who_may_decide with person and agent", () => requirementWith((p) => { p.who_may_decide.principal_kinds = ["person", "agent"]; })],
  ["required subject digest null", () => requirementWith((p) => { p.subject.sha256 = null; })],
  ["admission without required_decisions", () => { const r = example("admission"); delete r.payload.required_decisions; return r; }],
  ["a check record with a met requirement", () => checkWith(() => {})],
  ["a check record with a missing requirement", () => checkWith((rs) => { rs[0] = { id: "spec-approved", listed_at_seq: 0, status: "missing", decision_seq: null, decision_sha256: null, achieved_authentication: null }; })],
  ["a check record with no requirements", () => checkWith((rs) => { rs.length = 0; })],
  ...PROOF_ACCEPTS,
];

const REJECTS = [
  ["meaning accept-risk", () => decisionWith((p) => { p.meaning = "accept-risk"; })],
  ["subject kind Spec", () => decisionWith((p) => { p.subject.kind = "Spec"; })],
  ["subject kind with a space", () => decisionWith((p) => { p.subject.kind = "review verdict"; })],
  ["subject kind empty", () => decisionWith((p) => { p.subject.kind = ""; })],
  ["role Spec", () => decisionWith((p) => { p.decider.role = "Spec"; })],
  ["role with a space", () => decisionWith((p) => { p.decider.role = "review verdict"; })],
  ["role empty", () => decisionWith((p) => { p.decider.role = ""; })],
  ["subject digest in upper case", () => decisionWith((p) => { p.subject.sha256 = p.subject.sha256.toUpperCase(); })],
  ["principal with a space", () => decisionWith((p) => { p.decider.principal = "Ada Lovelace"; })],
  ["principal starting with a dash", () => decisionWith((p) => { p.decider.principal = "-ada"; })],
  ["principal with a comma", () => decisionWith((p) => { p.decider.principal = "a,b"; })],
  ["principal kind robot", () => decisionWith((p) => { p.decider.principal_kind = "robot"; })],
  ["authentication credential", () => decisionWith((p) => { p.authentication = { method: "credential" }; })],
  ["signature without a proof", () => decisionWith((p) => { delete p.authentication.proof; })],
  ["declared with a proof", () => decisionWith((p) => { p.authentication.method = "declared"; })],
  ["proof namespace git", () => decisionWith((p) => { p.authentication.proof.namespace = "git"; })],
  ["proof namespace file", () => decisionWith((p) => { p.authentication.proof.namespace = "file"; })],
  ["proof format other than sshsig", () => decisionWith((p) => { p.authentication.proof.format = "pgp"; })],
  ["proof signature armoured", () => decisionWith((p) => { p.authentication.proof.signature = `-----BEGIN SSH SIGNATURE-----\n${p.authentication.proof.signature}\n-----END SSH SIGNATURE-----`; })],
  ["proof signature with a line break", () => decisionWith((p) => { p.authentication.proof.signature = `${p.authentication.proof.signature.slice(0, 40)}\n${p.authentication.proof.signature.slice(40)}`; })],
  ["independence independent", () => decisionWith((p) => { p.independence = "independent"; })],
  ["decided_at with an offset", () => decisionWith((p) => { p.context.decided_at = "2026-01-01T01:00:00+01:00"; })],
  ["decided_at a date only", () => decisionWith((p) => { p.context.decided_at = "2026-01-01"; })],
  ["reason empty", () => decisionWith((p) => { p.reason = ""; })],
  ["reason blank", () => decisionWith((p) => { p.reason = "   "; })],
  ["reason with a line feed", () => decisionWith((p) => { p.reason = "one\ntwo"; })],
  ["reason with a carriage return", () => decisionWith((p) => { p.reason = "one\rtwo"; })],
  ["a waive with no waiver", () => decisionWith((p) => { p.meaning = "waive"; })],
  ...["approve", "reject", "amend"].map((meaning) => [`a waiver on ${meaning === "reject" ? "a" : "an"} ${meaning}`, () => decisionWith((p) => { p.meaning = meaning; p.waiver = { scope: ["a"], expires_at: null }; })]),
  ["a waiver with an empty scope", () => decisionWith((p) => waive(p, { scope: [], expires_at: null }))],
  ["a waiver with no expires_at", () => decisionWith((p) => waive(p, { scope: ["a"] }))],
  ["a decision with an unknown payload key", () => decisionWith((p) => { p.extra = true; })],
  ["a decision with no context", () => decisionWith((p) => { delete p.context; })],
  ["required meaning reject", () => requirementWith((p) => { p.meaning = "reject"; })],
  ["required minimum declared", () => requirementWith((p) => { p.minimum_authentication = "declared"; })],
  ["effect-and-verdict without effect_kinds", () => requirementWith((p) => { p.holds = "effect-and-verdict"; })],
  ["verdict-only with effect_kinds", () => requirementWith((p) => { p.effect_kinds = ["merge"]; })],
  ["effect_kinds outside EFFECT_KINDS", () => requirementWith((p) => { p.holds = "effect-and-verdict"; p.effect_kinds = ["refund"]; })],
  ["effect_kinds empty", () => requirementWith((p) => { p.holds = "effect-and-verdict"; p.effect_kinds = []; })],
  ["who_may_decide with no principal kinds", () => requirementWith((p) => { p.who_may_decide.principal_kinds = []; })],
  ["who_may_decide with no roles", () => requirementWith((p) => { p.who_may_decide.roles = []; })],
  ["required_decisions empty", () => admissionWith((entries) => { entries.length = 0; })],
  ["a met result with no decision_seq", () => checkWith((rs) => { rs[0].decision_seq = null; })],
  ["a met result with no digest", () => checkWith((rs) => { rs[0].decision_sha256 = null; })],
  ["a met result with no rating", () => checkWith((rs) => { rs[0].achieved_authentication = null; })],
  ["a met result rated declared", () => checkWith((rs) => { rs[0].achieved_authentication = "declared"; })],
  ["a missing result that names a decision", () => checkWith((rs) => { rs[0].status = "missing"; })],
  ...[["decision_seq", 3], ["decision_sha256", "a".repeat(64)], ["achieved_authentication", "signature"]].map(([field, value]) => [`a missing result that names only ${field}`, () => checkWith((rs) => { rs[0] = { id: "spec-approved", listed_at_seq: 0, status: "missing", decision_seq: null, decision_sha256: null, achieved_authentication: null, [field]: value }; })]),
  ["a check record without pass", () => { const r = example("conformed_to_contract"); delete r.payload.decision_check.pass; return r; }],
  ...PROOF_REJECTS,
];

test("decision schemas: every accepting row passes under both validators", () => {
  for (const [label, build] of ACCEPTS) assert.ok(valid(build()), label);
});

test("decision schemas: every rejecting row fails under both validators", () => {
  for (const [label, build] of REJECTS) assert.ok(!valid(build()), label);
});

// The accept and reject rows try most rules on the branch the example record uses. These comparisons
// carry each row's result to the branches that repeat the rule.
const without = (branch, names) => {
  const copy = clone(branch);
  for (const name of names) delete copy.properties[name];
  copy.required = copy.required.filter((name) => !names.includes(name));
  return copy;
};

test("decision schemas: the branches that repeat a rule are equal apart from the fields that tell them apart", () => {
  for (const [label, root] of TREES) {
    const meanings = perKind(root, "decision").properties.payload.discriminator.mapping;
    assert.deepEqual(Object.keys(meanings), MEANINGS, `${label} meanings`);
    for (const meaning of MEANINGS) {
      // Only a waive has a waiver, so the other three are compared with nothing but the meaning set aside.
      assert.equal("waiver" in meanings[meaning].properties, meaning === "waive", `${label} ${meaning} waiver`);
      assert.deepEqual(without(meanings[meaning], meaning === "waive" ? ["meaning", "waiver"] : ["meaning"]), without(meanings.approve, ["meaning"]), `${label} decision ${meaning}`);
      const methods = meanings[meaning].properties.authentication.discriminator.mapping;
      assert.deepEqual(Object.keys(methods), ["declared", ...PROOF_METHODS], `${label} ${meaning} methods`);
      assert.deepEqual(methods["signature-with-presence"].properties.proof, methods.signature.properties.proof, `${label} ${meaning} proof`);
      assert.deepEqual(without(methods["signature-with-presence"], ["method"]), without(methods.signature, ["method"]), `${label} ${meaning} proof-carrying methods`);
    }
    const holds = perKind(root, "required-decision").properties.payload.discriminator.mapping;
    assert.deepEqual(Object.keys(holds), ["effect-and-verdict", "verdict-only"], `${label} holds`);
    assert.deepEqual(without(holds["verdict-only"], ["holds", "effect_kinds"]), without(holds["effect-and-verdict"], ["holds", "effect_kinds"]), `${label} required-decision`);
  }
});

test("decision schemas: the same rows give the same result against the per-kind schemas", () => {
  const root = SRC;
  for (const [label, build] of [...ACCEPTS, ...REJECTS]) {
    const record = build();
    const expected = valid(record);
    assert.equal(valid(record, perKind(root, record.kind_of_entry)), expected, label);
  }
});

test("decision schemas: the examples validate and each invalid example differs from its twin only in the named field", () => {
  for (const name of VALID_EXAMPLES) assert.ok(valid(example(name)), name);
  assert.ok(!valid(invalidExample("decision")));
  assert.ok(!valid(invalidExample("required-decision")));
  const twin = example("decision");
  delete twin.payload.authentication.proof;
  assert.deepEqual(invalidExample("decision"), twin);
  const requirement = example("required-decision");
  requirement.payload.minimum_authentication = "declared";
  assert.deepEqual(invalidExample("required-decision"), requirement);
  for (const name of ["admission", "effect-decision-verdict", "conformed_to_contract"]) {
    assert.ok(!valid(invalidExample(name)), `${name} invalid twin still fails`);
    assert.ok(!("required_decisions" in invalidExample(name).payload) && !("decision_check" in invalidExample(name).payload), name);
  }
});

test("decision schemas: the two trees hold identical examples and the line validator accepts every valid example", () => {
  const names = readdirSync(join(SRC, "schema", "examples", "commissaire"));
  for (const name of names) {
    assert.equal(readFileSync(join(TREES[1][1], "schema", "examples", "commissaire", name), "utf8"), readFileSync(join(SRC, "schema", "examples", "commissaire", name), "utf8"), name);
  }
  for (const name of VALID_EXAMPLES) assert.deepEqual(declaredEffectViolations(example(name)), [], name);
});

// --- edge cases -------------------------------------------------------------------------

test("decision schemas: two requirements may share an id and a decision's unit may differ from its record's unit", () => {
  const twice = example("admission");
  twice.payload.required_decisions.push(clone(twice.payload.required_decisions[0]));
  assert.ok(valid(twice));
  const other = decisionWith((p) => { p.context.unit_id = "FAFF-2"; });
  assert.notEqual(other.unit_id, other.payload.context.unit_id);
  assert.ok(valid(other));
});

test("decision schemas: a decision authored by Commissaire fails", () => {
  const record = example("decision");
  delete record.producer_hmac;
  record.author = "commissaire";
  record.commissaire_sig = "c2lnbmF0dXJlLWV4YW1wbGU=";
  assert.ok(!valid(record));
});

// --- the classifier ---------------------------------------------------------------------

// The base is the committed schema with the new properties and mapping entries removed.
function withoutNewParts(schema) {
  const base = clone(schema);
  const mapping = base.discriminator.mapping["3"].discriminator.mapping;
  for (const kind of NEW_KINDS) delete mapping[kind];
  delete mapping.admission.properties.payload.properties.required_decisions;
  delete mapping["effect-decision-verdict"].properties.payload.properties.decision_check;
  delete mapping.conformed_to_contract.properties.payload.properties.decision_check;
  return base;
}

test("decision schemas: the classifier calls each changed schema not additive for the reason section 4 of the spec names", () => {
  for (const [label, root] of TREES) {
    const head = composed(root);
    const base = withoutNewParts(head);
    assert.deepEqual(classifySchemaChange(base, head), { additive: false, reasons: ["/discriminator: discriminator changed"] }, `${label} composed`);
    for (const [kind, property] of [["effect-decision-verdict", "decision_check"], ["conformed_to_contract", "decision_check"], ["admission", "required_decisions"]]) {
      const changed = perKind(root, kind);
      const before = clone(changed);
      delete before.properties.payload.properties[property];
      assert.deepEqual(
        classifySchemaChange(before, changed),
        { additive: false, reasons: [`/properties/payload/properties/${property}: new property is not closed`] },
        `${label} ${kind}`,
      );
    }
  }
});

// --- the proof --------------------------------------------------------------------------

const uint32 = (buf, at) => buf.readUInt32BE(at);
function readString(buf, at) {
  const length = uint32(buf, at);
  return { bytes: buf.subarray(at + 4, at + 4 + length), next: at + 4 + length };
}

// Decodes an SSH signature blob (the PROTOCOL.sshsig layout) far enough to verify an Ed25519 signature.
function decodeSshsig(base64) {
  const blob = Buffer.from(base64, "base64");
  assert.equal(blob.subarray(0, 6).toString("latin1"), "SSHSIG");
  assert.equal(uint32(blob, 6), 1);
  const publicKey = readString(blob, 10);
  const namespace = readString(blob, publicKey.next);
  const reserved = readString(blob, namespace.next);
  const hashAlgorithm = readString(blob, reserved.next);
  const signature = readString(blob, hashAlgorithm.next);
  const keyType = readString(publicKey.bytes, 0);
  const rawKey = readString(publicKey.bytes, keyType.next);
  const signatureType = readString(signature.bytes, 0);
  const rawSignature = readString(signature.bytes, signatureType.next);
  return {
    namespace: namespace.bytes,
    reserved: reserved.bytes,
    hashAlgorithm: hashAlgorithm.bytes.toString("utf8"),
    keyType: keyType.bytes.toString("utf8"),
    rawKey: rawKey.bytes,
    rawSignature: rawSignature.bytes,
  };
}

const lengthPrefixed = (bytes) => Buffer.concat([Buffer.from([bytes.length >>> 24, (bytes.length >>> 16) & 255, (bytes.length >>> 8) & 255, bytes.length & 255]), bytes]);

function proofVerifies(record) {
  const proof = record.payload.authentication.proof;
  const decoded = decodeSshsig(proof.signature);
  if (decoded.keyType !== "ssh-ed25519" || decoded.namespace.toString("utf8") !== NAMESPACE) return false;
  const { proof: _removed, ...authentication } = record.payload.authentication;
  const signedBytes = Buffer.from(canonicalStringify({ ...record.payload, authentication }), "utf8");
  const digest = createHash(decoded.hashAlgorithm).update(signedBytes).digest();
  const signedData = Buffer.concat([
    Buffer.from("SSHSIG", "latin1"),
    lengthPrefixed(decoded.namespace),
    lengthPrefixed(decoded.reserved),
    lengthPrefixed(Buffer.from(decoded.hashAlgorithm, "utf8")),
    lengthPrefixed(digest),
  ]);
  const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: decoded.rawKey.toString("base64url") }, format: "jwk" });
  return verify(null, signedData, key, decoded.rawSignature);
}

test("decision schemas: the decision example's proof is a sshsig blob for the decision namespace and verifies over its signed bytes", () => {
  const record = example("decision");
  const decoded = decodeSshsig(record.payload.authentication.proof.signature);
  assert.equal(decoded.namespace.toString("utf8"), NAMESPACE);
  assert.ok(["sha256", "sha512"].includes(decoded.hashAlgorithm));
  assert.equal(decoded.keyType, "ssh-ed25519");
  assert.ok(record.payload.authentication.proof.signature.startsWith("U1NIU0lH"));
  assert.ok(proofVerifies(record), "the proof verifies");
  const changed = clone(record);
  changed.payload.reason = "The spec does not match the ticket.";
  assert.ok(!proofVerifies(changed), "a changed reason breaks the proof");
});

test("decision schemas: the check records name the decision example's digest", () => {
  const record = example("decision");
  const { proof: _removed, ...authentication } = record.payload.authentication;
  const digest = createHash("sha256").update(canonicalStringify({ ...record.payload, authentication }), "utf8").digest("hex");
  for (const name of ["effect-decision-verdict", "conformed_to_contract"]) {
    const [requirement] = example(name).payload.decision_check.requirements;
    assert.equal(requirement.decision_seq, record.seq);
    assert.equal(requirement.decision_sha256, digest);
  }
});

test("decision schemas: the new examples are synthetic and no changed file holds a private key", () => {
  const roots = TREES.map(([, root]) => root);
  const files = [];
  for (const root of roots) {
    for (const name of readdirSync(join(root, "schema", "examples", "commissaire"))) files.push(join(root, "schema", "examples", "commissaire", name));
    for (const name of readdirSync(join(root, "schema", "commissaire"))) files.push(join(root, "schema", "commissaire", name));
    files.push(join(root, "schema", "declared-effect.schema.json"), join(root, "logs.md"));
  }
  files.push(join(REPO, "verification", "evidence", "README.md"));
  for (const file of files) assert.ok(!readFileSync(file, "utf8").includes(["PRIVATE", "KEY"].join(" ")), file);
  for (const name of ["decision", "required-decision"]) {
    for (const suffix of ["example", "invalid.example"]) {
      const text = readFileSync(join(SRC, "schema", "examples", "commissaire", `${name}.${suffix}.json`), "utf8");
      assert.ok(!/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/.test(text), `${name} holds no UUID`);
      assert.ok(!/\/Users\/|\/home\/|@[a-z0-9-]+\.local/.test(text), `${name} holds no home path or host`);
      assert.deepEqual([...new Set(text.match(/run-[0-9]{8}-[0-9]{6}-[a-z]+/g))], ["run-20260101-000000-example"]);
    }
  }
});

// --- the pages --------------------------------------------------------------------------

test("decision schemas: both logs pages name the two kinds, the three fields, the signed bytes and the rule for a declared decision", () => {
  for (const [label, root] of TREES) {
    const logs = readFileSync(join(root, "logs.md"), "utf8");
    for (const term of ["`decision`", "`required-decision`", "`required_decisions`", "`decision_check`", "`canonicalStringify`", NAMESPACE, "ssh-keygen -Y sign", "never counts", "verifies signatures sets which key types"]) {
      assert.ok(logs.replace(/\s+/g, " ").includes(term), `${label}: ${term}`);
    }
  }
  assert.equal(readFileSync(join(TREES[0][1], "logs.md"), "utf8"), readFileSync(join(TREES[1][1], "logs.md"), "utf8"));
});

test("decision schemas: the evidence README holds one FAFF-1546 changelog entry, above the FAFF-1540 entry", () => {
  const readme = readFileSync(join(REPO, "verification", "evidence", "README.md"), "utf8");
  const changelog = readme.slice(readme.indexOf("## Changelog"));
  const entries = changelog.split(/\n(?=- \*\*)/).filter((entry) => entry.startsWith("- **v0.4, 2026-12-30 (FAFF-1546).**"));
  assert.equal(entries.length, 1);
  const text = entries[0].replace(/\s+/g, " ");
  for (const fact of ["`decision` and `required-decision`", "`required_decisions`", "`decision_check`", "no command writes the new records yet", "line validator needs no change", "v0.3 is unchanged"]) {
    assert.ok(text.includes(fact), fact);
  }
  assert.ok(changelog.indexOf("(FAFF-1546)") < changelog.indexOf("(FAFF-1540)"));
});

// --- the command line -------------------------------------------------------------------

const ledger = () => readFileSync(join(SRC, "schema", "examples", "run-ledger.example.json"), "utf8");
const exampleLine = (name) => JSON.stringify(readJson(join(SRC, "schema", "examples", "commissaire", `${name}.json`)));

function validateAnchor(exampleNames) {
  const dir = mkdtempSync(join(tmpdir(), "faff-1546-"));
  try {
    writeFileSync(join(dir, "run-ledger.json"), ledger());
    writeFileSync(join(dir, "declared-effects.jsonl"), `${exampleNames.map(exampleLine).join("\n")}\n`);
    const r = spawnSync(process.execPath, [BIN, "evidence", "validate", dir, "--json"], { encoding: "utf8" });
    return { code: r.status, report: JSON.parse(r.stdout) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const ALL_FIVE = ["admission.example", "required-decision.example", "decision.example", "effect-decision-verdict.example", "conformed_to_contract.example"];

test("decision schemas scenario: an anchor holding the five Commissaire examples passes evidence validate", () => {
  const { code, report } = validateAnchor(ALL_FIVE);
  assert.equal(code, 0, JSON.stringify(report));
  assert.equal(report.status, "pass");
});

test("decision schemas scenario: replacing the decision with the invalid example fails declared-effects.jsonl", () => {
  const { code, report } = validateAnchor(ALL_FIVE.map((name) => (name === "decision.example" ? "decision.invalid.example" : name)));
  assert.equal(code, 1);
  const file = report.files.find((f) => f.path === "declared-effects.jsonl");
  assert.equal(file.status, "fail");
});

test("decision schemas scenario: the admission example without required_decisions passes", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-1546-"));
  try {
    const admission = example("admission");
    delete admission.payload.required_decisions;
    writeFileSync(join(dir, "run-ledger.json"), ledger());
    writeFileSync(join(dir, "declared-effects.jsonl"), `${JSON.stringify(admission)}\n`);
    const r = spawnSync(process.execPath, [BIN, "evidence", "validate", dir, "--json"], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stdout);
    assert.equal(JSON.parse(r.stdout).status, "pass");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("decision schemas scenario: the composer finds both trees up to date", () => {
  const r = spawnSync(process.execPath, [join(REPO, "scripts", "evidence-v0.3-compose.mjs"), "--check"], { encoding: "utf8", cwd: REPO });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});
