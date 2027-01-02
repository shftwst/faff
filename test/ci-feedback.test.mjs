import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { deathSummary, failureExcerpt, focusedFiles, focusedResult, lastWholeChars, linuxPlatform, selected, serialSuite, totals } from "../.dagger/modules/ci/src/feedback.mjs";

// Real reports from a three-file fixture on each Node version; the first line of each names the command.
const reports = { 20: "report-node20.tap", 24: "report-node24.tap" };
const report = node => readFileSync(new URL("./fixtures/ci-feedback/" + reports[node], import.meta.url), "utf8");
const lastLines = (text, n) => text.trimEnd().split("\n").slice(-n);

const path = "test/example.test.mjs";
const pass = [
  "TAP version 13", "# Subtest: real assertion", "ok 1 - real assertion", "1..1", "# tests 1",
  "# suites 0", "# pass 1", "# fail 0", "# cancelled 0", "# skipped 0", "# todo 0", "# duration_ms 22", "",
].join("\n");
const skip = pass.replace("pass 1", "pass 0").replace("skipped 0", "skipped 1");
const empty = pass.replaceAll("real assertion", "/repo/" + path);

test("Linux checks accept only the two supported platform names", () => {
  for (const platform of ["linux/amd64", "linux/arm64"]) assert.equal(linuxPlatform(platform), platform);
  for (const value of ["", "darwin/arm64", "amd64", "linux/arm", "linux/amd64/extra"]) {
    assert.throws(() => linuxPlatform(value), /Choose linux\/amd64 or linux\/arm64/);
  }
});

test("focus uses a stable, unique set of explicit test paths", () => {
  assert.deepEqual(selected([path, "test/a/b.test.mjs", path]), ["test/a/b.test.mjs", path]);
  for (const paths of [[], ["--test"], ["test/../a.test.mjs"], ["test/*.test.mjs"], ["/test/f.test.mjs"], ["test/helper.mjs"]]) {
    assert.throws(() => selected(paths));
  }
});

test("a compiler-dependent test may skip on Node 20 if it actually passes on Node 24", () => {
  const output = focusedResult(path, skip, pass);
  assert.match(output, /Node 20: 0 passed, 1 skipped/);
  assert.match(output, /Node 24: 1 passed/);
});

test("skipped and empty files cannot produce a successful focused result", () => {
  for (const report of [skip, empty, empty.replaceAll("/repo/", "")]) {
    assert.throws(() => focusedResult(path, report, report), /No passing tests/);
  }
});

test("failed, cancelled, malformed and incomplete TAP totals are rejected", () => {
  for (const report of ["", pass + pass, pass.replace("# fail 0", ""), pass.replace("tests 1", "tests 2"),
    pass.replace("fail 0", "fail 1"), pass.replace("cancelled 0", "cancelled 1")]) {
    assert.throws(() => totals(report, path), /Invalid TAP/);
  }
});

test("focused files run in bounded batches and retain their input order", async () => {
  let active = 0, peak = 0;
  const files = ["a", "b", "c", "d", "e", "f", "g"];
  const result = await focusedFiles(files, async (file) => {
    peak = Math.max(peak, ++active);
    await Promise.resolve();
    if (file === "a") await new Promise(resolve => setImmediate(resolve));
    active--;
    return file;
  });
  assert.equal(peak, 3);
  assert.equal(active, 0);
  assert.deepEqual(result, files);
  const started = [];
  await assert.rejects(focusedFiles(files, async file => {
    started.push(file);
    if (file === "b") throw new Error("file failed");
  }), /file failed/);
  assert.deepEqual(started, files.slice(0, 3));
});

test("serial suites run all four shards one at a time and preserve pass and skip counts", async () => {
  const completed = [];
  const summary = await serialSuite(async shard => {
    assert.equal(completed.length, Number(shard) - 1);
    await new Promise(resolve => setImmediate(resolve));
    completed.push(shard);
    const report = shard === "2" ? pass.replace("# tests 1", "# tests 2").replace("# skipped 0", "# skipped 1") : pass;
    return "Shard " + shard + "\n" + report;
  });
  assert.deepEqual(completed, ["1", "2", "3", "4"]);
  assert.deepEqual(totals(summary, "serial"), { tests: 5, pass: 4, fail: 0, cancelled: 0, skipped: 1, todo: 0 });
});

test("serial suites stop on a missing, repeated, empty, failed or rejected shard", async () => {
  for (const bad of ["", "Shard 1\n" + pass, "Shard 2\n" + skip, "Shard 2\n" + pass.replace("# fail 0", "# fail 1"), null]) {
    const started = [];
    await assert.rejects(serialSuite(async shard => {
      started.push(shard);
      if (shard === "1") return "Shard 1\n" + pass;
      if (bad === null) throw new Error("cancelled");
      return bad;
    }), /Expected Shard 2|No passing tests|Invalid TAP|cancelled/);
    assert.deepEqual(started, ["1", "2"]);
  }
});

for (const node of [20, 24]) {
  const prefix = node === 20 ? "/repo/" : "";

  test(`Node ${node}: a killed file shows its record, its signal and the last case it started`, () => {
    const excerpt = failureExcerpt(report(node)).split("\n");
    const record = excerpt.indexOf(`not ok 1 - ${prefix}test/killed-with-lines.test.mjs`);
    assert.ok(record >= 0);
    assert.ok(excerpt.slice(record, record + 17).includes("  signal: 'SIGKILL'"));
    assert.ok(excerpt.includes("# faff-case-start: test/killed-with-lines.test.mjs > second case kills its own process"));
  });

  test(`Node ${node}: a killed file with no case-start lines says so and keeps its signal`, () => {
    const excerpt = failureExcerpt(report(node)).split("\n");
    assert.ok(excerpt.includes("# no case-start line for test/killed-without-lines.test.mjs"));
    const record = excerpt.indexOf(`not ok 2 - ${prefix}test/killed-without-lines.test.mjs`);
    assert.ok(excerpt.slice(record, record + 17).includes("  signal: 'SIGKILL'"));
  });

  test(`Node ${node}: an ordinary case failure keeps today's block and gets no case-start line`, () => {
    const tap = report(node).split("\n");
    const at = tap.indexOf("not ok 4 - a case that fails an assertion");
    const excerpt = failureExcerpt(report(node));
    assert.ok(excerpt.includes(tap.slice(at, at + 17).join("\n")));
    assert.ok(!excerpt.includes("no case-start line for test/ordinary-failure"));
  });

  test(`Node ${node}: the excerpt ends with the report's last 15 lines`, () => {
    assert.deepEqual(lastLines(failureExcerpt(report(node)), 15), lastLines(report(node), 15));
  });

  test(`Node ${node}: the summary names each killed file, its signal and its last case`, () => {
    assert.deepEqual(deathSummary(failureExcerpt(report(node))), [
      "UNIT died: test/killed-with-lines.test.mjs (SIGKILL) last case: second case kills its own process",
      "UNIT died: test/killed-without-lines.test.mjs (SIGKILL) last case: none",
    ]);
  });
}

test("a passing report has no failure blocks, only its last 15 lines", () => {
  const tap = report(24).replace(/^not ok/gm, "ok");
  assert.deepEqual(failureExcerpt(tap).split("\n"), lastLines(tap, 15));
  assert.deepEqual(deathSummary(failureExcerpt(tap)), []);
});

test("a file killed by an exit code is summarised by that code", () => {
  const tap = report(24).replace("exitCode: ~", "exitCode: 137").replace("signal: 'SIGKILL'", "signal: ~");
  assert.match(deathSummary(failureExcerpt(tap))[0], /^UNIT died: test\/killed-with-lines\.test\.mjs \(exit 137\) last case: /);
});

test("control characters in a case-start line never reach a summary line", () => {
  const tap = report(24).replace("> second case kills its own process", "> bad\rcase\u0000with\u007fcontrols");
  const summary = deathSummary(failureExcerpt(tap));
  assert.ok(summary[0].endsWith("last case: bad case with controls"), summary[0]);
  assert.ok(summary.every(line => !/[\u0000-\u001f\u007f]/.test(line)));
});

test("the excerpt keeps at most 200 lines of failure blocks, and the summary leaves out files cut by that cap", () => {
  const record = n => [
    "# faff-case-start: test/f" + n + ".test.mjs > case " + n,
    "# Subtest: test/f" + n + ".test.mjs", "not ok " + n + " - test/f" + n + ".test.mjs", "  ---", "  duration_ms: 1",
    "  exitCode: ~", "  signal: 'SIGKILL'", "  error: 'test failed'", "  ...",
  ];
  const tap = Array.from({ length: 40 }, (_, i) => record(i + 1)).flat().concat("# tests 40").join("\n") + "\n";
  const excerpt = failureExcerpt(tap).split("\n");
  assert.equal(excerpt.length, 200 + 15);
  const counted = deathSummary(excerpt.join("\n"));
  assert.ok(counted.length > 0 && counted.length < 40);
  assert.ok(counted.every(line => !line.includes("test/f40.test.mjs")));
});

test("a cut inside a multi-byte character starts at the next whole character", () => {
  for (const char of ["é", "€", "😀"]) {
    const size = Buffer.byteLength(char);
    // Drop the first byte of the first character: the limit is one byte short of "char + a".
    const kept = lastWholeChars(char + "a", size);
    assert.equal(kept.toString("utf8"), "a");
    assert.equal(kept.toString("utf8").includes("\ufffd"), false);
  }
});

test("a cut on a character boundary keeps exactly the limit", () => {
  assert.equal(lastWholeChars("ééé", 4).toString("utf8"), "éé");
  assert.equal(lastWholeChars("abc", 2).toString("utf8"), "bc");
});

test("a text shorter than the limit comes back whole", () => {
  assert.equal(lastWholeChars("é€😀", 100).toString("utf8"), "é€😀");
  assert.equal(lastWholeChars("", 10).length, 0);
});
