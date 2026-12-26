import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { spawn } from "node:child_process";
import { faffBin, runCli } from "./helpers/run-cli.mjs";

const require = createRequire(import.meta.url);
const { emitGenesisRunStart } = require("../plugin/skills/faff/bin/lib/events.js");
const { resolveFaffVersion } = require("../plugin/skills/faff/bin/lib/faff-version.js");
const issue = "ISSUE-1";
const pass = { signal: "pass", findings: [] };
const finding = { title: "Cleanup", location: "lib.js:3", location_present: true, action: "close file",
  action_present: true, source: "standard", severity: "major" };
const fail = { signal: "fail", findings: [finding] };
const human = { signal: "needs-human", findings: [finding] };

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "faff-graft-settle-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const run = join(root, ".faff", "runs", "run-20991231-000000-graft-ISSUE-1");
  mkdirSync(run, { recursive: true });
  emitGenesisRunStart(run);
  const dir = join(run, issue);
  const file = join(dir, "review-verdict.json");
  const rounds = join(dir, "review-rounds");
  const args = ["--run-dir", run, "--issue", issue];
  const call = (argv, input = "") => runCli(argv, { cwd: root, input: typeof input === "string" ? input : JSON.stringify(input) });
  const settle = (input, n = 1, ...more) => call(["graft", "settle-review", ...args, "--round", String(n), ...more], input);
  const round = (n) => readFileSync(join(rounds, `round-${n}.json`), "utf8");
  return { root, run, dir, file, args, call, rounds, round, settle };
}

function receipt(r, signal, recorded_round, terminal, counted = {}) {
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { signal, recorded_round, terminal, ...counted });
}

const counts = (rounds_total, findings_count, resolved_count) => ({ rounds_total, findings_count, resolved_count });

test("a failed verdict contract cannot be recorded even when the signal says pass", (t) => {
  const f = fixture(t);
  const misleading = { signal: "pass", findings: [{ title: "Missing evidence", location: "lib.js:3" }] };
  assert.equal(f.call(["contract", "review-verdict"], misleading).code, 1);
  for (const invalid of [misleading, { signal: "fail", findings: [] }, { signal: "unknown" },
    { signal: "pass", findings: [{ ...finding, severity: "TOP_SECRET" }] }, { signal: "pass" },
    { signal: "pass", findings: "bad" }, { ...pass, admitted_by: "build-judge" },
    { ...human, escalated_criticals: [finding] }, { ...pass, receipt: {} },
    { ...pass, author_replies: [] }, null, [], "{broken", 'prefix {"signal":"pass"}']) {
    const r = f.settle(invalid);
    assert.equal(r.code, 1, r.stderr);
    assert.doesNotMatch(r.stderr + r.stdout, /TOP_SECRET/);
    assert.equal(existsSync(f.rounds), false);
    assert.equal(existsSync(f.file), false);
  }
});

test("unavailable is an outage and cannot create a review round or verdict", (t) => {
  const f = fixture(t);
  receipt(f.settle({ signal: "unavailable" }), "unavailable", null, false);
  assert.equal(existsSync(f.rounds), false);
  assert.equal(existsSync(f.file), false);
  receipt(f.settle(pass), "pass", 1, true, counts(1, 0, 0));
});

test("a fix and the CRLF-fenced final pass match the three original commands byte for byte", (t) => {
  const a = fixture(t), b = fixture(t);
  const fence = "```faff-contract:review-verdict\r\n" + JSON.stringify(pass) + "\r\n```";
  for (const v of [fail, fence]) {
    assert.equal(a.call(["contract", "review-verdict"], v).code, 0);
    assert.equal(a.call(["evidence", "record-review-round", ...a.args], v).code, 0);
  }
  assert.equal(a.call(["evidence", "write", "review-verdict", ...a.args]).code, 0);
  receipt(b.settle(fail), "fail", 1, false);
  assert.equal(existsSync(b.file), false);
  receipt(b.settle(fence, 2), "pass", 2, true, counts(2, 1, 1));
  for (const n of [1, 2]) assert.equal(b.round(n), a.round(n));
  assert.equal(readFileSync(b.file, "utf8"), readFileSync(a.file, "utf8"));
  const doc = JSON.parse(readFileSync(b.file, "utf8"));
  assert.equal(doc.rounds_total, 2);
  assert.equal(doc.findings[0].disposition, "fixed");
});

test("needs-human keeps an open finding and a skipped review keeps its original outcome", (t) => {
  const a = fixture(t), b = fixture(t);
  receipt(a.settle(human), "needs-human", 1, true, counts(1, 1, 0));
  const doc = JSON.parse(readFileSync(a.file, "utf8"));
  assert.equal(doc.signal, "needs-human");
  assert.notEqual(doc.findings[0].disposition, "fixed");
  receipt(b.settle({ ...pass, adversarial_outcome: "chain-outage-skipped" }), "pass", 1, true, counts(1, 0, 0));
  assert.equal(JSON.parse(readFileSync(b.file, "utf8")).adversarial_outcome, "chain-outage-skipped");
});

test("replaying an explicit round is safe and a conflicting, stale or non-contiguous round refuses", (t) => {
  const f = fixture(t);
  receipt(f.settle(fail), "fail", 1, false);
  receipt(f.settle(fail), "fail", 1, false);
  assert.equal(f.settle(pass).code, 2);
  assert.equal(f.settle(pass, 3).code, 2);
  assert.equal(existsSync(f.file), false);
  receipt(f.settle(pass, 2), "pass", 2, true, counts(2, 1, 1));
  const saved = readFileSync(f.file, "utf8");
  receipt(f.settle(pass, 2), "pass", 2, true, counts(2, 1, 1));
  assert.equal(f.settle(fail).code, 2);
  assert.equal(readFileSync(f.file, "utf8"), saved);
  assert.deepEqual(readdirSync(f.rounds).sort(), ["round-1.json", "round-2.json"]);
});

test("failure after recording is distinct and can retry without double-counting", (t) => {
  const f = fixture(t);
  mkdirSync(f.file, { recursive: true });
  const r = f.settle(pass);
  assert.equal(r.code, 3, r.stderr);
  assert.match(r.stderr, /round 1 recorded/);
  assert.deepEqual(readdirSync(f.rounds), ["round-1.json"]);
  rmSync(f.file, { recursive: true });
  receipt(f.settle(pass), "pass", 1, true, counts(1, 0, 0));
  assert.equal(JSON.parse(readFileSync(f.file, "utf8")).rounds_total, 1);
});

test("invalid arguments and a foreign directory cannot create evidence", (t) => {
  const f = fixture(t);
  for (const n of [0, -1, "1e2", "1.5", "9007199254740992"]) assert.equal(f.settle(pass, n).code, 2);
  assert.equal(f.call(["graft", "settle-review", ...f.args], pass).code, 2);
  assert.equal(f.settle(pass, 1, "--judge-admitted").code, 2);
  assert.equal(f.settle(pass, 1, "--terminal-only").code, 2);
  assert.equal(existsSync(f.dir), false);
  symlinkSync(f.root, f.dir, "dir");
  assert.equal(f.settle(pass).code, 2);
  assert.equal(existsSync(join(f.root, "review-rounds")), false);
});

test("malformed stored evidence fails closed without leaking it", (t) => {
  const f = fixture(t);
  mkdirSync(f.rounds, { recursive: true });
  writeFileSync(join(f.rounds, "round-1.json"), '{"malformed":"TOP_SECRET"');
  const r = f.settle(pass, 2);
  assert.equal(r.code, 2);
  assert.doesNotMatch(r.stdout + r.stderr, /TOP_SECRET/);
  assert.equal(existsSync(f.file), false);
  assert.equal(existsSync(join(f.rounds, "round-2.json")), false);
});


test("a retry cannot replace a later park with an earlier ordinary pass", (t) => {
  const f = fixture(t);
  receipt(f.settle(pass), "pass", 1, true, counts(1, 0, 0));
  const held = f.call(["evidence", "write", "review-verdict", ...f.args, "--park", "needs-human"]);
  assert.equal(held.code, 0, held.stderr);
  const parked = readFileSync(f.file, "utf8");
  assert.equal(JSON.parse(parked).signal, "needs-human");
  assert.notEqual(f.settle(pass).code, 0);
  assert.equal(readFileSync(f.file, "utf8"), parked);
  assert.equal(f.settle(fail, 2).code, 2);
  assert.equal(existsSync(join(f.rounds, "round-2.json")), false);
});

test("a redirected round directory is not a local history", t => {
  const f = fixture(t);
  const other = join(f.root, "elsewhere");
  mkdirSync(other);
  mkdirSync(f.dir);
  symlinkSync(other, f.rounds, "dir");
  assert.equal(f.settle(pass).code, 2);
  assert.deepEqual(readdirSync(other), []);
  assert.equal(existsSync(f.file), false);
});

test("the single operation uses the writer's redaction policy and refuses an unreadable configuration", t => {
  const f = fixture(t);
  const token = "test-value-0123456789";
  writeFileSync(join(f.root, ".faffrc.yaml"), "andon:\n  token: " + token + "\n");
  const data = { signal: "needs-human", findings: [{ ...finding, title: token, action: token }] };
  const result = f.settle(data);
  receipt(result, "needs-human", 1, true, counts(1, 1, 0));
  assert.equal((result.stderr + result.stdout + f.round(1) + readFileSync(f.file, "utf8")).includes(token), false);
  const broken = fixture(t);
  writeFileSync(join(broken.root, ".faffrc.yaml"), "- invalid\n- structure\n");
  const r = broken.settle(pass);
  assert.equal(r.code, 2);
  assert.equal(existsSync(broken.rounds), false);
  assert.equal(existsSync(broken.file), false);
});

test("the CLI only accepts one complete verdict and publishes no authority fields from the reviewer", (t) => {
  const f = fixture(t);
  const fence = "```faff-contract:review-verdict\n" + JSON.stringify(pass) + "\n```";
  assert.equal(f.settle(fence + "\n" + fence).code, 1);
  assert.equal(f.settle("Other text\n" + fence).code, 1);
  assert.equal(existsSync(f.rounds), false);
  receipt(f.settle({ ...pass, rounds_total: 8, round_history: "terminal-only", schema_version: 400 }), "pass", 1, true, counts(1, 0, 0));
  const doc = JSON.parse(readFileSync(f.file, "utf8"));
  assert.equal(doc.round_history, "recorded");
  assert.equal(doc.rounds_total, 1);
  assert.equal(doc.schema_version, 1);
});


test("simultaneous deliveries of the same verdict publish one numbered round and one verdict", async t => {
  const f = fixture(t);
  const attempt = () => new Promise((resolve, reject) => {
    const child = spawn(process.execPath,
      [faffBin, "graft", "settle-review", ...f.args, "--round", "1"], { cwd: f.root });
    let stdout = "", stderr = "";
    child.stdout.on("data", data => { stdout += data; });
    child.stderr.on("data", data => { stderr += data; });
    child.on("error", reject);
    child.on("close", code => resolve({ code, stdout, stderr }));
    child.stdin.end(JSON.stringify(pass));
  });
  for (const result of await Promise.all([attempt(), attempt()])) receipt(result, "pass", 1, true, counts(1, 0, 0));
  assert.deepEqual(readdirSync(f.rounds), ["round-1.json"]);
  assert.equal(JSON.parse(readFileSync(f.file)).rounds_total, 1);
  assert.equal(existsSync(join(f.run, "settle-review-ISSUE-1.lock")), false);
});

test("a busy settlement cannot fall back to an unlocked write", t => {
  const f = fixture(t);
  const lock = join(f.run, "settle-review-ISSUE-1.lock");
  writeFileSync(lock, "busy");
  const result = f.settle(pass);
  assert.equal(result.code, 2);
  assert.equal(readFileSync(lock, "utf8"), "busy");
  assert.equal(existsSync(f.rounds), false);
  assert.equal(existsSync(f.file), false);
});

test("only an explicitly disabled judge lets a matching Phase 2 critical settle directly as needs-human", (t) => {
  const critical = { title: finding.title, location: finding.location, severity: "critical" };
  const verdict = { signal: "needs-human", findings: [{ ...finding, ...critical }], escalated_criticals: [critical] };
  const f = fixture(t);
  const config = join(f.root, ".faff", "config.yaml");
  for (const enabled of [undefined, true]) {
    if (enabled) writeFileSync(config, "graft:\n  build_review_judge: true\n");
    assert.equal(f.settle(verdict).code, 1);
    assert.equal(existsSync(f.rounds), false);
  }
  writeFileSync(config, "graft:\n  build_review_judge: false\n");
  for (const bad of [{ ...verdict, signal: "pass" }, { ...verdict, signal: "unavailable" },
    { ...verdict, adversarial_outcome: "chain-outage-skipped" },
    { ...verdict, escalated_criticals: [{ ...critical, title: "unmatched" }] }]) {
    assert.equal(f.settle(bad).code, 1);
    assert.equal(existsSync(f.rounds), false);
  }
  receipt(f.settle(verdict), "needs-human", 1, true, counts(1, 1, 0));
  const doc = JSON.parse(readFileSync(f.file, "utf8"));
  assert.equal(doc.signal, "needs-human");
  assert.equal(doc.findings[0].severity, "critical");
  assert.equal(doc.findings[0].title, critical.title);
  assert.notEqual(doc.findings[0].disposition, "fixed");
});

test("a final pass counts fixed, refuted and accepted-risk findings as resolved", (t) => {
  const f = fixture(t);
  const size = { ...finding, title: "Unchecked size", location: "lib.js:9" };
  const cache = { ...finding, title: "Stale cache", location: "cache.js:2" };
  receipt(f.settle({ signal: "fail", findings: [finding, size, cache] }), "fail", 1, false);
  receipt(f.settle({ signal: "pass", findings: [
    { ...size, carried_id: "P2", disposition: "refuted", refutation: "the caller bounds it" },
    { ...cache, carried_id: "P3", disposition: "accepted-risk", disposition_rationale: "owner agreed" },
  ] }, 2), "pass", 2, true, counts(2, 3, 3));
  const doc = JSON.parse(readFileSync(f.file, "utf8"));
  assert.deepEqual(doc.findings.map((x) => x.disposition), ["fixed", "refuted", "accepted-risk"]);
});

test("an open observation on a final pass is counted but not resolved", (t) => {
  const f = fixture(t);
  receipt(f.settle(fail), "fail", 1, false);
  const observation = { ...finding, title: "Naming", location: "lib.js:12", source: "adversarial", severity: "observation", disposition: "open" };
  receipt(f.settle({ signal: "pass", findings: [observation] }, 2), "pass", 2, true, counts(2, 2, 1));
  const doc = JSON.parse(readFileSync(f.file, "utf8"));
  assert.deepEqual(doc.findings.map((x) => x.disposition), ["fixed", "open"]);
});

test("a final needs-human resolves only the findings it settles", (t) => {
  const f = fixture(t);
  const size = { ...finding, title: "Unchecked size", location: "lib.js:9" };
  const verdict = { signal: "needs-human", findings: [{ ...finding, disposition: "accepted-risk", disposition_rationale: "owner call" }, size] };
  receipt(f.settle(verdict), "needs-human", 1, true, counts(1, 2, 1));
  const doc = JSON.parse(readFileSync(f.file, "utf8"));
  assert.deepEqual(doc.findings.map((x) => x.disposition), ["accepted-risk", null]);
});

test("the final rounds_total is the number of recorded rounds, not the round number", (t) => {
  const f = fixture(t);
  receipt(f.settle(fail), "fail", 1, false);
  receipt(f.settle(fail, 2), "fail", 2, false);
  rmSync(join(f.rounds, "round-1.json"));
  receipt(f.settle(pass, 3), "pass", 3, true, counts(2, 1, 1));
  assert.equal(JSON.parse(readFileSync(f.file, "utf8")).rounds_total, 2);
});

test("a fail round prints no counts", (t) => {
  const r = fixture(t).settle(fail);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout, '{"signal":"fail","recorded_round":1,"terminal":false}\n');
});

test("an unavailable verdict prints no counts", (t) => {
  const r = fixture(t).settle({ signal: "unavailable" });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout, '{"signal":"unavailable","recorded_round":null,"terminal":false}\n');
});

test("a recorder warning still reaches stderr on a fail round and on a final round", (t) => {
  const f = fixture(t);
  const first = f.settle({ signal: "fail", findings: [{ ...finding, carried_id: 7 }] });
  assert.equal(first.code, 0, first.stderr);
  assert.match(first.stderr, /warning: findings\[0\]\.carried_id/);
  const last = f.settle({ ...pass, adversarial_outcome: "other" }, 2);
  assert.equal(last.code, 0, last.stderr);
  assert.match(last.stderr, /warning: adversarial_outcome/);
});

test("a retry of the final round prints the same counts and leaves the verdict bytes unchanged", (t) => {
  const f = fixture(t);
  receipt(f.settle(fail), "fail", 1, false);
  const first = f.settle(pass, 2);
  assert.equal(first.code, 0, first.stderr);
  assert.equal(first.stdout, '{"signal":"pass","recorded_round":2,"terminal":true,"rounds_total":2,"findings_count":1,"resolved_count":1}\n');
  const saved = readFileSync(f.file, "utf8");
  const retry = f.settle(pass, 2);
  assert.equal(retry.code, 0, retry.stderr);
  assert.equal(retry.stdout, first.stdout);
  assert.equal(readFileSync(f.file, "utf8"), saved);
});

test("the counts leave the stored verdict bytes as they were", (t) => {
  const f = fixture(t);
  for (const [verdict, n] of [[fail, 1], [pass, 2]]) {
    const r = f.settle(verdict, n);
    assert.equal(r.code, 0, r.stderr);
  }
  const stored = {
    schema_version: 1, faff_version: resolveFaffVersion().version, signal: "pass", rounds_total: 2, round_history: "recorded",
    findings: [{
      finding_id: "lib.js::cleanup", title: "Cleanup", location: "lib.js:3", action: "close file",
      location_present: true, action_present: true, severity: "major", source: "standard", model: null,
      disposition: "fixed", refutation: null, disposition_rationale: null, first_round: 1, last_round: 1,
      occurrences: [{ round: 1, title: "Cleanup", location: "lib.js:3", severity: "major", disposition: null }],
    }],
  };
  assert.equal(readFileSync(f.file, "utf8"), JSON.stringify(stored, null, 2) + "\n");
});
