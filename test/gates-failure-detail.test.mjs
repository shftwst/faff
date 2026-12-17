import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { runSingleSpawnSync, runUnit } = require("../plugin/skills/faff/bin/lib/gates-exec.js");

function runner(t, source) {
  const root = mkdtempSync(join(tmpdir(), "gate-diagnostic-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, "run.cjs"), source);
  const rung = { kind: "UNIT", name: "test", command: "node run.cjs" };
  return {
    root,
    sync: () => runSingleSpawnSync(rung, root, 8000),
    async: () => runUnit(rung, { id: "whole", command: rung.command }, root, 8000),
  };
}

const noisy = 'console.log("ok unrelated test\\n".repeat(5000) + "# fail 1"); process.exitCode = 1;';

for (const mode of ["sync", "async"]) {
  test(mode + " retains the early TAP failure, its assertion and the final summary within the existing limit", async t => {
    const run = runner(t, 'console.log("not ok 1 - invoice format\\n  ---\\n  error: invoice id missing\\n  ...");' + noisy);
    const result = await run[mode]();
    assert.equal(result.status, "fail");
    assert.ok(result.detail.length <= 500);
    assert.match(result.detail, /not ok 1 - invoice format/);
    assert.match(result.detail, /error: invoice id missing/);
    assert.match(result.detail, /# fail 1/);
    assert.equal((result.detail.match(/invoice format/g) || []).length, 1);
  });

  test(mode + " retains a split stderr diagnostic without printing configured or secret-shaped values", async t => {
    const run = runner(t, 'process.stderr.write("Err");setTimeout(() => {console.error("or: invalid " + process.env.GATE_SUMMARY_FIXTURE + " token=abcdefghijklmnop");' + noisy + '}, 15);');
    mkdirSync(join(run.root, ".faff"));
    writeFileSync(join(run.root, ".faff/config.yaml"), "backends:\n  x:\n    api_key_env: GATE_SUMMARY_FIXTURE\n");
    const before = process.env.GATE_SUMMARY_FIXTURE;
    process.env.GATE_SUMMARY_FIXTURE = "fixture-sensitive-value";
    t.after(() => { if (before === undefined) delete process.env.GATE_SUMMARY_FIXTURE; else process.env.GATE_SUMMARY_FIXTURE = before; });
    const { status, detail } = await run[mode]();
    assert.equal(status, "fail");
    assert.ok(detail.length <= 500);
    assert.match(detail, /Error: invalid/);
    assert.doesNotMatch(detail, /fixture-sensitive-value|abcdefghijklmnop/);
    assert.match(detail, /# fail 1/);
  });

  test(mode + " never changes a verdict from output text and preserves short or unrecognised output", async t => {
    const oldTail = "x".repeat(500);
    for (const [source, expectedStatus, expectedDetail] of [
      ['console.error("Error: expected text");process.stdout.write("x".repeat(5100));', "pass", oldTail],
      ['process.stdout.write("x".repeat(5100));process.exitCode = 1;', "fail", oldTail],
      ['console.error("Error: short");process.exitCode = 1;', "fail", "Error: short\n"],
      ['console.error("Error: expected text");process.stdout.write("x".repeat(5100));process.exitCode = 127;', "errored", oldTail],
    ]) {
      const result = await runner(t, source)[mode]();
      assert.equal(result.status, expectedStatus);
      assert.equal(result.detail, expectedDetail);
    }
  });
}

const { GateDiagnostic } = require("../plugin/skills/faff/bin/lib/gates-failure-detail.js");

function earlier(parts, root) {
  const diagnostic = new GateDiagnostic();
  for (const [stream, text] of parts) diagnostic.observe(stream, text);
  const tail = ("ok unrelated test\n".repeat(60) + "# fail 1\n").slice(-500);
  return diagnostic.render(tail, root);
}

test("a TAP test owns only its own assertion, including a split multiline message", t => {
  const { root } = runner(t, "");
  const parts = [
    ["stdout", "Error: expected rejection\nnot "],
    ["stdout", "ok 1 - invoice format\r\n  ---\r\n  error: |-"],
    ["stderr", "Error: unrelated\n"],
    ["stdout", "\r\n    invoice id missing\r\n  ...\r\nnot ok 2 - dates\n  error: timezone missing\n"],
  ];
  const text = earlier(parts, root);
  assert.match(text, /not ok 1 - invoice format\ninvoice id missing/);
  assert.doesNotMatch(text, /expected rejection|unrelated\n|timezone missing/);
  assert.ok(text.length <= 500);
});

test("never borrow a later test's error, print a partial line or expose a control sequence", t => {
  const { root } = runner(t, "");
  for (const body of [
    "not ok 1 - first\nnot ok 2 - second\n  error: later\n",
    "not ok 1 - first\n  ---\n  ...\n  error: later\n",
    "not ok 1 - first\n  error: " + "a".repeat(5000) + "\n",
    "not ok 1 - first\n  error: \x1b[31mcolour\n",
    "not ok 1 - first\n  error: |-\n    " + "a".repeat(5000) + "\n",
  ]) {
    const text = earlier([["stdout", body]], root);
    assert.match(text, /not ok 1 - first/);
    assert.doesNotMatch(text, /later|aaaa|\x1b|colour/);
  }
});

test("a single summary line survives redaction of an earlier truncated fragment", t => {
  const { root } = runner(t, "");
  const diagnostic = new GateDiagnostic();
  diagnostic.observe("stderr", "Error: unavailable region\n");
  const tail = ("x".repeat(500) + "\n# fail 1\n").slice(-500);
  const text = diagnostic.render(tail, root);
  assert.match(text, /# fail 1/);
  assert.match(text, /Error: unavailable region/);
  assert.ok(text.length <= 500);
});

test("an assertion at the start of the old tail survives when the missing test name is added", t => {
  const { root } = runner(t, "");
  const diagnostic = new GateDiagnostic();
  const tail = ("# more\n  error: wrong format\n" + "ok\n".repeat(170)).slice(0, 500);
  diagnostic.observe("stdout", "not ok 1 - invoice\n  ---\n  error: wrong format\n" + tail);
  const text = diagnostic.render(tail, root);
  assert.match(text, /not ok 1 - invoice/);
  assert.match(text, /error: wrong format/);
  assert.ok(text.length <= 500);
});
