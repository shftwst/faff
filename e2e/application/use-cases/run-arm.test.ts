import assert from "node:assert/strict";
import { test } from "node:test";
import { FixedClock } from "../../adapters/outbound/memory/fixed-clock.ts";
import { FixedArmSources } from "../../adapters/outbound/decision-models/memory/fixed-arm-sources.ts";
import { MemoryRunRecordStore } from "../../adapters/outbound/decision-models/memory/memory-run-record-store.ts";
import { MemoryStudyFiles } from "../../adapters/outbound/decision-models/memory/memory-study-files.ts";
import { type Script, ScriptedDecisionModels } from "../../adapters/outbound/decision-models/memory/scripted-decision-models.ts";
import type { SourceHash } from "../../domain/decision-models/arm.ts";
import { FILE, jsonText } from "../../domain/json/json-text.ts";
import { manifestDocument } from "../../domain/decision-models/manifest.ts";
import { prepareStudy } from "../../domain/decision-models/prepare.ts";
import { HASHES, decision, errorOf, reviewCase, valueOf } from "../../domain/decision-models/testing/samples.ts";
import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import type { RunArmRequest } from "../ports/inbound/run-arm.ts";
import { describeRunArmError } from "../ports/inbound/run-arm.ts";
import { CollectArm } from "./run-arm.ts";

const STUDY = valueOf(prepareStudy([{ name: "cases", cases: [reviewCase("c1", "g1", "supported"), reviewCase("c2", "g2", "contradicted"), reviewCase("c3", "g3", "insufficient")] }], "seed", HASHES));
const PACKET_IDS = STUDY.manifest.packets.map((entry) => entry.id);
const [FIRST = "", SECOND = "", THIRD = ""] = PACKET_IDS;
const PACKETS_TEXT = jsonText(manifestDocument(STUDY.manifest), FILE);
const HARNESS: readonly SourceHash[] = [{ name: "application/use-cases/run-arm.ts", sha256: "h1" }];

const REQUEST: RunArmRequest = {
  packetsPath: "frozen/packets.json", outPath: "runs/arm.json", provider: "external", model: "model-1",
  command: Maybe.some('["node", "/adapters/stub.mjs"]'), adapterRevision: Maybe.nothing(), timeoutSeconds: 10, retryFailed: false,
};

const always: Script = (request) => Result.ok(decision("supported", { model: request.model, confidence: 0.9 }));

interface Rig {
  readonly store: MemoryRunRecordStore;
  readonly models: ScriptedDecisionModels;
  readonly collect: (request?: Partial<RunArmRequest>) => ReturnType<CollectArm["execute"]>;
}

/** A collector over one shared store, so a second collection sees what the first left. */
const rig = (script: Script, sources: readonly SourceHash[] = HARNESS, store = new MemoryRunRecordStore(), packetsText = PACKETS_TEXT): Rig => {
  const models = new ScriptedDecisionModels(script);
  const useCase = new CollectArm({ files: new MemoryStudyFiles({ "frozen/packets.json": packetsText }), store, models, sources: new FixedArmSources(sources), hashes: HASHES, clock: new FixedClock(1000) });
  return { store, models, collect: (request = {}) => useCase.execute({ ...REQUEST, ...request }) };
};

test("every packet is asked once, in presentation order, and shown only the packet", async () => {
  const { store, models, collect } = rig(always);
  assert.deepEqual(valueOf(await collect()), { completed: 3, attempts: 3 });
  const asked = models.asked();
  assert.deepEqual(asked.map((each) => each.request.packet), STUDY.manifest.packets.map((entry) => entry.packet));
  assert.deepEqual(asked.map((each) => [each.through, each.command, each.timeoutMs, each.request.model]), PACKET_IDS.map(() => ["external", ["node", "/adapters/stub.mjs"], 10_000, "model-1"]));
  const record = valueOf(store.recordAt("runs/arm.json").toResult(() => "no run file"));
  assert.deepEqual(record.results.map((result) => result.packetId), PACKET_IDS);
  assert.deepEqual(record.arm.schema, 2);
  assert.deepEqual([record.arm.suite, record.arm.keyDigest, record.arm.provider, record.arm.model], [STUDY.key.suite, STUDY.manifest.keyDigest, "external", "model-1"]);
});

test("the run file is saved before each packet is asked and after it is answered", async () => {
  const { store, collect } = rig(always);
  await collect();
  assert.deepEqual(store.writes().map((record) => [record.attempts.map((attempt) => attempt.status).join(","), record.results.length]), [
    ["started", 0], ["ok", 1], ["ok,started", 1], ["ok,ok", 2], ["ok,ok,started", 2], ["ok,ok,ok", 3],
  ]);
});

test("collecting a finished arm again asks nothing and writes nothing", async () => {
  const { store, models, collect } = rig(always);
  await collect();
  const writes = store.writes().length;
  assert.deepEqual(valueOf(await collect()), { completed: 3, attempts: 3 });
  assert.equal(models.asked().length, 3);
  assert.equal(store.writes().length, writes);
});

test("a failure stops the arm, is recorded with its reason, and keeps the answers before it", async () => {
  const failingOnSecond: Script = (request) =>
    request.packet.claim === STUDY.manifest.packets[1]?.packet.claim ? Result.err({ kind: "program-failed", program: "node", ending: { kind: "exit-code", code: 3 }, stderr: "quota exceeded" }) : always(request);
  const { store, models, collect } = rig(failingOnSecond);
  const error = errorOf(await collect());
  assert.deepEqual(error, { kind: "model-failed", packetId: SECOND, failure: { kind: "program-failed", program: "node", ending: { kind: "exit-code", code: 3 }, stderr: "quota exceeded" } });
  assert.equal(describeRunArmError(error), `adapter failed on ${SECOND.slice(0, 12)} (node ended with exit code 3; standard error ended: quota exceeded); inspect adapter configuration before retrying`);
  assert.equal(models.asked().length, 2);
  const record = valueOf(store.recordAt("runs/arm.json").toResult(() => "no run file"));
  assert.deepEqual(record.results.map((result) => result.packetId), [FIRST]);
  assert.deepEqual(record.attempts.map((attempt) => [attempt.packetId, attempt.status, attempt.error.unwrapOr("")]), [
    [FIRST, "ok", ""],
    [SECOND, "failed", "node ended with exit code 3; standard error ended: quota exceeded"],
  ]);
});

test("a failed packet is not asked again without the operator's word, and is with it", async () => {
  let failing = true;
  const failsUntilFixed: Script = (request) => (failing && request.packet.claim === STUDY.manifest.packets[1]?.packet.claim ? Result.err({ kind: "no-response", provider: "stub", cause: { phase: "sending", timedOut: false, detail: "fetch failed: connect ECONNREFUSED 127.0.0.1:9" } }) : always(request));
  const { store, models, collect } = rig(failsUntilFixed);
  await collect();
  assert.deepEqual(errorOf(await collect()), { kind: "retry-needs-authority", packetId: SECOND, earlierAttempts: 1 });
  assert.equal(models.asked().length, 2);
  failing = false;
  assert.deepEqual(valueOf(await collect({ retryFailed: true })), { completed: 3, attempts: 4 });
  assert.equal(models.asked().length, 4);
  assert.deepEqual(valueOf(store.recordAt("runs/arm.json").toResult(() => "no run file")).attempts.map((attempt) => attempt.status), ["ok", "failed", "ok", "ok"]);
});

test("an answer under another model's name is a failure and never enters the run file", async () => {
  const { store, collect } = rig((request) => Result.ok(decision("supported", { model: `${request.model}-other` })));
  const error = errorOf(await collect());
  assert.deepEqual(error, { kind: "model-failed", packetId: FIRST, failure: { kind: "decision-invalid", error: { kind: "model-differs", asked: "model-1" }, stderr: "" } });
  assert.deepEqual(valueOf(store.recordAt("runs/arm.json").toResult(() => "no run file")).results, []);
});

test("a run file held by another collector is refused at once, and nothing is asked", async () => {
  const store = new MemoryRunRecordStore();
  const inner = rig(always, HARNESS, store);
  const outer = rig((request) => always(request), HARNESS, store);
  const nested = await store.holding("runs/arm.json", () => inner.collect());
  assert.deepEqual(errorOf(valueOf(nested)), { kind: "run-file-held", path: "runs/arm.json" });
  assert.equal(inner.models.asked().length, 0);
  assert.ok((await outer.collect()).isOk());
});

test("a run started by the Python harness is refused with a reason, untouched", async () => {
  const store = new MemoryRunRecordStore();
  const first = rig(always, HARNESS, store);
  await first.collect();
  const ours = valueOf(store.recordAt("runs/arm.json").toResult(() => "no run file"));
  const python = { ...ours, arm: { ...ours.arm, schema: 1, adapter: "digest-of-suite.py" }, results: ours.results.slice(0, 1), attempts: ours.attempts.slice(0, 1) };
  store.seed("runs/arm.json", python);
  const resumed = rig(always, HARNESS, store);
  const error = errorOf(await resumed.collect());
  assert.deepEqual(error, { kind: "run-file-of-another-arm", path: "runs/arm.json", mismatch: { kind: "started-by-earlier-harness", schema: 1 } });
  assert.match(describeRunArmError(error), /^runs\/arm.json: the run file was started by another version of the harness \(arm schema 1; this harness writes 2\)\. An arm's identity includes the source of the harness/);
  assert.equal(resumed.models.asked().length, 0);
  assert.deepEqual(store.recordAt("runs/arm.json"), Maybe.some(python));
});

test("a run file is not resumed by another model, another revision, a changed harness or a changed adapter program", async () => {
  const store = new MemoryRunRecordStore();
  await rig(always, HARNESS, store).collect();
  const differing = async (request: Partial<RunArmRequest>, sources: readonly SourceHash[] = HARNESS) => {
    const attempt = rig(always, sources, store);
    const error = errorOf(await attempt.collect(request));
    assert.equal(attempt.models.asked().length, 0);
    return error.kind === "run-file-of-another-arm" && error.mismatch.kind === "another-arm" ? error.mismatch.differing : error;
  };
  assert.deepEqual(await differing({ model: "model-2" }), ["model"]);
  assert.deepEqual(await differing({ adapterRevision: Maybe.some("r2") }), ["adapter", "adapter_revision"]);
  assert.deepEqual(await differing({ command: Maybe.some('["node", "/adapters/other.mjs"]') }), ["adapter"]);
  assert.deepEqual(await differing({}, [{ name: "application/use-cases/run-arm.ts", sha256: "h2" }]), ["adapter"]);
  assert.deepEqual(await differing({ provider: "jev", command: Maybe.nothing() }), ["provider", "adapter"]);
});

test("a change in a file the adapter program imports changes the arm", async () => {
  const withCommandFiles = (sha256: string) => {
    const store = new MemoryRunRecordStore();
    const models = new ScriptedDecisionModels(always);
    const useCase = new CollectArm({ files: new MemoryStudyFiles({ "frozen/packets.json": PACKETS_TEXT }), store, models, sources: new FixedArmSources(HARNESS, [{ name: "/adapters/imported.mjs", sha256 }]), hashes: HASHES, clock: new FixedClock(0) });
    return useCase.execute(REQUEST).then(() => valueOf(store.recordAt("runs/arm.json").toResult(() => "no run file")).arm.adapter);
  };
  assert.notEqual(await withCommandFiles("one"), await withCommandFiles("two"));
  assert.equal(await withCommandFiles("one"), await withCommandFiles("one"));
});

test("a built-in provider takes no command, and the external provider needs one that is a list of text", async () => {
  const kindOf = async (request: Partial<RunArmRequest>) => {
    const attempt = rig(always);
    const kind = errorOf(await attempt.collect(request)).kind;
    assert.equal(attempt.models.asked().length, 0);
    return kind;
  };
  assert.equal(await kindOf({ provider: "jev" }), "command-not-allowed");
  for (const command of [Maybe.nothing<string>(), Maybe.some("node stub.mjs"), Maybe.some("[]"), Maybe.some('["node", ""]'), Maybe.some('["node", 3]'), Maybe.some('{"program": "node"}')]) {
    assert.equal(await kindOf({ command }), "command-required", command.unwrapOr("none"));
  }
  assert.equal(await kindOf({ model: "  " }), "model-missing");
  assert.equal(await kindOf({ timeoutSeconds: 0 }), "timeout-not-positive");
  const builtIn = rig(always);
  assert.deepEqual(valueOf(await builtIn.collect({ provider: "opus", command: Maybe.nothing(), model: "claude-opus-5-5" })), { completed: 3, attempts: 3 });
  assert.deepEqual(builtIn.models.asked().map((each) => each.through), ["opus", "opus", "opus"]);
});

test("packets that are missing, not JSON or changed since they were prepared stop the arm before anything is asked", async () => {
  const kindOf = async (packetsText: string, request: Partial<RunArmRequest> = {}) => {
    const attempt = rig(always, HARNESS, new MemoryRunRecordStore(), packetsText);
    const kind = errorOf(await attempt.collect(request)).kind;
    assert.equal(attempt.models.asked().length + attempt.store.writes().length, 0);
    return kind;
  };
  assert.equal(await kindOf(PACKETS_TEXT, { packetsPath: "elsewhere/packets.json" }), "packets-unreadable");
  assert.equal(await kindOf("{not json"), "packets-not-json");
  assert.equal(await kindOf(PACKETS_TEXT.replace("The claim of c1.", "The claim of c1, changed.")), "packet-hash-mismatch");
  assert.equal(await kindOf("[]"), "manifest-malformed");
  assert.ok(THIRD !== "");
});
