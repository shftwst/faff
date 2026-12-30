// The workflow-suite command, run as a program against a scratch repository: real git, real
// snapshots, real test runs. No model is started.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { type TestContext, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { scratchRepository } from "./adapters/outbound/node/testing/scratch-repository.ts";

const RUN_TS = path.join(path.dirname(fileURLToPath(import.meta.url)), "run.ts");

const PASSING = "import test from 'node:test'; test('holds', () => {});";
const FAILING = "import test from 'node:test'; test('does not hold', () => { throw new Error('mismatch'); });";
const SKIPPING = "import test from 'node:test'; test.skip('not run', () => {});";

const scenario = (id: string, more: object = {}): object => ({ id, kind: "contracts", description: id, files: [`test/${id}.test.mjs`], ...more });

/** A committed checkout with a test file for each of `tests`, and a catalogue beside it. */
const scratch = (t: TestContext, tests: Readonly<Record<string, string>>, scenarios: readonly object[]) => {
  const folder = mkdtempSync(path.join(tmpdir(), "faff-e2e-suite-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  mkdirSync(path.join(folder, "work", "test"), { recursive: true });
  const files = Object.fromEntries(Object.entries(tests).map(([id, body]) => [`test/${id}.test.mjs`, body]));
  scratchRepository(folder, [{ "test/hermetic-env.mjs": "", ...files }]);
  const catalogue = path.join(folder, "scenarios.json");
  writeFileSync(catalogue, JSON.stringify({ scenarios, coverage_gaps: ["everything else"] }));
  const args = (...more: readonly string[]): readonly string[] => [RUN_TS, "workflow-suite", "--source", path.join(folder, "work"), "--catalogue", catalogue, "--output", path.join(folder, "run"), ...more];
  return { folder, args, report: () => JSON.parse(readFileSync(path.join(folder, "run", "report.json"), "utf8")) };
};

test("scenarios that hold, fail, skip, hold no test or name a missing file each get their own verdict, and the suite fails", (t) => {
  const { folder, args, report } = scratch(t, { holds: PASSING, fails: FAILING, skips: SKIPPING, empty: "" }, [
    scenario("holds"),
    scenario("fails"),
    scenario("skips"),
    scenario("empty"),
    scenario("missing"),
    scenario("unsupported", { files: ["test/holds.test.mjs"], requires: ["lib/not-there.js"] }),
  ]);
  writeFileSync(path.join(folder, "work", "test", "holds.test.mjs"), FAILING);
  const ended = spawnSync(process.execPath, [...args()], { encoding: "utf8" });
  assert.equal(ended.status, 1, ended.stderr);
  const written = report();
  assert.deepEqual(written.scenarios, [
    { scenario: "holds", status: "pass", cases: 1 },
    { scenario: "fails", status: "fail", cases: 1 },
    { scenario: "skips", status: "incomplete", cases: 1 },
    { scenario: "empty", status: "incomplete", cases: 1 },
    { scenario: "missing", status: "incomplete", cases: 1 },
    { scenario: "unsupported", status: "incomplete", cases: 1 },
  ]);
  assert.deepEqual(written.results.map((result: { counts?: object }) => result.counts).slice(0, 3), [
    { tests: 1, pass: 1, fail: 0, skipped: 0, todo: 0, cancelled: 0 },
    { tests: 1, pass: 0, fail: 1, skipped: 0, todo: 0, cancelled: 0 },
    { tests: 1, pass: 0, fail: 0, skipped: 1, todo: 0, cancelled: 0 },
  ]);
  assert.deepEqual([written.status, written.finished, written.harness.uncommitted_paths_not_tested], ["fail", true, 1]);
  assert.match(ended.stdout, /Not tested: 1 uncommitted or untracked path\(s\) in the checkout/);
  assert.match(readFileSync(path.join(folder, "run", "cases/fails/0/1/candidate/command.log"), "utf8"), /mismatch/);
});

test("a run where every scenario holds exits 0", (t) => {
  const { args, report } = scratch(t, { holds: PASSING }, [scenario("holds")]);
  const ended = spawnSync(process.execPath, [...args()], { encoding: "utf8" });
  assert.equal(ended.status, 0, ended.stderr);
  assert.equal(report().status, "pass");
});

test("a test run past the time limit is incomplete, and the run exits 2", (t) => {
  const { args, report } = scratch(t, { slow: "setTimeout(() => {}, 20000);" }, [scenario("slow")]);
  const ended = spawnSync(process.execPath, [...args("--timeout", "1")], { encoding: "utf8" });
  assert.equal(ended.status, 2, ended.stderr);
  assert.match(report().results[0].detail, /did not finish within 1000 ms/);
});

test("SIGTERM stops the test run and what it started, and the report is written as incomplete", async (t) => {
  const { folder, args, report } = scratch(t, {}, [scenario("long"), scenario("never-reached", { files: ["test/long.test.mjs"] })]);
  const ready = path.join(folder, "ready");
  const escaped = path.join(folder, "escaped");
  const child = `const fs=require('fs');process.on('SIGTERM',()=>{});fs.writeFileSync(${JSON.stringify(ready)},'');setTimeout(()=>fs.writeFileSync(${JSON.stringify(escaped)},''),1500)`;
  const long = `import {spawn} from 'node:child_process';spawn(process.execPath,['-e',${JSON.stringify(child)}],{stdio:'ignore'});setTimeout(()=>{},20000)`;
  writeFileSync(path.join(folder, "work", "test", "long.test.mjs"), long);
  for (const gitArgs of [["add", "--all"], ["-c", "user.name=Scratch", "-c", "user.email=scratch@example.invalid", "-c", "commit.gpgsign=false", "commit", "--quiet", "--message", "long test"]]) {
    assert.equal(spawnSync("git", gitArgs, { cwd: path.join(folder, "work"), env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" } }).status, 0);
  }
  const suite = spawn(process.execPath, [...args()], { stdio: "ignore" });
  const exited = new Promise<number | null>((done) => suite.on("exit", (code) => done(code)));
  const deadline = Date.now() + 20_000;
  while (!existsSync(ready) && suite.exitCode === null && Date.now() < deadline) await sleep(25);
  assert.equal(existsSync(ready), true, "the long test started");
  suite.kill("SIGTERM");
  assert.equal(await exited, 2);
  const written = report();
  assert.deepEqual([written.status, written.finished, written.stopped], ["incomplete", true, "the run was interrupted; the cases not listed did not run"]);
  assert.deepEqual(written.results.map((result: { scenario: string; status: string }) => [result.scenario, result.status]), [["long", "incomplete"]]);
  await sleep(1700);
  assert.equal(existsSync(escaped), false);
});
