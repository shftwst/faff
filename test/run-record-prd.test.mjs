// FAFF-858 — `faff run-record-prd`: the narrow, lock-guarded PRD-record verb over the
// ONE inherited L4 ledger. Drives the REAL CLI end-to-end over filesystem fixtures
// (mirrors disposition.test.mjs / run-outward.test.mjs). The pure classifier + record
// core follows the CLI tests below and is called directly, in process.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { classifyInheritedRunDir, matchesLightsOutShape, recordPrdOnLedger } from "../plugin/skills/faff/bin/lib/run-record-prd.js";
import { mutateLedgerUnderLock } from "../plugin/skills/faff/bin/lib/heartbeat.js";

const CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "plugin", "skills", "faff", "bin", "faff");

function run(args, env = {}) {
  const r = spawnSync("node", [CLI, ...args], {
    encoding: "utf8",
    env: { HOME: process.env.HOME, PATH: process.env.PATH, ...env }, // FAFF_RUN_DIR deliberately excluded unless a case sets it
  });
  return { code: r.status ?? 1, out: r.stdout ?? "", err: r.stderr ?? "" };
}

// A throwaway `.faff/runs/<id>` dir carrying `run-ledger.json` (or none, when `ledger`
// is omitted — the no-ledger-under-a-named-dir fixture).
function fixture(id, ledger) {
  const root = mkdtempSync(join(tmpdir(), "faff-rrp-"));
  const runDir = join(root, ".faff", "runs", id);
  mkdirSync(runDir, { recursive: true });
  if (ledger !== undefined) writeFileSync(join(runDir, "run-ledger.json"), typeof ledger === "string" ? ledger : JSON.stringify(ledger));
  return { root, runDir, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

const nowIso = "2026-08-19T00:00:00.000Z";
function l4Ledger(overrides = {}) {
  return {
    run_id: "run-20260819-045200-lights-out",
    level: "L4",
    admitted: [],
    outcomes: {},
    prd_creative_licence: null,
    prd_root_container: null,
    owner: { status: "running", session_id: "sess-1", pid: 1, started_at: nowIso, last_heartbeat: nowIso },
    ...overrides,
  };
}

test("--classify: no --run-dir / no $FAFF_RUN_DIR -> not-l4, exit 0 (report-only)", () => {
  const { code, out } = run(["run-record-prd", "--classify", "--json"]);
  assert.equal(code, 0);
  const payload = JSON.parse(out);
  assert.equal(payload.verdict, "not-l4");
  assert.equal(payload.reason, "no FAFF_RUN_DIR");
});

test("--classify: a genuine lights-out L4 ledger -> inherited-l4, exit 0", () => {
  const f = fixture("run-20260819-045200-lights-out", l4Ledger());
  try {
    const { code, out } = run(["run-record-prd", "--classify", "--run-dir", f.runDir, "--json"]);
    assert.equal(code, 0);
    const payload = JSON.parse(out);
    assert.equal(payload.verdict, "inherited-l4");
    assert.equal(payload.run_dir, f.runDir);
  } finally { f.cleanup(); }
});

test("--classify: a readable non-L4 ledger -> not-l4 (legit nested-L3, not a fault), exit 0", () => {
  const f = fixture("run-t", { level: "L3", run_id: "run-t" });
  try {
    const { code, out } = run(["run-record-prd", "--classify", "--run-dir", f.runDir, "--json"]);
    assert.equal(code, 0);
    assert.equal(JSON.parse(out).verdict, "not-l4");
  } finally { f.cleanup(); }
});

test("write: sets prd_creative_licence on a valid inherited L4 ledger, exit 0", () => {
  const f = fixture("run-20260819-045200-lights-out", l4Ledger());
  try {
    const { code, out } = run(["run-record-prd", "--run-dir", f.runDir, "--prd-creative-licence", "tight", "--json"]);
    assert.equal(code, 0);
    assert.equal(JSON.parse(out).written, true);
    const after = JSON.parse(readFileSync(join(f.runDir, "run-ledger.json"), "utf8"));
    assert.equal(after.prd_creative_licence, "tight");
    assert.equal(after.prd_root_container, null); // untouched
    assert.equal(after.run_id, "run-20260819-045200-lights-out"); // untouched
  } finally { f.cleanup(); }
});

test("write: idempotent re-run of the same value is a byte-stable no-op, exit 0", () => {
  const f = fixture("run-20260819-045200-lights-out", l4Ledger());
  try {
    const first = run(["run-record-prd", "--run-dir", f.runDir, "--prd-creative-licence", "tight", "--json"]);
    assert.equal(first.code, 0);
    const second = run(["run-record-prd", "--run-dir", f.runDir, "--prd-creative-licence", "tight", "--json"]);
    assert.equal(second.code, 0);
    const after = JSON.parse(readFileSync(join(f.runDir, "run-ledger.json"), "utf8"));
    assert.equal(after.prd_creative_licence, "tight");
  } finally { f.cleanup(); }
});

test("write: --prd-root-container together with --prd-creative-licence records both", () => {
  const f = fixture("run-20260819-045200-lights-out", l4Ledger());
  try {
    const { code } = run(["run-record-prd", "--run-dir", f.runDir, "--prd-creative-licence", "tight", "--prd-root-container", "faff-x", "--json"]);
    assert.equal(code, 0);
    const after = JSON.parse(readFileSync(join(f.runDir, "run-ledger.json"), "utf8"));
    assert.equal(after.prd_creative_licence, "tight");
    assert.equal(after.prd_root_container, "faff-x");
  } finally { f.cleanup(); }
});

test("write: --prd-root-container WITHOUT --prd-creative-licence fails loud, exit 2, no write", () => {
  const f = fixture("run-20260819-045200-lights-out", l4Ledger());
  try {
    const { code } = run(["run-record-prd", "--run-dir", f.runDir, "--prd-root-container", "faff-x", "--json"]);
    assert.equal(code, 2);
    const after = JSON.parse(readFileSync(join(f.runDir, "run-ledger.json"), "utf8"));
    assert.equal(after.prd_root_container, null);
  } finally { f.cleanup(); }
});

test("write: an off-vocabulary --prd-creative-licence fails loud, exit 2, no write", () => {
  const f = fixture("run-20260819-045200-lights-out", l4Ledger());
  try {
    const { code } = run(["run-record-prd", "--run-dir", f.runDir, "--prd-creative-licence", "medium", "--json"]);
    assert.equal(code, 2);
    const after = JSON.parse(readFileSync(join(f.runDir, "run-ledger.json"), "utf8"));
    assert.equal(after.prd_creative_licence, null);
  } finally { f.cleanup(); }
});

test("write: a resolved ledger that is not level:\"L4\" fails loud, exit 2, never writes onto it", () => {
  const f = fixture("run-t", { level: "L3", run_id: "run-t", prd_creative_licence: null });
  try {
    const { code } = run(["run-record-prd", "--run-dir", f.runDir, "--prd-creative-licence", "tight", "--json"]);
    assert.equal(code, 2);
    const after = JSON.parse(readFileSync(join(f.runDir, "run-ledger.json"), "utf8"));
    assert.equal(after.prd_creative_licence, null);
  } finally { f.cleanup(); }
});

test("write: no --run-dir and no $FAFF_RUN_DIR -> exit 3", () => {
  const { code, err } = run(["run-record-prd", "--prd-creative-licence", "tight"]);
  assert.equal(code, 3);
  assert.match(err, /no ledger resolvable/);
});

test("write: --run-dir names a dir with no run-ledger.json -> exit 3", () => {
  const f = fixture("nope"); // no ledger written
  try {
    const { code } = run(["run-record-prd", "--run-dir", f.runDir, "--prd-creative-licence", "tight", "--json"]);
    assert.equal(code, 3);
  } finally { f.cleanup(); }
});

test("write: $FAFF_RUN_DIR is honoured when --run-dir is absent", () => {
  const f = fixture("run-20260819-045200-lights-out", l4Ledger());
  try {
    const { code } = run(["run-record-prd", "--prd-creative-licence", "broad", "--json"], { FAFF_RUN_DIR: f.runDir });
    assert.equal(code, 0);
    const after = JSON.parse(readFileSync(join(f.runDir, "run-ledger.json"), "utf8"));
    assert.equal(after.prd_creative_licence, "broad");
  } finally { f.cleanup(); }
});

test("write: an L4 ledger whose run_id is NOT the lights-out mint shape (foreign) fails loud, exit 3", () => {
  const f = fixture("run-20260819-045200-graft-FAFF-1", l4Ledger({ run_id: "run-20260819-045200-graft-FAFF-1" }));
  try {
    const { code } = run(["run-record-prd", "--run-dir", f.runDir, "--prd-creative-licence", "tight", "--json"]);
    assert.equal(code, 3);
    const after = JSON.parse(readFileSync(join(f.runDir, "run-ledger.json"), "utf8"));
    assert.equal(after.prd_creative_licence, null);
  } finally { f.cleanup(); }
});

// --- the pure core: the shape check, the classifier and the record core ---
// Called in process over throwaway tmp trees, with real mutateLedgerUnderLock round-trips.
// A test that needs files makes its own tree and removes it in t.after.

function mkTmp(t) {
  const tmp = mkdtempSync(join(tmpdir(), "faff-run-record-prd-test-"));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  return tmp;
}

function mkNoLedgerDir(tmp) {
  const noLedgerDir = join(tmp, "no-ledger");
  mkdirSync(noLedgerDir, { recursive: true });
  return noLedgerDir;
}

function mkL3Dir(tmp) {
  const l3Dir = join(tmp, "l3");
  mkdirSync(l3Dir, { recursive: true });
  writeFileSync(join(l3Dir, "run-ledger.json"), JSON.stringify({ level: "L3", run_id: "run-x" }));
  return l3Dir;
}

function mkL4Dir(tmp) {
  const runId = "run-20260819-045200-lights-out";
  const l4Dir = join(tmp, ".faff", "runs", runId);
  mkdirSync(l4Dir, { recursive: true });
  mutateLedgerUnderLock(l4Dir, () => ({
    run_id: runId, level: "L4", admitted: [], outcomes: {}, prd_creative_licence: null, prd_root_container: null,
    owner: { status: "running", session_id: "sess-1", pid: 1, started_at: nowIso, last_heartbeat: nowIso },
  }));
  return l4Dir;
}

function mkFencedDir(tmp) {
  const fencedDir = join(tmp, ".faff", "runs", "run-20260819-050000-lights-out");
  mkdirSync(fencedDir, { recursive: true });
  mutateLedgerUnderLock(fencedDir, () => ({
    run_id: "run-20260819-050000-lights-out", level: "L4", admitted: [], outcomes: {},
    prd_creative_licence: null, prd_root_container: null,
    owner: { status: "running", epoch: 1, session_id: "sess-new", pid: 1, started_at: nowIso, last_heartbeat: nowIso },
  }));
  return fencedDir;
}

// A stale writer that validated against epoch 0 (before a resume bumped it to 1):
// classifyInheritedRunDir reads the CURRENT on-disk ledger (epoch 1), so to exercise the
// fence we call the lock core directly with a deliberately-stale expectedOwner.
function staleWrite(fencedDir) {
  return mutateLedgerUnderLock(fencedDir, (fresh) => {
    fresh.prd_creative_licence = "broad";
    return fresh;
  }, { epoch: 0, session_id: "sess-old" });
}

// --- matchesLightsOutShape ---
test("shape: accepts the byte-identical mint id", () => {
  assert.ok(matchesLightsOutShape("run-20260819-045200-lights-out"));
});
test("shape: accepts the claimRunDir collision suffix", () => {
  assert.ok(matchesLightsOutShape("run-20260819-045200-lights-out-a1b2c3"));
});
test("shape: rejects a graft-minted L2 id", () => {
  assert.ok(!matchesLightsOutShape("run-20260819-045200-graft-FAFF-1"));
});
test("shape: rejects a non-string", () => {
  assert.ok(!matchesLightsOutShape(undefined));
});

// --- classifyInheritedRunDir ---
test("classify: unset FAFF_RUN_DIR -> not-l4", () => {
  assert.equal(classifyInheritedRunDir({}, "/root").verdict, "not-l4");
});
test("classify: empty-string FAFF_RUN_DIR -> not-l4 (indistinguishable from unset)", () => {
  assert.equal(classifyInheritedRunDir({ FAFF_RUN_DIR: "" }, "/root").verdict, "not-l4");
});
test("classify: non-empty FAFF_RUN_DIR, no run-ledger.json -> fault", (t) => {
  const tmp = mkTmp(t);
  const noLedgerDir = mkNoLedgerDir(tmp);
  assert.equal(classifyInheritedRunDir({ FAFF_RUN_DIR: noLedgerDir }, tmp).verdict, "fault");
});
test("classify: unparseable ledger -> fault", (t) => {
  const tmp = mkTmp(t);
  const badLedgerDir = join(tmp, "bad-ledger");
  mkdirSync(badLedgerDir, { recursive: true });
  writeFileSync(join(badLedgerDir, "run-ledger.json"), "{ not json");
  assert.equal(classifyInheritedRunDir({ FAFF_RUN_DIR: badLedgerDir }, tmp).verdict, "fault");
});
test("classify: readable non-L4 ledger -> not-l4 (not fault)", (t) => {
  const tmp = mkTmp(t);
  const l3Dir = mkL3Dir(tmp);
  assert.equal(classifyInheritedRunDir({ FAFF_RUN_DIR: l3Dir }, tmp).verdict, "not-l4");
});
test("classify: L4 ledger, non-lights-out run_id -> fault (foreign)", (t) => {
  const tmp = mkTmp(t);
  const foreignDir = join(tmp, "foreign-l4");
  mkdirSync(foreignDir, { recursive: true });
  writeFileSync(join(foreignDir, "run-ledger.json"), JSON.stringify({ level: "L4", run_id: "run-20260819-045200-graft-FAFF-1" }));
  assert.equal(classifyInheritedRunDir({ FAFF_RUN_DIR: foreignDir }, tmp).verdict, "fault");
});
test("classify: a genuine lights-out L4 ledger -> inherited-l4", (t) => {
  const tmp = mkTmp(t);
  const l4Dir = mkL4Dir(tmp);
  const classified = classifyInheritedRunDir({ FAFF_RUN_DIR: l4Dir }, tmp);
  assert.equal(classified.verdict, "inherited-l4");
  assert.equal(classified.runDir, l4Dir);
});

// --- recordPrdOnLedger ---
test("record: writes exit 0", (t) => {
  const l4Dir = mkL4Dir(mkTmp(t));
  const rec = recordPrdOnLedger(l4Dir, { licence: "tight", rootContainer: "faff-x" });
  assert.equal(rec.code, 0);
  assert.equal(rec.written, true);
});
test("record: prd_creative_licence set", (t) => {
  const l4Dir = mkL4Dir(mkTmp(t));
  recordPrdOnLedger(l4Dir, { licence: "tight", rootContainer: "faff-x" });
  const after = JSON.parse(readFileSync(join(l4Dir, "run-ledger.json"), "utf8"));
  assert.equal(after.prd_creative_licence, "tight");
});
test("record: prd_root_container set", (t) => {
  const l4Dir = mkL4Dir(mkTmp(t));
  recordPrdOnLedger(l4Dir, { licence: "tight", rootContainer: "faff-x" });
  const after = JSON.parse(readFileSync(join(l4Dir, "run-ledger.json"), "utf8"));
  assert.equal(after.prd_root_container, "faff-x");
});
test("record: every other field byte-unchanged", (t) => {
  const l4Dir = mkL4Dir(mkTmp(t));
  const before = JSON.parse(readFileSync(join(l4Dir, "run-ledger.json"), "utf8"));
  recordPrdOnLedger(l4Dir, { licence: "tight", rootContainer: "faff-x" });
  const after = JSON.parse(readFileSync(join(l4Dir, "run-ledger.json"), "utf8"));
  assert.equal(after.run_id, before.run_id);
  assert.equal(after.level, before.level);
  assert.equal(JSON.stringify(after.owner), JSON.stringify(before.owner));
  assert.equal(JSON.stringify(after.admitted), JSON.stringify(before.admitted));
});
test("record: idempotent re-run is exit 0", (t) => {
  const l4Dir = mkL4Dir(mkTmp(t));
  recordPrdOnLedger(l4Dir, { licence: "tight", rootContainer: "faff-x" });
  const rec2 = recordPrdOnLedger(l4Dir, { licence: "tight", rootContainer: "faff-x" });
  assert.equal(rec2.code, 0);
  assert.equal(rec2.written, true);
});
test("record: idempotent re-run leaves values byte-stable", (t) => {
  const l4Dir = mkL4Dir(mkTmp(t));
  recordPrdOnLedger(l4Dir, { licence: "tight", rootContainer: "faff-x" });
  recordPrdOnLedger(l4Dir, { licence: "tight", rootContainer: "faff-x" });
  const after2 = JSON.parse(readFileSync(join(l4Dir, "run-ledger.json"), "utf8"));
  assert.equal(after2.prd_creative_licence, "tight");
  assert.equal(after2.prd_root_container, "faff-x");
});
test("record: not-L4 ledger -> exit 2", (t) => {
  const l3Dir = mkL3Dir(mkTmp(t));
  const rec3 = recordPrdOnLedger(l3Dir, { licence: "tight", rootContainer: null });
  assert.equal(rec3.code, 2);
  assert.equal(rec3.written, false);
});
test("record: absent ledger -> exit 3", (t) => {
  const noLedgerDir = mkNoLedgerDir(mkTmp(t));
  const rec4 = recordPrdOnLedger(noLedgerDir, { licence: "tight", rootContainer: null });
  assert.equal(rec4.code, 3);
  assert.equal(rec4.written, false);
});
test("record: owner-epoch fence yields on a superseded writer", (t) => {
  const fencedDir = mkFencedDir(mkTmp(t));
  const staleRes = staleWrite(fencedDir);
  assert.equal(staleRes.yielded, true);
  assert.equal(staleRes.written, false);
});
test("record: fenced write leaves the ledger untouched", (t) => {
  const fencedDir = mkFencedDir(mkTmp(t));
  staleWrite(fencedDir);
  const afterFence = JSON.parse(readFileSync(join(fencedDir, "run-ledger.json"), "utf8"));
  assert.equal(afterFence.prd_creative_licence, null);
});
