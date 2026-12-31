// Reads how a test run ended from its exit code and its output. The counts come from the summary
// the test runner prints last, never from a word found somewhere in the log.

import { unreachable } from "../../kernel/defect.ts";
import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import type { TestReader } from "./plan.ts";

export interface TestCounts {
  readonly tests: number;
  readonly passed: number;
  readonly failed: number;
  readonly skipped: number;
  /** Tests marked as not written yet (node) or as expected to fail (Python). */
  readonly todo: number;
  readonly cancelled: number;
}

export type TestRunReading =
  | {
      readonly kind: "summarised";
      readonly exitCode: number;
      readonly counts: TestCounts;
      /** Test files that were counted as one passing test each because they held none. */
      readonly filesWithoutTests: readonly string[];
    }
  | { readonly kind: "no-summary"; readonly exitCode: number; readonly reason: NoSummary };

/** Why a test run's output gives no counts. */
export type NoSummary =
  | { readonly kind: "no-tap-summary" }
  /** node's summary is there and lacks the line for one count, such as `# pass`. */
  | { readonly kind: "tap-count-missing"; readonly count: string }
  | { readonly kind: "no-unittest-ran-line" }
  | { readonly kind: "no-unittest-status-line" };

export const describeNoSummary = (reason: NoSummary): string => {
  switch (reason.kind) {
    case "no-tap-summary":
      return "node printed no test summary";
    case "tap-count-missing":
      return `the summary has no "# ${reason.count}" line`;
    case "no-unittest-ran-line":
      return 'unittest printed no "Ran N tests" line';
    case "no-unittest-status-line":
      return "unittest printed no final OK or FAILED line";
    default:
      return unreachable(reason, "describeNoSummary");
  }
};

export interface TestRunOutput {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

const linesOf = (text: string): readonly string[] => text.split(/\r?\n/);

const lastIndexMatching = (lines: readonly string[], pattern: RegExp): Maybe<number> => {
  const at = lines.findLastIndex((line) => pattern.test(line));
  return at < 0 ? Maybe.nothing() : Maybe.some(at);
};

const numberIn = (line: string, pattern: RegExp): Maybe<number> =>
  Maybe.fromNullable(pattern.exec(line))
    .andThen((match) => Maybe.fromNullable(match[1]))
    .map(Number);

/** The count on a `# name N` line of node's TAP summary. */
const tapCount = (summary: readonly string[], name: string): Result<number, NoSummary> => {
  const pattern = new RegExp(`^# ${name} (\\d+)\\s*$`);
  return Maybe.fromNullable(summary.find((line) => pattern.test(line)))
    .andThen((line) => numberIn(line, pattern))
    .toResult((): NoSummary => ({ kind: "tap-count-missing", count: name }));
};

// node reports a file that holds no test as one passing test named after the file, at the top level.
const TOP_LEVEL_PASS = /^ok \d+ - (.*)$/;
const passedAsItself = (lines: readonly string[], file: string): boolean =>
  lines.some((line) => Maybe.fromNullable(TOP_LEVEL_PASS.exec(line)).andThen((match) => Maybe.fromNullable(match[1])).unwrapOr("") === file);

// node --test prints its summary once, after every test: "# tests", "# suites", "# pass", "# fail",
// "# cancelled", "# skipped", "# todo". A test can print a line that looks like one of these, so
// only the lines from the last "# tests" line on are read.
const readNodeTap = (output: TestRunOutput, testFiles: readonly string[]): TestRunReading => {
  const lines = linesOf(output.stdout);
  const summary = lastIndexMatching(lines, /^# tests \d+\s*$/).map((at) => lines.slice(at));
  if (summary.isNothing()) return { kind: "no-summary", exitCode: output.exitCode, reason: { kind: "no-tap-summary" } };
  const count = (name: string): Result<number, NoSummary> => tapCount(summary.value, name);
  return Result.struct({ tests: count("tests"), passed: count("pass"), failed: count("fail"), skipped: count("skipped"), todo: count("todo"), cancelled: count("cancelled") }).match({
    ok: (counts): TestRunReading => ({ kind: "summarised", exitCode: output.exitCode, counts, filesWithoutTests: testFiles.filter((file) => passedAsItself(lines, file)) }),
    err: (reason): TestRunReading => ({ kind: "no-summary", exitCode: output.exitCode, reason }),
  });
};

/** The count of one outcome in the brackets of unittest's last line, such as "FAILED (failures=1, skipped=2)". */
const unittestCount = (detail: string, name: string): number => numberIn(detail, new RegExp(`(?:^|, )${name}=(\\d+)`)).unwrapOr(0);

// unittest ends with "Ran N tests in ..." and then "OK", "FAILED" or "NO TESTS RAN", each with the
// counts of what did not simply pass in brackets. Both go to standard error.
const readPythonUnittest = (output: TestRunOutput): TestRunReading => {
  const lines = linesOf(output.stderr);
  const ranPattern = /^Ran (\d+) tests? in /;
  const statusPattern = /^(?:OK|FAILED|NO TESTS RAN)(?: \((.*)\))?\s*$/;
  const ranAt = lastIndexMatching(lines, ranPattern);
  if (ranAt.isNothing()) return { kind: "no-summary", exitCode: output.exitCode, reason: { kind: "no-unittest-ran-line" } };
  const tail = lines.slice(ranAt.value);
  const tests = Maybe.first(tail)
    .andThen((ranLine) => numberIn(ranLine, ranPattern))
    .unwrapOr(0);
  const status = Maybe.fromNullable(tail.find((line) => statusPattern.test(line)));
  if (status.isNothing()) return { kind: "no-summary", exitCode: output.exitCode, reason: { kind: "no-unittest-status-line" } };
  const detail = Maybe.fromNullable(statusPattern.exec(status.value)).andThen((match) => Maybe.fromNullable(match[1])).unwrapOr("");
  const failed = unittestCount(detail, "failures") + unittestCount(detail, "errors") + unittestCount(detail, "unexpected successes");
  const skipped = unittestCount(detail, "skipped");
  const todo = unittestCount(detail, "expected failures");
  // A final FAILED with no count that explains it is kept as one failure, so it cannot read as a pass.
  const unexplained = status.value.startsWith("FAILED") && failed === 0 ? 1 : 0;
  const counts = { tests, passed: Math.max(tests - failed - skipped - todo, 0), failed: failed + unexplained, skipped, todo, cancelled: 0 };
  return { kind: "summarised", exitCode: output.exitCode, counts, filesWithoutTests: [] };
};

export const readTestRun = (reader: TestReader, output: TestRunOutput, testFiles: readonly string[]): TestRunReading => {
  switch (reader) {
    case "node-tap":
      return readNodeTap(output, testFiles);
    case "python-unittest":
      return readPythonUnittest(output);
    default:
      return unreachable(reader, "readTestRun");
  }
};

/** What is kept as command.log: standard output, then standard error under a line that says so. */
export const commandLog = (stdout: string, stderr: string): string => (stderr === "" ? stdout : `${stdout}${stdout === "" || stdout.endsWith("\n") ? "" : "\n"}--- standard error ---\n${stderr}`);
