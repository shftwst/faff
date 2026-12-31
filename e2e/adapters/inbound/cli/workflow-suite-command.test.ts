import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import type { RunSuite, WorkflowSuiteError, WorkflowSuiteRequest } from "../../../application/ports/inbound/run-suite.ts";
import type { SuiteReport } from "../../../domain/workflow-suite/suite-report.ts";
import { report, result } from "../../../domain/workflow-suite/testing/reports.ts";
import { contracts, installed } from "../../../domain/workflow-suite/testing/scenarios.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { WORKFLOW_SUITE_USAGE, type WorkflowSuiteSettings, parseWorkflowSuiteArguments } from "./workflow-suite-arguments.ts";
import { WorkflowSuiteCommand } from "./workflow-suite-command.ts";

const SETTINGS: WorkflowSuiteSettings = { source: "/repo", catalogue: "/repo/test/workflow-suite/scenarios.json", environment: new Map([["PATH", "/bin"]]) };

/** A suite that answers every run with the given report and notes what it was asked. */
const answering = (answer: SuiteReport, asked: WorkflowSuiteRequest[] = []): RunSuite => ({
  select: async (request) => {
    asked.push(request);
    return Result.ok([contracts("reviews"), installed("wave", "parallel")]);
  },
  execute: async (request) => {
    asked.push(request);
    return Result.ok({ runFolder: "/runs/one", report: answer });
  },
});
const refusing = (error: WorkflowSuiteError): RunSuite => ({ select: async () => Result.err(error), execute: async () => Result.err(error) });
const COUNTS = Maybe.some({ tests: 4, passed: 3, failed: 1, skipped: 0, todo: 0, cancelled: 0 });

test("with no arguments the request is the quick profile on HEAD with the shipped catalogue", () => {
  const parsed = parseWorkflowSuiteArguments([], SETTINGS).unwrapOr((error) => assert.fail(error));
  assert.deepEqual(parsed, {
    listOnly: false,
    request: {
      source: "/repo",
      catalogue: { folder: "/repo/test/workflow-suite", name: "scenarios.json" },
      options: { profile: "quick", scenarioNames: [], candidate: "HEAD", baseline: Maybe.nothing(), models: ["claude-opus-5-5"], repeat: 1, timeoutSeconds: 7500 },
      output: Maybe.nothing(),
      environment: SETTINGS.environment,
      runUntrustedCodeUnsandboxed: false,
    },
  });
});

test("only the flag gives the operator's word: the variable the driver sets for the fake forge gives the suite nothing", () => {
  const withVariable: WorkflowSuiteSettings = { ...SETTINGS, environment: new Map([...SETTINGS.environment, ["FAFF_E2E_UNTRUSTED_CODE", "host"]]) };
  const asked = (args: readonly string[], settings: WorkflowSuiteSettings): boolean => parseWorkflowSuiteArguments(args, settings).unwrapOr((error) => assert.fail(error)).request.runUntrustedCodeUnsandboxed;
  assert.equal(asked([], withVariable), false);
  assert.equal(asked(["--profile", "live"], withVariable), false);
  assert.equal(asked(["--run-untrusted-code-unsandboxed"], SETTINGS), true);
  assert.equal(asked(["--profile", "live", "--run-untrusted-code-unsandboxed"], withVariable), true);
  assert.match(WORKFLOW_SUITE_USAGE, /\[--run-untrusted-code-unsandboxed\]/);
  const formerName = parseWorkflowSuiteArguments(["--profile", "live", "--run-untrusted-code-on-host"], SETTINGS);
  assert.match(formerName.match({ ok: () => "parsed", err: (error) => error }), /^--run-untrusted-code-on-host is not a flag any more\. Pass --run-untrusted-code-unsandboxed: /);
});

test("every option reaches the request", () => {
  const args = ["--profile", "release", "--scenario", "a", "--scenario", "b", "--ref", "main", "--baseline", "0.45.0", "--model", "m1", "--model", "m2", "--repeat", "3", "--timeout", "90", "--output", "out", "--catalogue", "other/c.json", "--source", "/elsewhere", "--list"];
  const { listOnly, request } = parseWorkflowSuiteArguments(args, SETTINGS).unwrapOr((error) => assert.fail(error));
  assert.equal(listOnly, true);
  assert.deepEqual(request.options, { profile: "release", scenarioNames: ["a", "b"], candidate: "main", baseline: Maybe.some("0.45.0"), models: ["m1", "m2"], repeat: 3, timeoutSeconds: 90 });
  assert.deepEqual([request.source, request.catalogue, request.output], ["/elsewhere", { folder: path.resolve("other"), name: "c.json" }, Maybe.some(path.resolve("out"))]);
});

test("wrong arguments exit 2 with the reason and the usage, and nothing is run", async () => {
  const command = new WorkflowSuiteCommand(refusing({ kind: "revision-unavailable", arm: "never asked", revision: "" }), SETTINGS);
  const cases: readonly (readonly [readonly string[], RegExp])[] = [
    [["--profile", "nightly"], /^--profile takes one of quick, live, release, not "nightly"\n/],
    [["--repeat", "two"], /^--repeat takes a whole number, not "two"\n/],
    [["--timeout=-5"], /^--timeout takes a whole number, not "-5"\n/],
    [["--frobnicate"], /Unknown option '--frobnicate'/],
    [["stray"], /Unexpected argument 'stray'/],
  ];
  for (const [args, reason] of cases) {
    const output = await command.run(args);
    assert.deepEqual([output.exitCode, output.stdout, output.stderr.endsWith(WORKFLOW_SUITE_USAGE)], [2, "", true], args.join(" "));
    assert.match(output.stderr, reason);
  }
  assert.deepEqual(await command.run(["--help"]), { exitCode: 0, stdout: WORKFLOW_SUITE_USAGE, stderr: "" });
});

test("--list prints the selected scenarios and does not run them", async () => {
  const asked: WorkflowSuiteRequest[] = [];
  const output = await new WorkflowSuiteCommand(answering(report([]), asked), SETTINGS).run(["--profile", "release", "--list"]);
  assert.deepEqual(output, { exitCode: 0, stdout: "reviews [contracts]: what reviews shows\nwave [installed]: what wave shows\n", stderr: "" });
  assert.equal(asked.length, 1);
});

test("a run that passed exits 0 and the summary names the commit tested and each scenario's counts", async () => {
  const passed = report([result("reviews", "pass", { tests: Maybe.some({ tests: 4, passed: 4, failed: 0, skipped: 0, todo: 0, cancelled: 0 }) })], { harness: { commit: "c0ffee", uncommittedPaths: 2, catalogueSha256: "abc" } });
  const output = await new WorkflowSuiteCommand(answering(passed), SETTINGS).run([]);
  assert.deepEqual(output, {
    exitCode: 0,
    stdout:
      "Status: pass\nTested candidate: commit c0ffee (asked for HEAD)\nNot tested: 2 uncommitted or untracked path(s) in the checkout\n" +
      "reviews: pass (candidate: tests 4, pass 4, fail 0, skipped 0)\nReport: /runs/one/REPORT.md\n",
    stderr: "",
  });
});

test("a failed scenario exits 1, and an incomplete or stopped run exits 2, each with its reason", async () => {
  const failed = await new WorkflowSuiteCommand(answering(report([result("reviews", "fail", { tests: COUNTS, detail: "1 test of 4 failed" }), result("wave", "incomplete")])), SETTINGS).run([]);
  assert.equal(failed.exitCode, 1);
  assert.match(failed.stdout, /^Status: fail\n/);
  assert.match(failed.stdout, /\nreviews: fail \(candidate: tests 4, pass 3, fail 1, skipped 0\) candidate: 1 test of 4 failed\nwave: incomplete candidate: wave incomplete\n/);

  const incomplete = await new WorkflowSuiteCommand(answering(report([result("reviews", "pass"), result("wave", "incomplete")])), SETTINGS).run([]);
  assert.equal(incomplete.exitCode, 2);
  const stopped = await new WorkflowSuiteCommand(answering(report([result("reviews", "pass")], { stopped: Maybe.some({ kind: "interrupted" }) })), SETTINGS).run([]);
  assert.deepEqual([stopped.exitCode, stopped.stdout.split("\n").slice(0, 2)], [2, ["Status: incomplete", "Stopped early: the run was interrupted; the cases not listed did not run"]]);
  assert.equal((await new WorkflowSuiteCommand(answering(report([])), SETTINGS).run([])).exitCode, 2);
});

test("a run that could not begin exits 2 with the reason on standard error", async () => {
  const command = new WorkflowSuiteCommand(refusing({ kind: "checkout-unreadable", cause: { kind: "git-not-run", step: "resolving HEAD", cause: { kind: "timed-out", program: "git", afterMs: 180000, stdout: "", stderr: "" } } }), SETTINGS);
  const expected = { exitCode: 2, stdout: "", stderr: "git could not answer for the checkout: resolving HEAD: git did not finish within 180000 ms\n" };
  assert.deepEqual(await command.run([]), expected);
  assert.deepEqual(await command.run(["--list"]), expected);
});
