// Checkpoints consume the held run baseline. They never trust a fresh snapshot to authorise a write.
import { test } from "node:test";
import assert from "node:assert/strict";
import { transcriptBaseDir } from "../plugin/skills/faff/bin/lib/budget.js";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { buildManifest, diffAgainstManifest } = require("../plugin/skills/faff/bin/lib/integrity-digest.js");
const { emitGenesisRunStart } = require("../plugin/skills/faff/bin/lib/events.js");
const CLI = fileURLToPath(new URL("../plugin/skills/faff/bin/faff", import.meta.url));
const id = "run-20990101-000000-beepboop-full-abc123";
const digest = text => createHash("sha256").update(text).digest("hex");

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "faff-held-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, ".faff", "runs", id);
  mkdirSync(dir, { recursive: true });
  const ledger = join(dir, "run-ledger.json");
  const log = join(dir, "events.jsonl");
  const now = new Date().toISOString();
  writeFileSync(ledger, JSON.stringify({
    run_id: id, level: "L3", admitted: [], outcomes: {},
    owner: { status: "running", session_id: "demo", started_at: now, last_heartbeat: now },
  }));
  emitGenesisRunStart(dir);
  const held = buildManifest(dir, null, true);
  function run(input = held, options = ["--json", "--manifest", "-"]) {
    const r = spawnSync(process.execPath, [CLI, "run", "checkpoint", "--run-dir", dir, "--phase", "build",
      "--root", root, ...options], { cwd: root, encoding: "utf8", timeout: 15000,
      env: { HOME: root, PATH: process.env.PATH, LANG: "C.UTF-8" },
      input: typeof input === "string" ? input : JSON.stringify(input) });
    assert.ifError(r.error);
    return { code: r.status, out: r.stdout, err: r.stderr };
  }
  return { root, dir, held, log, ledger, run };
}

test("held checkpoint returns its usual decision, with a verified baseline only on change", t => {
  const f = fixture(t);
  const r = f.run();
  assert.equal(r.code, 0, r.err || r.out);
  const report = JSON.parse(r.out);
  assert.equal(report.action, "continue");
  assert.ok(!Object.hasOwn(report, "ledger_write"));
  assert.equal(report.custody, report.baseline ? "advanced" : "unchanged");
  assert.deepEqual(diffAgainstManifest(f.dir, report.baseline ?? f.held), []);
  assert.match(readFileSync(f.log, "utf8"), /budget-checkpoint/);
  const old = f.run("", ["--json"]);
  assert.equal(old.code, 0, old.err);
  assert.ok(!Object.hasOwn(JSON.parse(old.out), "custody"));
});

test("held checkpoint stops before effects if content changed, including a one-byte change", t => {
  for (const key of ["run-ledger.json", "corrective", "events.jsonl"]) {
    const f = fixture(t);
    if (key === "run-ledger.json") appendFileSync(f.ledger, " ");
    if (key === "corrective") mkdirSync(join(f.dir, key));
    if (key === "events.jsonl") writeFileSync(f.log, "{}\n");
    const before = buildManifest(f.dir, null, true);
    const r = f.run();
    assert.equal(r.code, 1, r.err);
    const x = JSON.parse(r.out);
    assert.equal(x.custody, "tampered");
    assert.ok(x.paths.some(p => p.startsWith(key)));
    assert.ok(!x.action && !x.baseline && !x.checkpoint);
    assert.deepEqual(buildManifest(f.dir, null, true), before);
  }
});

test("held checkpoint refuses a file, non-JSON output or a malformed or incomplete manifest", t => {
  const f = fixture(t);
  for (const args of [["--manifest", "-"], ["--json", "--manifest", f.ledger]]) {
    assert.equal(f.run(f.held, args).code, 2);
  }
  const { members } = f.held;
  const clone = extra => ({ ...f.held, members: { ...members, ...extra } });
  const ledger = members["run-ledger.json"];
  for (const input of [
    "", "{}", JSON.stringify(f.held) + "\n{}", { ...f.held, grain: "per-issue" },
    { ...f.held, version: -1 }, clone({ corrective: undefined }), clone({ extra: { present: false } }),
    clone({ "run-ledger.json": { ...ledger, events: members["events.jsonl"].events } }),
    clone({ "run-ledger.json": { present: true } }),
    clone({ "events.jsonl": { present: false } }),
    clone({ "events.jsonl": { present: true, events: { length: -1, prefix_sha256: digest("") } } }),
  ]) {
    const r = f.run(input);
    assert.equal(r.code, 2, r.err);
    const x = JSON.parse(r.out);
    assert.equal(x.custody, "unavailable");
    assert.ok(!x.action && !x.baseline && !x.checkpoint);
  }
  assert.deepEqual(buildManifest(f.dir, null, true), f.held);
});

// Exercise post-write races at the same CLI boundary with only the nested commands scripted.
function scripted(f, scenario) {
  const program = `
    const fs = require("node:fs");
    const path = require("node:path");
    const [api, dir, scenario] = process.argv.slice(1);
    const { cmdRunCheckpoint } = require(api);
    const ledger = path.join(dir, "run-ledger.json");
    const hash = () => require("node:crypto").createHash("sha256").update(fs.readFileSync(ledger)).digest("hex");
    function faff(args) {
      let out = {};
      if (args[0] === "budget") {
        const before = hash();
        out = { spent: { attempts: 0 }, tokens_source: "estimate", breached: [], outcome: "none" };
        if (scenario !== "idle") fs.appendFileSync(ledger, " ");
        if (!["idle", "missing"].includes(scenario)) {
          out.ledger_sha256_before = scenario === "wrong-before" ? "f".repeat(64) : scenario === "bad-before" ? "invalid" : before;
          out.ledger_sha256_after = scenario === "wrong-after" ? "e".repeat(64) : hash();
        }
      }
      if (args[0] === "effects") out = { reconciled: true, uncovered: [], escapes: [], any_escape: false };
      if (args[0] === "sentry" && args[1] === "check") {
        const abort = scenario.startsWith("abort");
        out = { run_dir: dir, intervention: abort ? "abort" : "continue", tripped: abort,
          verdicts: abort ? [{ signal: "budget-breach", severity: "trip", evidence: {} }] : [] };
      }
      if (args[0] === "sentry" && args[1] === "abort") {
        out.ledger_sha256_before = scenario === "abort-gap" ? "a".repeat(64) : hash();
        fs.appendFileSync(ledger, " ");
        out.ledger_sha256_after = hash();
      }
      if (args[0] === "andon") {
        if (scenario === "other") fs.mkdirSync(path.join(dir, "corrective"));
        if (scenario === "abort-overwrite") fs.appendFileSync(ledger, " ");
        const log = path.join(dir, "events.jsonl");
        if (scenario === "rewrite") fs.writeFileSync(log, "{}\\n");
        else fs.appendFileSync(log, "{}\\n");
      }
      return { status: 0, stdout: JSON.stringify(out), stderr: "" };
    }
    process.exitCode = cmdRunCheckpoint(["--phase", "build", "--run-dir", dir, "--root", process.cwd(),
      "--json", "--manifest", "-"], { faff, readConfig: () => ({ autonomous: { unattended: true } }) });
  `;
  const r = spawnSync(process.execPath, ["-e", program, join(CLI, "../lib/run-checkpoint.js"), f.dir, scenario], {
    cwd: f.root, input: JSON.stringify(f.held), timeout: 15000, encoding: "utf8",
    env: { HOME: f.root, PATH: process.env.PATH },
  });
  assert.ifError(r.error);
  assert.ok(r.stdout, r.stderr);
  return { code: r.status, result: JSON.parse(r.stdout) };
}

test("held checkpoint advances only on a continuous receipt, also for an abort", t => {
  for (const scenario of ["idle", "write", "abort"]) {
    const f = fixture(t);
    const { code, result } = scripted(f, scenario);
    assert.equal(code, scenario === "abort" ? 3 : 0, JSON.stringify(result));
    assert.equal(result.action, scenario === "abort" ? "abort" : "continue");
    assert.equal(result.custody, scenario === "idle" ? "unchanged" : "advanced");
    if (scenario === "idle") assert.ok(!result.baseline);
    else assert.deepEqual(result.baseline, buildManifest(f.dir, null, true));
    assert.deepEqual(diffAgainstManifest(f.dir, result.baseline ?? f.held), []);
    assert.equal(result.sentry_aborted, scenario === "abort");
  }
});

test("held checkpoint never adopts a missing, discontinuous or wrong receipt or a simultaneous change", t => {
  for (const [scenario, expected, member] of [
    ["wrong-before", 1, "run-ledger.json"], ["bad-before", 2], ["wrong-after", 1, "run-ledger.json"], ["missing", 1, "run-ledger.json"],
    ["other", 1, "corrective"], ["rewrite", 1, "events.jsonl"], ["abort-gap", 2],
    ["abort-overwrite", 1, "run-ledger.json"],
  ]) {
    const { code, result } = scripted(fixture(t), scenario);
    assert.equal(code, expected, scenario + JSON.stringify(result));
    assert.ok(!result.action && !result.baseline);
    assert.equal(result.custody, expected === 1 ? "tampered" : "unavailable");
    if (member) assert.ok(result.paths.some(p => p.startsWith(member)), scenario);
    if (scenario.startsWith("abort")) {
      assert.equal(result.checkpoint.action, "abort");
      assert.equal(result.checkpoint.sentry_aborted, true);
    }
  }
});

test("held checkpoint retains existing corrective files and rejects an empty directory changed to a file", t => {
  const f = fixture(t);
  const dir = join(f.dir, "corrective");
  mkdirSync(dir);
  writeFileSync(join(dir, "note.md"), "original");
  symlinkSync("note.md", join(dir, "also.md"));
  const held = buildManifest(f.dir, null, true);
  assert.equal(f.run(held).code, 0);
  writeFileSync(join(dir, "note.md"), "changed");
  assert.equal(f.run(held).code, 1);
  const g = fixture(t);
  const empty = join(g.dir, "corrective");
  mkdirSync(empty);
  const previous = buildManifest(g.dir, null, true);
  rmSync(empty, { recursive: true });
  writeFileSync(empty, "unexpected type");
  assert.equal(g.run(previous).code, 1);
});

test("a held prep checkpoint verifies before recording completion and advances once with the metered ledger", t => {
  const f = fixture(t);
  const config = join(f.root, "transcripts");
  const project = transcriptBaseDir(f.root, { CLAUDE_CONFIG_DIR: config });
  mkdirSync(project, { recursive: true });
  const command = (args, held) => spawnSync(process.execPath, [CLI, "run", ...args, "--run-dir", f.dir], {
    cwd: f.root, encoding: "utf8", timeout: 15000, input: held ? JSON.stringify(held) : "",
    env: { PATH: process.env.PATH, HOME: f.root, LANG: "C.UTF-8", FAFF_RUN_DIR: f.dir, FAFF_SESSION_ID: "demo",
      CLAUDE_CONFIG_DIR: config },
  });
  const start = command(["prep-start", "--issue", "KIT-30"]);
  assert.equal(start.status, 0, start.stderr);
  writeFileSync(join(project, "demo.jsonl"), JSON.stringify({
    type: "assistant", sessionId: "demo", message: { usage: { input_tokens: 50, output_tokens: 5 } },
  }) + "\n");
  const finish = held => command(["checkpoint", "--phase", "prep", "--prep-done", "KIT-30", "--outcome", "promoted",
    "--root", f.root, "--session-id", "demo", "--json", "--manifest", "-"], held);
  const old = readFileSync(f.log);
  const wrong = structuredClone(f.held);
  wrong.members["run-ledger.json"].sha256 = "0".repeat(64);
  const refused = finish(wrong);
  assert.equal(refused.status, 1, refused.stderr);
  assert.deepEqual(readFileSync(f.log), old);
  const result = finish(f.held);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const checked = JSON.parse(result.stdout);
  assert.equal(checked.custody, "advanced");
  assert.deepEqual(checked.baseline, buildManifest(f.dir, null, true));
  assert.equal(finish(checked.baseline).status, 2);
  const events = readFileSync(f.log, "utf8").trimEnd().split("\n").map(row => JSON.parse(row));
  const done = events.filter(e => e.type === "prep-done");
  assert.equal(done.length, 1);
  assert.equal(done[0].data.tokens.input, 50);
  assert.equal(events.filter(e => e.type === "budget-checkpoint").length, 1);
});
