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

function passingTap(message, eol = "\n") {
  const suite = ["TAP version 13"];
  for (let n = 1; n <= 40; n++) {
    suite.push("# Subtest: case " + n, "ok " + n + " - case " + n, "  ---", "  duration_ms: 0.123", "  type: 'test'", "  ...");
    if (n === 2 && message) suite.push("# " + message);
    if (n === 40) suite.push("# final diagnostic stays");
  }
  suite.push("1..40", "# tests 40", "# suites 0", "# pass 40", "# fail 0", "# cancelled 0", "# skipped 0", "# todo 0", "# duration_ms 133", "");
  return suite.join(eol);
}

for (const mode of ["sync", "async"]) {
  test(mode + " keeps a completed TAP test's early diagnostic and final counts on success", async t => {
    const message = "Codec returned six records for seven inputs. A separate export path lost a row.";
    const full = passingTap(message);
    assert.ok(!full.slice(-500).includes(message));
    const r = await runner(t, "process.stdout.write(" + JSON.stringify(full) + ")")[mode]();
    assert.equal(r.status, "pass");
    assert.ok(r.detail.includes(message));
    assert.equal(r.detail.split(message).length, 2);
    assert.match(r.detail, /ok 40 - case 40/);
    assert.match(r.detail, /0\.123/);
    assert.match(r.detail, /# final diagnostic stays/);
    assert.match(r.detail, /# tests 40\n# suites 0\n# pass 40\n# fail 0/);
    assert.ok(r.detail.length <= 500);
  });

  test(mode + " a noisy passing TAP run loses only redundant formatting", async t => {
    const full = passingTap("", "\r\n");
    const r = await runner(t, "process.stdout.write(" + JSON.stringify(full) + ")")[mode]();
    assert.equal(r.status, "pass");
    assert.ok(r.detail.length < 400);
    for (const line of full.slice(-500).split("\r\n")) {
      if (/^(?:ok |# (?!Subtest:)|1\.\.)/.test(line)) assert.ok(r.detail.includes(line), line);
    }
    assert.doesNotMatch(r.detail, /\[earlier\]/);
  });

  test(mode + " the same tail without TAP framing or a passing summary stays byte-identical", async t => {
    const full = passingTap("a message");
    for (const output of [full.replace("TAP version 13", "ordinary text"), full.replace("# fail 0", "# fail 1"), full + "ordinary log after the suite\n"]) {
      const r = await runner(t, "process.stdout.write(" + JSON.stringify(output) + ")")[mode]();
      assert.equal(r.status, "pass");
      assert.equal(r.detail, output.slice(-500));
    }
  });
}

test("a split TAP diagnostic keeps stream boundaries and rejects unsafe or partial lines", t => {
  const { root } = runner(t, "");
  const full = passingTap("earlier note");
  function detail(chunks) {
    const d = new GateDiagnostic();
    for (const [stream, chunk] of chunks) d.observe(stream, chunk);
    return d.renderPassed(full.slice(-500), root);
  }
  const where = full.indexOf("earlier note");
  const before = full.slice(0, where);
  const after = full.slice(where + "earlier note".length);
  for (const end of [7, 15, where - 6, where + 4, where + 12]) {
    const text = detail([["stdout", full.slice(0, end)], ["stderr", "# separate warning\n"], ["stdout", full.slice(end)]]);
    assert.match(text, /earlier note/);
    assert.doesNotMatch(text, /separate warning/);
  }
  for (const x of ["oversize" + "k".repeat(260), "control\u001bnote", "broken\ufffdnote"]) {
    const text = detail([["stdout", before], ["stdout", x], ["stdout", after]]);
    assert.doesNotMatch(text, /oversize|control|broken/);
  }
});

test("earlier TAP diagnostics use the gate redactor and cannot displace unique trailing output", t => {
  const { root } = runner(t, "");
  const d = new GateDiagnostic();
  const full = passingTap("response ID " + "abcdefghijklmnop".repeat(2));
  d.observe("stdout", full);
  const text = d.renderPassed(full.slice(-500), root);
  assert.doesNotMatch(text, /abcdefghijklmnop/);
  const labelled = new GateDiagnostic();
  const withSecret = passingTap("token=fixture-sensitive-value");
  labelled.observe("stdout", withSecret);
  assert.doesNotMatch(labelled.renderPassed(withSecret.slice(-500), root), /fixture-sensitive-value/);
  const noSpace = "x".repeat(500 - 76) + "\n1..1\n# tests 1\n# pass 1\n# fail 0\n# cancelled 0\n# todo 0\n# duration_ms 1234\n";
  assert.equal(d.renderPassed(noSpace, root), noSpace);
});

test("TAP suites without a type field retain the first complete diagnostic after their header", t => {
  const { root } = runner(t, "");
  const d = new GateDiagnostic();
  const full = passingTap("first diagnostic").replaceAll("  type: 'test'\n", "")
    .replace("# first diagnostic", "# first diagnostic\n# second diagnostic");
  d.observe("stdout", "  ...\n# preamble\nTAP version 13\n");
  d.observe("stdout", full.slice(full.indexOf("\n") + 1));
  const receipt = d.renderPassed(full.slice(-500), root);
  assert.match(receipt, /first diagnostic/);
  assert.match(receipt, /ok 40 - case 40/);
  assert.doesNotMatch(receipt, /preamble|second diagnostic/);
});

test("other passing reporters keep the original tail", t => {
  const { root } = runner(t, "");
  const d = new GateDiagnostic();
  const full = "✔ run (0.1ms)\nℹ a diagnostic\n".repeat(22) + "ℹ pass 22\nℹ fail 0\nℹ duration_ms 242\n";
  d.observe("stdout", full);
  assert.equal(d.renderPassed(full.slice(-500), root), full.slice(-500));
});

test("partial TAP titles can be recovered only from the same result", t => {
  const { root } = runner(t, "");
  const d = new GateDiagnostic();
  d.observe("stdout", passingTap("additional information"));
  const part = "\nok 7 - recorded case seven\n  ---\n  duration_ms: 0.104\n  ...\n1..7\n# fail 0\n# duration_ms 123\n";
  const receipt = d.renderPassed("ase seven" + part, root);
  assert.match(receipt, /^ok 7 - recorded case seven \(0\.104ms\)/);
  assert.match(receipt, /additional information/);
  assert.match(d.renderPassed("other diagnostic" + part, root), /^other diagnostic\nok 7/);
  const different = "# Subtest: distinct label" + part;
  assert.equal(d.renderPassed(different, root), different);
});

test("A configured credential in a passing diagnostic stays outside the receipt", t => {
  const { root } = runner(t, "");
  mkdirSync(join(root, ".faff"));
  writeFileSync(join(root, ".faff/config.yaml"), "backends:\n  x:\n    api_key_env: TAP_SUMMARY_FIXTURE\n");
  const prior = process.env.TAP_SUMMARY_FIXTURE;
  process.env.TAP_SUMMARY_FIXTURE = "fixture-sensitive-value";
  t.after(() => {
    if (prior === undefined) delete process.env.TAP_SUMMARY_FIXTURE;
    else process.env.TAP_SUMMARY_FIXTURE = prior;
  });
  const full = passingTap("do not repeat fixture-sensitive-value");
  const d = new GateDiagnostic();
  d.observe("stdout", full);
  const receipt = d.renderPassed(full.slice(-500), root);
  assert.doesNotMatch(receipt, /fixture-sensitive-value|do not repeat/);
  assert.match(receipt, /# final diagnostic stays/);
});

test("variation in duration digits preserves a diagnostic when there is room", t => {
  const { root } = runner(t, "");
  const note = "Optional exporter returned negative numbers for the earlier format. Check the separately versioned importer. Retain the case name, totals and timings.";
  for (const duration of ["1", "0.012", "0.123456", "1.000001"]) {
    const full = passingTap(note).replaceAll("  type: 'test'\n", "").replaceAll("0.123", duration);
    const d = new GateDiagnostic();
    d.observe("stdout", full);
    const text = d.renderPassed(full.slice(-500), root);
    assert.ok(text.includes(note), duration);
    assert.ok(text.includes("ok 40 - case 40 (" + duration + "ms)"), duration);
    assert.ok(text.includes("# fail 0"));
    assert.ok(text.length <= 500);
  }
});
