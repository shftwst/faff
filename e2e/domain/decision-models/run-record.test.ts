import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../kernel/maybe.ts";
import type { ArmIdentity } from "./arm.ts";
import { FILE, jsonText } from "../json/json-text.ts";
import { decisionFor, newRunRecord, nextStepFor, parseRunRecord, runRecordDocument, withAttemptStarted, withDecision, withFailure } from "./run-record.ts";
import { decision, errorOf, valueOf } from "./testing/samples.ts";

const ARM: ArmIdentity = { schema: 2, suite: "suite-digest", provider: "external", model: "model-1", adapter: "adapter-digest", adapterRevision: Maybe.nothing(), keyDigest: "key-digest" };
const EMPTY = newRunRecord(ARM);

test("a packet with no answer and no attempt is asked", () => {
  assert.deepEqual(nextStepFor(EMPTY, "p1", false), { kind: "ask" });
});

test("an attempt is opened as started, then closed with the answer or with the reason it failed", () => {
  const opened = withAttemptStarted(EMPTY, "p1");
  assert.deepEqual(opened.attempts, [{ packetId: "p1", status: "started", error: Maybe.nothing(), elapsedMs: Maybe.nothing() }]);
  const decided = withDecision(opened, "p1", decision("supported"), 12);
  assert.deepEqual(decided.attempts, [{ packetId: "p1", status: "ok", error: Maybe.nothing(), elapsedMs: Maybe.some(12) }]);
  assert.deepEqual(decisionFor(decided, "p1"), Maybe.some(decision("supported")));
  const failed = withFailure(opened, "adapter ended with exit code 3", 40);
  assert.deepEqual(failed.attempts, [{ packetId: "p1", status: "failed", error: Maybe.some("adapter ended with exit code 3"), elapsedMs: Maybe.some(40) }]);
  assert.deepEqual(failed.results, []);
  assert.deepEqual(EMPTY, newRunRecord(ARM));
});

test("only the latest attempt is closed; earlier ones stay as they were", () => {
  const twice = withFailure(withAttemptStarted(withFailure(withAttemptStarted(EMPTY, "p1"), "first", 1), "p1"), "second", 2);
  assert.deepEqual(twice.attempts.map((attempt) => attempt.error), [Maybe.some("first"), Maybe.some("second")]);
});

test("a decided packet is not asked again, and a failed or unfinished one needs the operator's word", () => {
  const decided = withDecision(withAttemptStarted(EMPTY, "p1"), "p1", decision("supported"), 1);
  const failed = withFailure(withAttemptStarted(EMPTY, "p1"), "no answer", 1);
  const interrupted = withAttemptStarted(EMPTY, "p1");
  assert.deepEqual(nextStepFor(decided, "p1", false), { kind: "already-decided" });
  assert.deepEqual(nextStepFor(decided, "p1", true), { kind: "already-decided" });
  assert.deepEqual(nextStepFor(failed, "p1", false), { kind: "retry-needs-authority", earlierAttempts: 1 });
  assert.deepEqual(nextStepFor(interrupted, "p1", false), { kind: "retry-needs-authority", earlierAttempts: 1 });
  assert.deepEqual(nextStepFor(failed, "p1", true), { kind: "ask" });
  assert.deepEqual(nextStepFor(failed, "p2", false), { kind: "ask" });
});

const RECORD = withFailure(withAttemptStarted(withDecision(withAttemptStarted(EMPTY, "p1"), "p1", decision("supported", { confidence: 0.9, usage: [{ name: "requests", value: 1 }] }), 12), "p2"), "no answer", 40);

test("a run file is written as arm, results by packet, then attempts, and reads back the same", () => {
  const text = jsonText(runRecordDocument(RECORD), FILE);
  assert.deepEqual(JSON.parse(text), {
    arm: { schema: 2, suite: "suite-digest", provider: "external", model: "model-1", adapter: "adapter-digest", adapter_revision: null, key_digest: "key-digest" },
    results: { p1: { label: "supported", model: "model-1", confidence: 0.9, usage: { requests: 1 } } },
    attempts: [{ case: "p1", status: "ok", elapsed_ms: 12 }, { case: "p2", status: "failed", error: "no answer", elapsed_ms: 40 }],
  });
  assert.deepEqual(valueOf(parseRunRecord("run.json", JSON.parse(text))), RECORD);
});

test("a run file written by the Python harness reads: arm schema 1, an error that is an exception's name, an unfinished attempt", () => {
  const python = {
    arm: { schema: 1, suite: "s", provider: "jev", model: "jev-1.14.0", adapter: "a", adapter_revision: "r2", key_digest: "k" },
    results: { p1: { label: "supported", model: "jev-1.14.0", confidence: 0.85, usage: { input_tokens: 357, requests: 1, latency_ms: 812 }, probabilities: { supported: 0.85, insufficient: 0.1, contradicted: 0.05 } } },
    attempts: [{ case: "p1", status: "ok", elapsed_ms: 813 }, { case: "p2", status: "failed", error: "ProviderError", elapsed_ms: 3 }, { case: "p3", status: "started" }],
  };
  const record = valueOf(parseRunRecord("jev.json", python));
  assert.deepEqual([record.arm.schema, record.arm.adapterRevision], [1, Maybe.some("r2")]);
  assert.deepEqual(record.attempts.map((attempt) => attempt.status), ["ok", "failed", "started"]);
  assert.deepEqual(JSON.parse(jsonText(runRecordDocument(record), FILE)), python);
});

test("a run file of the wrong shape is malformed, and a saved answer that no longer passes is named", () => {
  const written = JSON.parse(jsonText(runRecordDocument(RECORD), FILE));
  const detailOf = (json: unknown) => {
    const error = errorOf(parseRunRecord("run.json", json));
    return error.kind === "run-record-malformed" ? error.detail : error;
  };
  assert.equal(detailOf([]), "it is not an object");
  assert.equal(detailOf({ ...written, arm: { ...written.arm, model: 7 } }), "its arm lacks a schema, suite, provider, model, adapter or key_digest");
  assert.equal(detailOf({ arm: written.arm, results: {} }), "it lacks results or attempts");
  assert.equal(detailOf({ ...written, attempts: [{ case: "p1", status: "done" }] }), "an attempt lacks a case or a status");
  assert.deepEqual(detailOf({ ...written, results: { p1: { ...written.results.p1, model: "model-2" } } }), { kind: "saved-decision-invalid", source: "run.json", packetId: "p1", error: { kind: "model-differs", asked: "model-1" } });
});
