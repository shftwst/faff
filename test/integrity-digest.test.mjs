// FAFF-518 — the `faff integrity-digest` snapshot/verify CLI pair: custody-based tamper
// detection over the evidence set (correctiveIntegrityDirs). A trusted dispatcher holds the
// manifest in context across an untrusted dispatch; verify recompute-and-compares. Exercised
// end-to-end via the real CLI seam, and in process by the tests at the end of this file, one per
// check of the module's former self-test.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, readFileSync, existsSync, readdirSync, rmSync, chmodSync, lstatSync, unlinkSync, symlinkSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import * as fsReal from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { runCli } from "./helpers/run-cli.mjs";
import { installSwapOnFirstTouch } from "./helpers/fs-swap-stub.mjs";

const require = createRequire(import.meta.url);
const { resolveFaffVersion } = require("../plugin/skills/faff/bin/lib/faff-version.js");
const { resolveHasher, SHA256_CANDIDATES, verifyAndRecord, buildManifest, diffAgainstManifest, custodyVerdictPath, atomicWriteVerdictBytes, normalizeWrittenRel } = require("../plugin/skills/faff/bin/lib/integrity-digest.js");

function evidenceDir() {
  const rd = mkdtempSync(path.join(tmpdir(), "faff-idig-t-"));
  writeFileSync(path.join(rd, "run-ledger.json"), '{"run":"x"}');
  mkdirSync(path.join(rd, "corrective"), { recursive: true });
  writeFileSync(path.join(rd, "corrective", "c1.json"), '{"op":"park"}');
  mkdirSync(path.join(rd, "FAFF-9"), { recursive: true });
  writeFileSync(path.join(rd, "FAFF-9", "ac-checklist.json"), '{"all_verified":true}');
  writeFileSync(path.join(rd, "events.jsonl"), '{"seq":0}\n');
  return rd;
}
const snap = (rd) => runCli(["integrity-digest", "snapshot", "--run-dir", rd, "--issue", "FAFF-9", "--events"]);
const verify = (rd, manifest) => runCli(["integrity-digest", "verify", "--run-dir", rd, "--issue", "FAFF-9", "--events", "--manifest", "-"], { input: manifest });

test("snapshot emits a per-member manifest; clean round-trip verifies (digest-verified, exit 0)", () => {
  const rd = evidenceDir();
  try {
    const s = snap(rd);
    assert.equal(s.code, 0, s.stderr);
    const m = JSON.parse(s.stdout);
    assert.ok(m.members["run-ledger.json"].sha256 && m.members["corrective"].dir && m.members["events.jsonl"].events);
    const v = verify(rd, s.stdout);
    assert.equal(v.code, 0);
    assert.match(v.stdout, /digest-verified/);
  } finally { rmSync(rd, { recursive: true, force: true }); }
});

test("an edited member → verify exit 1 naming the path", () => {
  const rd = evidenceDir();
  try {
    const man = snap(rd).stdout;
    writeFileSync(path.join(rd, "run-ledger.json"), '{"run":"TAMPERED"}');
    const v = verify(rd, man);
    assert.equal(v.code, 1);
    assert.match(v.stdout, /tampered/);
    assert.match(v.stdout, /run-ledger\.json/);
  } finally { rmSync(rd, { recursive: true, force: true }); }
});

test("FAFF-1478: an edited human-only-acs.json → verify exit 1 naming the path; absent at snapshot and verify stays clean", () => {
  const rd = evidenceDir();
  try {
    const cleanMan = snap(rd).stdout;
    assert.equal(JSON.parse(cleanMan).members["FAFF-9/human-only-acs.json"].present, false);
    assert.equal(verify(rd, cleanMan).code, 0, "a file absent on both sides does not false-flag");
    writeFileSync(path.join(rd, "FAFF-9", "human-only-acs.json"), '{"human_only":[]}\n');
    const man = snap(rd).stdout;
    assert.equal(verify(rd, man).code, 0);
    writeFileSync(path.join(rd, "FAFF-9", "human-only-acs.json"), '{"human_only":["x"]}\n');
    const v = verify(rd, man);
    assert.equal(v.code, 1);
    assert.match(v.stdout, /tampered/);
    assert.match(v.stdout, /FAFF-9[/\\]human-only-acs\.json/);
  } finally { rmSync(rd, { recursive: true, force: true }); }
});

test("an edited sub-file inside corrective/ → verify names the sub-path", () => {
  const rd = evidenceDir();
  try {
    const man = snap(rd).stdout;
    writeFileSync(path.join(rd, "corrective", "c1.json"), '{"op":"forbid-surface"}');
    const v = verify(rd, man);
    assert.equal(v.code, 1);
    assert.match(v.stdout, /corrective[/\\]c1\.json/);
  } finally { rmSync(rd, { recursive: true, force: true }); }
});

test("events.jsonl: a legitimate APPEND verifies; a TRUNCATE is tampered", () => {
  const rd = evidenceDir();
  try {
    const man = snap(rd).stdout;
    appendFileSync(path.join(rd, "events.jsonl"), '{"seq":1}\n');
    assert.equal(verify(rd, man).code, 0, "append should still verify (prefix preserved)");
    writeFileSync(path.join(rd, "events.jsonl"), '{"se');
    const v = verify(rd, man);
    assert.equal(v.code, 1);
    assert.match(v.stdout, /events\.jsonl.*truncated/);
  } finally { rmSync(rd, { recursive: true, force: true }); }
});

test("input validation: missing action / --run-dir / --manifest all exit 2", () => {
  assert.equal(runCli(["integrity-digest"]).code, 2);
  assert.equal(runCli(["integrity-digest", "snapshot"]).code, 2); // no --run-dir
  assert.equal(runCli(["integrity-digest", "verify", "--run-dir", "/tmp/x"]).code, 2); // no --manifest
});

// --- FAFF-520: the executor-shaped bracket round-trips (run grain, no --issue) ---
// The concurrency executors snapshot/verify the RUN-grain evidence set (correctiveIntegrityDirs +
// --events, --issue omitted) and hold the manifest in conversation context, fed back via stdin.
const runSnap = (rd) => runCli(["integrity-digest", "snapshot", "--run-dir", rd, "--events"]);
const runVerify = (rd, manifest) => runCli(["integrity-digest", "verify", "--run-dir", rd, "--events", "--manifest", "-", "--json"], { input: manifest });

test("run-grain snapshot (no --issue, --events) yields exactly the three run-grain members", () => {
  const rd = evidenceDir();
  try {
    const s = runSnap(rd);
    assert.equal(s.code, 0, s.stderr);
    const m = JSON.parse(s.stdout);
    assert.equal(m.grain, "run");
    assert.deepEqual(Object.keys(m.members).sort(), ["corrective", "events.jsonl", "run-ledger.json"]);
  } finally { rmSync(rd, { recursive: true, force: true }); }
});

test("verify --manifest - consumes the held manifest via stdin (the executor custody path) → digest-verified", () => {
  const rd = evidenceDir();
  try {
    const held = runSnap(rd).stdout; // "held in context" — a variable, never a file
    const v = runVerify(rd, held);
    assert.equal(v.code, 0, v.stderr);
    assert.deepEqual(JSON.parse(v.stdout), { verdict: "digest-verified", tampered: [] });
  } finally { rmSync(rd, { recursive: true, force: true }); }
});

test("mid-window events.jsonl APPEND + run-ledger.json edit → tampered naming ONLY run-ledger.json", () => {
  const rd = evidenceDir();
  try {
    const held = runSnap(rd).stdout;
    appendFileSync(path.join(rd, "events.jsonl"), '{"seq":1}\n'); // legitimate append — must stay clean
    writeFileSync(path.join(rd, "run-ledger.json"), '{"run":"TAMPERED"}'); // the tamper
    const v = runVerify(rd, held);
    assert.equal(v.code, 1);
    assert.deepEqual(JSON.parse(v.stdout).tampered, ["run-ledger.json"]);
  } finally { rmSync(rd, { recursive: true, force: true }); }
});

test("re-baseline mechanic: snapshot → own-write → re-snapshot → verify round-trips clean", () => {
  const rd = evidenceDir();
  try {
    runSnap(rd); // baseline B0 (discarded — the orchestrator's own write follows)
    writeFileSync(path.join(rd, "run-ledger.json"), '{"run":"x","outcome":"shipped"}'); // orchestrator own-write
    const candidate = runSnap(rd).stdout; // re-snapshot → candidate new baseline
    const v = runVerify(rd, candidate);
    assert.equal(v.code, 0, v.stderr); // the re-baselined chain verifies clean
  } finally { rmSync(rd, { recursive: true, force: true }); }
});

test("intended-content seam: the candidate baseline's recorded member sha256 equals an independent hash of the written bytes", () => {
  const rd = evidenceDir();
  try {
    const intended = '{"run":"x","outcome":"shipped"}';
    writeFileSync(path.join(rd, "run-ledger.json"), intended);
    const candidate = JSON.parse(runSnap(rd).stdout);
    // independent oracle (node:crypto, a different implementation than the CLI's /usr/bin/sha256sum)
    const h = createHash("sha256").update(Buffer.from(intended)).digest("hex");
    assert.equal(candidate.members["run-ledger.json"].sha256, h); // touched-member launder closed
  } finally { rmSync(rd, { recursive: true, force: true }); }
});

test("exit-2 seam (tamper-masking): a corrupted/garbled manifest → verify exit 2, never a false verified", () => {
  const rd = evidenceDir();
  try {
    assert.equal(runVerify(rd, "not-json-at-all").code, 2); // unparseable
    assert.equal(runVerify(rd, JSON.stringify({ version: "d1", grain: "run" })).code, 2); // no members
  } finally { rmSync(rd, { recursive: true, force: true }); }
});

test("exit-2 seam: an unreadable member (chmod 000) → exit 2 (never 0) — the substrate-parity truth", { skip: process.getuid && process.getuid() === 0 ? "root ignores chmod 000" : false }, () => {
  const rd = evidenceDir();
  const ledger = path.join(rd, "run-ledger.json");
  try {
    const held = runSnap(rd).stdout;
    chmodSync(ledger, 0o000); // a same-uid subagent forcing exit 2 (unreadable member)
    assert.equal(runVerify(rd, held).code, 2); // never a silent verified
  } finally { chmodSync(ledger, 0o644); rmSync(rd, { recursive: true, force: true }); }
});

// --- FAFF-633: portable hasher resolution (absolute candidate list, never PATH) ---

test("resolveHasher walks the injected list in order and returns the first existing bin", () => {
  // Two existing absolute paths — /bin and /usr/bin both exist as dirs on POSIX hosts, so use real
  // files present on any runner (node itself + /bin/sh) to prove first-present-wins ordering.
  const first = { bin: process.execPath, args: ["first"] };
  const second = { bin: "/bin/sh", args: ["second"] };
  assert.equal(resolveHasher([first, second]), first, "first existing candidate wins");
  assert.equal(resolveHasher([{ bin: "/nonexistent/x", args: [] }, second]), second, "skips missing, picks next present");
});

test("resolveHasher with an all-missing injected list throws the no-candidate message naming every tried path", () => {
  assert.throws(
    () => resolveHasher([{ bin: "/no/such/sha256sum", args: [] }, { bin: "/also/missing/shasum", args: ["-a", "256"] }]),
    /no SHA-256 tool found \(tried \/no\/such\/sha256sum, \/also\/missing\/shasum\).*refusing to report verified/s,
  );
});

test("every default candidate bin is an absolute path (never a bare name / PATH)", () => {
  assert.ok(SHA256_CANDIDATES.length >= 1);
  for (const c of SHA256_CANDIDATES) assert.ok(path.isAbsolute(c.bin), `${c.bin} must be absolute`);
});

test("hash action: stdout is the node:crypto SHA-256 of the piped bytes + newline, exit 0", () => {
  const bytes = "the quick brown fox\n binaryÿ";
  const r = runCli(["integrity-digest", "hash"], { input: bytes });
  assert.equal(r.code, 0, r.stderr);
  const expected = createHash("sha256").update(Buffer.from(bytes)).digest("hex");
  assert.equal(r.stdout, expected + "\n");
});

test("hash action spawns the hasher under a sanitized env — an injected PERL5OPT/PERL5LIB never reaches it (Perl-script shasum stays uncorrupted)", () => {
  // A poisoned PERL5OPT would make a Perl-based /usr/bin/shasum die at startup if the env were
  // inherited (exit 2, fail-loud). The sanitized spawn env drops it, so the digest is still correct
  // on macOS; on a coreutils host the binary ignores it — either way, exit 0 + the right digest.
  const bytes = "abc";
  const poisoned = { ...process.env, PERL5OPT: "-Mfaff_nonexistent_module_633", PERL5LIB: "/nonexistent/perl5lib" };
  const r = runCli(["integrity-digest", "hash"], { input: bytes, env: poisoned });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout, createHash("sha256").update(Buffer.from(bytes)).digest("hex") + "\n");
});

// --- FAFF-784: `verify --record-result` — atomic custody-verdict recording ---

const ISSUE = "FAFF-9";
const custodyOut = (rd) => path.join(rd, ISSUE, "custody-verdict.json");
const recordVerify = (rd, manifest, extra = []) => runCli([
  "integrity-digest", "verify", "--run-dir", rd, "--events", "--manifest", "-",
  "--issue-context", ISSUE, "--merge-state", "pre-merge", "--record-result", custodyOut(rd), "--json", ...extra,
], { input: manifest });

test("record-result: a clean verify atomically writes schema_version:1 clean record, exit 0, verdict_sha256 matches an independent hash of the persisted bytes", () => {
  const rd = evidenceDir();
  try {
    const held = runSnap(rd).stdout;
    const r = recordVerify(rd, held);
    assert.equal(r.code, 0, r.stderr);
    const out = JSON.parse(r.stdout);
    assert.equal(out.classification, "clean");
    assert.equal(out.verdict_path, custodyOut(rd));
    assert.deepEqual(out.paths, []);

    const bytes = readFileSync(custodyOut(rd), "utf8");
    assert.equal(out.verdict_sha256, createHash("sha256").update(Buffer.from(bytes)).digest("hex"), "returned digest must be over the EXACT persisted bytes");
    const rec = JSON.parse(bytes);
    assert.equal(rec.schema_version, 1);
    assert.equal(rec.run_id, path.basename(rd));
    assert.equal(rec.issue, ISSUE);
    assert.equal(rec.classification, "clean");
    assert.deepEqual(rec.paths, []);
    assert.equal(rec.merge_state_at_verification, "pre-merge");
    assert.ok(!Number.isNaN(Date.parse(rec.verified_at)));
    // FAFF-1395: the writing release rides as the second key; still NO authorship/actor field, ever.
    assert.equal(rec.faff_version, resolveFaffVersion().version);
    assert.deepEqual(Object.keys(rec).slice(0, 2), ["schema_version", "faff_version"]);
    assert.deepEqual(Object.keys(rec).sort(), ["classification", "detail", "faff_version", "issue", "merge_state_at_verification", "paths", "run_id", "schema_version", "verified_at"]);
    // NOT added to the manifest it was produced from (the manifest was already frozen before this ran).
    assert.ok(!("custody-verdict.json" in JSON.parse(held).members));
  } finally { rmSync(rd, { recursive: true, force: true }); }
});

test("record-result: a tampered run-ledger.json → atomic tamper record naming the path, exit 1, non-empty paths", () => {
  const rd = evidenceDir();
  try {
    const held = runSnap(rd).stdout;
    writeFileSync(path.join(rd, "run-ledger.json"), '{"run":"TAMPERED"}');
    const r = recordVerify(rd, held);
    assert.equal(r.code, 1);
    const out = JSON.parse(r.stdout);
    assert.equal(out.classification, "tamper");
    assert.deepEqual(out.paths, ["run-ledger.json"]);
    const rec = JSON.parse(readFileSync(custodyOut(rd), "utf8"));
    assert.equal(rec.classification, "tamper");
    assert.deepEqual(rec.paths, ["run-ledger.json"]);
  } finally { rmSync(rd, { recursive: true, force: true }); }
});

test("record-result: verification-unavailable (unreadable member) → recorded before exit 2, never tamper, never clean", { skip: process.getuid && process.getuid() === 0 ? "root ignores chmod 000" : false }, () => {
  const rd = evidenceDir();
  const ledger = path.join(rd, "run-ledger.json");
  try {
    const held = runSnap(rd).stdout;
    chmodSync(ledger, 0o000);
    const r = recordVerify(rd, held);
    assert.equal(r.code, 2);
    const out = JSON.parse(r.stdout);
    assert.equal(out.classification, "verification-unavailable");
    assert.deepEqual(out.paths, []);
    const rec = JSON.parse(readFileSync(custodyOut(rd), "utf8"));
    assert.equal(rec.classification, "verification-unavailable");
  } finally { chmodSync(ledger, 0o644); rmSync(rd, { recursive: true, force: true }); }
});

test("record-result: --record-result at a NON-CANONICAL path (wrong issue segment) → exit 2, nothing written", () => {
  const rd = evidenceDir();
  try {
    const held = runSnap(rd).stdout;
    const wrong = path.join(rd, "SOME-OTHER-ISSUE", "custody-verdict.json");
    const r = runCli(["integrity-digest", "verify", "--run-dir", rd, "--events", "--manifest", "-", "--issue-context", ISSUE, "--merge-state", "pre-merge", "--record-result", wrong], { input: held });
    assert.equal(r.code, 2);
    assert.match(r.stderr, /canonical path/);
    assert.equal(existsSync(wrong), false);
    assert.equal(existsSync(custodyOut(rd)), false);
  } finally { rmSync(rd, { recursive: true, force: true }); }
});

test("record-result: --record-result outside the run dir entirely → exit 2, nothing written", () => {
  const rd = evidenceDir();
  const outside = mkdtempSync(path.join(tmpdir(), "faff-idig-outside-"));
  try {
    const held = runSnap(rd).stdout;
    const target = path.join(outside, "custody-verdict.json");
    const r = runCli(["integrity-digest", "verify", "--run-dir", rd, "--events", "--manifest", "-", "--issue-context", ISSUE, "--merge-state", "pre-merge", "--record-result", target], { input: held });
    assert.equal(r.code, 2);
    assert.equal(existsSync(target), false);
  } finally { rmSync(rd, { recursive: true, force: true }); rmSync(outside, { recursive: true, force: true }); }
});

test("record-result: missing --issue-context or a bad --merge-state → exit 2, nothing written, before any verification runs", () => {
  const rd = evidenceDir();
  try {
    const held = runSnap(rd).stdout;
    const r1 = runCli(["integrity-digest", "verify", "--run-dir", rd, "--events", "--manifest", "-", "--merge-state", "pre-merge", "--record-result", custodyOut(rd)], { input: held });
    assert.equal(r1.code, 2);
    const r2 = runCli(["integrity-digest", "verify", "--run-dir", rd, "--events", "--manifest", "-", "--issue-context", ISSUE, "--merge-state", "mid-merge", "--record-result", custodyOut(rd)], { input: held });
    assert.equal(r2.code, 2);
    assert.match(r2.stderr, /--merge-state/);
    assert.equal(existsSync(custodyOut(rd)), false);
  } finally { rmSync(rd, { recursive: true, force: true }); }
});

test("record-result: post-merge merge state is stamped through verbatim", () => {
  const rd = evidenceDir();
  try {
    const held = runSnap(rd).stdout;
    const r = runCli(["integrity-digest", "verify", "--run-dir", rd, "--events", "--manifest", "-", "--issue-context", ISSUE, "--merge-state", "post-merge", "--record-result", custodyOut(rd), "--json"], { input: held });
    assert.equal(r.code, 0, r.stderr);
    const rec = JSON.parse(readFileSync(custodyOut(rd), "utf8"));
    assert.equal(rec.merge_state_at_verification, "post-merge");
  } finally { rmSync(rd, { recursive: true, force: true }); }
});

// --- in-process: atomic-write fault injection around the rename step ---
// "No validation, interruption, or filesystem failure may produce a clean result or a partial
// target" (DoD). Drive verifyAndRecord directly with an injectable fsImpl so a rename fault can be
// simulated deterministically (no real disk-full/permission trickery required).
function fakeFsFailingRenameNTimes(n) {
  let calls = 0;
  return {
    mkdirSync: fsReal.mkdirSync, writeFileSync: fsReal.writeFileSync, unlinkSync: fsReal.unlinkSync,
    renameSync: (...a) => {
      calls++;
      if (calls <= n) throw new Error("simulated rename failure");
      return fsReal.renameSync(...a);
    },
  };
}

test("fault injection: the FIRST rename (the clean write) fails, the fallback unavailable write succeeds → exit 2, classification verification-unavailable, NEVER clean", () => {
  const rd = evidenceDir();
  try {
    const held = JSON.parse(runSnap(rd).stdout);
    const out = custodyVerdictPath(rd, ISSUE);
    const code = verifyAndRecord({
      runDir: rd, manifest: held, issueContext: ISSUE, mergeState: "pre-merge",
      recordResultPath: out, json: true, fsImpl: fakeFsFailingRenameNTimes(1),
    });
    assert.equal(code, 2, "a rename fault must NEVER surface as exit 0 clean");
    assert.equal(existsSync(out), true, "the fallback unavailable record must still land");
    const rec = JSON.parse(readFileSync(out, "utf8"));
    assert.equal(rec.classification, "verification-unavailable");
    // no lingering temp file beside the final record
    const leftovers = readdirSync(path.dirname(out)).filter((f) => f.includes(".tmp"));
    assert.deepEqual(leftovers, []);
  } finally { rmSync(rd, { recursive: true, force: true }); }
});

test("fault injection: EVERY rename fails (clean write AND the fallback both fail) → exit 2, NO record persisted at all, no lingering temp file", () => {
  const rd = evidenceDir();
  try {
    const held = JSON.parse(runSnap(rd).stdout);
    const out = custodyVerdictPath(rd, ISSUE);
    const code = verifyAndRecord({
      runDir: rd, manifest: held, issueContext: ISSUE, mergeState: "pre-merge",
      recordResultPath: out, json: true, fsImpl: fakeFsFailingRenameNTimes(Infinity),
    });
    assert.equal(code, 2);
    assert.equal(existsSync(out), false, "no partial/clean target may exist when recording never succeeded");
    const dir = path.dirname(out);
    const leftovers = existsSync(dir) ? readdirSync(dir).filter((f) => f.includes(".tmp")) : [];
    assert.deepEqual(leftovers, [], "no lingering temp file — atomicWriteVerdictBytes cleans up on failure");
  } finally { rmSync(rd, { recursive: true, force: true }); }
});

test("fault injection: a rename fault on a TAMPER classification also downgrades to verification-unavailable, never a phantom exit-1 tamper claim", () => {
  const rd = evidenceDir();
  try {
    const held = JSON.parse(runSnap(rd).stdout);
    writeFileSync(path.join(rd, "run-ledger.json"), '{"run":"TAMPERED"}');
    const out = custodyVerdictPath(rd, ISSUE);
    const code = verifyAndRecord({
      runDir: rd, manifest: held, issueContext: ISSUE, mergeState: "pre-merge",
      recordResultPath: out, json: true, fsImpl: fakeFsFailingRenameNTimes(1),
    });
    assert.equal(code, 2, "a failed tamper-record write must never read as exit-1 tamper");
    const rec = JSON.parse(readFileSync(out, "utf8"));
    assert.equal(rec.classification, "verification-unavailable");
  } finally { rmSync(rd, { recursive: true, force: true }); }
});

// --- FAFF-853: `rebaseline` — mechanizes obligation 5's Class-A re-baseline fold as one
// atomic op (verify-old + post-write check, snapshot candidate, intended-content check) ---

const rebaseline = (rd, manifest, writtenPath, reportedSha256, extra = []) => runCli([
  "integrity-digest", "rebaseline", "--run-dir", rd, "--events", "--manifest", "-",
  "--written-path", writtenPath, "--reported-sha256", reportedSha256, "--json", ...extra,
], { input: manifest });

test("rebaseline: a clean fold — a new corrective/ member folds into M', exit 0, and M' verifies clean", () => {
  const rd = evidenceDir();
  try {
    const held = runSnap(rd).stdout;
    const body = '{"op":"forbid-surface"}';
    writeFileSync(path.join(rd, "corrective", "c2.json"), body);
    const reportedSha = createHash("sha256").update(body).digest("hex");
    const r = rebaseline(rd, held, path.join("corrective", "c2.json"), reportedSha);
    assert.equal(r.code, 0, r.stderr);
    const mPrime = JSON.parse(r.stdout);
    assert.equal(mPrime.members["corrective"].files["c2.json"].sha256, reportedSha);
    assert.equal(mPrime.members["run-ledger.json"].sha256, JSON.parse(held).members["run-ledger.json"].sha256);
    // M' is consumed by an ordinary verify exactly like any hand-built baseline.
    assert.equal(runVerify(rd, JSON.stringify(mPrime)).code, 0);
  } finally { rmSync(rd, { recursive: true, force: true }); }
});

test("rebaseline: a pre-existing tamper on a NON-written member → exit 1, that member named, NO manifest on stdout (never laundered)", () => {
  const rd = evidenceDir();
  try {
    const held = runSnap(rd).stdout;
    const body = '{"op":"forbid-surface"}';
    writeFileSync(path.join(rd, "corrective", "c2.json"), body);
    const reportedSha = createHash("sha256").update(body).digest("hex");
    writeFileSync(path.join(rd, "run-ledger.json"), '{"run":"TAMPERED"}');
    const r = rebaseline(rd, held, path.join("corrective", "c2.json"), reportedSha);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /run-ledger\.json/);
    assert.equal(r.stdout, "", "no M' on stdout on a non-clean fold");
  } finally { rmSync(rd, { recursive: true, force: true }); }
});

test("rebaseline: reported sha256 mismatching the on-disk write → exit 1 intended-content mismatch, no M' on stdout", () => {
  const rd = evidenceDir();
  try {
    const held = runSnap(rd).stdout;
    writeFileSync(path.join(rd, "corrective", "c2.json"), '{"op":"forbid-surface"}');
    const r = rebaseline(rd, held, path.join("corrective", "c2.json"), "0".repeat(64));
    assert.equal(r.code, 1);
    assert.match(r.stderr, /intended-content mismatch/);
    assert.equal(r.stdout, "");
  } finally { rmSync(rd, { recursive: true, force: true }); }
});

test("rebaseline: the FIRST-EVER write into a member dir that did not exist at M (a bare directory, not just an empty files map) still folds clean — the coarse '<dir> (appeared)' diff is expanded to the touched sub-file", () => {
  const rd = mkdtempSync(path.join(tmpdir(), "faff-idig-t-"));
  try {
    writeFileSync(path.join(rd, "run-ledger.json"), '{"run":"x"}');
    writeFileSync(path.join(rd, "events.jsonl"), '{"seq":0}\n');
    // deliberately NO corrective/ dir yet — the roster member exists but is entirely absent on disk
    const held = runSnap(rd).stdout;
    assert.equal(JSON.parse(held).members["corrective"].present, false);
    mkdirSync(path.join(rd, "corrective"), { recursive: true });
    const body = '{"op":"forbid-surface"}';
    writeFileSync(path.join(rd, "corrective", "0000-FAFF-1.json"), body);
    const reportedSha = createHash("sha256").update(body).digest("hex");
    const r = rebaseline(rd, held, path.join("corrective", "0000-FAFF-1.json"), reportedSha);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).members["corrective"].files["0000-FAFF-1.json"].sha256, reportedSha);
  } finally { rmSync(rd, { recursive: true, force: true }); }
});

test("rebaseline: a second, undeclared file also lands in the SAME brand-new directory → refused as tamper, never laundered by the appeared-dir expansion", () => {
  const rd = mkdtempSync(path.join(tmpdir(), "faff-idig-t-"));
  try {
    writeFileSync(path.join(rd, "run-ledger.json"), '{"run":"x"}');
    writeFileSync(path.join(rd, "events.jsonl"), '{"seq":0}\n');
    const held = runSnap(rd).stdout;
    mkdirSync(path.join(rd, "corrective"), { recursive: true });
    const body = '{"op":"forbid-surface"}';
    writeFileSync(path.join(rd, "corrective", "0000-FAFF-1.json"), body);
    writeFileSync(path.join(rd, "corrective", "sneaky.json"), '{"op":"tighten-threshold"}'); // undeclared co-write
    const reportedSha = createHash("sha256").update(body).digest("hex");
    const r = rebaseline(rd, held, path.join("corrective", "0000-FAFF-1.json"), reportedSha);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /sneaky\.json/);
    assert.equal(r.stdout, "");
  } finally { rmSync(rd, { recursive: true, force: true }); }
});

test("rebaseline: a claimed --written-path with no on-disk change → exit 1 (not observed on disk)", () => {
  const rd = evidenceDir();
  try {
    const held = runSnap(rd).stdout;
    const r = rebaseline(rd, held, path.join("corrective", "never-written.json"), "1".repeat(64));
    assert.equal(r.code, 1);
    assert.match(r.stderr, /not observed on disk/);
  } finally { rmSync(rd, { recursive: true, force: true }); }
});

test("rebaseline: a hollow (empty-members) --manifest → exit 2, roster mismatch, before any diff runs", () => {
  const rd = evidenceDir();
  try {
    const hollow = JSON.stringify({ version: "d1", grain: "run", members: {} });
    const r = rebaseline(rd, hollow, "corrective/c1.json", "1".repeat(64));
    assert.equal(r.code, 2);
    assert.match(r.stderr, /roster mismatch/);
  } finally { rmSync(rd, { recursive: true, force: true }); }
});

test("rebaseline: a malformed --reported-sha256 (not 64 lowercase hex) → exit 2", () => {
  const rd = evidenceDir();
  try {
    const held = runSnap(rd).stdout;
    const r = rebaseline(rd, held, "corrective/c1.json", "not-a-hash");
    assert.equal(r.code, 2);
    assert.match(r.stderr, /64 lowercase hex/);
  } finally { rmSync(rd, { recursive: true, force: true }); }
});

test("rebaseline: an ABSOLUTE --written-path under runDir is normalized to its runDir-relative rel before the escape guard runs", () => {
  const rd = evidenceDir();
  try {
    const held = runSnap(rd).stdout;
    const body = '{"op":"forbid-surface"}';
    const absPath = path.join(rd, "corrective", "c2.json");
    writeFileSync(absPath, body);
    const reportedSha = createHash("sha256").update(body).digest("hex");
    const r = rebaseline(rd, held, absPath, reportedSha);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).members["corrective"].files["c2.json"].sha256, reportedSha);
  } finally { rmSync(rd, { recursive: true, force: true }); }
});

test("rebaseline: a --written-path escaping --run-dir → exit 2, never read", () => {
  const rd = evidenceDir();
  try {
    const held = runSnap(rd).stdout;
    const r = rebaseline(rd, held, "../../etc/passwd", "1".repeat(64));
    assert.equal(r.code, 2);
    assert.match(r.stderr, /escapes --run-dir/);
  } finally { rmSync(rd, { recursive: true, force: true }); }
});

test("rebaseline: a diffAgainstManifest throw (unresolvable hasher / unreadable member) → exit 2, never a clean fold", { skip: process.getuid && process.getuid() === 0 ? "root ignores chmod 000" : false }, () => {
  const rd = evidenceDir();
  const ledger = path.join(rd, "run-ledger.json");
  try {
    const held = runSnap(rd).stdout;
    writeFileSync(path.join(rd, "corrective", "c2.json"), '{"op":"forbid-surface"}');
    chmodSync(ledger, 0o000);
    const r = rebaseline(rd, held, path.join("corrective", "c2.json"), "1".repeat(64));
    assert.equal(r.code, 2);
    assert.match(r.stderr, /verification unavailable/);
  } finally { chmodSync(ledger, 0o644); rmSync(rd, { recursive: true, force: true }); }
});

test("rebaseline: MANIFEST_VERSION is unchanged — M' is still \"d1\" (the members shape gained no field)", () => {
  const rd = evidenceDir();
  try {
    const held = runSnap(rd).stdout;
    const body = '{"op":"forbid-surface"}';
    writeFileSync(path.join(rd, "corrective", "c2.json"), body);
    const reportedSha = createHash("sha256").update(body).digest("hex");
    const r = rebaseline(rd, held, path.join("corrective", "c2.json"), reportedSha);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).version, "d1");
  } finally { rmSync(rd, { recursive: true, force: true }); }
});

test("rebaseline: input validation — missing --written-path / --reported-sha256 / --manifest all exit 2", () => {
  const rd = evidenceDir();
  try {
    assert.equal(runCli(["integrity-digest", "rebaseline", "--run-dir", rd, "--reported-sha256", "1".repeat(64)]).code, 2); // no --written-path, no --manifest
    assert.equal(runCli(["integrity-digest", "rebaseline", "--run-dir", rd, "--written-path", "x"]).code, 2); // no --reported-sha256, no --manifest
    assert.equal(runCli(["integrity-digest", "rebaseline"]).code, 2); // no --run-dir
  } finally { rmSync(rd, { recursive: true, force: true }); }
});

test("atomicWriteVerdictBytes: on a rename failure, the temp file is unlinked and the error is rethrown (never swallowed)", () => {
  const rd = mkdtempSync(path.join(tmpdir(), "faff-idig-awv-"));
  try {
    const target = path.join(rd, "x", "custody-verdict.json");
    assert.throws(() => atomicWriteVerdictBytes(target, "{}", fakeFsFailingRenameNTimes(Infinity)), /simulated rename failure/);
    assert.equal(existsSync(target), false);
    const dir = path.dirname(target);
    const leftovers = existsSync(dir) ? readdirSync(dir).filter((f) => f.includes(".tmp")) : [];
    assert.deepEqual(leftovers, []);
  } finally { rmSync(rd, { recursive: true, force: true }); }
});

// --- FAFF-1400: a swap between the look and the read must never read as clean ------------------------------

const FAFF_BIN = path.join(import.meta.dirname, "..", "plugin", "skills", "faff", "bin", "faff");
// A hang here would be a regression; the timeout turns it into a null exit status instead of a stuck suite.
const faffTimed = (args, input) => spawnSync(process.execPath, [FAFF_BIN, ...args], { input, timeout: 20000, encoding: "utf8" });

// Hold a manifest taken while `rel` held bytes B, then put bytes A on disk and arm a stub that swaps `rel`
// for a symlink to a copy of bytes B on the first touch. A clean result would mean the symlink was followed.
function swapCase(t, rel, bodyB, bodyA) {
  const rd = evidenceDir();
  t.after(() => rmSync(rd, { recursive: true, force: true }));
  const abs = path.join(rd, rel);
  writeFileSync(abs, bodyB);
  const held = buildManifest(rd, "FAFF-9", true);
  writeFileSync(abs, bodyA);
  const bCopy = path.join(rd, "..", `${path.basename(rd)}-b-copy`);
  writeFileSync(bCopy, bodyB);
  t.after(() => rmSync(bCopy, { force: true }));
  const stub = installSwapOnFirstTouch(abs, () => { unlinkSync(abs); symlinkSync(bCopy, abs); });
  t.after(() => stub.restore());
  const fired = () => {
    assert.ok(stub.fired && stub.calls >= 1, "the swap stub fired for the target path");
    assert.ok(lstatSync(abs).isSymbolicLink(), "the path changed kind after the call");
  };
  return { rd, held, stub, fired };
}

test("diffAgainstManifest: run-ledger.json swapped for a symlink after the look reads as symlink swapped, never digest-verified", (t) => {
  const c = swapCase(t, "run-ledger.json", '{"run":"B"}', '{"run":"TAMPERED-A"}');
  const diffs = diffAgainstManifest(c.rd, c.held);
  c.fired();
  assert.deepEqual(diffs, ["run-ledger.json (symlink swapped)"]);
});

test("diffAgainstManifest: a corrective/ sub-leaf swapped for a symlink after the look is named", (t) => {
  const c = swapCase(t, path.join("corrective", "c1.json"), '{"op":"B"}', '{"op":"TAMPERED-A"}');
  const diffs = diffAgainstManifest(c.rd, c.held);
  c.fired();
  assert.deepEqual(diffs, [path.join("corrective", "c1.json")]);
});

test("diffAgainstManifest: events.jsonl swapped for a symlink after the look reads as symlink swapped", (t) => {
  const c = swapCase(t, "events.jsonl", '{"seq":0}\n', '{"seq":9}\n');
  const diffs = diffAgainstManifest(c.rd, c.held);
  c.fired();
  assert.deepEqual(diffs, ["events.jsonl (symlink swapped)"]);
});

test("a FIFO at a member path makes buildManifest throw naming the path, and snapshot exit 2, without hanging", (t) => {
  const rd = evidenceDir();
  t.after(() => rmSync(rd, { recursive: true, force: true }));
  unlinkSync(path.join(rd, "run-ledger.json"));
  execFileSync("mkfifo", [path.join(rd, "run-ledger.json")]);
  const lib = require.resolve("../plugin/skills/faff/bin/lib/integrity-digest.js");
  const direct = spawnSync(process.execPath, ["-e", `try { require(${JSON.stringify(lib)}).buildManifest(process.argv[1], "FAFF-9", true); console.log("built"); } catch (e) { console.log("threw " + e.message); }`, rd], { timeout: 20000, encoding: "utf8" });
  assert.match(direct.stdout, /^threw .*run-ledger\.json.* not a regular file/);
  const cli = faffTimed(["integrity-digest", "snapshot", "--run-dir", rd, "--issue", "FAFF-9", "--events"]);
  assert.equal(cli.status, 2, cli.stderr);
  assert.equal(cli.stdout, "");
});

test("verify --record-result over a held manifest when a member became a FIFO records verification-unavailable and exits 2", (t) => {
  const rd = evidenceDir();
  t.after(() => rmSync(rd, { recursive: true, force: true }));
  const held = buildManifest(rd, "FAFF-9", true);
  unlinkSync(path.join(rd, "run-ledger.json"));
  execFileSync("mkfifo", [path.join(rd, "run-ledger.json")]);
  const verdictPath = path.join(rd, "FAFF-9", "custody-verdict.json");
  const r = faffTimed(["integrity-digest", "verify", "--run-dir", rd, "--issue", "FAFF-9", "--events", "--manifest", "-",
    "--issue-context", "FAFF-9", "--merge-state", "pre-merge", "--record-result", verdictPath], JSON.stringify(held));
  assert.equal(r.status, 2, r.stderr);
  const rec = JSON.parse(readFileSync(verdictPath, "utf8"));
  assert.equal(rec.classification, "verification-unavailable");
  assert.match(rec.detail, /run-ledger\.json/);
});

test("a stable tree's snapshot is unchanged by the leaf read: plain, events, symlink and directory members keep their record shapes", (t) => {
  const rd = evidenceDir();
  t.after(() => rmSync(rd, { recursive: true, force: true }));
  writeFileSync(path.join(rd, "corrective", "real.json"), "{}");
  symlinkSync(path.join(rd, "corrective", "real.json"), path.join(rd, "corrective", "link.json"));
  const m = buildManifest(rd, "FAFF-9", true);
  const h = (b) => createHash("sha256").update(b).digest("hex");
  assert.deepEqual(m, {
    version: "d1", grain: "per-issue",
    members: {
      "run-ledger.json": { present: true, sha256: h('{"run":"x"}') },
      corrective: { present: true, dir: true, files: {
        "c1.json": { sha256: h('{"op":"park"}') },
        "link.json": { symlink: true, target: path.join(rd, "corrective", "real.json") },
        "real.json": { sha256: h("{}") },
      } },
      "FAFF-9/ac-checklist.json": { present: true, sha256: h('{"all_verified":true}') },
      "FAFF-9/review-verdict.json": { present: false },
      "FAFF-9/holdout.json": { present: false },
      "FAFF-9/human-only-acs.json": { present: false },
      "FAFF-9/review-acceptance.json": { present: false },
      "FAFF-9/ac-exception-ratification.json": { present: false },
      "FAFF-9/ac-tool-evidence.json": { present: false },
      "FAFF-9/merge-record.json": { present: false },
      "FAFF-9/post-merge-verification.json": { present: false },
      "FAFF-9/delivery-scope.json": { present: false },
      "FAFF-9/spec-commit.json": { present: false },
      "events.jsonl": { present: true, events: { length: 10, prefix_sha256: h('{"seq":0}\n') } },
    },
  });
});

test('delivery scope and spec custody bytes enter snapshots and independently detect tampering', () => {
  const rd=evidenceDir();
  try {
    const absent=snap(rd);
    assert.equal(absent.code,0,absent.stderr);
    for(const name of ['delivery-scope.json','spec-commit.json'])assert.equal(JSON.parse(absent.stdout).members['FAFF-9/'+name]?.present,false,name);
    assert.equal(verify(rd,absent.stdout).code,0);
    for(const name of ['delivery-scope.json','spec-commit.json'])writeFileSync(path.join(rd,'FAFF-9',name),'original bytes\n');
    const bound=snap(rd);assert.equal(bound.code,0,bound.stderr);
    assert.equal(verify(rd,bound.stdout).code,0);
    for(const name of ['delivery-scope.json','spec-commit.json']) {
      const file=path.join(rd,'FAFF-9',name);writeFileSync(file,'changed bytes\n');
      const result=verify(rd,bound.stdout);assert.equal(result.code,1,result.stderr);
      assert.match(result.stdout,/tampered/);assert.ok(result.stdout.includes(name));
      writeFileSync(file,'original bytes\n');assert.equal(verify(rd,bound.stdout).code,0);
    }
  } finally {rmSync(rd,{recursive:true,force:true});}
});

// --- The module's former --selftest, one test per check (FAFF-1419) ----------------------------------------
// The self-test ran its checks in turn over one run directory, tampering with it and putting it back. Each test
// below that reads a run directory builds its own copy and the manifest held over it, then makes only the
// tamper its own check needs. Test names are the labels the self-test printed.

// The run directory those checks shared (the evidence set plus a per-issue review verdict and holdout, which
// evidenceDir() leaves out) and the manifest held over it. The directory is removed after the test.
function heldRunDir(t) {
  const rd = mkdtempSync(path.join(tmpdir(), "faff-idig-"));
  t.after(() => rmSync(rd, { recursive: true, force: true }));
  const iss = "FAFF-9";
  writeFileSync(path.join(rd, "run-ledger.json"), '{"run":"x"}');
  mkdirSync(path.join(rd, "corrective"), { recursive: true });
  writeFileSync(path.join(rd, "corrective", "c1.json"), '{"op":"park"}');
  mkdirSync(path.join(rd, iss), { recursive: true });
  writeFileSync(path.join(rd, iss, "ac-checklist.json"), '{"all_verified":true}');
  writeFileSync(path.join(rd, iss, "review-verdict.json"), '{"signal":"pass"}');
  writeFileSync(path.join(rd, iss, "holdout.json"), '{"aggregate":"meets-spec"}');
  writeFileSync(path.join(rd, "events.jsonl"), '{"seq":0}\n');
  return { rd, iss, man: buildManifest(rd, iss, true) };
}

// A same-uid lane replaces a member file with a symlink to a file of its own. Returns the function that puts the
// regular file back and removes the external one.
function swapLedgerForSymlink(t, rd) {
  const ext = path.join(tmpdir(), "faff-idig-ext-" + process.pid);
  t.after(() => rmSync(ext, { force: true }));
  writeFileSync(ext, '{"run":"x"}'); // identical content to the original run-ledger.json
  rmSync(path.join(rd, "run-ledger.json")); symlinkSync(ext, path.join(rd, "run-ledger.json"));
  return () => { rmSync(path.join(rd, "run-ledger.json")); writeFileSync(path.join(rd, "run-ledger.json"), '{"run":"x"}'); rmSync(ext); };
}

test("snapshot: manifest version+grain", (t) => {
  const { man } = heldRunDir(t);
  assert.equal(man.version, "d1");
  assert.equal(man.grain, "per-issue");
});

test("snapshot: run-ledger.json hashed", (t) => {
  const { man } = heldRunDir(t);
  assert.ok(man.members["run-ledger.json"]);
  assert.ok(man.members["run-ledger.json"].sha256);
});

test("snapshot: corrective/ dir per-file digest", (t) => {
  const { man } = heldRunDir(t);
  assert.ok(man.members["corrective"]);
  assert.ok(man.members["corrective"].dir);
  assert.ok(man.members["corrective"].files["c1.json"]);
});

test("snapshot: events.jsonl recorded as {length, prefix_sha256}", (t) => {
  const { man } = heldRunDir(t);
  assert.ok(man.members["events.jsonl"].events);
  assert.equal(man.members["events.jsonl"].events.length, 10);
});

test("verify: clean round-trip → no diffs (digest-verified)", (t) => {
  const { rd, man } = heldRunDir(t);
  assert.equal(diffAgainstManifest(rd, man).length, 0);
});

test("verify: edited run-ledger.json → named tampered", (t) => {
  const { rd, man } = heldRunDir(t);
  writeFileSync(path.join(rd, "run-ledger.json"), '{"run":"TAMPERED"}');
  assert.ok(diffAgainstManifest(rd, man).includes("run-ledger.json"));
});

test("verify: edited corrective/c1.json → named the sub-path", (t) => {
  const { rd, man } = heldRunDir(t);
  writeFileSync(path.join(rd, "corrective", "c1.json"), '{"op":"forbid-surface"}');
  assert.ok(diffAgainstManifest(rd, man).includes(path.join("corrective", "c1.json")));
});

test("verify: added corrective/c2.json → named added", (t) => {
  const { rd, man } = heldRunDir(t);
  writeFileSync(path.join(rd, "corrective", "c2.json"), '{"op":"x"}');
  assert.ok(diffAgainstManifest(rd, man).some((d) => d.includes("c2.json") && d.includes("added")));
});

// events.jsonl: a legitimate append is not tampering; a truncation and a rewritten prefix are.
test("verify: events.jsonl append → still digest-verified (prefix preserved)", (t) => {
  const { rd, man } = heldRunDir(t);
  appendFileSync(path.join(rd, "events.jsonl"), '{"seq":1}\n');
  assert.equal(diffAgainstManifest(rd, man).length, 0);
});

test("verify: truncated events.jsonl → tampered", (t) => {
  const { rd, man } = heldRunDir(t);
  writeFileSync(path.join(rd, "events.jsonl"), '{"se');
  assert.ok(diffAgainstManifest(rd, man).some((d) => d.startsWith("events.jsonl") && d.includes("truncated")));
});

test("verify: rewritten events.jsonl prefix → tampered", (t) => {
  const { rd, man } = heldRunDir(t);
  writeFileSync(path.join(rd, "events.jsonl"), '{"XXX":9}\n{"seq":1}\n');
  assert.ok(diffAgainstManifest(rd, man).some((d) => d.startsWith("events.jsonl") && d.includes("prefix rewritten")));
});

test("verify: removed holdout.json → named disappeared", (t) => {
  const { rd, iss, man } = heldRunDir(t);
  rmSync(path.join(rd, iss, "holdout.json"));
  assert.ok(diffAgainstManifest(rd, man).some((d) => d.includes("holdout.json") && d.includes("disappeared")));
});

// The swap must be detected without following the link, even when the link target holds identical content.
test("verify: file→symlink swap (even to identical content) → tampered (never followed)", (t) => {
  const { rd, man } = heldRunDir(t);
  swapLedgerForSymlink(t, rd);
  assert.ok(diffAgainstManifest(rd, man).some((d) => d.startsWith("run-ledger.json") && d.includes("symlink")));
});

// The self-test put the ledger back after its swap check and before this one, so this test makes the same swap
// and put-back first.
test("verify: restored → clean again", (t) => {
  const { rd, man } = heldRunDir(t);
  const restore = swapLedgerForSymlink(t, rd);
  restore();
  assert.equal(diffAgainstManifest(rd, man).length, 0);
});

test("rebaseline: an absolute --written-path under runDir normalizes to its runDir-relative rel", (t) => {
  const { rd } = heldRunDir(t);
  const absWritten = path.join(rd, "corrective", "c1.json");
  assert.equal(normalizeWrittenRel(rd, absWritten), path.join("corrective", "c1.json"));
});

test("rebaseline: a --written-path escaping runDir is rejected", (t) => {
  const { rd } = heldRunDir(t);
  assert.equal(normalizeWrittenRel(rd, "../../etc/passwd"), null);
});

test("verify: a manifest member escaping runDir (..) is rejected, never read", (t) => {
  const { rd } = heldRunDir(t);
  const evil = { version: "d1", grain: "run", members: { "../../../etc/passwd": { present: true, sha256: "0".repeat(64) } } };
  assert.ok(diffAgainstManifest(rd, evil).some((d) => d.includes("invalid member path")));
});

test("resolved hasher bin is absolute and a member of SHA256_CANDIDATES (never PATH)", () => {
  const resolved = resolveHasher();
  assert.ok(path.isAbsolute(resolved.bin));
  assert.ok(SHA256_CANDIDATES.includes(resolved));
});

test("every candidate bin is an absolute path", () => {
  assert.ok(SHA256_CANDIDATES.every((c) => path.isAbsolute(c.bin)));
});

test("resolveHasher with an all-missing injected list throws the no-candidate message", () => {
  assert.throws(
    () => resolveHasher([{ bin: "/nonexistent/sha256sum", args: [] }, { bin: "/also/missing/shasum", args: ["-a", "256"] }]),
    { message: /no SHA-256 tool found \(tried / },
  );
});

// The module's code, comments stripped, never names the mount-asserted symbols. The needles are built from
// fragments so that a search for either name does not land on this test.
test("trust-class boundary: no mount-asserted symbol reference in code", () => {
  const code = readFileSync(require.resolve("../plugin/skills/faff/bin/lib/integrity-digest.js"), "utf8").replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, "");
  const mountEnv = ["FAFF", "INTEGRITY", "BOUNDARY"].join("_");
  const gateFn = "integrity" + "Gate";
  assert.ok(!code.includes(mountEnv));
  assert.ok(!code.includes(gateFn));
});
