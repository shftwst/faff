// How a commit's test run is read. Node chooses a reporter by its version when none is named (TAP
// on Node 22 when its output is piped, the spec reporter on Node 24), so the tester names the one
// it reads, and a run in any other shape is no answer rather than a failed commit.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { Exit } from "../../../application/ports/outbound/process.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { hostEnvironment } from "./host-environment.ts";
import { HostUntrustedCode, hostSettings } from "./host-untrusted-code.ts";
import { TEST_ARGUMENTS, conclusionOf } from "./node-commit-tester.ts";

const folder = mkdtempSync(path.join(tmpdir(), "faff-e2e-tester-"));
test.after(() => rmSync(folder, { recursive: true, force: true }));
writeFileSync(path.join(folder, "green.test.mjs"), 'import { test } from "node:test";\ntest("green", () => {});\n');

/** A real run of node's test runner on one passing test. The variable that marks a run as nested is left out, or the runner would run nothing. */
const realRun = (...args: readonly string[]): Exit => {
  const { NODE_TEST_CONTEXT: _nested, ...environment } = process.env;
  const ended = spawnSync(process.execPath, [...args], { cwd: folder, env: environment, encoding: "utf8" });
  return { code: ended.status ?? -1, stdout: ended.stdout, stderr: ended.stderr };
};
const concluded = (exit: Exit): string => conclusionOf("abc", exit).match({ ok: (conclusion) => conclusion, err: (error) => error.kind });

const tap = (pass: number, fail: number, cancelled = 0): string => `TAP version 13\n# tests ${pass + fail + cancelled}\n# suites 0\n# pass ${pass}\n# fail ${fail}\n# cancelled ${cancelled}\n# skipped 0\n# todo 0\n`;

test("the tester names the reporter it reads", () => {
  assert.deepEqual(TEST_ARGUMENTS, ["--test", "--test-reporter=tap"]);
});

test("with the tester's own arguments a passing commit is a success", () => {
  assert.equal(concluded(realRun(...TEST_ARGUMENTS)), "success");
});

test("the same passing run in the spec reporter, which Node 24 picks by itself, is no answer and never a failure of the commit", () => {
  const spec = realRun("--test", "--test-reporter=spec");
  assert.equal(spec.code, 0);
  assert.deepEqual(conclusionOf("abc", spec).match({ ok: (conclusion): unknown => conclusion, err: (error): unknown => error }), { kind: "no-test-summary", revision: "abc", exitCode: 0, reason: "node printed no test summary" });
});

test("an operator whose NODE_OPTIONS asks for another reporter does not change what the tester reads: the option never reaches the run", async () => {
  const operator = new Map([...hostEnvironment(), ["NODE_OPTIONS", "--test-reporter=spec"]]);
  // Without the emptied environment the option does reach node, which then refuses two reporters with one destination.
  const { NODE_TEST_CONTEXT: _nested, ...environment } = process.env;
  const leaked = spawnSync(process.execPath, [...TEST_ARGUMENTS], { cwd: folder, env: { ...environment, NODE_OPTIONS: "--test-reporter=spec" }, encoding: "utf8" });
  assert.notEqual(leaked.status, 0);
  assert.match(leaked.stderr, /--test-reporter/);
  const ran = await new HostUntrustedCode(hostSettings(operator)).runNode({ args: TEST_ARGUMENTS, checkout: folder, stdin: Maybe.nothing(), timeoutMs: 30_000, confinement: "may-start-processes" });
  assert.equal(ran.match({ ok: concluded, err: (error) => error.kind }), "success");
});

test("the conclusion comes from the summary's counts and the exit code together", () => {
  assert.equal(concluded({ code: 0, stdout: tap(3, 0), stderr: "" }), "success");
  assert.equal(concluded({ code: 1, stdout: tap(2, 1), stderr: "" }), "failure");
  assert.equal(concluded({ code: 0, stdout: tap(2, 1), stderr: "" }), "failure");
  assert.equal(concluded({ code: 1, stdout: tap(3, 0), stderr: "" }), "failure");
  assert.equal(concluded({ code: 0, stdout: tap(2, 0, 1), stderr: "" }), "failure");
  // A run that tested nothing has shown nothing.
  assert.equal(concluded({ code: 0, stdout: tap(0, 0), stderr: "" }), "failure");
  // A line a test printed is not the summary: only the lines from the last "# tests" on are read.
  assert.equal(concluded({ code: 0, stdout: `# pass 9\n${tap(0, 0)}`, stderr: "" }), "failure");
  assert.equal(concluded({ code: 0, stdout: "# pass 9\n", stderr: "" }), "no-test-summary");
});
