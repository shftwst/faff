import assert from "node:assert/strict";
import { test } from "node:test";
import { ScriptedProcessRunner } from "../../adapters/outbound/memory/scripted-process-runner.ts";
import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import type { SuiteOptions } from "../../domain/workflow-suite/suite-options.ts";
import { describeSuiteStop, statusOf } from "../../domain/workflow-suite/suite-report.ts";
import { describeWorkflowSuiteError, type WorkflowSuiteError, type WorkflowSuiteRequest, type WorkflowSuiteRun } from "../ports/inbound/run-suite.ts";
import type { FinishedInstalledRun, InstalledRunError, InstalledRunRequest } from "../ports/outbound/installed-run-starter.ts";
import type { Command, Exit, ProcessError } from "../ports/outbound/process.ts";
import { RunWorkflowSuite } from "./run-workflow-suite.ts";
import { InterruptionAfter, MemoryDisk, RecordedProgress, type ScriptedCheckout, ScriptedInstalledRuns, ScriptedSnapshots, SteppingClock } from "./testing/suite-doubles.ts";

const CATALOGUE = JSON.stringify({
  scenarios: [
    { id: "reviews", kind: "contracts", description: "review rounds", files: ["test/reviews.test.mjs"], requires: ["lib/reviews.js"] },
    { id: "fixtures", kind: "fixture-tests", description: "fixture controls" },
    { id: "wave", kind: "installed", description: "a whole run", mode: "parallel" },
  ],
  coverage_gaps: ["hosted trackers"],
});

const HEAD_FILES = { "test/reviews.test.mjs": "tests", "test/hermetic-env.mjs": "", "lib/reviews.js": "code" };
const CHECKOUT: ScriptedCheckout = {
  revisions: { HEAD: "c0ffee", "faff--v0.45.0": "0ldc0de" },
  files: { c0ffee: HEAD_FILES, "0ldc0de": { "test/old.test.mjs": "old tests" } },
  uncommittedPaths: 3,
  main: "/repo",
  failure: Maybe.nothing(),
  unfetchable: [],
};

const tap = (tests: number, failed = 0): string => `# tests ${tests}\n# suites 0\n# pass ${tests - failed}\n# fail ${failed}\n# cancelled 0\n# skipped 0\n# todo 0\n`;
const allPass = (command: Command): Result<Exit, ProcessError> =>
  Result.ok(command.program === "node" ? { code: 0, stdout: tap(4), stderr: "" } : { code: 0, stdout: "", stderr: "Ran 6 tests in 0.2s\n\nOK\n" });

const RECEIPTS = {
  exitCode: 0,
  invocation: Maybe.some('{"installed":true,"terminal":true,"returncode":0}'),
  workflow: Maybe.some('{"pass":true,"checks":{"real_effects":true}}'),
  score: Maybe.some('{"assertions":{"shape":true}}'),
  session: Maybe.some('{"turns":12}'),
  responses: Maybe.nothing<string>(),
};

interface Setup {
  readonly checkout?: ScriptedCheckout;
  readonly catalogue?: string;
  readonly processes?: (command: Command) => Result<Exit, ProcessError>;
  readonly installedRuns?: (request: InstalledRunRequest) => Result<FinishedInstalledRun, InstalledRunError>;
  readonly interruptAfter?: number;
  readonly unwritable?: (path: string) => boolean;
  readonly options?: Partial<SuiteOptions>;
  readonly output?: Maybe<string>;
}

const setUp = (setup: Setup = {}) => {
  const disk = new MemoryDisk({ "/catalogues/scenarios.json": setup.catalogue ?? CATALOGUE }, setup.unwritable);
  const snapshots = new ScriptedSnapshots(setup.checkout ?? CHECKOUT, disk);
  const processes = new ScriptedProcessRunner(setup.processes ?? allPass);
  const installedRuns = new ScriptedInstalledRuns(setup.installedRuns ?? (() => Result.ok({ receipts: RECEIPTS, log: "driver output\n" })));
  const progress = new RecordedProgress();
  const suite = new RunWorkflowSuite({
    store: disk,
    workspace: disk,
    snapshots,
    processes,
    installedRuns,
    digest: { sha256Hex: (text) => `sha256 of ${text.length} characters`, sha256HexOfBytes: (bytes) => `sha256 of ${bytes.length} bytes` },
    clock: new SteppingClock(Date.UTC(2026, 11, 30, 9, 0, 0), 250),
    interruption: new InterruptionAfter(setup.interruptAfter ?? Number.POSITIVE_INFINITY),
    progress,
  });
  const request: WorkflowSuiteRequest = {
    source: "/repo",
    catalogue: { folder: "/catalogues", name: "scenarios.json" },
    options: { profile: "quick", scenarioNames: [], candidate: "HEAD", baseline: Maybe.nothing(), models: ["model-a"], repeat: 1, timeoutSeconds: 60, ...setup.options },
    output: setup.output ?? Maybe.some("/runs/one"),
    environment: new Map([["PATH", "/bin"], ["NODE_TEST_CONTEXT", "child"]]),
    runUntrustedCodeUnsandboxed: false,
  };
  return { disk, snapshots, processes, installedRuns, progress, suite, request };
};

const finished = (ran: Result<WorkflowSuiteRun, WorkflowSuiteError>): WorkflowSuiteRun => ran.unwrapOr((error) => assert.fail(JSON.stringify(error)));
const refused = (ran: Result<unknown, WorkflowSuiteError>): WorkflowSuiteError | "ran" => ran.match<WorkflowSuiteError | "ran">({ ok: () => "ran", err: (error) => error });
const statuses = (run: WorkflowSuiteRun): readonly string[] => run.report.results.map((result) => `${result.scenario}:${result.status}`);

test("a quick run snapshots the commit, runs each case through the ports and keeps a report that says what was tested", async () => {
  const { disk, processes, progress, suite, request } = setUp();
  const run = finished(await suite.execute(request));

  assert.equal(statusOf(run.report), "pass");
  assert.deepEqual(statuses(run), ["reviews:pass", "fixtures:pass"]);
  assert.deepEqual(run.report.pins, [{ arm: "candidate", requested: "HEAD", commit: "c0ffee" }]);
  assert.deepEqual(run.report.harness, { commit: "c0ffee", uncommittedPaths: 3, catalogueSha256: `sha256 of ${CATALOGUE.length} characters` });

  assert.deepEqual(processes.started, [
    {
      program: "node",
      args: ["--import", "./test/hermetic-env.mjs", "--test", "--test-reporter=tap", "test/reviews.test.mjs"],
      cwd: Maybe.some("/runs/one/candidate"),
      env: Maybe.some({ PATH: "/bin", GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "commit.gpgSign", GIT_CONFIG_VALUE_0: "false", TMPDIR: "/scratch/case" }),
      stdin: Maybe.nothing(),
      timeoutMs: 60_000,
    },
    { ...processes.started[1], program: "python3", args: ["-m", "unittest", "discover", "-s", "test/beep-boop-e2e"], cwd: Maybe.some("/runs/one/harness") },
  ]);

  const report = disk.json("/runs/one/report.json") as { status: string; finished: boolean; harness: object; results: readonly { counts: object; seconds: number }[] };
  assert.deepEqual([report.status, report.finished], ["pass", true]);
  assert.deepEqual(report.harness, { sha: "c0ffee", catalog_sha256: `sha256 of ${CATALOGUE.length} characters`, uncommitted_paths_not_tested: 3 });
  assert.deepEqual(report.results[0]?.counts, { tests: 4, pass: 4, fail: 0, skipped: 0, todo: 0, cancelled: 0 });
  assert.equal(report.results[0]?.seconds, 0.25);
  assert.match(disk.text("/runs/one/REPORT.md"), /The checkout had 3 changed or untracked paths/);
  assert.equal(disk.text("/runs/one/cases/reviews/0/1/candidate/command.log"), tap(4));
  assert.deepEqual(disk.json("/runs/one/cases/fixtures/0/1/candidate/result.json"), { status: "pass", detail: "6 tests passed", seconds: 0.25, tests: 6, counts: { tests: 6, pass: 6, fail: 0, skipped: 0, todo: 0, cancelled: 0 } });
  assert.equal(disk.text("/runs/one/harness/test/workflow-suite/scenarios.json"), CATALOGUE);
  assert.deepEqual(progress.lines, ["Run folder: /runs/one", "candidate reviews no model #1: pass (4 tests passed)", "candidate fixtures no model #1: pass (6 tests passed)"]);
});

test("both arms run the harness commit's test files, not their own", async () => {
  const { disk, snapshots, suite, request } = setUp({ options: { baseline: Maybe.some("0.45.0"), scenarioNames: ["reviews"] } });
  const run = finished(await suite.execute(request));
  assert.deepEqual(snapshots.asked, ["HEAD", "0.45.0", "faff--v0.45.0", "HEAD"]);
  assert.deepEqual(run.report.pins[1], { arm: "baseline", requested: "0.45.0", commit: "0ldc0de" });
  assert.equal(disk.text("/runs/one/baseline/test/reviews.test.mjs"), "tests");
  assert.equal(disk.text("/runs/one/baseline/test/old.test.mjs"), "old tests");
  assert.deepEqual(run.report.results.map((result) => [result.arm, result.status, result.detail]), [
    ["candidate", "pass", "4 tests passed"],
    ["baseline", "incomplete", "the revision under test does not support this scenario; it has no lib/reviews.js"],
  ]);
  assert.equal(statusOf(run.report), "incomplete");
});

test("a scenario whose test file the harness commit lacks is incomplete, and nothing is started for it", async () => {
  const catalogue = JSON.stringify({ scenarios: [{ id: "gone", kind: "contracts", description: "d", files: ["test/gone.test.mjs", "test/reviews.test.mjs"] }], coverage_gaps: [] });
  const { disk, processes, suite, request } = setUp({ catalogue });
  const run = finished(await suite.execute(request));
  assert.deepEqual(run.report.results.map((result) => [result.status, result.detail]), [["incomplete", "the harness commit does not hold this scenario's test files; it has no test/gone.test.mjs"]]);
  assert.deepEqual(processes.started, []);
  assert.equal(disk.files.has("/runs/one/cases/gone/0/1/candidate/command.log"), false);
  assert.deepEqual((disk.json("/runs/one/cases/gone/0/1/candidate/result.json") as { status: string }).status, "incomplete");
});

test("a failing test run fails the suite, and one that runs out of time is incomplete with its output kept", async () => {
  const failing = setUp({ processes: (command) => (command.program === "node" ? Result.ok({ code: 1, stdout: tap(4, 1), stderr: "" }) : allPass(command)) });
  const failed = finished(await failing.suite.execute(failing.request));
  assert.deepEqual(statuses(failed), ["reviews:fail", "fixtures:pass"]);
  assert.equal(statusOf(failed.report), "fail");

  const slow = setUp({ processes: (command) => (command.program === "node" ? Result.err({ kind: "timed-out", program: "node", afterMs: 60_000, stdout: "ok 1 - first\n", stderr: "" }) : allPass(command)) });
  const timedOut = finished(await slow.suite.execute(slow.request));
  assert.deepEqual(timedOut.report.results[0]?.status, "incomplete");
  assert.equal(timedOut.report.results[0]?.detail, "the test command did not finish (node did not finish within 60000 ms); see command.log");
  assert.equal(slow.disk.text("/runs/one/cases/reviews/0/1/candidate/command.log"), "ok 1 - first\n");
  assert.equal(statusOf(timedOut.report), "incomplete");
});

test("an installed scenario is handed to the installed-run port with its folders, model and time limit", async () => {
  const { disk, installedRuns, processes, suite, request } = setUp({ options: { profile: "live", models: ["model-a", "model-b"], timeoutSeconds: 7500 } });
  const run = finished(await suite.execute(request));
  assert.deepEqual(processes.started, []);
  assert.deepEqual(installedRuns.started[1], {
    mode: "parallel",
    model: "model-b",
    snapshotFolder: "/runs/one/candidate",
    harnessFolder: "/runs/one/harness",
    artefactsFolder: "/runs/one/cases/wave/1/1/candidate/artifacts",
    environment: { PATH: "/bin", GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "commit.gpgSign", GIT_CONFIG_VALUE_0: "false", TMPDIR: "/scratch/case" },
    timeoutMs: 7_500_000,
    runUntrustedCodeUnsandboxed: false,
  });
  assert.deepEqual(run.report.results.map((result) => [result.model.unwrapOr(""), result.status]), [["model-a", "pass"], ["model-b", "pass"]]);
  assert.equal(run.report.scope, "installed workflows plus deterministic checks");
  assert.deepEqual(disk.json("/runs/one/cases/wave/0/1/candidate/result.json"), { status: "pass", detail: "the installed run's own scorer passed every check", seconds: 0.25, usage: null, turns: 12 });
  assert.equal(disk.text("/runs/one/cases/wave/0/1/candidate/command.log"), "driver output\n");
});

test("the operator's word to run code unsandboxed reaches the installed-run port from the request alone, whatever the environment holds", async () => {
  const withVariable = setUp({ options: { profile: "live" } });
  await withVariable.suite.execute({ ...withVariable.request, environment: new Map([...withVariable.request.environment, ["FAFF_E2E_UNTRUSTED_CODE", "host"]]) });
  assert.deepEqual(withVariable.installedRuns.started.map((started) => [started.runUntrustedCodeUnsandboxed, started.environment["FAFF_E2E_UNTRUSTED_CODE"]]), [[false, "host"]]);
  const withFlag = setUp({ options: { profile: "live" } });
  await withFlag.suite.execute({ ...withFlag.request, runUntrustedCodeUnsandboxed: true });
  assert.deepEqual(withFlag.installedRuns.started.map((started) => started.runUntrustedCodeUnsandboxed), [true]);
});

test("an installed run that cannot start, does not finish or leaves a malformed receipt is incomplete", async () => {
  const unavailable = setUp({ options: { profile: "live" }, installedRuns: () => Result.err({ kind: "program-unavailable", program: "claude" }) });
  const notStarted = finished(await unavailable.suite.execute(unavailable.request));
  assert.deepEqual(notStarted.report.results.map((result) => [result.status, result.detail]), [["incomplete", "claude is not available on this machine; run this scenario where it is installed and signed in"]]);
  assert.equal(unavailable.disk.files.has("/runs/one/cases/wave/0/1/candidate/command.log"), false);

  const stuck = setUp({ options: { profile: "live" }, installedRuns: () => Result.err({ kind: "driver-not-finished", cause: { kind: "timed-out", program: "python3", afterMs: 5, stdout: "", stderr: "" }, log: "began\n" }) });
  assert.equal(finished(await stuck.suite.execute(stuck.request)).report.results[0]?.status, "incomplete");
  assert.equal(stuck.disk.text("/runs/one/cases/wave/0/1/candidate/command.log"), "began\n");

  const malformed = setUp({ options: { profile: "live" }, installedRuns: () => Result.ok({ receipts: { ...RECEIPTS, session: Maybe.some("{") }, log: "" }) });
  const outcome = finished(await malformed.suite.execute(malformed.request)).report.results[0];
  assert.equal(outcome?.status, "incomplete");
  assert.match(outcome?.detail ?? "", /a receipt it left is malformed: session\.json is not JSON/);
});

test("a request that cannot begin is an error value that says why, and nothing is written", async () => {
  const cases: readonly (readonly [Setup, Partial<WorkflowSuiteError>])[] = [
    [{ catalogue: "{" }, { kind: "catalogue-invalid" }],
    [{ options: { repeat: 0 } }, { kind: "options-invalid", cause: { kind: "not-positive", option: "repeat", value: 0 } }],
    [{ options: { scenarioNames: ["nope"] } }, { kind: "selection-invalid", cause: { kind: "unknown-scenario", name: "nope" } }],
    [{ options: { candidate: "9.9.9" } }, { kind: "revision-unavailable", arm: "candidate", revision: "9.9.9" }],
    [{ options: { baseline: Maybe.some("gone") } }, { kind: "revision-unavailable", arm: "baseline", revision: "gone" }],
  ];
  for (const [setup, expected] of cases) {
    const { disk, suite, request } = setUp(setup);
    const error = refused(await suite.execute(request));
    assert.deepEqual({ ...(error === "ran" ? {} : error), ...expected }, error, JSON.stringify(expected));
    assert.deepEqual([...disk.files.keys()], ["/catalogues/scenarios.json"]);
  }
  const missing = setUp();
  assert.deepEqual(refused(await missing.suite.execute({ ...missing.request, catalogue: { folder: "/catalogues", name: "other.json" } })), {
    kind: "catalogue-unreadable",
    file: "/catalogues/other.json",
    cause: { kind: "not-found", path: "other.json" },
  });
});

test("a git that runs out of time while resolving the revision is an error value, not a crash", async () => {
  const failure = Maybe.some({ kind: "git-not-run", step: "resolving HEAD", cause: { kind: "timed-out", program: "git", afterMs: 180_000, stdout: "", stderr: "" } } as const);
  const { suite, request } = setUp({ checkout: { ...CHECKOUT, failure } });
  assert.deepEqual(refused(await suite.execute(request)), { kind: "checkout-unreadable", cause: { kind: "git-not-run", step: "resolving HEAD", cause: { kind: "timed-out", program: "git", afterMs: 180000, stdout: "", stderr: "" } } });
  assert.equal(describeWorkflowSuiteError({ kind: "checkout-unreadable", cause: { kind: "git-not-run", step: "resolving HEAD", cause: { kind: "timed-out", program: "git", afterMs: 180000, stdout: "", stderr: "" } } }), "git could not answer for the checkout: resolving HEAD: git did not finish within 180000 ms");
});

test("a run folder that is already there is refused, and with none named the run goes among the main checkout's local runs", async () => {
  const { suite, request } = setUp();
  finished(await suite.execute(request));
  assert.deepEqual(refused(await suite.execute(request)), { kind: "run-folder-unusable", runFolder: "/runs/one", cause: { kind: "already-exists", path: "/runs/one" } });
  assert.equal(describeWorkflowSuiteError({ kind: "run-folder-unusable", runFolder: "/runs/one", cause: { kind: "already-exists", path: "/runs/one" } }), "the run folder /runs/one cannot be used: /runs/one already exists");
  const unnamed = setUp({ output: Maybe.nothing() });
  assert.equal(finished(await unnamed.suite.execute(unnamed.request)).runFolder, "/repo/.local-verification/workflow-suite/runs/20261230T090000250Z");
});

test("when a snapshot cannot be made the run stops, and the report says so and is incomplete", async () => {
  const { disk, processes, suite, request } = setUp({ checkout: { ...CHECKOUT, unfetchable: ["c0ffee"] } });
  const run = finished(await suite.execute(request));
  assert.deepEqual(run.report.stopped, Maybe.some({ kind: "snapshots-not-made", cause: { kind: "revision-not-snapshotted", cause: { kind: "git-failed", step: "fetching the snapshot of c0ffee in harness", exitCode: 128, stderr: "fatal: remote error" } } }));
  assert.equal(run.report.stopped.map(describeSuiteStop).unwrapOr(""), "the snapshots could not be made: fetching the snapshot of c0ffee in harness: git exited with 128: fatal: remote error");
  assert.deepEqual([statusOf(run.report), run.report.finished, processes.started.length], ["incomplete", true, 0]);
  assert.equal((disk.json("/runs/one/report.json") as { status: string }).status, "incomplete");
});

test("an interruption stops the run before the next case, and the report is still written", async () => {
  const { disk, processes, suite, request } = setUp({ interruptAfter: 1 });
  const run = finished(await suite.execute(request));
  assert.deepEqual(statuses(run), ["reviews:pass"]);
  assert.equal(processes.started.length, 1);
  assert.deepEqual(run.report.stopped, Maybe.some({ kind: "interrupted" }));
  assert.equal(run.report.stopped.map(describeSuiteStop).unwrapOr(""), "the run was interrupted; the cases not listed did not run");
  assert.deepEqual(disk.json("/runs/one/report.json") as object, { ...(disk.json("/runs/one/report.json") as object), status: "incomplete", finished: true });
});

test("a result that cannot be kept is not a pass, and a report that cannot be written is an error", async () => {
  const noLog = setUp({ unwritable: (path) => path.endsWith("command.log") });
  const run = finished(await noLog.suite.execute(noLog.request));
  assert.deepEqual(run.report.results[0]?.status, "incomplete");
  assert.match(run.report.results[0]?.detail ?? "", /command\.log could not be written \(the disk is full\)/);

  const noReport = setUp({ unwritable: (path) => path === "REPORT.md" });
  assert.deepEqual(refused(await noReport.suite.execute(noReport.request)), { kind: "report-not-written", runFolder: "/runs/one", cause: { kind: "unwritable", path: "REPORT.md", detail: "the disk is full" } });
  assert.equal(describeWorkflowSuiteError({ kind: "report-not-written", runFolder: "/runs/one", cause: { kind: "unwritable", path: "REPORT.md", detail: "the disk is full" } }), "the report in /runs/one could not be written: REPORT.md could not be written (the disk is full)");
});

test("selecting lists what would run and starts nothing", async () => {
  const { disk, snapshots, suite, request } = setUp({ options: { profile: "release" } });
  assert.deepEqual((await suite.select(request)).unwrapOr(() => []).map((scenario) => scenario.id), ["reviews", "fixtures", "wave"]);
  assert.deepEqual([snapshots.asked, [...disk.files.keys()]], [[], ["/catalogues/scenarios.json"]]);
});
