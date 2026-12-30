// Runner controls only. These tests do not establish live workflow fidelity.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { beforeEach, afterEach, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import * as suite from "./run.ts";

const RUNNER = fileURLToPath(new URL("./run.ts", import.meta.url));
let root: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "faff-suite-runner-"));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

function receipts({ installed = true, terminal = true, passed = true } = {}): void {
  suite.save(path.join(root, "invocation.json"), { installed, terminal, returncode: 0 });
  suite.save(path.join(root, "workflow.json"), { pass: passed, checks: { real_effects: passed } });
  suite.save(path.join(root, "score.json"), { pass: false, assertions: { diagnostic_wave_shape: false } });
}

function write(file: string, text: string): string {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}

function contract_target(): string {
  const target = path.join(root, "target");
  write(path.join(target, "test/hermetic-env.mjs"), "");
  return target;
}

test("installed policy is authoritative over diagnostic score", () => {
  receipts();
  assert.equal(suite.installed_result(root, 0)[0], "pass");
});

test("prose or process success without evidence never passes", () => {
  assert.equal(suite.installed_result(root, 0)[0], "incomplete");
  receipts({ terminal: false });
  assert.equal(suite.installed_result(root, 0)[0], "incomplete");
  receipts({ installed: false });
  assert.equal(suite.installed_result(root, 0)[0], "incomplete");
  receipts({ passed: false });
  assert.equal(suite.installed_result(root, 1)[0], "fail");
});

test("empty or contradictory workflow receipt cannot pass", () => {
  receipts();
  for (const checks of [{}, { required: "true" }, { required: false }]) {
    suite.save(path.join(root, "workflow.json"), { pass: true, checks });
    assert.notEqual(suite.installed_result(root, 0)[0], "pass");
  }
});

test("selection never silently drops unknown scenarios", () => {
  const catalog = { scenarios: [{ id: "a", kind: "contracts" }, { id: "b", kind: "installed" }] };
  assert.deepEqual(suite.selection(catalog, "quick", null).map((x) => x.id), ["a"]);
  assert.deepEqual(suite.selection(catalog, "live", null).map((x) => x.id), ["b"]);
  assert.equal(suite.selection(catalog, "release", null).length, 2);
  for (const names of [["missing"], ["a", "a"]]) {
    assert.throws(() => suite.selection(catalog, "quick", names), suite.ValueError);
  }
});

test("incomplete and failure are distinct", () => {
  assert.equal(suite.verdict([]), "incomplete");
  assert.equal(suite.verdict([{ status: "pass" }, { status: "incomplete" }]), "incomplete");
  assert.equal(suite.verdict([{ status: "pass" }, { status: "fail" }]), "fail");
});

test("missing target support is persisted as incomplete", async () => {
  const result = await suite.execute_case({ kind: "contracts", requires: ["absent"] }, root, root, path.join(root, "case"), "none", 10);
  assert.equal(result.status, "incomplete");
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, "case/result.json"), "utf8")).status, "incomplete");
});

test("real node failure and skipped tests cannot turn green", async () => {
  const target = contract_target();
  const script = path.join(target, "test/example.test.mjs");
  const scenario = { kind: "contracts", files: ["test/example.test.mjs"] };
  const cases = [
    ["import test from 'node:test'; test('bad',()=>{throw Error('real mismatch')})", "fail"],
    ["import test from 'node:test'; test.skip('not exercised',()=>{})", "incomplete"],
    ["import test from 'node:test'; test.todo('not implemented')", "incomplete"],
    ["import test from 'node:test'; test('valid',()=>{})", "pass"],
  ];
  for (const [n, [body, expected]] of cases.entries()) {
    fs.writeFileSync(script, body!);
    const result = await suite.execute_case(scenario, target, target, path.join(root, String(n)), "none", 10);
    assert.equal(result.status, expected, fs.readFileSync(path.join(root, String(n), "command.log"), "utf8"));
  }
});

test("model is not started when claude is unavailable", async () => {
  const saved = process.env.PATH;
  process.env.PATH = fs.mkdtempSync(path.join(root, "empty-path-"));
  let result;
  try {
    result = await suite.execute_case({ kind: "installed" }, root, root, path.join(root, "case"), "claude-model", 10);
  } finally {
    process.env.PATH = saved;
  }
  assert.equal(result.status, "incomplete");
  // The Python stops here; the detail tells this stop apart from every other incomplete result.
  assert.match(result.detail, /Claude Code CLI is unavailable/);
  assert.equal(fs.existsSync(path.join(root, "case/command.log")), false);
});

test("timeout is incomplete and keeps log", async () => {
  const target = contract_target();
  write(path.join(target, "test/long.test.mjs"), "setTimeout(()=>{},10000)");
  const result = await suite.execute_case({ kind: "contracts", files: ["test/long.test.mjs"] }, target, target, path.join(root, "case"), "none", 0.05);
  assert.equal(result.status, "incomplete");
  assert.ok(fs.existsSync(path.join(root, "case/command.log")));
  // The Python stops here; without this a run that ended early for another reason would also satisfy it.
  assert.match(result.detail, /runner\/process did not complete/);
  assert.ok(result.seconds < 9, "the timeout stopped the ten-second test file");
});

test("timeout stops descendants even when they ignore term", async () => {
  const marker = path.join(root, "escaped-child");
  const child = "process.on('SIGTERM',()=>{});setTimeout(()=>require('fs').writeFileSync(" + JSON.stringify(marker) + ",''),800)";
  const parent = "require('child_process').spawn(process.execPath,['-e'," + JSON.stringify(child) + "],{stdio:'ignore'});setTimeout(()=>{},10000)";
  const log = fs.openSync(path.join(root, "log"), "w");
  try {
    await assert.rejects(suite.run_process([process.execPath, "-e", parent], root, null, log, 0.2), suite.TimeoutExpired);
  } finally {
    fs.closeSync(log);
  }
  await sleep(900);
  assert.equal(fs.existsSync(marker), false);
});

test("terminating runner stops its children and records incomplete", async () => {
  const source = path.join(root, "source");
  write(path.join(source, "test/hermetic-env.mjs"), "");
  const ready = path.join(root, "ready");
  const escaped = path.join(root, "escaped");
  const child = "const fs=require('fs');process.on('SIGTERM',()=>{});fs.writeFileSync(" + JSON.stringify(ready) + ",'ready');setTimeout(()=>fs.writeFileSync(" + JSON.stringify(escaped) + ",'escaped'),900)";
  const node = "import {spawn} from 'node:child_process';spawn(process.execPath,['-e'," + JSON.stringify(child) + "],{stdio:'ignore'});setTimeout(()=>{},10000)";
  write(path.join(source, "test/long.test.mjs"), node);
  for (const args of [["init", "-q"], ["config", "user.name", "Runner"], ["config", "user.email", "runner@example.invalid"], ["config", "commit.gpgSign", "false"], ["add", "."], ["commit", "-qm", "Fixture"]]) {
    const done = spawnSync("git", args, { cwd: source, encoding: "utf8" });
    assert.equal(done.status, 0, done.stderr);
  }
  const catalog = path.join(root, "catalog/scenarios.json");
  fs.mkdirSync(path.dirname(catalog));
  suite.save(catalog, { scenarios: [{ id: "long", kind: "contracts", files: ["test/long.test.mjs"] }], coverage_gaps: [] });
  const out = path.join(root, "result");
  const wrapper = "import {main,terminate} from " + JSON.stringify(pathToFileURL(RUNNER).href) + ";process.on('SIGTERM',terminate);"
    + "process.exit(await main(['--output'," + JSON.stringify(out) + "],{root:" + JSON.stringify(source) + ",catalog:" + JSON.stringify(catalog) + "}))";
  const driver_log = path.join(root, "driver.log");
  const log = fs.openSync(driver_log, "w");
  const runner = spawn(process.execPath, ["--input-type=module", "-e", wrapper], { stdio: ["ignore", log, log] });
  const exited = new Promise<number | null>((done) => runner.on("exit", (code) => done(code)));
  try {
    const deadline = Date.now() + 15000;
    while (!fs.existsSync(ready) && runner.exitCode === null && Date.now() < deadline) await sleep(20);
    assert.ok(fs.existsSync(ready), fs.readFileSync(driver_log, "utf8"));
    runner.kill("SIGTERM");
    const code = await Promise.race([exited, sleep(10000, undefined, { ref: false }).then(() => "still running")]);
    assert.equal(code, 2, fs.readFileSync(driver_log, "utf8"));
  } finally {
    if (runner.exitCode === null && runner.signalCode === null) {
      runner.kill("SIGKILL");
      await exited;
    }
    fs.closeSync(log);
  }
  assert.equal(JSON.parse(fs.readFileSync(path.join(out, "report.json"), "utf8")).status, "incomplete");
  await sleep(1000);
  assert.equal(fs.existsSync(escaped), false);
});
