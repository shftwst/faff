// The workflow-suite command, run as a program against a scratch repository: real git, real
// snapshots, real test runs. No model is started: the installed scenario runs this harness's own
// driver with a small program standing in for `claude`.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { type TestContext, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { CHOICE_NOTE, NOTES_THE_CHOICE_FOR_THE_FORGE, program } from "./adapters/outbound/claude-code/testing/stand-in-claude.ts";
import { GATE_ANSWER, harnessCopy } from "./adapters/outbound/node/testing/harness-copy.ts";
import { scratchRepository } from "./adapters/outbound/node/testing/scratch-repository.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUN_TS = path.join(HERE, "run.ts");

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

const GATEWAY_KEY = "gateway-key-that-must-not-be-kept";

/** A checkout that stands in for faff with one installed scenario, and the suite run against it with stand-ins for `claude` and `jq`. */
const installedScenario = (t: TestContext, more: { readonly args: readonly string[]; readonly env: Readonly<Record<string, string>>; readonly programs: Readonly<Record<string, string>> }) => {
  const folder = mkdtempSync(path.join(tmpdir(), "faff-e2e-suite-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  // A checkout that stands in for faff: this harness as it is on disk, and a faff that accepts every command and answers the admission check as the test asks.
  const work = path.join(folder, "work");
  harnessCopy(work);
  scratchRepository(folder, [{ "README.md": "stand-in faff" }]);
  const catalogue = path.join(folder, "scenarios.json");
  writeFileSync(catalogue, JSON.stringify({ scenarios: [{ id: "wave", kind: "installed", description: "a whole run", mode: "sequential" }], coverage_gaps: [] }));
  const bin = path.join(folder, "bin");
  program(bin, "claude", NOTES_THE_CHOICE_FOR_THE_FORGE);
  program(bin, "jq", "exit 0");
  for (const [name, body] of Object.entries(more.programs)) program(bin, name, body);
  // A temporary folder of the run's own, so what it leaves there is not counted by a test that runs beside this one.
  const temp = path.join(folder, "tmp");
  mkdirSync(temp);
  const env = { PATH: `${bin}:${process.env["PATH"] ?? ""}`, TMPDIR: temp, CLAUDE_CODE_OAUTH_TOKEN: "stand-in-sign-in", LOCAL_BASE_URL: "https://gateway.invalid", LOCAL_API_KEY: GATEWAY_KEY, LOCAL_MODEL: "env/review-model", LOCAL_JUDGE_MODEL: "env/judge-model", ...more.env };
  const ended = spawnSync(process.execPath, [RUN_TS, "workflow-suite", "--source", work, "--catalogue", catalogue, "--output", path.join(folder, "run"), "--scenario", "wave", "--model", "stand-in-model", ...more.args], { env, encoding: "utf8" });
  const caseFolder = path.join(folder, "run", "cases/wave/0/1/candidate");
  return { folder, ended, caseFolder };
};

const NO_DAEMON = { docker: 'echo "no daemon" >&2\nexit 1', podman: 'echo "no daemon" >&2\nexit 1' };

test("an installed scenario starts this harness's own driver from the harness snapshot and is judged from the records the driver leaves", (t) => {
  // On a machine that is no admitted cage the suite is given the flag and passes it to the driver, which tells the session, where the fake forge is started.
  const { folder, ended, caseFolder } = installedScenario(t, { args: ["--run-untrusted-code-unsandboxed"], env: { [GATE_ANSWER]: "not-contained" }, programs: NO_DAEMON });
  const key = GATEWAY_KEY;
  assert.equal(readFileSync(path.join(caseFolder, "artifacts", CHOICE_NOTE), "utf8"), "host", ended.stderr);
  const kept = (name: string) => JSON.parse(readFileSync(path.join(caseFolder, "artifacts", name), "utf8"));
  const invocation = kept("invocation.json");
  assert.deepEqual([invocation.installed, invocation.terminal, invocation.returncode, invocation.model, invocation.mode, invocation.untrusted_code.where], [true, true, 0, "stand-in-model", "sequential", "operator-override"], ended.stderr);
  assert.equal(invocation.revision, JSON.parse(readFileSync(path.join(folder, "run", "report.json"), "utf8")).pins.candidate.sha);
  assert.equal(Object.keys(kept("score.json").assertions).length > 0, true);
  // The stand-in agent delivers nothing, so the driver's scorer fails the run, and the suite says what the scorer said.
  assert.deepEqual([kept("workflow.json").verdict, kept("workflow.json").pass], ["failed", false]);
  const result = JSON.parse(readFileSync(path.join(caseFolder, "result.json"), "utf8"));
  assert.deepEqual([result.status, result.detail, ended.status], ["fail", "the installed workflow missed its artefact or behaviour assertions; inspect workflow.json", 1]);
  assert.deepEqual([result.turns, result.observed_responses], [1, 1]);
  assert.match(readFileSync(path.join(caseFolder, "command.log"), "utf8"), /"verdict": "failed"/);
  assert.equal(readFileSync(path.join(caseFolder, "command.log"), "utf8").includes(key), false);
});

test("the variable alone gives the suite's driver no word: with no inner container and no admitted cage, the installed run is refused and says what was found", (t) => {
  const { ended, caseFolder } = installedScenario(t, { args: [], env: { FAFF_E2E_UNTRUSTED_CODE: "host", [GATE_ANSWER]: "host-socket" }, programs: NO_DAEMON });
  assert.equal(existsSync(path.join(caseFolder, "artifacts", CHOICE_NOTE)), false, ended.stderr);
  assert.match(
    readFileSync(path.join(caseFolder, "command.log"), "utf8"),
    /No inner container can be started: docker is on the PATH and does not answer \(no daemon\)\.\nThis machine is not an admitted cage: faff container-check --gate refused it: a host engine socket is at \/var\/run\/docker\.sock\.\n/,
  );
  const result = JSON.parse(readFileSync(path.join(caseFolder, "result.json"), "utf8"));
  assert.deepEqual([result.status, ended.status], ["incomplete", 2]);
});

test("in a cage faff's own check admits, the suite's installed run needs no flag, and its record says on what basis the code ran in place", (t) => {
  const { ended, caseFolder } = installedScenario(t, { args: [], env: { [GATE_ANSWER]: "admits" }, programs: NO_DAEMON });
  assert.equal(readFileSync(path.join(caseFolder, "artifacts", CHOICE_NOTE), "utf8"), "host", ended.stderr);
  assert.deepEqual(JSON.parse(readFileSync(path.join(caseFolder, "artifacts", "invocation.json"), "utf8")).untrusted_code, {
    where: "admitted-cage",
    basis: "docker is on the PATH and does not answer (no daemon); faff container-check --gate passed: contained (dockerenv), no host engine socket",
  });
});

test("the flag's former name is a usage error that names the flag, and no scenario is started", () => {
  const ended = spawnSync(process.execPath, [RUN_TS, "workflow-suite", "--profile", "live", "--run-untrusted-code-on-host"], { encoding: "utf8" });
  assert.deepEqual([ended.status, ended.stdout], [2, ""]);
  assert.match(ended.stderr, /^--run-untrusted-code-on-host is not a flag any more\. Pass --run-untrusted-code-unsandboxed: /);
});
