import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { caseStartLine } from "./helpers/case-start.mjs";
import { env } from "./helpers/gates-budget.mjs";

const probe = join(import.meta.dirname, "fixtures", "ci-feedback", "case-start-probe.mjs");

test("the case-start line names the repository-relative file taken from the url it is given", () => {
  const url = pathToFileURL(join(import.meta.dirname, "some-file.test.mjs")).href;
  assert.equal(caseStartLine(url, "a case"), "faff-case-start: test/some-file.test.mjs > a case\n");
});

test("a title with CR or LF becomes one line with spaces in their place", () => {
  const url = pathToFileURL(join(import.meta.dirname, "some-file.test.mjs")).href;
  const line = caseStartLine(url, "one\r\ntwo\nthree\rfour");
  assert.equal(line, "faff-case-start: test/some-file.test.mjs > one  two three four\n");
  assert.equal(line.indexOf("\n"), line.length - 1);
});

test("a registered file writes its line to stderr before each case body runs", () => {
  const r = spawnSync(process.execPath, ["--test", "--test-reporter=tap", probe], { encoding: "utf8", env: env() });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const out = r.stdout + r.stderr;
  const first = "faff-case-start: test/fixtures/ci-feedback/case-start-probe.mjs > first  case";
  const second = "faff-case-start: test/fixtures/ci-feedback/case-start-probe.mjs > second case writes to stderr";
  assert.ok(out.includes(first), out);
  assert.ok(out.indexOf(first) < out.indexOf(second), out);
  assert.ok(out.indexOf(second) < out.indexOf("body"), out);
});
