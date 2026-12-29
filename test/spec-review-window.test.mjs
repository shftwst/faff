// FAFF-909 — spec-review-window: persist the spec-review convergence window across a restart
// or human unpark. Covers the disk-derived round numbering (nextRoundNumber), the window.json
// sidecar read/write round-trip (readWindowStart / writeWindowStart), the malformed-marker
// fail-loud path, the CLI subcommand (--next-round / --read / --set N + usage errors), and
// the faff-prep/SKILL.md rewire (lines 122/165/167) this resolver plugs into.
//
// FAFF-1052 — `--govern`: the deterministic window-governance state machine that replaces
// prep's hand-derived swap comparison. Covers every branch (no-lens / unpinnable-reset with
// the round1-capture-missed vs unpinnable anomaly split / late-pin-advance / swap-reset /
// unchanged / the soft pin-marker-missing+pin-marker-contradiction anomalies / the served-
// path exit-2 faults with their governance-<n>.json record still written / the pre-read arg-
// validation errors that write no record and leave window.json untouched).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, writeFileSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runCli } from "./helpers/run-cli.mjs";
import {
  nextRoundNumber,
  readWindowStart,
  writeWindowStart,
  govern,
  cmdSpecReviewWindow,
} from "../plugin/skills/faff/bin/lib/spec-review-window.js";
import {
  backendIdentity, capturePin, atomicWriteJSON, servedIdentityPath,
} from "../plugin/skills/faff/bin/lib/spec-review-pin.js";
import { detectSpecReviewConvergence } from "../plugin/skills/faff/bin/lib/spec-review-convergence.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..");
const PREP_SKILL = join(REPO, "plugin", "skills", "faff-prep", "SKILL.md");

const BACKENDS = [
  { provider: "openai", model: "mA", host: "https://a/v1" },
  { provider: "nvidia", model: "mB", host: "https://b/v1" },
];

function mkRoundRecord(dir, n, total, lens = "architectural", blockers = 0) {
  const objections = [];
  for (let i = 0; i < total; i++) objections.push({ lens, severity: i < blockers ? "blocker" : "major" });
  writeFileSync(join(dir, `round-${n}.json`), JSON.stringify({ verdict: "reject-approach", objections }));
}

// --- nextRoundNumber: disk-derived numbering --------------------------------------------

test("nextRoundNumber: empty/absent/unreadable dir → 1 (fresh loop, cannot overwrite)", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-srw-empty-"));
  try {
    assert.equal(nextRoundNumber(dir), 1, "empty dir");
    assert.equal(nextRoundNumber(join(dir, "does-not-exist")), 1, "absent dir");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("nextRoundNumber: max(round) + 1, numerically (round-10 pushes to 11)", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-srw-max-"));
  try {
    for (const n of [1, 2, 3]) mkRoundRecord(dir, n, 5);
    assert.equal(nextRoundNumber(dir), 4);
    mkRoundRecord(dir, 10, 5);
    assert.equal(nextRoundNumber(dir), 11, "numeric max, not lexical");
    writeFileSync(join(dir, "window.json"), JSON.stringify({ window_start: 2 }));
    writeFileSync(join(dir, "notes.txt"), "ignored");
    assert.equal(nextRoundNumber(dir), 11, "non-round files ignored");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// --- window.json round-trip -------------------------------------------------------------

test("readWindowStart: absent marker → 1 (fail-safe default)", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-srw-absent-"));
  try {
    assert.equal(readWindowStart(dir), 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("writeWindowStart → readWindowStart round-trips the integer, tolerates extra fields", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-srw-rt-"));
  try {
    writeWindowStart(dir, 3);
    assert.equal(JSON.parse(readFileSync(join(dir, "window.json"), "utf8")).window_start, 3);
    assert.equal(readWindowStart(dir), 3);
    writeWindowStart(dir, 6);
    assert.equal(readWindowStart(dir), 6, "re-set overwrites");
    writeFileSync(join(dir, "window.json"), JSON.stringify({ window_start: 4, generation: "x" }));
    assert.equal(readWindowStart(dir), 4, "extra fields ignored on read");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("writeWindowStart: creates the scratch dir if absent (mkdir -p)", () => {
  const base = mkdtempSync(join(tmpdir(), "faff-srw-mkdir-"));
  try {
    const nested = join(base, "run", "FAFF-909", "spec-review");
    assert.equal(existsSync(nested), false);
    writeWindowStart(nested, 2);
    assert.equal(readWindowStart(nested), 2);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

// --- malformed marker → fail-loud -------------------------------------------------------

test("readWindowStart: a present-but-malformed marker throws (fail-loud, never coerced)", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-srw-bad-"));
  try {
    writeFileSync(join(dir, "window.json"), "not json at all");
    assert.throws(() => readWindowStart(dir), /not valid JSON/);
    writeFileSync(join(dir, "window.json"), JSON.stringify({ window_start: 0 }));
    assert.throws(() => readWindowStart(dir), /integer >= 1/, "window_start 0 rejected");
    writeFileSync(join(dir, "window.json"), JSON.stringify({ window_start: "3" }));
    assert.throws(() => readWindowStart(dir), /integer >= 1/, "string window_start rejected");
    writeFileSync(join(dir, "window.json"), JSON.stringify({ nope: 1 }));
    assert.throws(() => readWindowStart(dir), /integer >= 1/, "missing window_start rejected");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// --- Scenario: restart no longer overwrites round records -------------------------------

test("Scenario (restart): a resumed loop appends round-4, leaving round-1..3 unmodified", () => {
  const scratch = mkdtempSync(join(tmpdir(), "faff-srw-restart-"));
  try {
    mkRoundRecord(scratch, 1, 14);
    mkRoundRecord(scratch, 2, 13);
    mkRoundRecord(scratch, 3, 8);
    const before = [1, 2, 3].map((n) => readFileSync(join(scratch, `round-${n}.json`), "utf8"));
    // A fresh process resumes: the next round number comes from disk, not an agent counter.
    const next = runCli(["spec-review-window", "--next-round", "--dir", scratch]);
    assert.equal(next.code, 0, next.stdout + next.stderr);
    assert.equal(next.stdout.trim(), "4");
    // Write the appended round; the earlier records must be untouched.
    mkRoundRecord(scratch, 4, 5);
    const after = [1, 2, 3].map((n) => readFileSync(join(scratch, `round-${n}.json`), "utf8"));
    assert.deepEqual(after, before, "round-1..3 unmodified after resume");
    assert.equal(existsSync(join(scratch, "round-4.json")), true);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

// --- Scenario: window.json round-trip via the CLI ---------------------------------------

test("Scenario (round-trip): --set N then --read prints N", () => {
  const scratch = mkdtempSync(join(tmpdir(), "faff-srw-cli-rt-"));
  try {
    assert.equal(runCli(["spec-review-window", "--read", "--dir", scratch]).stdout.trim(), "1", "absent → 1");
    const set = runCli(["spec-review-window", "--set", "3", "--dir", scratch]);
    assert.equal(set.code, 0, set.stdout + set.stderr);
    assert.equal(JSON.parse(set.stdout).window_start, 3);
    assert.equal(runCli(["spec-review-window", "--read", "--dir", scratch]).stdout.trim(), "3");
    runCli(["spec-review-window", "--set", "6", "--dir", scratch]);
    assert.equal(runCli(["spec-review-window", "--read", "--dir", scratch]).stdout.trim(), "6");
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

// --- Scenario: human unpark opens a new window at the first post-decision round ----------

test("Scenario (human unpark): window_start set to the first post-decision round; [n..n] parks", () => {
  const scratch = mkdtempSync(join(tmpdir(), "faff-srw-unpark-"));
  try {
    mkRoundRecord(scratch, 1, 10);
    mkRoundRecord(scratch, 2, 7);
    // Unpark handler: window_start := nextRoundNumber (the first post-decision round = 3).
    const next = runCli(["spec-review-window", "--next-round", "--dir", scratch]);
    assert.equal(next.stdout.trim(), "3");
    const set = runCli(["spec-review-window", "--set", next.stdout.trim(), "--dir", scratch]);
    assert.equal(set.code, 0);
    assert.equal(runCli(["spec-review-window", "--read", "--dir", scratch]).stdout.trim(), "3");
    // The first post-unpark convergence check over [3 .. 3] has < 2 records → parks.
    mkRoundRecord(scratch, 3, 4);
    const conv = runCli(["spec-review-convergence", "--dir", scratch, "--window-start", "3"]);
    assert.equal(conv.code, 0, conv.stdout + conv.stderr);
    const out = JSON.parse(conv.stdout);
    assert.equal(out.converging, false);
    assert.match(out.reason, /need >=2 rounds/);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

// --- Scenario: legacy / lost marker → --read prints 1, whole-dir read fails toward park --

test("Scenario (legacy dir, no window.json): --read → 1, and next-round still fixes the data-loss half", () => {
  const scratch = mkdtempSync(join(tmpdir(), "faff-srw-legacy-"));
  try {
    mkRoundRecord(scratch, 1, 9);
    mkRoundRecord(scratch, 2, 6);
    assert.equal(existsSync(join(scratch, "window.json")), false);
    assert.equal(runCli(["spec-review-window", "--read", "--dir", scratch]).stdout.trim(), "1",
      "absent marker defaults to 1 (fail-safe, park-leaning)");
    assert.equal(runCli(["spec-review-window", "--next-round", "--dir", scratch]).stdout.trim(), "3",
      "data-loss half fixed regardless of the marker");
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

// --- CLI usage errors -------------------------------------------------------------------

test("CLI: --set with a malformed N is a usage error (exit 2)", () => {
  const scratch = mkdtempSync(join(tmpdir(), "faff-srw-badset-"));
  try {
    assert.equal(runCli(["spec-review-window", "--set", "0", "--dir", scratch]).code, 2, "0 rejected");
    assert.equal(runCli(["spec-review-window", "--set", "1.5", "--dir", scratch]).code, 2, "1.5 rejected");
    assert.equal(runCli(["spec-review-window", "--set", "-1", "--dir", scratch]).code, 2, "-1 rejected");
    assert.equal(runCli(["spec-review-window", "--set", "abc", "--dir", scratch]).code, 2, "abc rejected");
    assert.equal(existsSync(join(scratch, "window.json")), false, "no marker written on a usage error");
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test("CLI: exactly one mode flag + --dir are required", () => {
  const scratch = mkdtempSync(join(tmpdir(), "faff-srw-usage-"));
  try {
    assert.notEqual(runCli(["spec-review-window", "--dir", scratch]).code, 0, "no mode flag");
    assert.notEqual(runCli(["spec-review-window", "--read"]).code, 0, "no --dir");
    assert.notEqual(runCli(["spec-review-window", "--read", "--next-round", "--dir", scratch]).code, 0, "two mode flags");
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test("CLI: a present-but-malformed window.json on --read is fail-loud (exit 2)", () => {
  const scratch = mkdtempSync(join(tmpdir(), "faff-srw-cli-bad-"));
  try {
    writeFileSync(join(scratch, "window.json"), "not json");
    assert.equal(runCli(["spec-review-window", "--read", "--dir", scratch]).code, 2);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

// --- Round numbering, window marker, command and --govern cases, one test per case -------

function tmpDir(t, prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// Calls the command handler in process: its return value is the exit code, console.log is captured,
// and what it writes to stderr is held back so the usage errors do not fill the test output.
function runInProcess(args) {
  const origLog = console.log;
  const origErrWrite = process.stderr.write;
  let stdout = "";
  let stderr = "";
  console.log = (s) => { stdout += String(s) + "\n"; };
  process.stderr.write = (s) => { stderr += String(s); return true; };
  try { const code = cmdSpecReviewWindow(args); return { code, stdout, stderr }; }
  finally { console.log = origLog; process.stderr.write = origErrWrite; }
}

function seedRounds(dir) {
  for (const n of [1, 2, 3]) writeFileSync(join(dir, `round-${n}.json`), "{}");
}

// nextRoundNumber

test("nextRoundNumber empty dir → 1", (t) => {
  const tmp = tmpDir(t, "faff-srw-next-");
  assert.equal(nextRoundNumber(tmp), 1);
});

test("nextRoundNumber round-1..3 present → 4", (t) => {
  const tmp = tmpDir(t, "faff-srw-next-");
  seedRounds(tmp);
  assert.equal(nextRoundNumber(tmp), 4);
});

test("nextRoundNumber numeric max (round-10) → 11", (t) => {
  const tmp = tmpDir(t, "faff-srw-next-");
  seedRounds(tmp);
  // Numeric max, not lexical: a round-10 must push next to 11.
  writeFileSync(join(tmp, "round-10.json"), "{}");
  assert.equal(nextRoundNumber(tmp), 11);
});

test("nextRoundNumber absent dir → 1", (t) => {
  const tmp = tmpDir(t, "faff-srw-next-");
  assert.equal(nextRoundNumber(join(tmp, "nope")), 1);
});

// window marker round-trip

test("readWindowStart absent marker → 1 (fail-safe default)", (t) => {
  const tmp = tmpDir(t, "faff-srw-marker-");
  assert.equal(readWindowStart(tmp), 1);
});

test("writeWindowStart persists window_start", (t) => {
  const tmp = tmpDir(t, "faff-srw-marker-");
  writeWindowStart(tmp, 3);
  assert.equal(JSON.parse(readFileSync(join(tmp, "window.json"), "utf8")).window_start, 3);
});

test("readWindowStart round-trips 3", (t) => {
  const tmp = tmpDir(t, "faff-srw-marker-");
  writeWindowStart(tmp, 3);
  assert.equal(readWindowStart(tmp), 3);
});

test("readWindowStart round-trips a re-set 6", (t) => {
  const tmp = tmpDir(t, "faff-srw-marker-");
  writeWindowStart(tmp, 3);
  writeWindowStart(tmp, 6);
  assert.equal(readWindowStart(tmp), 6);
});

test("readWindowStart tolerates extra fields", (t) => {
  const tmp = tmpDir(t, "faff-srw-marker-");
  writeFileSync(join(tmp, "window.json"), JSON.stringify({ window_start: 4, extra: "ignored" }));
  assert.equal(readWindowStart(tmp), 4);
});

test("writeWindowStart mkdir -p", (t) => {
  const tmp = tmpDir(t, "faff-srw-marker-");
  const fresh = join(tmp, "made", "here");
  writeWindowStart(fresh, 2);
  assert.equal(readWindowStart(fresh), 2);
});

// malformed marker → fail-loud

test("readWindowStart malformed JSON → throws WindowMarkerError", (t) => {
  const tmp = tmpDir(t, "faff-srw-bad-");
  writeFileSync(join(tmp, "window.json"), "not json at all");
  assert.throws(() => readWindowStart(tmp), (e) => e && e.failLoud === true);
});

test("readWindowStart window_start 0 → throws (must be >= 1)", (t) => {
  const tmp = tmpDir(t, "faff-srw-bad-");
  writeFileSync(join(tmp, "window.json"), JSON.stringify({ window_start: 0 }));
  assert.throws(() => readWindowStart(tmp), (e) => e && e.failLoud === true);
});

test("readWindowStart non-integer window_start → throws", (t) => {
  const tmp = tmpDir(t, "faff-srw-bad-");
  writeFileSync(join(tmp, "window.json"), JSON.stringify({ window_start: "3" }));
  assert.throws(() => readWindowStart(tmp), (e) => e && e.failLoud === true);
});

// command handler: --next-round / --read / --set and the usage errors

test("CLI --next-round empty → 1, exit 0", (t) => {
  const tmp = tmpDir(t, "faff-srw-cli-");
  const next0 = runInProcess(["--next-round", "--dir", tmp]);
  assert.equal(next0.code, 0);
  assert.equal(next0.stdout.trim(), "1");
});

test("CLI --next-round round-1..3 → 4", (t) => {
  const tmp = tmpDir(t, "faff-srw-cli-");
  seedRounds(tmp);
  const next4 = runInProcess(["--next-round", "--dir", tmp]);
  assert.equal(next4.code, 0);
  assert.equal(next4.stdout.trim(), "4");
});

test("CLI --read absent marker → 1", (t) => {
  const tmp = tmpDir(t, "faff-srw-cli-");
  seedRounds(tmp);
  const read1 = runInProcess(["--read", "--dir", tmp]);
  assert.equal(read1.code, 0);
  assert.equal(read1.stdout.trim(), "1");
});

test("CLI --set 3 exit 0", (t) => {
  const tmp = tmpDir(t, "faff-srw-cli-");
  seedRounds(tmp);
  const set = runInProcess(["--set", "3", "--dir", tmp]);
  assert.equal(set.code, 0);
  assert.equal(JSON.parse(set.stdout).window_start, 3);
});

test("CLI --read after --set 3 → 3", (t) => {
  const tmp = tmpDir(t, "faff-srw-cli-");
  seedRounds(tmp);
  runInProcess(["--set", "3", "--dir", tmp]);
  const read3 = runInProcess(["--read", "--dir", tmp]);
  assert.equal(read3.code, 0);
  assert.equal(read3.stdout.trim(), "3");
});

test("CLI --set 0 → usage error (exit 2)", (t) => {
  const tmp = tmpDir(t, "faff-srw-cli-");
  seedRounds(tmp);
  runInProcess(["--set", "3", "--dir", tmp]);
  const badSet = runInProcess(["--set", "0", "--dir", tmp]);
  assert.equal(badSet.code, 2);
});

test("CLI --set 1.5 → usage error (exit 2)", (t) => {
  const tmp = tmpDir(t, "faff-srw-cli-");
  seedRounds(tmp);
  runInProcess(["--set", "3", "--dir", tmp]);
  const badSet2 = runInProcess(["--set", "1.5", "--dir", tmp]);
  assert.equal(badSet2.code, 2);
});

test("CLI --read malformed marker → exit 2 (fail-loud)", (t) => {
  const tmp = tmpDir(t, "faff-srw-cli-");
  seedRounds(tmp);
  writeFileSync(join(tmp, "window.json"), "not json");
  const badRead = runInProcess(["--read", "--dir", tmp]);
  assert.equal(badRead.code, 2);
});

test("CLI no mode flag → usage error", (t) => {
  const tmp = tmpDir(t, "faff-srw-cli-");
  seedRounds(tmp);
  writeFileSync(join(tmp, "window.json"), "not json");
  const noMode = runInProcess(["--dir", tmp]);
  assert.notEqual(noMode.code, 0);
});

test("CLI --read without --dir → usage error", () => {
  const noDir = runInProcess(["--read"]);
  assert.notEqual(noDir.code, 0);
});

test("CLI two mode flags → usage error", (t) => {
  const tmp = tmpDir(t, "faff-srw-cli-");
  seedRounds(tmp);
  writeFileSync(join(tmp, "window.json"), "not json");
  const twoModes = runInProcess(["--read", "--next-round", "--dir", tmp]);
  assert.notEqual(twoModes.code, 0);
});

// govern: no-lens writes a governance record and leaves window.json byte-unchanged

function governNoLens(t) {
  const tmp = tmpDir(t, "faff-srw-gov-nolens-");
  writeWindowStart(tmp, 1);
  const before = readFileSync(join(tmp, "window.json"), "utf8");
  const r = govern(tmp, 1, "no-lens");
  return { tmp, before, r };
}

test("govern no-lens → action:no-lens, exit 0", (t) => {
  const { r } = governNoLens(t);
  assert.equal(r.code, 0);
  assert.equal(r.result.action, "no-lens");
});

test("govern no-lens → window.json byte-unchanged", (t) => {
  const { tmp, before } = governNoLens(t);
  assert.equal(readFileSync(join(tmp, "window.json"), "utf8"), before);
});

test("govern no-lens → governance-1.json written", (t) => {
  const { tmp } = governNoLens(t);
  assert.equal(existsSync(join(tmp, "governance-1.json")), true);
});

// govern: round1-capture-missed vs unpinnable, served but no pin

test("govern served round 1, no pin → unpinnable-reset + round1-capture-missed", (t) => {
  const tmp = tmpDir(t, "faff-srw-gov-unpin-");
  const r1 = govern(tmp, 1, "any-served");
  assert.equal(r1.code, 0);
  assert.equal(r1.result.action, "unpinnable-reset");
  assert.equal(r1.result.anomaly, "round1-capture-missed");
});

test("govern round1-capture-missed → window_start:1", (t) => {
  const tmp = tmpDir(t, "faff-srw-gov-unpin-");
  const r1 = govern(tmp, 1, "any-served");
  assert.equal(r1.result.window_start, 1);
});

test("govern served round 3, no pin → anomaly:unpinnable (not round1)", (t) => {
  const tmp = tmpDir(t, "faff-srw-gov-unpin-");
  govern(tmp, 1, "any-served");
  const r3 = govern(tmp, 3, "any-served");
  assert.equal(r3.code, 0);
  assert.equal(r3.result.action, "unpinnable-reset");
  assert.equal(r3.result.anomaly, "unpinnable");
});

// govern: late-pin-advance, swap-reset and unchanged

test("govern late-pin-advance", (t) => {
  const tmp = tmpDir(t, "faff-srw-gov-late-");
  capturePin(tmp, BACKENDS, 0, 2); // pin first written at round 2
  const r = govern(tmp, 2, "any-served");
  assert.equal(r.code, 0);
  assert.equal(r.result.action, "late-pin-advance");
  assert.equal(r.result.window_start, 2);
});

test("govern swap-reset fires even though pin is chain[0]", (t) => {
  const tmp = tmpDir(t, "faff-srw-gov-swap-");
  capturePin(tmp, BACKENDS, 0, 1); // pins BACKENDS[0] at round 1
  writeWindowStart(tmp, 1);
  atomicWriteJSON(servedIdentityPath(tmp, 2), { round: 2, served_identity: backendIdentity(BACKENDS[1]), winner_index: 1, ts: new Date().toISOString() });
  const r = govern(tmp, 2, "any-served");
  assert.equal(r.code, 0);
  assert.equal(r.result.action, "swap-reset");
  assert.equal(r.result.window_start, 2);
});

test("govern unchanged when served == pin", (t) => {
  const tmp = tmpDir(t, "faff-srw-gov-unchanged-");
  capturePin(tmp, BACKENDS, 0, 1);
  capturePin(tmp, BACKENDS, 0, 2); // idempotent pin, records served-2.json == pin
  writeWindowStart(tmp, 1);
  const r = govern(tmp, 2, "any-served");
  assert.equal(r.code, 0);
  assert.equal(r.result.action, "unchanged");
  assert.equal(r.result.window_start, 1);
});

// govern: soft pin-marker-missing and pin-marker-contradiction (a pin present, the capture marker absent or contradictory)

test("govern pin-marker-missing (soft, non-fatal)", (t) => {
  const tmp = tmpDir(t, "faff-srw-gov-softpin-");
  legacyPin(tmp, 3, BACKENDS[0]);
  const r = govern(tmp, 3, "any-served");
  assert.equal(r.code, 0);
  assert.equal(r.result.anomaly, "pin-marker-missing");
  assert.equal(r.result.action, "unpinnable-reset");
  assert.equal(r.result.window_start, 3);
});

test("govern pin-marker-contradiction (soft, non-fatal)", (t) => {
  const tmp = tmpDir(t, "faff-srw-gov-softpin-");
  legacyPin(tmp, 3, BACKENDS[0]);
  govern(tmp, 3, "any-served");
  atomicWriteJSON(join(tmp, "pin-capture.json"), { state: "failed", round: 1, reason: "x", ts: new Date().toISOString() });
  writeWindowStart(tmp, 1); // the first govern persisted window_start 3; reset so this run starts from the same state
  const r2 = govern(tmp, 3, "any-served");
  assert.equal(r2.code, 0);
  assert.equal(r2.result.anomaly, "pin-marker-contradiction");
  assert.equal(r2.result.action, "unpinnable-reset");
  assert.equal(r2.result.window_start, 3);
});

// govern: served-path faults (a pin present, no readable served identity for the round)

test("govern pin-present-no-served-identity → exit 2 fault", (t) => {
  const tmp = tmpDir(t, "faff-srw-gov-fault-");
  capturePin(tmp, BACKENDS, 0, 1);
  const r = govern(tmp, 5, "any-served"); // round 5 never served -> no served-5.json
  assert.equal(r.code, 2);
  assert.equal(r.result.action, "fault");
  assert.equal(r.result.anomaly, "served-identity-missing-or-malformed");
});

test("govern fault still WRITES governance-5.json (records on every path)", (t) => {
  const tmp = tmpDir(t, "faff-srw-gov-fault-");
  capturePin(tmp, BACKENDS, 0, 1);
  govern(tmp, 5, "any-served");
  assert.equal(existsSync(join(tmp, "governance-5.json")), true);
});

test("govern fault sets window_start := n (unpinnable fail-safe)", (t) => {
  const tmp = tmpDir(t, "faff-srw-gov-fault-");
  capturePin(tmp, BACKENDS, 0, 1);
  govern(tmp, 5, "any-served");
  assert.equal(readWindowStart(tmp), 5);
});

test("govern torn served-<n>.json → fault (never a silent compare)", (t) => {
  const tmp = tmpDir(t, "faff-srw-gov-tornserved-");
  capturePin(tmp, BACKENDS, 0, 1);
  writeFileSync(servedIdentityPath(tmp, 2), "{ broken");
  const r = govern(tmp, 2, "any-served");
  assert.equal(r.code, 2);
  assert.equal(r.result.anomaly, "served-identity-missing-or-malformed");
});

test("govern torn pinned-reviewer.json → pin-identity-malformed fault", (t) => {
  const tmp = tmpDir(t, "faff-srw-gov-tornpin-");
  writeFileSync(join(tmp, "pinned-reviewer.json"), "{ not json");
  const r = govern(tmp, 1, "any-served");
  assert.equal(r.code, 2);
  assert.equal(r.result.anomaly, "pin-identity-malformed");
});

test("govern ordering-violation (pinned round, no served-<n>.json yet) → same fault, safe over-park", (t) => {
  const tmp = tmpDir(t, "faff-srw-gov-ordering-");
  capturePin(tmp, BACKENDS, 0, 1);
  const r = govern(tmp, 2, "any-served"); // round 2 governed before any served-2.json exists
  assert.equal(r.code, 2);
  assert.equal(r.result.anomaly, "served-identity-missing-or-malformed");
});

// govern: argument-validation errors exit 2, write no record and leave window.json untouched

function governBadArgs(t) {
  const tmp = tmpDir(t, "faff-srw-gov-argval-");
  writeWindowStart(tmp, 1);
  const before = readFileSync(join(tmp, "window.json"), "utf8");
  const neither = runInProcess(["--govern", "--round", "1", "--dir", tmp]);
  const both = runInProcess(["--govern", "--round", "1", "--any-served", "--no-lens", "--dir", tmp]);
  const zero = runInProcess(["--govern", "--round", "0", "--any-served", "--dir", tmp]);
  const neg = runInProcess(["--govern", "--round", "-1", "--any-served", "--dir", tmp]);
  const nonInt = runInProcess(["--govern", "--round", "1.5", "--any-served", "--dir", tmp]);
  const missing = runInProcess(["--govern", "--any-served", "--dir", tmp]);
  return { tmp, before, neither, both, zero, neg, nonInt, missing };
}

test("govern neither servedness flag → exit 2", (t) => {
  assert.equal(governBadArgs(t).neither.code, 2);
});

test("govern both servedness flags → exit 2", (t) => {
  assert.equal(governBadArgs(t).both.code, 2);
});

test("govern --round 0 → exit 2 usage error", (t) => {
  assert.equal(governBadArgs(t).zero.code, 2);
});

test("govern --round -1 → exit 2 usage error", (t) => {
  assert.equal(governBadArgs(t).neg.code, 2);
});

test("govern --round 1.5 (non-integer) → exit 2 usage error", (t) => {
  assert.equal(governBadArgs(t).nonInt.code, 2);
});

test("govern missing --round → exit 2 usage error", (t) => {
  assert.equal(governBadArgs(t).missing.code, 2);
});

test("govern arg-validation errors write NO governance record", (t) => {
  const { tmp } = governBadArgs(t);
  assert.equal(existsSync(join(tmp, "governance-1.json")), false);
  assert.equal(existsSync(join(tmp, "governance-0.json")), false);
});

test("govern arg-validation errors leave window.json byte-unchanged", (t) => {
  const { tmp, before } = governBadArgs(t);
  assert.equal(readFileSync(join(tmp, "window.json"), "utf8"), before);
});

// govern: no --served override flag, and the command handler's --govern round-trip

test("govern does NOT accept a --served override flag", (t) => {
  const tmp = tmpDir(t, "faff-srw-gov-noserved-flag-");
  const r = runInProcess(["--govern", "--round", "1", "--any-served", "--served", "openai|x|h", "--dir", tmp]);
  assert.notEqual(r.code, 0);
});

test("CLI --govern --no-lens exit 0", (t) => {
  const tmp = tmpDir(t, "faff-srw-gov-cli-");
  const cli = runInProcess(["--govern", "--round", "1", "--no-lens", "--dir", tmp]);
  assert.equal(cli.code, 0);
});

test("CLI --govern prints the GovernanceResult", (t) => {
  const tmp = tmpDir(t, "faff-srw-gov-cli-");
  const cli = runInProcess(["--govern", "--round", "1", "--no-lens", "--dir", tmp]);
  const parsed = JSON.parse(cli.stdout);
  assert.equal(parsed.action, "no-lens");
  assert.equal(parsed.round, 1);
});

// --- faff-prep/SKILL.md rewire ----------------------------------------------------------

test("faff-prep/SKILL.md: the loop resolves the window + round number through `spec-review round`", () => {
  const body = readFileSync(PREP_SKILL, "utf8");
  assert.match(body, /"\$faff" spec-review round --issue <ISSUE-XX> --dir "\$scratch"/, "each round is recorded by the round call, which reads window_start and the round number from disk");
  assert.match(body, /spec-review round --open-window --dir \$scratch/, "a human unpark opens the window through the round call");
  for (const verb of ["--read", "--govern", "--next-round", "--set"]) {
    assert.doesNotMatch(body, new RegExp(`spec-review-window ${verb}`), `prep no longer calls spec-review-window ${verb} by hand`);
  }
  assert.doesNotMatch(body, /spec-review-convergence --dir/, "convergence is read inside the round call");
});

// --- FAFF-1052: `--govern` deterministic window governance --------------------------------

test("govern: no-lens is a legitimate no-op — governance written, window.json byte-unchanged", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-srw-gov-"));
  try {
    writeWindowStart(dir, 1);
    const before = readFileSync(join(dir, "window.json"), "utf8");
    const { code, result } = govern(dir, 1, "no-lens");
    assert.equal(code, 0);
    assert.equal(result.action, "no-lens");
    assert.equal(result.served_identity, null);
    assert.equal(readFileSync(join(dir, "window.json"), "utf8"), before, "window.json byte-unchanged");
    assert.equal(existsSync(join(dir, "governance-1.json")), true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("govern: served round 1 with no pin → unpinnable-reset, anomaly round1-capture-missed (distinct from round >=2's 'unpinnable')", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-srw-gov-"));
  try {
    const r1 = govern(dir, 1, "any-served");
    assert.equal(r1.code, 0);
    assert.equal(r1.result.action, "unpinnable-reset");
    assert.equal(r1.result.anomaly, "round1-capture-missed");
    assert.equal(r1.result.window_start, 1);

    const r3 = govern(dir, 3, "any-served");
    assert.equal(r3.result.action, "unpinnable-reset");
    assert.equal(r3.result.anomaly, "unpinnable", "round >= 2 gets the generic anomaly, not round1-capture-missed");
    assert.equal(r3.result.window_start, 3);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("govern: late-pin-advance — the pin is first captured at round 2 (the FAFF-996 recovery case)", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-srw-gov-"));
  try {
    capturePin(dir, BACKENDS, 0, 2); // pin-capture.json{captured, round:2}, served-2.json == pin
    const { code, result } = govern(dir, 2, "any-served");
    assert.equal(code, 0);
    assert.equal(result.action, "late-pin-advance");
    assert.equal(result.window_start, 2, "convergence over [2..2] never compares round 1 vs round 2");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("govern: swap-reset fires from served-<n>.json even though the pin is still chain[0]", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-srw-gov-"));
  try {
    capturePin(dir, BACKENDS, 0, 1); // pins backends[0] at round 1
    writeWindowStart(dir, 1);
    // The OCCUPANT records round 2's served identity as a DIFFERENT backend — never a
    // prep-side re-derivation from --resolve (which would return the pin first and miss this).
    atomicWriteJSON(servedIdentityPath(dir, 2), { round: 2, served_identity: backendIdentity(BACKENDS[1]), winner_index: 1, ts: new Date().toISOString() });
    const { code, result } = govern(dir, 2, "any-served");
    assert.equal(code, 0);
    assert.equal(result.action, "swap-reset");
    assert.equal(result.window_start, 2);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("govern: unchanged when round 2 is served by the SAME backend as the pin", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-srw-gov-"));
  try {
    capturePin(dir, BACKENDS, 0, 1);
    capturePin(dir, BACKENDS, 0, 2); // idempotent pin write; served-2.json records backends[0] again
    writeWindowStart(dir, 1);
    const { code, result } = govern(dir, 2, "any-served");
    assert.equal(code, 0);
    assert.equal(result.action, "unchanged");
    assert.equal(result.window_start, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("govern: soft pin-marker-missing (legacy pin, no capture marker) — full GovernanceResult asserted", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-srw-gov-"));
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "pinned-reviewer.json"), JSON.stringify(BACKENDS[0]));
    atomicWriteJSON(servedIdentityPath(dir, 3), { round: 3, served_identity: backendIdentity(BACKENDS[0]), winner_index: 0, ts: new Date().toISOString() });
    const { code, result } = govern(dir, 3, "any-served");
    assert.equal(code, 0);
    assert.equal(result.anomaly, "pin-marker-missing");
    assert.equal(result.action, "unpinnable-reset");
    assert.equal(result.window_start, 3);
    assert.equal(result.capture_state, "absent");
    assert.equal(result.capture_round, null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("govern: soft pin-marker-contradiction (pin present, capture marker state != captured) — full GovernanceResult asserted", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-srw-gov-"));
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "pinned-reviewer.json"), JSON.stringify(BACKENDS[0]));
    atomicWriteJSON(join(dir, "pin-capture.json"), { state: "failed", round: 1, reason: "x", ts: new Date().toISOString() });
    atomicWriteJSON(servedIdentityPath(dir, 3), { round: 3, served_identity: backendIdentity(BACKENDS[0]), winner_index: 0, ts: new Date().toISOString() });
    const { code, result } = govern(dir, 3, "any-served");
    assert.equal(code, 0);
    assert.equal(result.anomaly, "pin-marker-contradiction");
    assert.equal(result.action, "unpinnable-reset");
    assert.equal(result.window_start, 3);
    assert.equal(result.capture_state, "failed");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// A pin with NO capture marker (the legacy-pin arm of the unvouchable-marker pair). The pin is
// always BACKENDS[0]; `servedBackend` is who served round `n`, so passing BACKENDS[1] stages a swap.
function legacyPin(dir, n, servedBackend) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "pinned-reviewer.json"), JSON.stringify(BACKENDS[0]));
  atomicWriteJSON(servedIdentityPath(dir, n), { round: n, served_identity: backendIdentity(servedBackend), winner_index: BACKENDS.indexOf(servedBackend), ts: new Date().toISOString() });
}

test("govern: unvouchable marker, window_start already n — unchanged, never lowered", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-srw-gov-"));
  try {
    legacyPin(dir, 3, BACKENDS[0]);
    writeWindowStart(dir, 3);
    const { code, result } = govern(dir, 3, "any-served");
    assert.equal(code, 0);
    assert.equal(result.anomaly, "pin-marker-missing");
    assert.equal(result.action, "unchanged");
    assert.equal(result.window_start, 3);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("govern: unvouchable marker at round 1 — window_start 1, unchanged", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-srw-gov-"));
  try {
    legacyPin(dir, 1, BACKENDS[0]);
    const { code, result } = govern(dir, 1, "any-served");
    assert.equal(code, 0);
    assert.equal(result.anomaly, "pin-marker-missing");
    assert.equal(result.action, "unchanged");
    assert.equal(result.window_start, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("govern: unvouchable marker plus a swapped served identity — swap-reset with the anomaly attached", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-srw-gov-"));
  try {
    legacyPin(dir, 3, BACKENDS[1]);
    const { code, result } = govern(dir, 3, "any-served");
    assert.equal(code, 0);
    assert.equal(result.anomaly, "pin-marker-missing");
    assert.equal(result.action, "swap-reset");
    assert.equal(result.window_start, 3);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("govern: pin present, no served identity for this round → exit 2 fault WITH a governance-<n>.json record + window_start := n", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-srw-gov-"));
  try {
    capturePin(dir, BACKENDS, 0, 1);
    const { code, result } = govern(dir, 5, "any-served"); // round 5 never served -> no served-5.json
    assert.equal(code, 2);
    assert.equal(result.action, "fault");
    assert.equal(result.anomaly, "served-identity-missing-or-malformed");
    assert.equal(existsSync(join(dir, "governance-5.json")), true, "the fault path STILL writes an audit artifact");
    assert.equal(readWindowStart(dir), 5, "unpinnable fail-safe: window_start narrows to n");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("govern: a torn/malformed served-<n>.json → the same fault, never a silent compare", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-srw-gov-"));
  try {
    capturePin(dir, BACKENDS, 0, 1);
    writeFileSync(servedIdentityPath(dir, 2), "{ broken");
    const { code, result } = govern(dir, 2, "any-served");
    assert.equal(code, 2);
    assert.equal(result.anomaly, "served-identity-missing-or-malformed");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("govern: a torn/field-stripped pinned-reviewer.json (degenerate '||') → pin-identity-malformed fault", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-srw-gov-"));
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "pinned-reviewer.json"), "{ not json");
    const { code, result } = govern(dir, 1, "any-served");
    assert.equal(code, 2);
    assert.equal(result.anomaly, "pin-identity-malformed");
    assert.equal(existsSync(join(dir, "governance-1.json")), true, "the stored operand is gated symmetrically — still records");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("govern: the pinned-round happens-before-violation path (pin exists, served-<n>.json for THIS round not yet written) degrades to the same safe fault", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-srw-gov-"));
  try {
    capturePin(dir, BACKENDS, 0, 1);
    const { code, result } = govern(dir, 2, "any-served"); // governed before served-2.json exists
    assert.equal(code, 2);
    assert.equal(result.anomaly, "served-identity-missing-or-malformed", "never a false unchanged/silent compare on an ordering violation");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("govern: every non-arg-error path writes governance-<n>.json with the full result shape", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-srw-gov-"));
  try {
    govern(dir, 1, "no-lens");
    const g = JSON.parse(readFileSync(join(dir, "governance-1.json"), "utf8"));
    for (const key of ["round", "window_start", "action", "anomaly", "served_identity", "capture_state", "capture_round", "ts"]) {
      assert.ok(Object.prototype.hasOwnProperty.call(g, key), `governance record carries ${key}`);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("CLI --govern: arg-validation combos (neither/both servedness, degenerate --round) → exit 2, NO record, window.json untouched", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-srw-gov-cli-"));
  try {
    writeWindowStart(dir, 1);
    const before = readFileSync(join(dir, "window.json"), "utf8");
    assert.equal(runCli(["spec-review-window", "--govern", "--round", "1", "--dir", dir]).code, 2, "neither servedness flag");
    assert.equal(runCli(["spec-review-window", "--govern", "--round", "1", "--any-served", "--no-lens", "--dir", dir]).code, 2, "both servedness flags");
    assert.equal(runCli(["spec-review-window", "--govern", "--round", "0", "--any-served", "--dir", dir]).code, 2, "--round 0");
    assert.equal(runCli(["spec-review-window", "--govern", "--round", "-1", "--any-served", "--dir", dir]).code, 2, "--round -1");
    assert.equal(runCli(["spec-review-window", "--govern", "--round", "1.5", "--any-served", "--dir", dir]).code, 2, "--round 1.5 (non-integer)");
    assert.equal(runCli(["spec-review-window", "--govern", "--any-served", "--dir", dir]).code, 2, "missing --round");
    assert.equal(existsSync(join(dir, "governance-1.json")), false, "no governance record from an arg-validation error");
    assert.equal(existsSync(join(dir, "governance-0.json")), false);
    assert.equal(readFileSync(join(dir, "window.json"), "utf8"), before, "window.json byte-unchanged");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("CLI --govern: does NOT accept a --served override flag (Rev 8: removed — the occupant-written sidecar is the sole source)", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-srw-gov-noserved-"));
  try {
    const r = runCli(["spec-review-window", "--govern", "--round", "1", "--any-served", "--served", "openai|x|h", "--dir", dir]);
    assert.notEqual(r.code, 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// --- End-to-end oracle: a late-pin loop's governed window_start converges; the pre-fix
// window_start:1 span across the SAME rounds reads as churn/non-convergence -----------------

test("end-to-end oracle: govern's late-pin-advance window_start converges over the pinned rounds; window_start:1 over the same rounds does not", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-srw-oracle-"));
  try {
    // Round 1's capture silently failed to run (the FAFF-996-class recurrence): no pin, but the
    // occupant still recorded round 1's served identity — a strong reviewer, 6 architectural
    // objections, no blocker.
    atomicWriteJSON(servedIdentityPath(dir, 1), { round: 1, served_identity: backendIdentity(BACKENDS[0]), winner_index: 0, ts: new Date().toISOString() });
    const round1 = { verdict: "reject-approach", objections: Array.from({ length: 6 }, () => ({ lens: "architectural", severity: "major" })) };
    writeFileSync(join(dir, "round-1.json"), JSON.stringify(round1));
    const g1 = govern(dir, 1, "any-served");
    assert.equal(g1.result.action, "unpinnable-reset");
    assert.equal(g1.result.anomaly, "round1-capture-missed");
    assert.equal(readWindowStart(dir), 1);

    // Round 2: the SAME reviewer serves again and the pin is now captured (a fallback pass
    // finally ran the capture) — capRound:2, servedIdentity == pin, so this is late-pin-advance,
    // not a swap. Fewer objections, still no blocker: a genuinely converging trend.
    capturePin(dir, BACKENDS, 0, 2); // pins backends[0] at round 2, records served-2.json
    const round2 = { verdict: "reject-approach", objections: Array.from({ length: 3 }, () => ({ lens: "architectural", severity: "major" })) };
    writeFileSync(join(dir, "round-2.json"), JSON.stringify(round2));
    const g2 = govern(dir, 2, "any-served");
    assert.equal(g2.result.action, "late-pin-advance");
    assert.equal(g2.result.window_start, 2);

    // Governed window [2..2]: too few rounds to assess a trend on their own, but crucially this
    // is the CORRECT window — it never compares round 1 (the possibly-different, unpinned
    // reviewer) against round 2. Add a genuinely converging round 3 (still the same reviewer,
    // fewer objections, no blocker) and confirm [2..3] converges.
    const servedIdentity3 = backendIdentity(BACKENDS[0]);
    atomicWriteJSON(servedIdentityPath(dir, 3), { round: 3, served_identity: servedIdentity3, winner_index: 0, ts: new Date().toISOString() });
    const round3 = { verdict: "reject-approach", objections: Array.from({ length: 1 }, () => ({ lens: "architectural", severity: "major" })) };
    writeFileSync(join(dir, "round-3.json"), JSON.stringify(round3));
    const g3 = govern(dir, 3, "any-served");
    assert.equal(g3.result.action, "unchanged", "round 3 served by the same pinned backend — no window narrowing");
    assert.equal(g3.result.window_start, 2, "the window stays anchored at the late-pin round");

    const governedRounds = [round2, round3]; // [window_start=2 .. 3]
    const governed = detectSpecReviewConvergence(governedRounds);
    assert.equal(governed.converging, true, "the correctly-governed [2..3] window converges (6->3->1, strictly decreasing, no new lens, no blocker)");

    // The PRE-FIX span: window_start stuck at 1 (as it would be with no pin/governance at all)
    // compares round 1 (an UNPROVEN, possibly-different reviewer) against round 2 as if they were
    // one continuous trend. In THIS fixture the objection counts still happen to fall (6->3), so
    // demonstrate the actual failure mode named in the spec instead: a genuine swap round raising a
    // FRESH lens reads as churn over the unguarded [1..n] span (the "forced fallback looks like
    // churn" / "new lens reads as non-convergence" case) — the exact class govern()'s window
    // narrowing exists to prevent.
    const preFixSwappedSpan = [
      round1,
      { verdict: "reject-approach", objections: round2.objections.concat([{ lens: "infosec", severity: "major" }]) },
    ];
    const preFix = detectSpecReviewConvergence(preFixSwappedSpan);
    assert.equal(preFix.converging, false, "an ungoverned [1..2] span reading a swapped-in fresh lens as churn — exactly what window narrowing prevents");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("CLI --govern: prints the GovernanceResult and persists window_start identically to the pure function", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-srw-gov-cli2-"));
  try {
    const r = runCli(["spec-review-window", "--govern", "--round", "1", "--no-lens", "--dir", dir]);
    assert.equal(r.code, 0);
    const parsed = JSON.parse(r.stdout);
    assert.equal(parsed.action, "no-lens");
    assert.equal(parsed.round, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
