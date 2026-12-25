// A sentry check can describe a tracker escape even if it has no event sequence.
// Exercise the actual checkpoint and event writer together, including both schema copies.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { emitGenesisRunStart } = require("../plugin/skills/faff/bin/lib/events.js");
const { validateAgainstSchema } = require("../plugin/skills/faff/bin/lib/contract-engine.js");
const faff = fileURLToPath(new URL("../plugin/skills/faff/bin/faff", import.meta.url));
const id = "run-20990101-000000-beepboop-full-a12345";
const source = { issue: "KIT-1", step: "tracker-write", effects_seq: [31] };
const signal = "forbidden-side-effect-attempt";

test("an advisory checkpoint persists an undeclared write and a missing post-open audit in both events", t => {
  const root = mkdtempSync(join(tmpdir(), "faff-sentry-effects-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, ".faff", "runs", id);
  mkdirSync(join(dir, "KIT-2"), { recursive: true });
  writeFileSync(join(dir, "run-ledger.json"), JSON.stringify({ run_id: id, level: "L3", admitted: [], outcomes: {} }));
  emitGenesisRunStart(dir);
  writeFileSync(join(dir, "declared-effects.jsonl"), JSON.stringify({
    seq: 31, kind_of_entry: "observe", issue: "KIT-1", step: "tracker-write",
    effect: { kind: "tracker-write", target: "sensitive-target", reversible: true },
  }) + "\n");
  writeFileSync(join(dir, "KIT-2", "post-open.json"), JSON.stringify({
    issue: "KIT-2", operation: "op-2", phase: "acknowledged", state: "In Review",
    transition: { governed: true, effect: { kind: "tracker-write", target: "KIT-2:In Progress->In Review" } },
  }));

  const result = spawnSync(process.execPath, [
    faff, "run", "checkpoint", "--root", root, "--run-dir", dir, "--phase", "wave", "--json",
  ], { cwd: root, env: { HOME: root, PATH: process.env.PATH }, encoding: "utf8", timeout: 15_000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.action, "continue");
  assert.deepEqual(report.faults.filter(f => f.startsWith("sentry-")), []);

  const log = readFileSync(join(dir, "events.jsonl"), "utf8");
  assert.doesNotMatch(log, /sensitive-target|In Progress->In Review/);
  const events = log.trim().split("\n").map(line => JSON.parse(line));
  const records = events.filter(e => e.type.startsWith("sentry-"));
  assert.deepEqual(records.map(e => e.type), ["sentry-checkpoint", "sentry-trip"]);
  const other = { issue: "KIT-2", step: "tracker-write", effects_seq: [] };
  assert.deepEqual(records[0].data.effects_warning.effects, [source, other]);
  for (const { data } of records) {
    assert.equal(data.intervention, "abort");
    const trip = data.verdicts.find(v => v.signal === signal);
    assert.deepEqual(trip.evidence, {
      event_seq: null, effects: [source, { ...other, missing_audit: ["declare", "observe"] }],
    });
  }
});

for (const version of ["v0.3", "v0.4"]) {
  test(`${version} restricts sentry effect evidence to source references`, () => {
    const base = new URL(`../plugin/skills/faff/contracts/evidence-${version}/schema/`, import.meta.url);
    const schema = JSON.parse(readFileSync(new URL("run-event.schema.json", base), "utf8"));
    for (const type of ["sentry-checkpoint", "sentry-trip"]) {
      const event = JSON.parse(readFileSync(new URL(`examples/events/${type}.example.json`, base), "utf8"));
      const evidence = { event_seq: null };
      event.data.verdicts = [{ signal, severity: "trip", evidence }];
      const validate = () => validateAgainstSchema(event, schema);
      assert.deepEqual(validate(), []);
      evidence.effects = [source, { ...source, issue: null, effects_seq: [] }];
      assert.deepEqual(validate(), []);
      for (const bad of [
        { ...source, target: "never copy the effect" }, { ...source, effects_seq: ["31"] },
        { issue: source.issue, step: source.step }, { ...source, missing_audit: ["other"] },
      ]) {
        evidence.effects = [bad];
        assert.ok(validate().length, JSON.stringify(bad));
      }
      if (type === "sentry-checkpoint") {
        evidence.effects = [source];
        event.data.effects_warning = { effects: [source] };
        assert.deepEqual(validate(), []);
        event.data.effects_warning.effects = [{ ...source, target: "private" }];
        assert.ok(validate().length);
      }
    }
  });
}
