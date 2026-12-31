// Use the repository's UNIT runner through the real generic gate resolver.
// The only engine in this fixture is a local executable that records its inputs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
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
    "scripts/affected-tests.mjs": readFileSync(new URL("scripts/affected-tests.mjs", here)),
    "scripts/affected-graph.mjs": readFileSync(new URL("scripts/affected-graph.mjs", here)),
    "scripts/affected-cache.mjs": readFileSync(new URL("scripts/affected-cache.mjs", here)),
    "scripts/affected-inputs.mjs": readFileSync(new URL("scripts/affected-inputs.mjs", here)),
    "scripts/check-no-boundary-cast.mjs": readFileSync(new URL("scripts/check-no-boundary-cast.mjs", here)),
    [selection]: readFileSync(new URL(selection, here)),
    [library]: "module.exports = require(" + JSON.stringify(fileURLToPath(new URL(library, here))) + ");",
    ".github/workflows/ci.yml": "on: pull_request\njobs:\n  t:\n    runs-on: ubuntu-latest\n    steps:\n" +
      "      - run: " + suite + " --test-shard=${{ matrix.shard }}/8\n" +
      "      - run: " + suite + " test/host.test.mjs\n",
    ".faff/config.yaml": "gates:\n  local_test_files: test/*.test.mjs\n  serial_tests:\n    - test/host.test.mjs\n",
    "test/hermetic-env.mjs": "",
    "test/input.txt": "baseline",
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
    HOME: file("home"),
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
if (action === "hold") {
  console.error("engine ready");
  setTimeout(() => process.exit(14), 5000);
  return;
}
if (action === "overlap") {
  fs.writeFileSync(control("engine-ready"), "");
  const end = Date.now() + 5000;
  const sleep = new Int32Array(new SharedArrayBuffer(4));
  while (!fs.existsSync(control("host-ready")) && Date.now() < end) Atomics.wait(sleep, 0, 0, 20);
  if (!fs.existsSync(control("host-ready"))) process.exit(14);
}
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

test("status reports the active target without a connection, checkout upload or private address", posix, t => {
  const f = fixture(t);
  const branch = git(f.dir, "branch", "--show-current").trim();
  const status = expected => {
    const r = f.run("--status");
    assert.equal(r.status, 0, r.stderr);
    const info = r.stdout.trim();
    if (expected.startsWith("UNIT: Dagger ")) {
      assert.equal(info.split("\n").at(-1), expected);
      assert.match(info, /Full UNIT .*linux\/amd64.*Node 20 and 24.*Docker integration tests on the host/);
      assert.match(info, /file-by-file resume/);
      assert.equal(info.includes("may emulate AMD64"), expected.includes("local image"));
      assert.doesNotMatch(info, /secret\.example|private\/engine/);
    } else assert.equal(info, expected);
    assert.equal(r.stderr, "");
  };
  status("UNIT: host Node (default)\nNo Dagger engine is selected. A full run uses the host suite as one unit, which is slower and can pass a gate's call budget. " +
    "The operator selects an engine: see CONTRIBUTING.md, Optional Linux checks.");
  git(f.dir, "config", "--local", "dagger.engine", "image://");
  status("UNIT: Dagger local image (clone)");
  git(f.dir, "config", "--local", "branch." + branch + ".daggerEngine", "unix:///private/engine.sock");
  status("UNIT: Dagger Unix socket (branch)");
  f.options.DAGGER_ENGINE = "";
  status("UNIT: host Node (environment)");
  f.options.DAGGER_ENGINE = "tcp://secret.example:9999";
  status("UNIT: Dagger endpoint (environment)");
  assert.notEqual(f.run("--status", "test/local.test.mjs").status, 0);
  assert.equal(existsSync(f.log), false);
  assert.equal(existsSync(f.host), false);
});

test("a trusted branch uses Dagger only on that branch, including through generic gates", posix, t => {
  const f = fixture(t);
  git(f.dir, "switch", "-qc", "ci/reviewed");
  git(f.dir, "config", "--local", "branch.ci/reviewed.daggerEngine", "image://");
  assert.equal(f.gate().status, 0);
  assert.equal(readFileSync(f.host, "utf8"), "H");
  assert.equal(f.calls()[0].args[0], "--engine=image://");
  git(f.dir, "switch", "-qc", "ci/unreviewed");
  assert.equal(f.run("test/local.test.mjs").status, 0);
  git(f.dir, "switch", "-q", "--detach");
  assert.equal(f.run("test/local.test.mjs").status, 0);
  assert.equal(readFileSync(f.host, "utf8"), "HLL");
  assert.equal(f.calls().length, 1);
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

test("a full check runs the host integration and engine together", posix, t => {
  const f = fixture(t);
  f.options.DAGGER_ENGINE = "image://";
  writeFileSync(f.action, "overlap");
  writeFileSync(join(f.dir, "test/host.test.mjs"), `
    import { existsSync, writeFileSync } from "node:fs";
    import { setTimeout } from "node:timers/promises";
    writeFileSync(".git/host-ready", "");
    const deadline = Date.now() + 5000;
    while (!existsSync(".git/engine-ready") && Date.now() < deadline) await setTimeout(20);
    if (!existsSync(".git/engine-ready")) throw new Error("Engine did not start alongside the host");
  `);
  const result = f.run();
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(f.calls().length, 1);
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
  assert.equal(readFileSync(f.host, "utf8"), "H", "integration only, no host suite fallback");
  assert.equal(f.run().status, 13);
  writeFileSync(f.action, "empty");
  assert.notEqual(f.run().status, 0);
  writeFileSync(f.action, "stale");
  assert.match(f.run("test/local.test.mjs").stderr, /STALE/);
  assert.equal(readFileSync(f.host, "utf8"), "HHH");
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

test("a cancelled runner releases only its own snapshot and preserves the signal", posix, async t => {
  const f = fixture(t);
  const tmp = join(f.dir, ".git", "tmp");
  const occupied = "faff-unit-" + process.getuid() + "-0";
  const snapshots = () => readdirSync(tmp).filter(name => name.startsWith("faff-unit-"));
  mkdirSync(join(tmp, occupied), { recursive: true });
  writeFileSync(f.action, "hold");
  const child = spawn(process.execPath, [script, "test/local.test.mjs"], {
    cwd: f.dir, env: { ...f.options, DAGGER_ENGINE: "image://", TMPDIR: tmp },
  });
  const done = once(child, "close");
  for await (const line of createInterface({ input: child.stderr })) {
    if (line !== "engine ready") continue;
    assert.equal(snapshots().length, 2);
    child.kill("SIGTERM");
    break;
  }
  assert.deepEqual(await done, [null, "SIGTERM"]);
  assert.deepEqual(snapshots(), [occupied]);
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

test("affected feedback uses the branch diff and never narrows the full gate", posix, t => {
  const f = fixture(t);
  git(f.dir, "commit", "--allow-empty", "-qam", "executable runner");
  git(f.dir, "update-ref", "refs/remotes/origin/main", "HEAD");
  f.options.DAGGER_ENGINE = "image://";
  assert.equal(f.run("--affected", "--list").status, 0);
  assert.notEqual(f.run("--affected").status, 0, "no changes cannot produce a passing run");
  writeFileSync(join(f.dir, "test/local.test.mjs"), "// changed test");
  const list = f.run("--affected", "--quick", "--list");
  assert.match(list.stdout, /using Dagger local image \(environment\)/);
  assert.doesNotMatch(list.stdout, /Full UNIT/);
  assert.match(list.stdout, /test\/local\.test\.mjs/);
  assert.doesNotMatch(list.stdout, /test\/host\.test\.mjs/);
  assert.equal(existsSync(f.log), false, "preview does not contact the engine");
  git(f.dir, "commit", "-qam", "changed test");
  const run = f.run("--affected", "--quick", "--fresh");
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(f.calls()[0].args.slice(3, 5), ["feedback", "--paths=test/local.test.mjs"]);
  assert.match(f.calls()[0].args.at(-1), /^--fresh=/);
  assert.equal(existsSync(f.host), false);
  assert.equal(f.gate().status, 0);
  assert.equal(f.calls()[1].args.at(-1), "check");
  assert.equal(readFileSync(f.host, "utf8"), "H");
  writeFileSync(f.action, "fail");
  assert.equal(f.run("--affected").status, 13);
});

test("affected host tests use a disposable home without personal Git settings or tokens", posix, t => {
  const f = fixture(t);
  git(f.dir, "commit", "--allow-empty", "-qam", "executable runner");
  f.options.TMPDIR = join(f.dir, ".git", "temp-alias");
  symlinkSync(".", f.options.TMPDIR);
  f.options.GIT_CONFIG_GLOBAL = join(f.dir, ".git", "personal-config");
  writeFileSync(f.options.GIT_CONFIG_GLOBAL, "[tag]\n  gpgSign = true\n");
  const record = join(f.dir, ".git", "affected-home");
  const check = `
    import assert from "node:assert/strict";
    import { spawnSync } from "node:child_process";
    import { realpathSync, writeFileSync } from "node:fs";
    import { homedir, tmpdir } from "node:os";
    import { join } from "node:path";
    import { test } from "node:test";
    test("fixture", () => {
      writeFileSync(".git/affected-home", homedir());
      writeFileSync(join(homedir(), "fixture"), "temporary");
      assert.equal(tmpdir(), realpathSync.native(tmpdir()));
      assert.equal(spawnSync("git", ["config", "--global", "--get", "tag.gpgSign"]).status, 1);
      assert.equal(process.env.GH_TOKEN, undefined);
      assert.equal(process.env.DAGGER_SESSION_TOKEN, undefined);
    });
  `;
  for (const fail of [false, true]) {
    writeFileSync(join(f.dir, "test/local.test.mjs"), check + (fail ? 'test("failure", () => assert.fail("deliberate"))' : ""));
    const result = f.run("--affected", "--base=HEAD");
    assert.match(result.stdout, /Focused tests only/);
    assert.equal(result.status, fail ? 1 : 0, result.stdout + result.stderr);
    if (fail) assert.match(result.stdout, /deliberate/);
    const home = readFileSync(record, "utf8");
    assert.notEqual(home, f.options.HOME);
    assert.equal(existsSync(home), false);
  }
  assert.equal(existsSync(f.log), false);
});

test("changing an already modified file during host feedback invalidates a pass", posix, t => {
  const f = fixture(t);
  git(f.dir, "commit", "--allow-empty", "-qam", "executable runner");
  writeFileSync(join(f.dir, "test/local.test.mjs"),
    'import { appendFileSync } from "node:fs"; appendFileSync("test/local.test.mjs", " ");');
  const run = f.run("--affected", "--quick", "--base=HEAD");
  assert.equal(run.status, 1);
  assert.match(run.stderr, /STALE/);
});

test("affected preview covers the branch, index, dirty files and untracked tests", posix, t => {
  const f = fixture(t);
  git(f.dir, "commit", "--allow-empty", "-qam", "executable runner");
  const preview = (...extra) => f.run("--affected", "--list", "--base=HEAD", ...extra);
  writeFileSync(join(f.dir, "test/new.test.mjs"), "throw Error('test failed')");
  writeFileSync(join(f.dir, "test/local.test.mjs"), "// staged");
  git(f.dir, "add", "test/local.test.mjs");
  writeFileSync(join(f.dir, "test/host.test.mjs"), "// unstaged");
  assert.match(preview().stdout, /test\/host\.test\.mjs\ntest\/local\.test\.mjs\ntest\/new\.test\.mjs/);
  assert.notEqual(f.run("--affected", "--base=HEAD").status, 0);
  assert.notEqual(preview("test/local.test.mjs").status, 0);
  assert.notEqual(preview("--base=bad").status, 0);
  assert.notEqual(f.run("--affected", "--base=--help").status, 0);
  assert.notEqual(f.run("--affected", "--base=missing").status, 0);
  git(f.dir, "mv", "test/input.txt", "test/renamed.txt");
  assert.match(preview().stdout, /full:/);
  assert.equal(existsSync(f.log), false);
});
