import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { faffBin, runCli } from "./helpers/run-cli.mjs";

const require = createRequire(import.meta.url);
const { sentryInflightMembers } = require("../plugin/skills/faff/bin/lib/sentry.js");
const { appendEventRecord, emitGenesisRunStart, walkPhysicalChain } = require("../plugin/skills/faff/bin/lib/events.js");
const run = "run-20261222-012345-beepboop-full-ab3210";
const args = ["dispatch", "prepare-build", "--executor", "parallel"];
const record = [...args, "--record-start"];

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "dispatch-build-start-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, ".faff", "runs", run);
  mkdirSync(dir, { recursive: true });
  const ledger = join(dir, "run-ledger.json"), log = join(dir, "events.jsonl");
  const owner = { status: "running", session_id: "S" };
  const admitted = ["OPS-1", "OPS-2"];
  const write = (changes = {}) => writeFileSync(ledger, JSON.stringify({ run_id: run, owner, admitted, outcomes: {}, ...changes }));
  write();
  emitGenesisRunStart(dir);
  for (const issue of admitted) appendEventRecord(dir, run, { type: "issue-admitted", phase: "run", issue });
  const unit = { run_id: run, run_dir: dir, session_id: "S", wave: 1, members: [{ issue: "OPS-1", confidence: "high" }] };
  const cli = (changes = {}, argv = record) => runCli(argv, { cwd: root, input: JSON.stringify({ ...unit, ...changes }) });
  const events = () => walkPhysicalChain(readFileSync(log));
  return { root, dir, ledger, log, owner, write, unit, cli, events };
}

function refused(f, changes, diagnostic, argv) {
  const before = readFileSync(f.log);
  const result = f.cli(changes, argv);
  assert.equal(result.code, 2, result.stderr);
  assert.match(result.stderr, diagnostic);
  assert.equal(result.stdout, "");
  assert.deepEqual(readFileSync(f.log), before);
}

for (const executor of ["parallel", "sequential"]) {
  test(executor + " records a first dispatch once, with the same worker handoff as a read-only preview", t => {
    const f = fixture(t);
    const cmd = ["dispatch", "prepare-build", "--executor", executor];
    const ledger = readFileSync(f.ledger), before = readFileSync(f.log);
    const preview = f.cli({}, cmd);
    assert.equal(preview.code, 0, preview.stderr);
    assert.deepEqual(readFileSync(f.log), before);
    const launch = f.cli({}, [...cmd, "--record-start"]);
    assert.equal(launch.code, 0, launch.stderr);
    assert.equal(launch.stdout, preview.stdout);
    const { status, records } = f.events();
    assert.equal(status, "verified");
    assert.deepEqual(records.filter(x => x.type === "build-start").map(x => [x.phase, x.issue, x.run_id]), [["build", "OPS-1", run]]);
    assert.deepEqual(readFileSync(f.ledger), ledger);
    assert.deepEqual(sentryInflightMembers(records, JSON.parse(ledger)).map(x => x.issue), ["OPS-1"]);
    assert.deepEqual(sentryInflightMembers(records, { outcomes: { "OPS-1": "shipped" } }), []);
    refused(f, {}, /already started/);
    assert.equal(f.cli({ members: [{ issue: "OPS-2" }] }).code, 0);
    assert.equal(f.events().status, "verified");
  });
}

test("preview supports ordered groups while first dispatch cannot start a waiting sibling's clock", t => {
  const f = fixture(t);
  const group = { members: [{ issue: "OPS-1" }, { issue: "OPS-2" }] };
  assert.equal(f.cli(group, args).code, 0);
  refused(f, group, /one member/);
  refused(f, { members: [{ issue: "OPS-1" }, { issue: "OPS-1" }] }, /duplicate issue/);
  refused(f, { constraints: {} }, /attach constraints/);
  refused(f, { wave: 0 }, /wave/);
  refused(f, {}, /more than once/, [...record, "--record-start"]);
  writeFileSync(join(f.root, ".faffrc.yaml"), "dispatch:\n  build:\n    effort: invalid\n");
  refused(f, {}, /effort/);
});

test("a start requires the right open run and an admitted, unfinished issue", t => {
  const f = fixture(t);
  refused(f, { run_id: "wrong" }, /run directory/);
  refused(f, { run_id: "../other" }, /run directory/);
  refused(f, { run_dir: f.root }, /run directory/);
  refused(f, { members: [{ issue: "../other" }] }, /issue/);
  refused(f, { members: [{ issue: "OPS-3" }] }, /admitted/);
  for (const bad of [{ run_id: "wrong" }, { owner: { status: "done" } }, { owner: {} },
    { stop_reason: "aborted" }, { admitted: [] }, { outcomes: { "OPS-1": "shipped" } }, { outcomes: null }]) {
    f.write(bad);
    refused(f, {}, /run|outcome|admitted/);
  }
  f.write({ admitted: ["OPS-3"] });
  refused(f, { members: [{ issue: "OPS-3" }] }, /admission/);
  f.write();
  appendEventRecord(f.dir, run, { type: "run-end", phase: "run" });
  refused(f, {}, /open run/);
});

test("an untrusted input or broken timeline cannot yield a handoff", t => {
  const f = fixture(t);
  const before = readFileSync(f.log);
  for (const body of ["", "[]\n", "not-json\n", before + '{"partial":',
    before.toString().replace("OPS-1", "OPS-9")]) {
    writeFileSync(f.log, body);
    refused(f, {}, /open run|malformed|cannot|parse|invalid|event|JSON|sequence|tail/i);
  }
  writeFileSync(f.log, before);
  for (const p of [f.ledger, f.log]) {
    renameSync(p, p + "-leaf");
    symlinkSync(p + "-leaf", p);
    refused(f, {}, /ordinary|regular/);
    rmSync(p);
    renameSync(p + "-leaf", p);
  }
  const other = fixture(t);
  refused(f, { run_dir: other.dir }, /run directory/);
  renameSync(f.dir, f.dir + "-real");
  symlinkSync(f.dir + "-real", f.dir, "dir");
  refused(f, {}, /run directory/);
});

test("two simultaneous calls cannot both return a launch for the same first dispatch", async t => {
  const f = fixture(t);
  const fire = () => new Promise(resolve => {
    const p = execFile(process.execPath, [faffBin, ...record], { cwd: f.root },
      (err, stdout, stderr) => resolve({ code: err?.code ?? 0, stdout, stderr }));
    p.stdin.end(JSON.stringify(f.unit));
  });
  const out = (await Promise.all([fire(), fire()])).sort((a, b) => a.code - b.code);
  assert.deepEqual(out.map(x => x.code), [0, 2], JSON.stringify(out));
  assert.match(out[1].stderr, /already started/);
  assert.equal(out[1].stdout, "");
  assert.equal(f.events().status, "verified");
  assert.equal(f.events().records.filter(e => e.type === "build-start").length, 1);
});

test("a resolved run root, nested working directory and owner fallback work for the same issue", t => {
  const f = fixture(t);
  f.write({ owner: { status: "running", session_id: run } });
  const input = JSON.stringify({ ...f.unit, run_dir: join(".faff", "runs", run) });
  const result = runCli([...record, "--root", f.root], { cwd: f.root, input });
  assert.equal(result.code, 0, result.stderr);
  const again = runCli(record, { cwd: f.dir, input: JSON.stringify(f.unit) });
  assert.equal(again.code, 2);
  assert.match(again.stderr, /already started/);
});

test("the shared dispatch rule distinguishes the initial single issue from waiting members and redispatches", () => {
  const read = name => readFileSync(new URL("../plugin/skills/" + name, import.meta.url), "utf8");
  const section = read("faff/references/l4.md").split("### Build worker prompt")[1].split("### ")[0];
  assert.match(section, /First single-issue dispatch.*--record-start.*after all launch gates.*build-start.*Never append/);
  assert.match(section, /Omit the flag for previews.*collision chains and redispatches.*build-start/);
  for (const skill of ["faffter-noon-concurrency-sequential", "faffter-dark-concurrency-parallel"]) {
    assert.match(read(skill + "/SKILL.md"), /Build worker prompt.*dispatch prepare-build.*--record-start/);
  }
  assert.match(read("faff-beep-boop/SKILL.md"), /build-start.*--record-start.*chains and retries/);
});
