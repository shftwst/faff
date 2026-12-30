import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, symlinkSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { createRequire } from "node:module";
import { CLI, env, git, repo, pkg, gates, ownedRun, progressFile } from "./helpers/gates-budget.mjs";

const require = createRequire(import.meta.url);

for (const [name, files, signal, gateExit, contractExit] of [
  ["passing", pkg({ test: "true" }), "pass", 0, 0],
  ["failing", pkg({ lint: "false", test: "true" }), "fail", 1, 0],
  ["errored", pkg({ test: "exit 127" }), "needs-human", 1, 0],
  ["undiscovered", { "README.md": "empty ladder" }, "needs-human", 1, 1],
  ["advisory", { ".faffrc.yaml": "gates:\n  fallback: advisory\n" }, "pass", 0, 0],
]) {
  test(`a finished ${name} ladder reports the quality-gates decision`, (t) => {
    const dir = repo(files);
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    for (const flags of [[], ["--resume"]]) {
      const result = gates(dir, ["--json", ...flags]);
      assert.equal(result.status, gateExit, result.stderr);
      assert.equal(result.json.signal, signal);
      const validated = spawnSync(process.execPath, [CLI, "contract", "quality-gates"], {
        input: JSON.stringify(result.json.contract), encoding: "utf8", env: env(),
      });
      assert.equal(validated.status, contractExit, validated.stderr);
      const { signal: validatedSignal, violations } = JSON.parse(validated.stdout);
      assert.deepEqual(result.json.receipt, { signal: validatedSignal, violations });
      assert.equal(result.json.receipt.signal, signal);
    }
  });
}

test("bounded gates tick the explicit run and unit before work and on either terminal outcome", (t) => {
  const dir = repo({
    ...pkg({ test: "node probe.cjs" }),
    "probe.cjs": [
      'const fs = require("node:fs");',
      'const run = ".faff/runs/active";',
      'const first = fs.readFileSync(run + "/heartbeat", "utf8");',
      'if (first !== fs.readFileSync(run + "/heartbeat.ABC-1", "utf8")) process.exit(2);',
      'fs.writeFileSync(run + "/probe", first);',
      'fs.unlinkSync(run + "/heartbeat");',
      'fs.unlinkSync(run + "/heartbeat.ABC-1");',
      'process.exit(Number(process.env.PROBE_EXIT));',
    ].join("\n"),
  });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const active = ownedRun(dir);
  const peer = ownedRun(dir, "peer");
  for (const exit of [0, 1]) {
    rmSync(join(active, "probe"), { force: true });
    const result = gates(dir, ["--resume", "--json", "--run-dir", active, "--unit", "ABC-1"], {
      PROBE_EXIT: String(exit), FAFF_RUN_DIR: peer,
    });
    assert.equal(result.status, exit, result.stderr);
    assert.equal(result.json.receipt.signal, exit === 0 ? "pass" : "fail");
    const atEntry = readFileSync(join(active, "probe"), "utf8");
    const atExit = readFileSync(join(active, "heartbeat"), "utf8");
    assert.ok(Date.parse(atExit.trim()) >= Date.parse(atEntry.trim()));
    assert.equal(readFileSync(join(active, "heartbeat.ABC-1"), "utf8"), atExit);
    assert.equal(existsSync(join(peer, "heartbeat")), false);
  }
});

test("slow setup and a quiet gate stay fresh past the owner's stall window and stop renewing on return", async (t) => {
  const owner = repo({ ".faffrc.yaml": "sentry:\n  stall_window_secs: 1\n" });
  const run = ownedRun(owner);
  const dir = repo({
    ...pkg({ test: "node pause.cjs" }),
    "pause.cjs": [
      'const fs = require("node:fs");',
      'const path = require("node:path");',
      'const file = (name) => path.join(process.env.PROBE_RUN, name);',
      'const read = (name) => fs.readFileSync(file(name), "utf8").trim();',
      'const entry = read("heartbeat");',
      'setTimeout(() => {',
      '  const observation = { entry, run: read("heartbeat"), unit: read("heartbeat.ABC-1"), now: Date.now() };',
      '  fs.writeFileSync(file(process.argv[2] || "in-gate.json"), JSON.stringify(observation));',
      '}, 2500);',
    ].join("\n"),
  });
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
    rmSync(owner, { recursive: true, force: true });
  });
  const { cmdGates } = require(join(dirname(CLI), "lib/gates-cli.js"));
  const { evalWallClock, evalMemberStall, sentryThresholds } = require(join(dirname(CLI), "lib/sentry.js"));
  t.mock.method(console, "log", () => {});
  const realGit = spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
  const binDir = join(owner, "bin");
  mkdirSync(binDir);
  writeFileSync(join(binDir, "git"), [
    "#!/bin/sh",
    'if [ "$1" = "--no-optional-locks" ] && [ "$2" = "status" ]; then node pause.cjs in-setup.json || exit 1; fi',
    'exec "$PROBE_GIT" "$@"',
  ].join("\n"), { mode: 0o755 });
  const oldPath = process.env.PATH;
  const oldGit = process.env.PROBE_GIT;
  process.env.PATH = binDir + ":" + oldPath;
  process.env.PROBE_GIT = realGit;
  t.after(() => {
    process.env.PATH = oldPath;
    if (oldGit === undefined) delete process.env.PROBE_GIT;
    else process.env.PROBE_GIT = oldGit;
  });
  const oldProbe = process.env.PROBE_RUN;
  process.env.PROBE_RUN = run;
  t.after(() => {
    if (oldProbe === undefined) delete process.env.PROBE_RUN;
    else process.env.PROBE_RUN = oldProbe;
  });
  assert.equal(await cmdGates(["run", "--root", dir, "--resume", "--run-dir", run, "--unit", "ABC-1"]), 0);
  const thresholds = sentryThresholds({ sentry: { stall_window_secs: 1 } });
  for (const observation of ["in-setup.json", "in-gate.json"]) {
    const sample = JSON.parse(readFileSync(join(run, observation), "utf8"));
    const classifyRun = (timestamp) => evalWallClock({ owner: { status: "running", last_heartbeat: timestamp } }, sample.now, thresholds);
    const classifyMember = (timestamp) => evalMemberStall([{ issue: "ABC-1" }], { "ABC-1": timestamp }, sample.now, thresholds);
    assert.equal(classifyRun(sample.entry).evidence.tripped_on, "heartbeat-staleness");
    assert.equal(classifyMember(sample.entry).length, 1);
    assert.equal(classifyRun(sample.run), null, observation);
    assert.deepEqual(classifyMember(sample.unit), [], observation);
  }

  const finalTick = readFileSync(join(run, "heartbeat"), "utf8");
  await new Promise((resolve) => setTimeout(resolve, 750));
  assert.equal(readFileSync(join(run, "heartbeat"), "utf8"), finalTick);
  assert.equal(readFileSync(join(run, "heartbeat.ABC-1"), "utf8"), finalTick);
});

test("only an explicit, valid heartbeat target on a bounded run can refresh liveness", (t) => {
  const dir = repo(pkg({ test: "true" }));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const active = ownedRun(dir);
  const closed = ownedRun(dir, "closed", "done");
  const ambient = { FAFF_RUN_DIR: active };
  assert.equal(gates(dir, ["--resume", "--json"], ambient).status, 0);
  assert.equal(gates(dir, ["--resume", "--json", "--run-dir", closed, "--unit", "ABC-1"], ambient).status, 0);
  for (const args of [
    ["--run-dir", active, "--unit", "ABC-1"],
    ["--resume", "--run-dir", active],
    ["--resume", "--unit", "ABC-1"],
    ["--resume", "--run-dir", "", "--unit", "ABC-1"],
    ["--resume", "--run-dir", active, "--unit", "../other"],
    ["--resume", "--run-dir", join(dir, "missing"), "--unit", "ABC-1"],
    ["--clear-progress", "--run-dir", active, "--unit", "ABC-1"],
    ["--budget-secs", "0", "--run-dir", active, "--unit", "ABC-1"],
  ]) {
    assert.equal(gates(dir, args, ambient).status, 2, JSON.stringify(args));
  }
  const outsideGit = mkdtempSync(join(tmpdir(), "faff-gates-nonrepo-"));
  t.after(() => rmSync(outsideGit, { recursive: true, force: true }));
  const invalidRoot = gates(outsideGit, ["--resume", "--json", "--run-dir", active, "--unit", "ABC-1"], ambient);
  assert.equal(invalidRoot.status, 2);
  assert.match(invalidRoot.stderr, /not-a-git-work-tree/);
  for (const run of [active, closed]) {
    assert.equal(existsSync(join(run, "heartbeat")), false);
    assert.equal(existsSync(join(run, "heartbeat.ABC-1")), false);
  }
});

test("a contradictory pass keeps its raw contract and produces a needs-human receipt", (t) => {
  const { printOutcome } = require(join(dirname(CLI), "lib", "gates-cli.js"));
  const output = t.mock.method(console, "log", () => {});
  const outcome = { signal: "pass", rungs: [{ kind: "LINT", status: "fail" }] };
  assert.equal(printOutcome(outcome, true), 1);
  const result = JSON.parse(output.mock.calls[0].arguments[0]);
  assert.deepEqual(result.contract, outcome);
  assert.deepEqual(result.receipt, {
    signal: "needs-human", violations: ["pass signal but a rung has status fail"],
  });
});

test("an unavailable quality-gates schema withholds a passing receipt", async (t) => {
  const dir = repo({ ".faffrc.yaml": "gates:\n  fallback: advisory\n" });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { cmdGates } = require(join(dirname(CLI), "lib", "gates-cli.js"));
  const fs = require("node:fs");
  const read = fs.readFileSync;
  t.mock.method(fs, "readFileSync", (path, ...args) => {
    if (String(path).endsWith("quality-gates.schema.json")) throw new Error("unreadable schema");
    return read(path, ...args);
  });
  const output = t.mock.method(console, "log", () => {});
  const error = t.mock.method(process.stderr, "write", () => true);
  assert.equal(await cmdGates(["run", "--root", dir, "--json"]), 2);
  assert.equal(output.mock.callCount(), 0);
  assert.match(error.mock.calls[0].arguments[0], /quality-gates validation failed:.*unreadable schema/);
});

test("a symlinked .faff/gates exits 2 progress-dir-unsafe and writes nothing through it", () => {
  const dir = repo(pkg({ lint: "true" }));
  const target = mkdtempSync(join(tmpdir(), "faff-gates-target-"));
  mkdirSync(join(dir, ".faff"));
  symlinkSync(target, join(dir, ".faff", "gates"));
  const active = ownedRun(dir);
  for (const targetFlags of [[], ["--run-dir", active, "--unit", "ABC-1"]]) {
    const r = gates(dir, ["--budget-secs", "3", ...targetFlags]);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /progress-dir-unsafe/);
  }
  assert.equal(existsSync(join(target, "run-progress.json")), false);
  assert.equal(existsSync(join(target, ".gitignore")), false);
});

test("a tracked .faff/gates/.gitignore that does not ignore progress exits 2 and is left untouched", () => {
  const dir = repo({ ...pkg({ lint: "true" }), ".faff/gates/.gitignore": "keep-me\n" });
  const r = gates(dir, ["--budget-secs", "3"]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /progress-file-not-ignored/);
  assert.equal(readFileSync(join(dir, ".faff", "gates", ".gitignore"), "utf8"), "keep-me\n");
});

test("--budget-secs accepts only an integer from 1 to 480, and an oversized config budget is clamped", () => {
  const dir = repo(pkg({ lint: "true" }));
  for (const bad of ["0", "-1", "1.5", "481", "abc"]) {
    assert.equal(gates(dir, ["--budget-secs", bad]).status, 2, bad);
  }
  assert.equal(gates(dir, ["--budget-secs"]).status, 2);
  mkdirSync(join(dir, ".faff"), { recursive: true });
  writeFileSync(join(dir, ".faff", "config.yaml"), "gates:\n  run_budget_secs: 600\n");
  const r = gates(dir, ["--json", "--resume"]);
  assert.equal(r.status, 0);
  assert.match(r.stderr, /gates\.run_budget_secs 600 is above 480; clamped to 480/);
});

test("gates.run_budget_secs defaults to 420", () => {
  const dir = repo(pkg({ lint: "true" }));
  const r = spawnSync("node", [CLI, "config", "get", "gates.run_budget_secs"], { cwd: dir, encoding: "utf8", env: env() });
  assert.equal(r.stdout.trim(), "420");
});

test("either flag outside a git work tree exits 2", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-gates-nogit-"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { lint: "true" } }));
  assert.equal(gates(dir, ["--budget-secs", "3"]).status, 2);
  assert.equal(gates(dir, ["--resume"]).status, 2);
});

test("with neither flag, a run neither reads, writes nor deletes a progress file", () => {
  const dir = repo(pkg({ lint: "true" }));
  mkdirSync(join(dir, ".faff", "gates"), { recursive: true });
  writeFileSync(progressFile(dir), "sentinel");
  const r = gates(dir, ["--json"]);
  assert.equal(r.status, 0);
  assert.equal("resumed" in r.json, false);
  assert.equal(readFileSync(progressFile(dir), "utf8"), "sentinel");
});
