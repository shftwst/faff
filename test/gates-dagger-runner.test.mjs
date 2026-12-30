// Use the repository's UNIT runner through the real generic gate resolver.
// The only engine in this fixture is a local executable that records its inputs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CLI, env, gates, git, repo } from "./helpers/gates-budget.mjs";

const script = "scripts/unit-dagger.mjs";
const library = "plugin/skills/faff/bin/lib/gates.js";
const selection = ".dagger/modules/ci/src/feedback.mjs";
const here = new URL("../", import.meta.url);
const suite = "node --import ./test/hermetic-env.mjs --test";
const posix = { skip: process.platform === "win32" };

function fixture(t) {
  const marker = 'import { appendFileSync } from "node:fs"; appendFileSync(".git/host", "';
  const dir = repo({
    [script]: readFileSync(new URL(script, here)),
    [selection]: readFileSync(new URL(selection, here)),
    [library]: "module.exports = require(" + JSON.stringify(fileURLToPath(new URL(library, here))) + ");",
    ".github/workflows/ci.yml": "on: pull_request\njobs:\n  t:\n    runs-on: ubuntu-latest\n    steps:\n" +
      "      - run: " + suite + " --test-shard=${{ matrix.shard }}/8\n" +
      "      - run: " + suite + " test/host.test.mjs\n",
    ".faff/config.yaml": "gates:\n  local_test_files: test/*.test.mjs\n  serial_tests:\n    - test/host.test.mjs\n",
    "test/hermetic-env.mjs": "",
    "test/local.test.mjs": marker + 'L");',
    "test/host.test.mjs": marker + 'H");',
  });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  chmodSync(join(dir, script), 0o755);
  const file = name => join(dir, ".git", name);
  const client = file("dagger");
  const host = file("host");
  const log = file("calls");
  const action = file("action");
  const options = env({
    PATH: join(dir, ".git") + ":" + process.env.PATH,
    DAGGER_ENGINE: undefined, DAGGER_SESSION_TOKEN: "must-stay-out", GH_TOKEN: "must-stay-out",
  });
  writeFileSync(client, String.raw`#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const control = name => path.join(__dirname, name);
const action = fs.readFileSync(control("action"), "utf8");
const args = process.argv.slice(2);
const bytes = fs.readFileSync("test/local.test.mjs", "utf8");
const stamp = fs.statSync("test/local.test.mjs").mtimeMs;
const privateFile = [".env", "test/secret.pem"].some(p => fs.existsSync(p));
const credentials = !!(process.env.DAGGER_SESSION_TOKEN || process.env.GH_TOKEN);
fs.appendFileSync(control("calls"), JSON.stringify({args, bytes, stamp, privateFile, credentials}) + "\n");
if (action === "fail") process.exit(13);
if (action === "stale") fs.appendFileSync(path.join(__dirname, "../test/local.test.mjs"), " ");
if (action === "empty") process.exit(0);
console.log("TypeScript passed\nRebuilt outputs match the input tree");
if (args.includes("feedback")) {
  console.log("Focused tests only\ntest/local.test.mjs");
  for (const node of [20, 24]) console.log("  Node " + node + ": 1 passed, 0 skipped, 0 todo");
} else {
  for (const node of [20, 24]) console.log("Node " + node + "\n# tests 1\n# pass 1\n# fail 0\n# skipped 0\n# cancelled 0\n# todo 0");
}
`, { mode: 0o755 });
  writeFileSync(action, "pass");
  return {
    dir, host, log, action, options,
    calls: () => readFileSync(log, "utf8").trim().split("\n").map(s => JSON.parse(s)),
    run: (...args) => spawnSync(process.execPath, [script, ...args], { cwd: dir, env: options, encoding: "utf8" }),
    gate: () => gates(dir, ["--resume", "--json"], options),
  };
}

test("unconfigured discovery keeps the host file pool, serial file and separate integration check", posix, t => {
  const f = fixture(t);
  const result = f.gate();
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.deepEqual(result.json.rungs.map(r => r.command), ["./" + script]);
  assert.deepEqual(result.json.contract.rungs, [{ kind: "UNIT", status: "pass" }]);
  assert.equal(readFileSync(f.host, "utf8"), "LHH");
  assert.equal(existsSync(f.log), false);
});

test("an explicitly selected engine replaces only the whole suite in the pre-PR gate", posix, t => {
  const f = fixture(t);
  git(f.dir, "config", "--local", "dagger.engine", "image://");
  writeFileSync(join(f.dir, ".env"), "must-stay-out");
  writeFileSync(join(f.dir, "test/secret.pem"), "must-stay-out");
  const result = f.gate();
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(readFileSync(f.host, "utf8"), "H");
  assert.match(result.json.rungs[0].detail, /Dagger check[\s\S]*Node 20: 1 passed[\s\S]*Node 24: 1 passed/);
  assert.deepEqual(f.calls().map(r => r.args), [["--engine=image://", "call", "ci", "check"]]);
  assert.equal(f.calls()[0].privateFile, false);
  assert.equal(f.calls()[0].credentials, false);
});

test("an explicit shell choice overrides the clone, including host-only mode", posix, t => {
  const f = fixture(t);
  git(f.dir, "config", "--local", "dagger.engine", "unix:///unused");
  f.options.DAGGER_ENGINE = "image://";
  assert.equal(f.run("test/local.test.mjs").status, 0);
  f.options.DAGGER_ENGINE = "";
  const result = f.gate();
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(readFileSync(f.host, "utf8"), "LHH");
  assert.deepEqual(f.calls().map(call => call.args[0]), ["--engine=image://"]);
});

test("a local runner exclusion restores both original UNIT commands and file-level resume", posix, t => {
  const f = fixture(t);
  writeFileSync(join(f.dir, ".faff/config.local.yaml"), "gates:\n  exclude:\n    - ./scripts/unit-dagger.mjs\n");
  f.options.DAGGER_ENGINE = "image://";
  const result = f.gate();
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.deepEqual(result.json.rungs.map(r => r.command), [suite, suite + " test/host.test.mjs"]);
  assert.match(result.json.rungs[0].detail, /1 pooled, 1 serial/);
  assert.equal(readFileSync(f.host, "utf8"), "LHH");
  assert.equal(existsSync(f.log), false);
});

test("a selected engine failure cannot fall back to a green host run", posix, t => {
  const f = fixture(t);
  f.options.DAGGER_ENGINE = "image://";
  writeFileSync(f.action, "fail");
  const result = spawnSync(process.execPath, [CLI, "graft", "verify-build", "--issue", "EX-3",
    "--worktree", f.dir, "--spec", join(f.dir, "unread.md")], { cwd: f.dir, env: f.options, encoding: "utf8" });
  assert.equal(result.status, 1, result.stderr);
  const { action, gate } = JSON.parse(result.stdout);
  assert.equal(action, "fix-gates");
  assert.equal(gate.contract.rungs[0].status, "fail");
  assert.equal(f.calls().length, 1);
  assert.equal(existsSync(f.host), false);
  writeFileSync(f.action, "empty");
  assert.notEqual(f.run().status, 0);
  writeFileSync(f.action, "stale");
  assert.match(f.run("test/local.test.mjs").stderr, /STALE/);
  assert.equal(existsSync(f.host), false);
});

test("focused checks use the working bytes, a fresh ID and no full gate", posix, t => {
  const f = fixture(t);
  f.options.DAGGER_ENGINE = "image://";
  const path = "test/local.test.mjs";
  const file = join(f.dir, path);
  const old = statSync(file);
  assert.equal(f.run(path).status, 0);
  const bytes = readFileSync(join(f.dir, path), "utf8").replace('"L"', '"X"');
  writeFileSync(file, bytes);
  utimesSync(file, old.atime, old.mtime);
  const result = f.run("--fresh", path);
  assert.equal(result.status, 0, result.stderr);
  const [prior, call] = f.calls();
  assert.notEqual(call.stamp, prior.stamp);
  assert.deepEqual(call.args.slice(0, 5), ["--engine=image://", "call", "ci", "feedback", "--paths=" + path]);
  assert.match(call.args[5], /^--fresh=[a-f0-9-]{36}$/);
  assert.equal(call.bytes, bytes);
  assert.equal(existsSync(f.host), false);
  assert.notEqual(f.run("test/../bad.test.mjs").status, 0);
  assert.equal(f.calls().length, 2);
});

test("a host integration failure after a green Dagger check still blocks the gate", posix, t => {
  const f = fixture(t);
  f.options.DAGGER_ENGINE = "image://";
  writeFileSync(join(f.dir, "test/host.test.mjs"), "throw new Error('host failure')");
  const result = f.gate();
  assert.equal(result.json.receipt.signal, "fail");
  assert.equal(result.status, 1);
  assert.equal(f.calls().length, 1);
});

test("unsafe or unreviewed inputs stop before connecting", posix, t => {
  const f = fixture(t);
  f.options.DAGGER_ENGINE = "image://";
  const link = join(f.dir, "test/link");
  symlinkSync("local.test.mjs", link);
  assert.match(f.run().stderr, /Unsafe input/);
  rmSync(link);
  writeFileSync(join(f.dir, ".dagger/new.mjs"), "");
  assert.match(f.run().stderr, /Review and stage/);
  assert.equal(existsSync(f.log), false);
});
