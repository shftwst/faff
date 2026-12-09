import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {execFileSync, spawnSync} from "node:child_process";

const skills = new URL("../plugin/skills/", import.meta.url);
const graft = readFileSync(new URL("faff-graft/SKILL.md", skills), "utf8");
const policy = graft.slice(graft.indexOf("\n**Post-merge verification**"));
const dispatcher = readFileSync(new URL("faff/references/l4.md", skills), "utf8");
const cli = fileURLToPath(new URL("faff/bin/faff", skills));

function fixture(t, status = 0, owner = "running", brokenTick = false) {
  const root = mkdtempSync(join(tmpdir(), "faff-postmerge-budget-"));
  t.after(() => rmSync(root, {recursive: true, force: true}));
  const run = join(root, "run"), unit = join(run, "KIT-1"), heartbeat = join(run, "heartbeat"), member = join(run, "heartbeat.KIT-1"), probe = join(root, "probe.json");
  mkdirSync(unit, {recursive: true});
  const git = (...args) => execFileSync("git", args, {cwd: root, encoding: "utf8"}).trim();
  git("init", "-q");
  git("config", "user.name", "Fixture");
  git("config", "user.email", "test@example.invalid");
  git("config", "commit.gpgsign", "false");
  writeFileSync(join(root, "package.json"), JSON.stringify({scripts: {test: "node check.cjs"}}));
  writeFileSync(join(root, "check.cjs"), `const fs=require('node:fs'); const read=p=>{try{return fs.readFileSync(p,'utf8').trim()}catch{return null}}; fs.writeFileSync(${JSON.stringify(probe)},JSON.stringify({heartbeat:read(${JSON.stringify(heartbeat)}),member:read(${JSON.stringify(member)})})); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,30); process.exit(${status});`);
  git("add", "package.json", "check.cjs");
  git("commit", "-qm", "fixture");
  const sha = git("rev-parse", "HEAD");
  writeFileSync(join(unit, "merge-record.json"), JSON.stringify({merged: true, pr: 1, head_sha: sha}));
  const ledger = owner === null ? null : JSON.stringify({owner: {status: owner, epoch: 1, session_id: "owner", pid: 1, last_heartbeat: "2000-01-01T00:00:00Z"}});
  if (ledger !== null) writeFileSync(join(run, "run-ledger.json"), ledger);
  if (brokenTick) mkdirSync(heartbeat);
  const call = command => spawnSync(process.execPath, [cli, command, "--issue", "KIT-1", "--pr", "1", "--run-dir", run, ...(command === "post-merge-check" ? ["--json"] : [])], {cwd: root, encoding: "utf8", env: {...process.env, FAFF_RUN_HEARTBEAT_STALE_SECS: "60"}});
  return {root, run, unit, heartbeat, member, probe, ledger, call};
}

test("both merge owners use the same foreground budget and effective liveness window", () => {
  assert.ok(dispatcher.includes("faff shipped-closeout"));
  assert.ok(dispatcher.includes("Apply graft’s post-merge execution and verdict routes"));
  for (const text of ["foreground", "timeout: 600000", "where supported", "Preserve in-call renewal", "effective heartbeat stale window", "Timeout supplies no verdict"]) assert.ok(policy.includes(text), text);
});

for (const command of ["post-merge-check", "shipped-closeout"]) {
  for (const status of [0, 1]) test(`${command} brackets actual UNIT work without changing pass/fail or the owner`, t => {
    const fx = fixture(t, status);
    const result = fx.call(command);
    assert.equal(result.status, command === "post-merge-check" ? status : 0, result.stderr);
    const record = JSON.parse(readFileSync(join(fx.unit, "post-merge-verification.json"), "utf8"));
    assert.equal(record.verdict, status === 0 ? "verified-ok" : "verified-fail");
    const during = JSON.parse(readFileSync(fx.probe, "utf8"));
    assert.ok(Date.parse(during.heartbeat) > Date.parse("2000-01-01"));
    assert.equal(during.member, during.heartbeat, "owning member was ticked before UNIT");
    const after = readFileSync(fx.heartbeat, "utf8").trim();
    assert.ok(Date.parse(after) > Date.parse(during.heartbeat), "the final tick follows UNIT");
    assert.equal(readFileSync(fx.member, "utf8").trim(), after);
    assert.equal(readFileSync(join(fx.run, "run-ledger.json"), "utf8"), fx.ledger);
  });

  test(`${command} keeps a failing result when heartbeat writes fail`, t => {
    const fx = fixture(t, 1, "running", true);
    const result = fx.call(command);
    assert.equal(result.status, command === "post-merge-check" ? 1 : 0, result.stderr);
    assert.equal(JSON.parse(readFileSync(join(fx.unit, "post-merge-verification.json"), "utf8")).verdict, "verified-fail");
    assert.equal(readFileSync(join(fx.run, "run-ledger.json"), "utf8"), fx.ledger);
  });

  test(`${command} keeps an unresolvable committed revision unverified`, t => {
    const fx = fixture(t);
    writeFileSync(join(fx.unit, "merge-record.json"), JSON.stringify({merged: true, pr: 1, head_sha: "f".repeat(40)}));
    const result = fx.call(command);
    assert.equal(result.status, command === "post-merge-check" ? 3 : 0, result.stderr);
    assert.equal(JSON.parse(readFileSync(join(fx.unit, "post-merge-verification.json"), "utf8")).verdict, "unverified");
    assert.equal(existsSync(fx.probe), false, "UNIT never ran on an unavailable revision");
    assert.equal(readFileSync(join(fx.run, "run-ledger.json"), "utf8"), fx.ledger);
  });

  for (const owner of [null, "done"]) test(`${command} creates no owner or heartbeat outside a running run (${owner})`, t => {
    const fx = fixture(t, 0, owner);
    const result = fx.call(command);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(existsSync(fx.heartbeat), false);
    assert.equal(existsSync(fx.member), false);
    if (owner === null) assert.equal(existsSync(join(fx.run, "run-ledger.json")), false);
    else assert.equal(readFileSync(join(fx.run, "run-ledger.json"), "utf8"), fx.ledger);
  });
}
