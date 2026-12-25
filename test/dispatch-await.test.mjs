import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { runCli } from "./helpers/run-cli.mjs";
import digest from "../plugin/skills/faff/bin/lib/integrity-digest.js";
import timing from "../plugin/skills/faff/bin/lib/run-timing.js";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "faff-await-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const id = "run-20991231-000000-beepboop-full-test";
  const dir = join(root, ".faff", "runs", id);
  mkdirSync(dir, { recursive: true });
  spawnSync("git", ["-C", root, "init", "-q"]);
  const file = join(dir, "run-ledger.json"), log = join(dir, "events.jsonl");
  const now = new Date().toISOString();
  const ledger = { schema_version: 1, run_id: id, level: "L3", budget: { measure_root: root },
    admitted: ["A", "B"], outcomes: {}, owner: { status: "running", started_at: now, last_heartbeat: now } };
  writeFileSync(file, JSON.stringify(ledger));
  writeFileSync(join(root, ".faffrc.yaml"), "");
  writeFileSync(join(dir, "heartbeat"), now + "\n");
  const cli = (args, input) => runCli(args, { cwd: root, input, env: { ...process.env, CLAUDE_CONFIG_DIR: join(root, "empty") } });
  for (const event of [{ phase: "run", type: "run-start" }, { phase: "build", type: "build-start", issue: "A" }]) {
    const r = cli(["events", "append", "--run", id, "--root", root], JSON.stringify(event));
    assert.equal(r.code, 0, r.stderr);
  }
  const held = digest.buildManifest(dir, null, true);
  const command = ["dispatch", "await-return", "--root", root, "--run-dir", dir, "--session-id", "absent"];
  const run = (args, manifest = held) => cli([...command, ...args], JSON.stringify(manifest));
  const check = () => readFileSync(log, "utf8").trim().split("\n").map(l => JSON.parse(l).type);
  return { dir, file, log, root, held, run, check, ledger };
}

test("a ready hint wakes one supervised wait, without recording or admitting the worker", t => {
  const f = fixture(t);
  timing.noteTiming(f.dir, "A", "worker-evidence-ready", new Date().toISOString());
  const r = f.run(["--timeout-ms", "0", "A", "B"]);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  const out = JSON.parse(r.stdout);
  assert.equal(out.action, "continue");
  assert.deepEqual(out.wait, { wake: "evidence-ready", issue: "A", checkpoints: 1 });
  assert.deepEqual(digest.diffAgainstManifest(f.dir, out.baseline), []);
  assert.deepEqual(f.check(), ["run-start", "build-start", "budget-checkpoint", "sentry-checkpoint"]);
  assert.deepEqual(JSON.parse(readFileSync(f.file)).outcomes, {});
});

test("non-matching hints still checkpoint and a forged or stale baseline stops before writes", t => {
  const f = fixture(t);
  timing.noteTiming(f.dir, "B", "worker-evidence-ready", new Date().toISOString());
  const args = ["--timeout-ms", "0", "A", "B"];
  for (const bad of [{}, { ...f.held, members: {} }]) assert.equal(f.run(args, bad).code, 2);
  assert.equal(f.check().length, 2);
  const r = f.run(args);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  const out = JSON.parse(r.stdout);
  assert.deepEqual(out.wait, { wake: "checkpoint", checkpoints: 1 });
  appendFileSync(f.file, " ");
  assert.equal(f.run(args, out.baseline).code, 1);
  assert.equal(f.check().length, 4);
});

test("invalid wait limits and issue paths cannot start a checkpoint", t => {
  const f = fixture(t);
  for (const flags of [[], ["../x"], ["A,B"], ["--timeout-ms", "-1", "A"], ["--timeout-ms", "180001", "A"]]) {
    assert.equal(f.run(flags).code, 2);
  }
  assert.equal(f.check().length, 2);
});

async function simulate(t, overrides = {}) {
  const { awaitReturn } = await import("../plugin/skills/faff/bin/lib/dispatch-await.js");
  const f = fixture(t);
  let elapsed = 0, n = 0;
  const run = () => awaitReturn(f.dir, f.held, ["A", "B"], 180000, {
    now: () => elapsed,
    wallClock: () => 1700000000000 + elapsed,
    settle: ms => { elapsed += ms; overrides.settle?.(f, ms); },
    wait: (dir, issues, ms) => {
      assert.deepEqual(issues, ["A", "B"]);
      assert.ok(ms >= 0 && ms <= 60000);
      elapsed += ms;
      return overrides.wait?.(f, n) ?? { wake: "checkpoint" };
    },
    checkpoint: () => {
      n++;
      return { action: "continue", faults: [], needs_judgement: [], intervention: "continue",
        forbidden: false, verdicts: [], ...overrides.checkpoint?.(f, n) };
    },
  });
  return { f, run, count: () => n };
}

test("only clean idle checks repeat, and the first unverified hint ends the wait", async t => {
  const idle = await simulate(t);
  assert.equal(idle.run().wait.checkpoints, 3);
  const hint = await simulate(t, { wait: (_, n) => n === 1 ? { wake: "evidence-ready", issue: "A" } : undefined });
  assert.deepEqual(hint.run().wait, { wake: "evidence-ready", issue: "A", checkpoints: 2 });
  for (const change of [{ action: "abort" }, { action: "narrow" }, { intervention: "pause" },
    { faults: ["no-consult"] }, { verdicts: [{}] }, { needs_judgement: [{}] }, { forbidden: true }]) {
    const scenario = await simulate(t, { checkpoint: () => change });
    const out = scenario.run();
    assert.equal(out.wait.checkpoints, 1);
    for (const [k, v] of Object.entries(change)) assert.deepEqual(out[k], v);
  }
});

test("a modified ledger during a wait or without its exact writer receipt cannot advance custody", async t => {
  const during = await simulate(t, { wait: f => { appendFileSync(f.file, " "); } });
  assert.throws(during.run, /tampered/);
  assert.equal(during.count(), 0);
  const missing = await simulate(t, { checkpoint: f => { appendFileSync(f.file, " "); } });
  assert.throws(missing.run, /tampered/);
  assert.equal(missing.count(), 1);
  const changed = await simulate(t, { checkpoint: () => ({ ledger_write: { ledger_sha256_before: "0".repeat(64), ledger_sha256_after: "a".repeat(64) } }) });
  assert.throws(changed.run, /receipt/);
});

test("each confirmed write advances the in-memory chain before the next idle check", async t => {
  const hash = bytes => createHash("sha256").update(bytes).digest("hex");
  const scenario = await simulate(t, { checkpoint: f => {
    const before = hash(readFileSync(f.file));
    appendFileSync(f.file, " ");
    return { ledger_write: { ledger_sha256_before: before, ledger_sha256_after: hash(readFileSync(f.file)) } };
  } });
  const out = scenario.run();
  assert.equal(scenario.count(), 3);
  assert.deepEqual(out.baseline, digest.buildManifest(scenario.f.dir, null, true));
  assert.equal(out.ledger_write, undefined);
});

test("a real budget stop takes precedence over a ready hint", t => {
  const f = fixture(t);
  writeFileSync(join(f.root, ".faffrc.yaml"), "budget:\n  max_attempts: 1\n  at_ceiling: stop\n");
  f.ledger.outcomes.B = "shipped";
  writeFileSync(f.file, JSON.stringify(f.ledger));
  timing.noteTiming(f.dir, "A", "worker-evidence-ready", new Date().toISOString());
  const r = f.run(["--timeout-ms", "0", "A"], digest.buildManifest(f.dir, null, true));
  const out = JSON.parse(r.stdout);
  assert.equal(r.code, 3, r.stderr + r.stdout);
  assert.equal(out.action, "stop");
  assert.equal(out.wait.wake, "evidence-ready");
  assert.equal(out.wait.checkpoints, 1);
  assert.deepEqual(digest.diffAgainstManifest(f.dir, out.baseline), []);
});

test("the manifest must carry both a ledger digest and event prefix before any check", t => {
  const f = fixture(t);
  for (const name of ["events.jsonl", "run-ledger.json"]) {
    const held = structuredClone(f.held);
    held.members[name] = {present: true};
    const r = f.run(["--timeout-ms", "0", "A"], held);
    assert.equal(r.code, 2, r.stderr + r.stdout);
    assert.equal(JSON.parse(r.stdout).baseline, undefined);
  }
  assert.equal(f.check().length, 2);
});

test("a changed event prefix while waiting prevents any write", async t => {
  const scenario = await simulate(t, { wait: f => {
    writeFileSync(f.log, readFileSync(f.log, "utf8").replace("run-start", "run-pause"));
  } });
  assert.throws(scenario.run, /tampered.*events/);
  assert.equal(scenario.count(), 0);
});

test("a false post-hash stops the chain and preserves the nested checkpoint decision", async t => {
  const scenario = await simulate(t, { checkpoint: f => {
    const ledger_sha256_before = f.held.members["run-ledger.json"].sha256;
    appendFileSync(f.file, " ");
    return {action: "abort", ledger_write: {ledger_sha256_before, ledger_sha256_after: "c".repeat(64)}};
  } });
  assert.throws(scenario.run, e => e.checkpoint?.action === "abort" && !e.baseline);
  assert.equal(scenario.count(), 1);
});

test("an already due checkpoint precedes the remaining return grace, bounded by the overall deadline", async t => {
  const order = [];
  const signal = { wake: "evidence-ready", issue: "A", readyAt: 1700000055000 };
  const pending = await simulate(t, {
    wait: () => signal,
    checkpoint: () => { order.push("checkpoint"); },
    settle: (_, ms) => order.push(ms),
  });
  assert.deepEqual(pending.run().wait, { wake: "evidence-ready", issue: "A", checkpoints: 1 });
  assert.deepEqual(order, ["checkpoint", 8000]);
  const final = await simulate(t, {
    wait: (_, n) => n === 2 ? { ...signal, readyAt: 1700000180000 } : undefined,
    settle: () => assert.fail("past the wait ceiling"),
  });
  assert.equal(final.run().wait.checkpoints, 3);
});

test("return grace never delays a non-idle decision or hides a custody change", async t => {
  const wait = () => ({ wake: "evidence-ready", issue: "A", readyAt: 1700000060000 });
  for (const decision of [{ action: "abort" }, { intervention: "pause" }, { faults: ["no-consult"] },
    { verdicts: [{}] }, { needs_judgement: [{}] }, { forbidden: true }]) {
    const scenario = await simulate(t, { wait, checkpoint: () => decision, settle: () => assert.fail("delayed") });
    assert.equal(scenario.run().wait.checkpoints, 1);
  }
  const changed = await simulate(t, { wait, settle: f => appendFileSync(f.file, " ") });
  assert.throws(changed.run, /tampered/);
  const future = await simulate(t, {
    wait: () => ({ ...wait(), readyAt: Number.MAX_SAFE_INTEGER }),
    settle: (_, ms) => assert.equal(ms, 13000),
  });
  assert.equal(future.run().wait.checkpoints, 1);
});
