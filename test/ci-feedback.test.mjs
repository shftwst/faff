import assert from "node:assert/strict";
import { test } from "node:test";
import { selected, totals, focusedResult } from "../.dagger/modules/ci/src/feedback.mjs";

const path = "test/example.test.mjs";
const pass = [
  "TAP version 13", "# Subtest: real assertion", "ok 1 - real assertion", "1..1", "# tests 1",
  "# suites 0", "# pass 1", "# fail 0", "# cancelled 0", "# skipped 0", "# todo 0", "# duration_ms 22", "",
].join("\n");
const skip = pass.replace("pass 1", "pass 0").replace("skipped 0", "skipped 1");
const empty = pass.replaceAll("real assertion", "/repo/" + path);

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
