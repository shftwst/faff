import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, afterEach, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import * as suite from "./suite.ts";
import type { RunArgs } from "./suite.ts";

const ROOT = fileURLToPath(new URL("../../../verification/decision-models", import.meta.url));

const CONSTANT_ADAPTER = `
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
const request = JSON.parse(readFileSync(0, "utf8"));
assert.deepEqual(Object.keys(request).sort(), ["model", "packet", "protocol"]);
assert.deepEqual(readdirSync("."), []);
assert.deepEqual(Object.keys(request.packet).sort(), ["claim", "evidence", "options", "question"]);
console.log(JSON.stringify({ model: request.model, label: request.model, confidence: 0.95, usage: { requests: 1 } }));
`;

describe("PairedRunner", () => {
  let root: string;
  let packets: string;
  let keys: any;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "decision-suite-"));
    const frozen = join(root, "suite");
    suite.prepare([join(ROOT, "controls.json")], frozen, "test");
    packets = join(frozen, "packets.json");
    keys = suite.read(join(frozen, "key.json"));
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  function arm(model: string, code: string): RunArgs {
    const adapter = join(root, model + ".mjs");
    writeFileSync(adapter, code);
    return {
      packets, out: join(root, model + ".json"), provider: "external", model, retry_failed: false, timeout: 10,
      adapter_revision: null, command: JSON.stringify([process.execPath, adapter]),
    };
  }

  const constant = (label: string) => arm(label, CONSTANT_ADAPTER);

  test("two replaceable arms and blinding", async () => {
    const first = constant("supported");
    const second = constant("insufficient");
    assert.equal((await suite.run(first)).completed, 18);
    const before = readFileSync(first.out);
    assert.equal((await suite.run(first)).attempts, 18);
    assert.deepEqual(readFileSync(first.out), before);
    await suite.run(second);
    const a = suite.read(first.out);
    const b = suite.read(second.out);
    const calibration = suite.compare(keys, a, b, 0.9, "calibration");
    assert.deepEqual(Object.keys(calibration.splits), ["calibration"]);
    const report = suite.compare(keys, a, b, 0.9).splits.holdout;
    assert.equal(report.panels.all.a.false_clear_rate_among_unproved, 1);
    assert.equal(report.panels.all.b.error_rate_among_clearances, null);
    assert.equal(report.simulated_a_then_b.fallback_required, 0);
    assert.equal(report.simulated_b_then_a.first_stage_retained, 0);
    const reversed_report = suite.compare(keys, b, a, 0.99).splits.holdout;
    assert.deepEqual(reversed_report.panels.all.b, report.panels.all.a);
    assert.equal(reversed_report.simulated_b_then_a.first_stage_retained, 0);
    assert.equal(report.usage_a.totals_on_success.requests, report.disagreement_ids.length);
    const rows: any[] = Object.values(keys.keys);
    for (const group of new Set(rows.map((k) => k.group))) {
      assert.equal(new Set(rows.filter((k) => k.group === group).map((k) => k.split)).size, 1);
    }
    assert.deepEqual(Object.keys(suite.read(packets).packets).sort(), Object.keys(keys.keys).sort());
    rows[0].expected = "changed";
    assert.throws(() => suite.compare(keys, a, b, 0.9), { name: "ValueError", message: /key has changed/ });
  });

  test("invalid response does not turn into abstention", async () => {
    const sample = arm("sample", "console.log('{}')");
    await assert.rejects(suite.run(sample), { name: "ValueError", message: /adapter failed/ });
    assert.deepEqual(suite.read(sample.out).results, {});
    await assert.rejects(suite.run(sample), { name: "ValueError", message: /retry-failed/ });
    assert.throws(() => suite.compare(keys, suite.read(sample.out), suite.read(sample.out), 0.9),
      { name: "ValueError", message: /run incomplete/ });
    sample.retry_failed = true;
    await assert.rejects(suite.run(sample), { name: "ValueError", message: /adapter failed/ });
    assert.equal(suite.read(sample.out).attempts.length, 2);
  });

  test("routing treats missing confidence as fallback", () => {
    const rows = { x: { label: "supported", confidence: null } };
    const other = { x: { label: "contradicted", confidence: null } };
    const metrics = suite.routing({ x: { expected: "contradicted" } }, rows, other, ["x"], 0.5);
    assert.equal(metrics.fallback_required, 1);
    assert.equal(metrics.paired_outcome.correct, 1);
  });

  test("probability scoring preserves native distribution", () => {
    const raw = { label: "supported", model: "typed-1", confidence: 0.8,
                  probabilities: { supported: 0.8, contradicted: 0.15, insufficient: 0.05 } };
    const prediction = suite.check_result(raw, "typed-1");
    const metrics = suite.summarize({ x: { expected: "supported" } }, { x: prediction }, ["x"]);
    assert.ok(Math.abs(metrics.multiclass_brier - 0.065) < 5e-8);
    assert.equal(metrics.cases_with_probabilities, 1);
    assert.throws(() => suite.check_result({ ...raw, label: "contradicted" }, "typed-1"),
      { name: "ValueError", message: /probability distribution/ });
  });

  test("reject mutated packet and model", () => {
    const manifest = suite.read(packets);
    (Object.values(manifest.packets)[0] as any).claim += " More.";
    assert.throws(() => suite.check_manifest(manifest), { name: "ValueError", message: /hash mismatch/ });
    assert.throws(() => suite.check_result({ label: "supported", model: "other" }, "sample"),
      { name: "ValueError", message: /different model/ });
    for (const value of [2, NaN, true]) {
      assert.throws(() => suite.check_result({ label: "supported", confidence: value, model: "sample" }, "sample"),
        { name: "ValueError", message: /confidence/ });
    }
  });
});
