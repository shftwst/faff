// FAFF-1556; Sentry ages one member per worker. `sentryMemberStates` sorts each in-flight member
// into running, waiting, finished or returned; `faff sentry check` ages only the running ones.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { sentryInflightMembers, sentryMemberStates, normalizeSentrySignals } from "../plugin/skills/faff/bin/lib/sentry.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, "..", "plugin", "skills", "faff", "bin", "faff");
const NOW = Date.parse("2027-01-01T12:00:00Z");
const iso = (agoSecs) => new Date(NOW - agoSecs * 1000).toISOString();
const CHAIN = ["FAFF-A", "FAFF-B", "FAFF-C"];

function row(issue, agoSecs, data) {
  return { schema: 1, run_id: "r", seq: 0, ts: iso(agoSecs), phase: "build", type: "build-start", issue, ...(data ? { data } : {}) };
}
function member(issue, agoSecs, chain = null) {
  return { issue, last_build_start_ts: iso(agoSecs), chain };
}
function states(inflight, { ledger = {}, beats = {}, returns = {} } = {}) {
  const out = sentryMemberStates(inflight, ledger, beats, returns, NOW);
  return Object.fromEntries(out.map((m) => [m.issue, m.state]));
}
const entry = (issue) => ({ issue, ac_checklist_sha256: "a" });

// ---- sentryInflightMembers ----

test("in-flight members keep their issues and timestamps and gain a chain, null unless usable", () => {
  const events = [
    row("FAFF-A", 100, { chain: CHAIN }),
    row("FAFF-B", 100, { chain: ["FAFF-B"] }),
    row("FAFF-C", 100, { chain: ["FAFF-C", "FAFF-C"] }),
    row("FAFF-D", 100, { chain: ["FAFF-X", "FAFF-Y"] }),
    row("FAFF-E", 100, { chain: ["FAFF-E", ""] }),
    row("FAFF-F", 100, { chain: "FAFF-F,FAFF-G" }),
    row("FAFF-G", 100),
  ];
  const got = sentryInflightMembers(events, { outcomes: {} });
  assert.deepEqual(got.map((m) => m.issue), ["FAFF-A", "FAFF-B", "FAFF-C", "FAFF-D", "FAFF-E", "FAFF-F", "FAFF-G"]);
  assert.deepEqual(got[0].chain, CHAIN);
  for (const m of got.slice(1)) assert.equal(m.chain, null, m.issue);
  assert.equal(got[0].last_build_start_ts, iso(100));
});

test("the chain comes from the row that supplies the latest timestamp; on a tie the later row wins", () => {
  const events = [row("FAFF-A", 500, { chain: CHAIN }), row("FAFF-A", 100)];
  assert.equal(sentryInflightMembers(events, {})[0].chain, null);
  const tie = [row("FAFF-A", 100), row("FAFF-A", 100, { chain: CHAIN })];
  assert.deepEqual(sentryInflightMembers(tie, {})[0].chain, CHAIN);
});

// ---- sentryMemberStates ----

test("a chain with no tick runs its first member and holds the rest as waiting", () => {
  const inflight = CHAIN.map((i) => member(i, 1000, CHAIN));
  assert.deepEqual(states(inflight), { "FAFF-A": "running", "FAFF-B": "waiting", "FAFF-C": "waiting" });
});

test("the member with the newest tick leads; earlier members are finished, later ones waiting", () => {
  const inflight = CHAIN.map((i) => member(i, 7200, CHAIN));
  const beats = { "FAFF-A": iso(3600), "FAFF-B": iso(60) };
  assert.deepEqual(states(inflight, { beats }), { "FAFF-A": "finished", "FAFF-B": "running", "FAFF-C": "waiting" });
});

test("equal heartbeats: the member earlier in the chain leads", () => {
  const inflight = CHAIN.map((i) => member(i, 7200, CHAIN));
  const beats = { "FAFF-B": iso(60), "FAFF-C": iso(60) };
  assert.equal(states(inflight, { beats })["FAFF-B"], "running");
});

test("a heartbeat older than the member's row is not a tick", () => {
  const inflight = CHAIN.map((i) => member(i, 100, CHAIN));
  const beats = { "FAFF-B": iso(5000) };
  assert.deepEqual(states(inflight, { beats }), { "FAFF-A": "running", "FAFF-B": "waiting", "FAFF-C": "waiting" });
});

test("members with no usable chain are each running", () => {
  const inflight = [member("FAFF-P", 1000), member("FAFF-Q", 1000)];
  assert.deepEqual(states(inflight, { beats: { "FAFF-P": iso(60) } }), { "FAFF-P": "running", "FAFF-Q": "running" });
});

test("rows group only when their chain lists are equal", () => {
  const inflight = [member("FAFF-P", 1000, ["FAFF-P", "FAFF-Q"]), member("FAFF-Q", 1000)];
  assert.deepEqual(states(inflight, { beats: { "FAFF-Q": iso(60) } }), { "FAFF-P": "running", "FAFF-Q": "running" });
  const other = [member("FAFF-P", 1000, ["FAFF-P", "FAFF-Q"]), member("FAFF-Q", 1000, ["FAFF-Q", "FAFF-P"])];
  assert.deepEqual(states(other), { "FAFF-P": "running", "FAFF-Q": "running" });
});

test("a returned member needs the ledger entry and a return file strictly after its row and not after now", () => {
  const m = [member("FAFF-X", 1000)];
  const ledger = { evidence_persisted: [entry("FAFF-X")] };
  assert.equal(states(m, { ledger, returns: { "FAFF-X": iso(500) } })["FAFF-X"], "returned");
  assert.equal(states(m, { returns: { "FAFF-X": iso(500) } })["FAFF-X"], "running", "no ledger entry");
  assert.equal(states(m, { ledger })["FAFF-X"], "running", "no return file");
  assert.equal(states(m, { ledger, returns: { "FAFF-X": iso(1000) } })["FAFF-X"], "running", "same second as the row");
  assert.equal(states(m, { ledger, returns: { "FAFF-X": iso(2000) } })["FAFF-X"], "running", "earlier than the row");
  assert.equal(states(m, { ledger, returns: { "FAFF-X": new Date(NOW + 5000).toISOString() } })["FAFF-X"], "running", "later than now");
  assert.equal(states(m, { ledger, returns: { "FAFF-X": "not a time" } })["FAFF-X"], "running");
  assert.equal(states(m, { ledger: { evidence_persisted: "x" }, returns: { "FAFF-X": iso(500) } })["FAFF-X"], "running");
});

test("returned chain members leave the group: an unreturned member with no evidence becomes the lead", () => {
  const inflight = CHAIN.map((i) => member(i, 7200, CHAIN));
  const ledger = { evidence_persisted: [entry("FAFF-B"), entry("FAFF-C")] };
  const returns = { "FAFF-B": iso(100), "FAFF-C": iso(90) };
  const beats = { "FAFF-A": iso(3600) };
  assert.deepEqual(states(inflight, { ledger, beats, returns }), { "FAFF-A": "running", "FAFF-B": "returned", "FAFF-C": "returned" });
});

test("output keeps input order and copies the chain", () => {
  const inflight = [member("FAFF-Z", 10), member("FAFF-A", 10, CHAIN)];
  const out = sentryMemberStates(inflight, {}, {}, {}, NOW);
  assert.deepEqual(out.map((m) => m.issue), ["FAFF-Z", "FAFF-A"]);
  assert.deepEqual(out[1].chain, CHAIN);
  assert.equal(out[0].last_build_start_ts, iso(10));
});

test("AC5 normalizer keeps only the surface allowlist (moved from the sentry selftest)", () => {
  const hostile = { budget: { breached: [], outcome: "none" }, events: [], ledger: {}, intervention: "continue", override: "continue", suppress: true, tripped: false, verdicts: [], owner: { status: "done" } };
  assert.equal(Object.keys(normalizeSentrySignals(hostile)).sort().join(","), "budget,events,forbidden_side_effect,heartbeat_source,ledger,member_beats,member_returns,now_ms");
});

test("normalizeSentrySignals keeps only string or null return values under string keys", () => {
  const s = normalizeSentrySignals({ member_returns: { a: "x", b: null, c: 3, d: {} } });
  assert.deepEqual(s.member_returns, { a: "x", b: null });
  assert.deepEqual(normalizeSentrySignals({ member_returns: [1] }).member_returns, {});
});

// ---- faff sentry check, end to end ----

function setup({ rows, admitted, beats = {}, returns = {}, ledgerExtra = {}, runAgo = 5 }) {
  const dir = mkdtempSync(join(tmpdir(), "faff-member-states-"));
  const rd = join(dir, ".faff", "runs", "r");
  mkdirSync(rd, { recursive: true });
  const ledger = { run_id: "r", admitted, outcomes: {}, owner: { status: "running", started_at: iso(100), last_heartbeat: iso(runAgo) }, ...ledgerExtra };
  writeFileSync(join(rd, "run-ledger.json"), JSON.stringify(ledger, null, 2) + "\n");
  writeFileSync(join(rd, "events.jsonl"), rows.map((e) => JSON.stringify(e)).join("\n") + "\n");
  for (const [k, ago] of Object.entries(beats)) writeFileSync(join(rd, `heartbeat.${k}`), iso(ago) + "\n");
  for (const [k, ago] of Object.entries(returns)) writeFileSync(join(rd, `returned.${k}`), iso(ago) + "\n");
  return { dir, rd };
}
function check(rd, cwd, extra = []) {
  const out = execFileSync("node", [CLI, "sentry", "check", "--run-dir", rd, "--json", "--now-ms", String(NOW), ...extra], { cwd, encoding: "utf8" });
  return JSON.parse(out);
}
const memberVerdicts = (out) => out.verdicts.filter((v) => v.scope === "member");
const chainRows = (ago) => CHAIN.map((i) => row(i, ago, { chain: CHAIN }));

test("a healthy chain gets no member verdict and the intervention is continue", () => {
  const f = setup({ rows: chainRows(7200), admitted: CHAIN, beats: { "FAFF-A": 60 } });
  try {
    const out = check(f.rd, f.dir);
    assert.deepEqual(memberVerdicts(out), []);
    assert.equal(out.intervention, "continue");
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});

test("a finished and a waiting member are not named while the middle member ticks", () => {
  const f = setup({ rows: chainRows(7200), admitted: CHAIN, beats: { "FAFF-A": 3600, "FAFF-B": 60 } });
  try {
    const out = check(f.rd, f.dir);
    assert.ok(!out.verdicts.some((v) => v.member === "FAFF-A" || v.member === "FAFF-C"));
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});

test("a stale chain yields one verdict, for its lead, with the lead's heartbeat as source", () => {
  const f = setup({ rows: chainRows(7200), admitted: CHAIN, beats: { "FAFF-A": 7200, "FAFF-B": 1000 } });
  try {
    const vs = memberVerdicts(check(f.rd, f.dir));
    assert.equal(vs.length, 1);
    assert.equal(vs[0].member, "FAFF-B");
    assert.equal(vs[0].evidence.source, "heartbeat.FAFF-B");
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});

test("a chain that never ticked trips its first member from its row", () => {
  const rows = ["FAFF-A", "FAFF-B"].map((i) => row(i, 1000, { chain: ["FAFF-A", "FAFF-B"] }));
  const f = setup({ rows, admitted: ["FAFF-A", "FAFF-B"] });
  try {
    const vs = memberVerdicts(check(f.rd, f.dir));
    assert.deepEqual(vs.map((v) => [v.member, v.evidence.source]), [["FAFF-A", "build-start"]]);
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});

test("an independent issue that never ticked trips from its row", () => {
  const f = setup({ rows: [row("FAFF-Y", 1000)], admitted: ["FAFF-Y"] });
  try {
    const vs = memberVerdicts(check(f.rd, f.dir));
    assert.deepEqual(vs.map((v) => [v.member, v.evidence.source]), [["FAFF-Y", "build-start"]]);
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});

test("two unchained issues: the one that never ticked is named", () => {
  const f = setup({ rows: [row("FAFF-P", 1000), row("FAFF-Q", 1000)], admitted: ["FAFF-P", "FAFF-Q"], beats: { "FAFF-P": 60 } });
  try {
    assert.deepEqual(memberVerdicts(check(f.rd, f.dir)).map((v) => v.member), ["FAFF-Q"]);
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});

test("a chained row with an unchained row for its chain-mate does not group them", () => {
  const rows = [row("FAFF-P", 1000, { chain: ["FAFF-P", "FAFF-Q"] }), row("FAFF-Q", 1000)];
  const f = setup({ rows, admitted: ["FAFF-P", "FAFF-Q"], beats: { "FAFF-Q": 60 } });
  try {
    assert.deepEqual(memberVerdicts(check(f.rd, f.dir)).map((v) => v.member), ["FAFF-P"]);
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});

test("a verified independent issue gets no verdict; a second row after the verification ages it again", () => {
  const ledgerExtra = { evidence_persisted: [entry("FAFF-X")] };
  const f = setup({ rows: [row("FAFF-X", 7200)], admitted: ["FAFF-X"], beats: { "FAFF-X": 3600 }, returns: { "FAFF-X": 1800 }, ledgerExtra });
  try {
    assert.deepEqual(memberVerdicts(check(f.rd, f.dir)), []);
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
  const g = setup({ rows: [row("FAFF-X", 7200), row("FAFF-X", 1000)], admitted: ["FAFF-X"], returns: { "FAFF-X": 1800 }, ledgerExtra });
  try {
    const vs = memberVerdicts(check(g.rd, g.dir));
    assert.deepEqual(vs.map((v) => [v.member, v.evidence.source]), [["FAFF-X", "build-start"]]);
  } finally { rmSync(g.dir, { recursive: true, force: true }); }
});

test("the member verdict and the graced run verdict carry the fields they carried before", () => {
  const f = setup({ rows: chainRows(7200), admitted: CHAIN, beats: { "FAFF-A": 7200, "FAFF-B": 1000 }, runAgo: 1000 });
  try {
    const out = check(f.rd, f.dir);
    const [mv] = memberVerdicts(out);
    assert.deepEqual(Object.keys(mv).sort(), ["evidence", "member", "scope", "severity", "signal"]);
    assert.deepEqual(Object.keys(mv.evidence).sort(), ["heartbeat_age_secs", "source"]);
    const rs = out.verdicts.find((v) => v.signal === "wall-clock-runaway" && v.scope === undefined);
    assert.deepEqual(Object.keys(rs).sort(), ["evidence", "severity", "signal"]);
    assert.ok(Array.isArray(rs.evidence.in_flight) && rs.evidence.in_flight.every((i) => typeof i === "string"));
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});

test("a chain lead dispatched again after a verified return is aged from its new row", () => {
  const ledgerExtra = { evidence_persisted: [entry("FAFF-A")] };
  const rows = [...chainRows(7200), row("FAFF-A", 1000, { chain: CHAIN })];
  const f = setup({ rows, admitted: CHAIN, returns: { "FAFF-A": 1800 }, ledgerExtra });
  try {
    const vs = memberVerdicts(check(f.rd, f.dir));
    assert.deepEqual(vs.map((v) => [v.member, v.evidence.source]), [["FAFF-A", "build-start"]]);
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});

test("the run-scoped grace names running members only", () => {
  const ledgerExtra = { evidence_persisted: [entry("FAFF-X")] };
  const rows = [...chainRows(7200), row("FAFF-X", 7200)];
  const f = setup({ rows, admitted: [...CHAIN, "FAFF-X"], beats: { "FAFF-B": 1000, "FAFF-X": 3600 }, returns: { "FAFF-X": 1800 }, ledgerExtra, runAgo: 1000 });
  try {
    const out = check(f.rd, f.dir);
    const rs = out.verdicts.find((v) => v.signal === "wall-clock-runaway" && v.scope === undefined);
    assert.equal(rs.evidence.grace, "in-flight-unit");
    assert.deepEqual(rs.evidence.in_flight, ["FAFF-B"]);
    assert.equal(out.intervention, "pause");
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});

test("with every member returned the grace still applies and in_flight is empty", () => {
  const ledgerExtra = { evidence_persisted: [entry("FAFF-X")] };
  const f = setup({ rows: [row("FAFF-X", 7200)], admitted: ["FAFF-X"], returns: { "FAFF-X": 1800 }, ledgerExtra, runAgo: 1000 });
  try {
    const out = check(f.rd, f.dir);
    const rs = out.verdicts.find((v) => v.signal === "wall-clock-runaway" && v.scope === undefined);
    assert.equal(rs.evidence.grace, "in-flight-unit");
    assert.deepEqual(rs.evidence.in_flight, []);
    assert.equal(out.intervention, "pause");
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});

test("chain A, B, C where A has no evidence and B and C are returned: A runs and ages from its heartbeat", () => {
  const ledgerExtra = { evidence_persisted: [entry("FAFF-B"), entry("FAFF-C")] };
  const f = setup({ rows: chainRows(7200), admitted: CHAIN, beats: { "FAFF-A": 1000 }, returns: { "FAFF-B": 1800, "FAFF-C": 1700 }, ledgerExtra });
  try {
    const vs = memberVerdicts(check(f.rd, f.dir));
    assert.deepEqual(vs.map((v) => [v.member, v.evidence.source]), [["FAFF-A", "heartbeat.FAFF-A"]]);
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});

test("no build-start rows: the payload carries no member verdict and the same keys as before", () => {
  const f = setup({ rows: [{ schema: 1, run_id: "r", seq: 0, ts: iso(100), phase: "run", type: "run-start" }], admitted: [] });
  try {
    const out = check(f.rd, f.dir);
    assert.deepEqual(out.verdicts, []);
    assert.deepEqual(Object.keys(out).sort(), ["authority", "config_malformed", "detection_trust", "intervention", "reconcile_check", "run_dir", "stall_window_env_ignored", "thresholds", "tripped", "verdicts"]);
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});

test("--member-beats-json: a valid return file hides a stale member, and removing it raises a verdict", () => {
  const ledgerExtra = { evidence_persisted: [entry("FAFF-X")] };
  const f = setup({ rows: [row("FAFF-X", 7200)], admitted: ["FAFF-X"], returns: { "FAFF-X": 1800 }, ledgerExtra });
  try {
    const beats = JSON.stringify({ "FAFF-X": iso(1000) });
    assert.deepEqual(memberVerdicts(check(f.rd, f.dir, ["--member-beats-json", beats])), []);
    rmSync(join(f.rd, "returned.FAFF-X"));
    const vs = memberVerdicts(check(f.rd, f.dir, ["--member-beats-json", beats]));
    assert.deepEqual(vs.map((v) => v.member), ["FAFF-X"]);
  } finally { rmSync(f.dir, { recursive: true, force: true }); }
});

test("a chain key on a build-start row survives faff events append with no dropped key", () => {
  const root = mkdtempSync(join(tmpdir(), "faff-chain-append-"));
  try {
    const init = spawnSync(process.execPath, [CLI, "run-ledger", "init-interactive", "--issue", "FAFF-A", "--root", root], { encoding: "utf8" });
    assert.equal(init.status, 0, init.stderr);
    const runDir = init.stdout.trim();
    const runId = runDir.split("/").pop();
    const payload = { phase: "build", type: "build-start", issue: "FAFF-A", data: { chain: ["FAFF-A", "FAFF-B"] } };
    const r = spawnSync(process.execPath, [CLI, "events", "append", "--run", runId, "--root", root], { encoding: "utf8", input: JSON.stringify(payload) });
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stderr, /dropped/);
    const rows = readFileSync(join(runDir, "events.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    const stored = rows.filter((e) => e.type === "build-start").at(-1);
    assert.deepEqual(stored.data.chain, ["FAFF-A", "FAFF-B"]);
    assert.equal(stored.data.dropped_keys, undefined);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
