import assert from "node:assert/strict";
import { test } from "node:test";
import { focusedFiles, focusedResult, linuxPlatform, selected, serialSuite, totals } from "../.dagger/modules/ci/src/feedback.mjs";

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
