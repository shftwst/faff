import assert from "node:assert/strict";
import { test } from "node:test";
import { outcomeOfTestRun } from "./case-outcome.ts";
import { commandLog, describeNoSummary, readTestRun, type TestCounts, type TestRunReading } from "./test-run.ts";

const tapSummary = (counts: Partial<Record<"tests" | "pass" | "fail" | "cancelled" | "skipped" | "todo", number>>): string => {
  const all = { tests: 2, pass: 2, fail: 0, cancelled: 0, skipped: 0, todo: 0, ...counts };
  return `1..${all.tests}\n# tests ${all.tests}\n# suites 0\n# pass ${all.pass}\n# fail ${all.fail}\n# cancelled ${all.cancelled}\n# skipped ${all.skipped}\n# todo ${all.todo}\n# duration_ms 12.5\n`;
};
const node = (stdout: string, exitCode = 0, testFiles: readonly string[] = []): TestRunReading => readTestRun("node-tap", { exitCode, stdout, stderr: "" }, testFiles);
const python = (stderr: string, exitCode = 0): TestRunReading => readTestRun("python-unittest", { exitCode, stdout: "", stderr }, []);
const counts = (more: Partial<TestCounts>): TestCounts => ({ tests: 2, passed: 2, failed: 0, skipped: 0, todo: 0, cancelled: 0, ...more });
const statusOf = (reading: TestRunReading): string => outcomeOfTestRun(reading).status;

test("node's summary is read count by count", () => {
  assert.deepEqual(node(`TAP version 13\nok 1 - a\nok 2 - b\n${tapSummary({ tests: 7, pass: 3, fail: 1, cancelled: 1, skipped: 1, todo: 1 })}`, 1), {
    kind: "summarised",
    exitCode: 1,
    counts: { tests: 7, passed: 3, failed: 1, skipped: 1, todo: 1, cancelled: 1 },
    filesWithoutTests: [],
  });
});

test("only the last summary counts: a test that prints lines like a summary changes nothing", () => {
  const forged = "# tests 99\n# pass 99\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n";
  const reading = node(`${forged}not ok 1 - real\n${tapSummary({ tests: 1, pass: 0, fail: 1 })}`, 1);
  assert.deepEqual(reading.kind === "summarised" ? reading.counts : {}, counts({ tests: 1, passed: 0, failed: 1 }));
  assert.equal(statusOf(reading), "fail");
});

test("output with no summary, or with part of one, is no-summary and never a pass", () => {
  assert.deepEqual(node("TAP version 13\nok 1 - a\n", 0), { kind: "no-summary", exitCode: 0, reason: { kind: "no-tap-summary" } });
  assert.deepEqual(node("# tests 2\n# pass 2\n# fail 0\n", 0), { kind: "no-summary", exitCode: 0, reason: { kind: "tap-count-missing", count: "skipped" } });
  assert.equal(statusOf(node("", 0)), "incomplete");
  assert.match(outcomeOfTestRun(node("", 137)).detail, /exit code 137/);
});

test("a test file that held no test is named, however node counted it", () => {
  const reading = node(`# Subtest: test/empty.test.mjs\nok 1 - test/empty.test.mjs\nok 2 - a real test\n${tapSummary({})}`, 0, ["test/empty.test.mjs", "test/full.test.mjs"]);
  assert.deepEqual(reading.kind === "summarised" ? reading.filesWithoutTests : [], ["test/empty.test.mjs"]);
  assert.deepEqual(outcomeOfTestRun(reading), { ...outcomeOfTestRun(reading), status: "incomplete", detail: "no test ran in test/empty.test.mjs" });
});

test("unittest's last lines are read: the count of tests, then what did not simply pass", () => {
  assert.deepEqual(python("..\n-----\nRan 2 tests in 0.010s\n\nOK\n"), { kind: "summarised", exitCode: 0, counts: counts({}), filesWithoutTests: [] });
  assert.deepEqual(python("Ran 9 tests in 1.2s\n\nFAILED (failures=2, errors=1, skipped=1, expected failures=1, unexpected successes=1)\n", 1), {
    kind: "summarised",
    exitCode: 1,
    counts: { tests: 9, passed: 3, failed: 4, skipped: 1, todo: 1, cancelled: 0 },
    filesWithoutTests: [],
  });
  assert.deepEqual(python("Ran 1 test in 0.1s\n\nOK (skipped=1)\n").kind === "summarised" && statusOf(python("Ran 1 test in 0.1s\n\nOK (skipped=1)\n")), "incomplete");
});

test("the word skipped somewhere in a log is not a skipped test", () => {
  assert.equal(statusOf(python("test_skipped= handling ... ok\nskipped rows are logged\nRan 2 tests in 0.010s\n\nOK\n")), "pass");
});

test("unittest output with no final lines is no-summary", () => {
  assert.deepEqual(python("Traceback (most recent call last):\nImportError\n", 1), { kind: "no-summary", exitCode: 1, reason: { kind: "no-unittest-ran-line" } });
  assert.deepEqual(python("Ran 2 tests in 0.010s\n", 1), { kind: "no-summary", exitCode: 1, reason: { kind: "no-unittest-status-line" } });
  assert.equal(describeNoSummary({ kind: "no-tap-summary" }), "node printed no test summary");
  assert.equal(describeNoSummary({ kind: "tap-count-missing", count: "skipped" }), 'the summary has no "# skipped" line');
  assert.equal(describeNoSummary({ kind: "no-unittest-ran-line" }), 'unittest printed no "Ran N tests" line');
  assert.equal(describeNoSummary({ kind: "no-unittest-status-line" }), "unittest printed no final OK or FAILED line");
});

test("a final FAILED with no count still reads as a failure", () => {
  assert.equal(statusOf(python("Ran 2 tests in 0.010s\n\nFAILED\n", 1)), "fail");
});

const summarised = (more: Partial<TestCounts>, exitCode = 0): TestRunReading => ({ kind: "summarised", exitCode, counts: counts(more), filesWithoutTests: [] });

test("a pass needs every test to have run and passed, and an exit code that agrees", () => {
  assert.deepEqual(outcomeOfTestRun(summarised({})), { status: "pass", detail: "2 tests passed", tests: outcomeOfTestRun(summarised({})).tests, installed: outcomeOfTestRun(summarised({})).installed });
  assert.equal(statusOf(summarised({ tests: 0, passed: 0 })), "incomplete");
  assert.equal(statusOf(summarised({ tests: 0, passed: 0 }, 1)), "incomplete");
  assert.equal(statusOf(summarised({ passed: 1, skipped: 1 })), "incomplete");
  assert.equal(statusOf(summarised({ passed: 1, todo: 1 })), "incomplete");
  assert.equal(statusOf(summarised({ passed: 1, cancelled: 1 }, 1)), "incomplete");
  assert.equal(statusOf(summarised({ passed: 1 })), "incomplete");
  assert.equal(statusOf(summarised({}, 1)), "incomplete");
});

test("a counted failure is a failure whatever the exit code, and whatever else was skipped", () => {
  assert.equal(statusOf(summarised({ passed: 1, failed: 1 }, 0)), "fail");
  assert.equal(statusOf(summarised({ passed: 0, failed: 1, skipped: 1 }, 1)), "fail");
  assert.equal(outcomeOfTestRun(summarised({ passed: 1, failed: 1 }, 1)).detail, "1 test of 2 failed; see command.log");
});

test("the kept log is standard output, then standard error under its own line", () => {
  assert.equal(commandLog("out\n", ""), "out\n");
  assert.equal(commandLog("out", "err\n"), "out\n--- standard error ---\nerr\n");
  assert.equal(commandLog("", "err\n"), "--- standard error ---\nerr\n");
});
