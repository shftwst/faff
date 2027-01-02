// Use the repository's UNIT runner through the real generic gate resolver.
// The only engine in this fixture is a local executable that records its inputs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { deathSummary, failureExcerpt } from "../.dagger/modules/ci/src/feedback.mjs";
import { CLI, env, gates, git, repo } from "./helpers/gates-budget.mjs";

const script = "scripts/unit-dagger.mjs";
const library = "plugin/skills/faff/bin/lib/gates.js";
const progressLibrary = "plugin/skills/faff/bin/lib/gates-progress.js";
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
    [progressLibrary]: "module.exports = require(" + JSON.stringify(fileURLToPath(new URL(progressLibrary, here))) + ");",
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
const stderrTty = require("node:tty").isatty(2);
fs.appendFileSync(control("calls"), JSON.stringify({args, bytes, stamp, privateFile, credentials, stderrTty}) + "\n");
if (fs.existsSync(control("stderr"))) process.stderr.write(fs.readFileSync(control("stderr")));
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
    stderr: text => writeFileSync(file("stderr"), text),
    failureLog: () => readFileSync(join(dir, ".faff/gates/unit-failure.log"), "utf8"),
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

// What the full suite prints when test files die: the Dagger module's own excerpt of a TAP report.
function deaths(files, { title = n => "case " + n } = {}) {
  const lines = ["TAP version 13"];
  files.forEach((file, i) => lines.push("# faff-case-start: " + file + " > " + title(i + 1)));
  files.forEach((file, i) => lines.push(
    "# Subtest: " + file, "not ok " + (i + 1) + " - " + file, "  ---", "  duration_ms: 1", "  type: 'test'",
    "  location: '/repo/" + file + ":1:1'", "  failureType: 'testCodeFailure'", "  exitCode: ~",
    "  signal: 'SIGKILL'", "  error: 'test failed'", "  code: 'ERR_TEST_FAILURE'", "  ...",
  ));
  lines.push("1.." + files.length, "# tests " + files.length, "# fail " + files.length);
  return failureExcerpt(lines.join("\n") + "\n") + "\n";
}

const failedFull = (f, stderr) => {
  f.options.DAGGER_ENGINE = "image://";
  writeFileSync(f.action, "fail");
  f.stderr(stderr);
  return f.run();
};

test("a failed full check keeps the engine output in a private log and names it last on stdout", posix, t => {
  const f = fixture(t);
  const output = deaths(["test/a.test.mjs"], { title: () => "the second case" });
  const result = failedFull(f, output);
  assert.equal(result.status, 13);
  assert.ok(result.stderr.includes(output), "the engine output is still forwarded");
  const lines = result.stdout.trimEnd().split("\n");
  assert.equal(lines.at(-1), "UNIT failure output: .faff/gates/unit-failure.log");
  assert.equal(lines.at(-2), "UNIT died: test/a.test.mjs (SIGKILL) last case: the second case");
  assert.equal(f.failureLog(), output);
  assert.equal(statSync(join(f.dir, ".faff/gates/unit-failure.log")).mode & 0o777, 0o600);
  assert.equal(spawnSync("git", ["check-ignore", "-q", ".faff/gates/unit-failure.log"], { cwd: f.dir }).status, 0);
});

test("a failed full check with no died file prints no UNIT died line", posix, t => {
  const f = fixture(t);
  const result = failedFull(f, "Error: a case failed\n");
  assert.equal(result.status, 13);
  assert.doesNotMatch(result.stdout, /UNIT died/);
  assert.equal(result.stdout.trimEnd().split("\n").at(-1), "UNIT failure output: .faff/gates/unit-failure.log");
  assert.equal(f.failureLog(), "Error: a case failed\n");
});

test("a configured secret in the engine output is in neither the log nor a UNIT died line", posix, t => {
  const f = fixture(t);
  const secret = "sk-test-0123456789abcdef";
  writeFileSync(join(f.dir, ".faff/config.yaml"),
    "gates:\n  local_test_files: test/*.test.mjs\n  serial_tests:\n    - test/host.test.mjs\nbackends:\n  a:\n    api_key_env: UNIT_TEST_KEY\n");
  f.options.UNIT_TEST_KEY = secret;
  const result = failedFull(f, "token " + secret + " leaked\n" + deaths(["test/a.test.mjs"], { title: () => "uses " + secret }));
  assert.equal(result.status, 13);
  assert.ok(!f.failureLog().includes(secret));
  assert.ok(!result.stdout.includes(secret));
  assert.match(f.failureLog(), /^token \[REDACTED\] leaked\n/);
  assert.match(result.stdout, /UNIT died: test\/a\.test\.mjs \(SIGKILL\) last case: uses \[REDACTED\]\n/);
});

test("four died files print three UNIT died lines of at most 120 characters, then the count of the rest", posix, t => {
  const f = fixture(t);
  const files = ["a", "b", "c", "d"].map(name => "test/" + name + "-" + "x".repeat(40) + ".test.mjs");
  const result = failedFull(f, deaths(files, { title: () => "a long case title ".repeat(10) }));
  const lines = result.stdout.trimEnd().split("\n");
  const died = lines.filter(line => line.startsWith("UNIT died:"));
  assert.equal(died.length, 4);
  assert.ok(died.slice(0, 3).every(line => line.length <= 120 && line.startsWith("UNIT died: test/")));
  assert.equal(died[3], "UNIT died: and 1 more");
  assert.deepEqual(lines.slice(-5, -1), died);
});

test("a died file the excerpt cut at its 200-line cap is not counted", posix, t => {
  const f = fixture(t);
  const files = Array.from({ length: 20 }, (_, i) => "test/file-" + i + ".test.mjs");
  const output = deaths(files);
  const kept = deathSummary(output).length;
  assert.ok(kept > 3 && kept < files.length, "the fixture must overflow the cap");
  assert.ok(!output.includes("> case 20"), "the last file is in the closing lines without its case-start note");
  const result = failedFull(f, output);
  assert.match(result.stdout, new RegExp("UNIT died: and " + (kept - 3) + " more\\n"));
});

test("a runner whose stderr is a terminal hands it to the engine and writes no log", posix, t => {
  const python = spawnSync("python3", ["--version"]);
  if (python.status !== 0) return t.skip("no python3 to allocate a terminal");
  const f = fixture(t);
  f.options.DAGGER_ENGINE = "image://";
  writeFileSync(f.action, "fail");
  f.stderr("engine says no\n");
  const terminal = [
    "import os, pty, sys",
    "pid, fd = pty.fork()",
    "if pid == 0: os.execv(sys.argv[1], sys.argv[1:])",
    "out = b''",
    "while True:",
    "    try: chunk = os.read(fd, 4096)",
    "    except OSError: break",
    "    if not chunk: break",
    "    out += chunk",
    "_, status = os.waitpid(pid, 0)",
    "sys.stdout.buffer.write(out)",
    "sys.exit(os.waitstatus_to_exitcode(status))",
  ].join("\n");
  const result = spawnSync("python3", ["-c", terminal, process.execPath, join(f.dir, script)], { cwd: f.dir, env: f.options, encoding: "utf8", timeout: 60000 });
  assert.equal(result.status, 13, result.stdout + result.stderr);
  assert.equal(f.calls()[0].stderrTty, true);
  assert.equal(existsSync(join(f.dir, ".faff/gates/unit-failure.log")), false);
  assert.doesNotMatch(result.stdout, /UNIT failure output/);
});

test("two failed checks in a row leave a log holding only the second", posix, t => {
  const f = fixture(t);
  failedFull(f, "first failure\n");
  f.stderr("second failure\n");
  assert.equal(f.run().status, 13);
  assert.equal(f.failureLog(), "second failure\n");
});

test("a passing check and a focused run leave an earlier log alone", posix, t => {
  const f = fixture(t);
  failedFull(f, "kept failure\n");
  f.stderr("newer failure\n");
  writeFileSync(f.action, "pass");
  const passed = f.run();
  assert.equal(passed.status, 0, passed.stderr);
  assert.doesNotMatch(passed.stdout, /UNIT failure output/);
  writeFileSync(f.action, "fail");
  const focused = f.run("test/local.test.mjs");
  assert.equal(focused.status, 13);
  assert.doesNotMatch(focused.stdout, /UNIT failure output/);
  assert.equal(f.failureLog(), "kept failure\n");
});

test("a log that cannot be written is reported on stderr and the check still fails", posix, t => {
  if (process.getuid() === 0) return t.skip("root ignores directory permissions");
  const f = fixture(t);
  const gatesDir = join(f.dir, ".faff/gates");
  mkdirSync(gatesDir, { recursive: true });
  writeFileSync(join(gatesDir, ".gitignore"), "*\n");
  chmodSync(gatesDir, 0o500);
  let result;
  try {
    result = failedFull(f, "some failure\n");
  } finally {
    chmodSync(gatesDir, 0o700);
  }
  assert.equal(result.status, 13);
  assert.match(result.stderr, /UNIT failure output was not kept: /);
  assert.doesNotMatch(result.stdout, /UNIT failure output/);
});

test("a log path git does not ignore, or a symlinked gates directory, writes no log and the check still fails", posix, t => {
  const f = fixture(t);
  const gatesDir = join(f.dir, ".faff/gates");
  mkdirSync(gatesDir, { recursive: true });
  writeFileSync(join(gatesDir, ".gitignore"), "run-progress.json\n");
  git(f.dir, "add", "-f", ".faff/gates/.gitignore");
  git(f.dir, "commit", "-qm", "track a narrow ignore");
  const unignored = failedFull(f, "some failure\n");
  assert.equal(unignored.status, 13);
  assert.match(unignored.stderr, /UNIT failure output was not kept: .*not ignored by git/);
  assert.equal(existsSync(join(gatesDir, "unit-failure.log")), false);
  assert.doesNotMatch(unignored.stdout, /UNIT failure output/);

  const g = fixture(t);
  const elsewhere = join(g.dir, ".git", "elsewhere");
  mkdirSync(elsewhere);
  symlinkSync(elsewhere, join(g.dir, ".faff/gates"));
  appendFileSync(join(g.dir, ".git/info/exclude"), ".faff/gates\n");
  const linked = failedFull(g, "some failure\n");
  assert.equal(linked.status, 13);
  assert.match(linked.stderr, /UNIT failure output was not kept: /);
  assert.deepEqual(readdirSync(elsewhere), []);
});

test("a long failure text that starts with a newline keeps it in the log", posix, t => {
  const f = fixture(t);
  const text = "\n" + "word ".repeat(200);
  assert.equal(failedFull(f, text).status, 13);
  assert.equal(f.failureLog(), text);
});

test("a short failure text that starts with a newline keeps it in the log", posix, t => {
  const f = fixture(t);
  assert.equal(failedFull(f, "\nfirst second\n").status, 13);
  assert.equal(f.failureLog(), "\nfirst second\n");
});

test("long and short failure texts that start with a word keep that word in the log", posix, t => {
  for (const text of ["first " + "word ".repeat(200), "first second\n"]) {
    const f = fixture(t);
    assert.equal(failedFull(f, text).status, 13);
    assert.equal(f.failureLog(), text);
  }
});

test("an ignore rule that names only the log writes no log, because its temporary file is not ignored", posix, t => {
  const f = fixture(t);
  const gatesDir = join(f.dir, ".faff/gates");
  mkdirSync(gatesDir, { recursive: true });
  writeFileSync(join(gatesDir, ".gitignore"), "unit-failure.log\nrun-progress.json\n");
  git(f.dir, "add", "-f", ".faff/gates/.gitignore");
  git(f.dir, "commit", "-qm", "ignore only the log");
  const result = failedFull(f, "some failure\n");
  assert.equal(result.status, 13);
  assert.match(result.stderr, /UNIT failure output was not kept: .*not ignored by git/);
  assert.deepEqual(readdirSync(gatesDir).filter(name => name.startsWith("unit-failure")), []);
  assert.doesNotMatch(result.stdout, /UNIT failure output/);
});

test("the engine's stderr reaches the runner's stderr while the check is still running", posix, async t => {
  const f = fixture(t);
  f.options.DAGGER_ENGINE = "image://";
  writeFileSync(f.action, "hold");
  const child = spawn(process.execPath, [script], { cwd: f.dir, env: f.options });
  const done = once(child, "close");
  let live = false;
  for await (const line of createInterface({ input: child.stderr })) {
    if (line !== "engine ready") continue;
    live = child.exitCode === null;
    break;
  }
  assert.equal(live, true);
  const [status] = await done;
  assert.equal(status, 14);
  assert.match(f.failureLog(), /engine ready/);
});
