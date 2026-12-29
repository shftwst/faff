// FAFF-886 — spec-review-pin: pin the spec-review reviewer across the rounds of one spec's
// loop, so a flapping backend can't silently swap the serving reviewer mid-loop and make a
// converging spec read as churn. Covers the pure resolve/capture/dir functions, the prefer-
// with-fallback pin-first chain + de-dup, the fail-loud/fail-safe directions, the CLI seam
// (bare-array default == adversarial-backends, --json wrap, exit codes, flag-wins-over-env),
// and prep's scratch-dir / swap-reset wiring.
//
// FAFF-1052 — round-1 pin capture can silently not run, leaving rounds 2+ with no swap
// detection: capture is now unconditional (served -> --winner-index, empty -> new
// --no-lens-served) and every path writes a CLI-authored, disk-recorded outcome marker
// (pin-capture.json) plus, on every SERVED round (round 1 and rounds >= 2 alike, even when
// the pin write is a no-op), a per-round served-identity sidecar (served-<n>.json) that
// `spec-review-window --govern` reads as the sole source of "who served this round" — no
// caller override, no prep-side re-derivation from a pin-first --resolve.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, writeFileSync, mkdirSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { runCli } from "./helpers/run-cli.mjs";
import {
  backendIdentity,
  resolvePinChain,
  capturePin,
  captureNoLensServed,
  captureReadFailure,
  specReviewDir,
  cmdSpecReviewPin,
  cmdSpecReviewDir,
  scrub,
  isWellFormedIdentity,
  readCaptureOutcome,
  readServedIdentity,
  pinCapturePath,
  servedIdentityPath,
} from "../plugin/skills/faff/bin/lib/spec-review-pin.js";
import { detectSpecReviewConvergence } from "../plugin/skills/faff/bin/lib/spec-review-convergence.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..");
const PREP_SKILL = join(REPO, "plugin", "skills", "faff-prep", "SKILL.md");

const CFG = {
  adversarial: { backends: [
    { provider: "openai", model: "mA", host: "https://a/v1", api_key_env: "KA" },
    { provider: "nvidia", model: "mB", host: "https://b/v1", api_key_env: "KB" },
    { provider: "openai", model: "mC", host: "https://c/v1", api_key_env: "KC" },
  ] },
};

function fixtureRepo(faffrc) {
  const d = mkdtempSync(join(tmpdir(), "faff-srp-fix-"));
  mkdirSync(join(d, ".faff"));
  writeFileSync(join(d, ".faffrc.yaml"), faffrc);
  return d;
}

// --- pure resolvePinChain ---

test("resolve unpinned dir → full assembled chain, pinned:false", () => {
  const d = mkdtempSync(join(tmpdir(), "faff-srp-"));
  try {
    const res = resolvePinChain(CFG, d, undefined);
    assert.equal(res.pinned, false);
    assert.equal(res.chain.length, 3);
    assert.equal(res.chain[0].model, "mA");
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("resolve pinned → pin-first [pin, ...rest], pin de-duped out of the tail", () => {
  const d = mkdtempSync(join(tmpdir(), "faff-srp-"));
  try {
    // pin the second backend (mB): resolved chain must be [mB, mA, mC], mB not repeated
    writeFileSync(join(d, "pinned-reviewer.json"), JSON.stringify(CFG.adversarial.backends[1]));
    const res = resolvePinChain(CFG, d, undefined);
    assert.equal(res.pinned, true);
    assert.equal(res.chain[0].model, "mB", "pin is first");
    assert.equal(res.chain.filter((b) => b.model === "mB").length, 1, "pin de-duped out of tail");
    assert.deepEqual(res.chain.map((b) => b.model), ["mB", "mA", "mC"]);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("resolve malformed pin file → pin-malformed (fail-loud), NEVER a bare full chain", () => {
  const d = mkdtempSync(join(tmpdir(), "faff-srp-"));
  try {
    writeFileSync(join(d, "pinned-reviewer.json"), "not json at all");
    const res = resolvePinChain(CFG, d, undefined);
    assert.equal(res.error, "pin-malformed");
    assert.equal(res.chain, undefined, "no chain emitted on a broken pin");
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("resolve passes through unset/malformed config errors from assembleAdversarialBackends", () => {
  assert.equal(resolvePinChain({}, "/nonexistent", undefined).error, "unset");
  const bad = { adversarial: { provider: "nvidia", model: "m1", host: "https://a/v1", fallbacks: "{not json" } };
  assert.equal(resolvePinChain(bad, "/nonexistent", undefined).error, "malformed");
});

test("backendIdentity keys on provider|model|host and tolerates non-objects", () => {
  assert.equal(backendIdentity({ provider: "p", model: "m", host: "h" }), "p|m|h");
  assert.notEqual(backendIdentity({ provider: "p", model: "m", host: "h1" }), backendIdentity({ provider: "p", model: "m", host: "h2" }));
  assert.equal(backendIdentity(null), "|");
});

test("config edited mid-loop: a pin whose backend is no longer in config is emitted verbatim as the head", () => {
  const d = mkdtempSync(join(tmpdir(), "faff-srp-"));
  try {
    // the pinned backend (mZ) is NOT in CFG's assembled chain — the pin is self-contained, so it is
    // still emitted as the head and the whole current chain is the fallback tail (nothing de-duped out).
    writeFileSync(join(d, "pinned-reviewer.json"), JSON.stringify({ provider: "openai", model: "mZ", host: "https://z/v1", api_key_env: "KZ" }));
    const res = resolvePinChain(CFG, d, undefined);
    assert.equal(res.pinned, true);
    assert.equal(res.chain[0].model, "mZ", "self-contained pin emitted verbatim as head");
    assert.deepEqual(res.chain.map((b) => b.model), ["mZ", "mA", "mB", "mC"], "full current chain is the fallback tail");
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("end-to-end oracle: single-reviewer round records converge; the pre-fix reviewer-swap would park", () => {
  // The pin makes every round a single reviewer, so the (unchanged) convergence detector yields.
  const mk = (total, lens, blockers = 0) => Array.from({ length: total }, (_, i) => ({ lens, severity: i < blockers ? "blocker" : "major" }));
  const converging = detectSpecReviewConvergence([
    { verdict: "reject-approach", objections: mk(6, "architectural", 0) },
    { verdict: "reject-approach", objections: mk(3, "architectural", 0) },
  ]);
  assert.equal(converging.converging, true, "one reviewer, strictly decreasing → the loop yields");

  // The pre-fix drift: a mid-loop reviewer swap raises a fresh lens ⇒ churn ⇒ the detector does NOT
  // converge (it would have force-parked). The pin (holding the reviewer) is what removes this.
  const swapped = detectSpecReviewConvergence([
    { verdict: "reject-approach", objections: mk(6, "architectural", 0) },
    { verdict: "reject-approach", objections: mk(3, "architectural", 0).concat(mk(1, "infosec", 0)) },
  ]);
  assert.equal(swapped.converging, false, "a swapped reviewer's fresh lens reads as churn → would park");
});

// --- specReviewDir ---

test("specReviewDir: run-dir → <run-dir>/<issue>/spec-review; none → .faff/spec-review/<issue>", () => {
  assert.equal(specReviewDir("FAFF-886", "/runs/r1"), join("/runs/r1", "FAFF-886", "spec-review"));
  assert.equal(specReviewDir("FAFF-886", null), join(".faff", "spec-review", "FAFF-886"));
  assert.ok(!specReviewDir("FAFF-886", null).includes(sep + sep));
});

// --- FAFF-1052: scrub / isWellFormedIdentity ---

test("scrub: bounds to 200 chars and strips control characters, never claims more", () => {
  assert.equal(scrub("hello\x00world\x1f!"), "helloworld!");
  assert.equal(scrub("x".repeat(500)).length, 200);
  assert.equal(scrub(null), "");
  assert.equal(scrub(undefined), "");
});

test("isWellFormedIdentity: exactly three non-empty pipe-delimited segments", () => {
  assert.equal(isWellFormedIdentity("openai|mA|https://a/v1"), true);
  assert.equal(isWellFormedIdentity("||"), false, "degenerate torn identity rejected");
  assert.equal(isWellFormedIdentity("|"), false, "backendIdentity(null)'s own degenerate signature rejected");
  assert.equal(isWellFormedIdentity("a|b"), false, "only two segments rejected");
  assert.equal(isWellFormedIdentity("a|b|c|d"), false, "four segments rejected");
  assert.equal(isWellFormedIdentity(""), false);
  assert.equal(isWellFormedIdentity(null), false);
  assert.equal(isWellFormedIdentity(undefined), false);
});

test("scrub(backendIdentity()) format round-trip: a real backend identity stays well-formed after scrub", () => {
  const id = scrub(backendIdentity({ provider: "openai", model: "mA", host: "https://a/v1" }));
  assert.equal(isWellFormedIdentity(id), true);
});

// --- FAFF-1052: readCaptureOutcome / readServedIdentity — round-trip + tolerate absent/malformed ---

test("readCaptureOutcome: null when absent or malformed, the parsed object otherwise", () => {
  const d = mkdtempSync(join(tmpdir(), "faff-srp-rco-"));
  try {
    assert.equal(readCaptureOutcome(d), null, "absent");
    writeFileSync(join(d, "pin-capture.json"), "not json");
    assert.equal(readCaptureOutcome(d), null, "malformed — never throws");
    writeFileSync(join(d, "pin-capture.json"), JSON.stringify({ state: "captured", round: 1 }));
    assert.deepEqual(readCaptureOutcome(d), { state: "captured", round: 1 });
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("readServedIdentity: null when absent or malformed, the parsed object otherwise", () => {
  const d = mkdtempSync(join(tmpdir(), "faff-srp-rsi-"));
  try {
    assert.equal(readServedIdentity(d, 1), null, "absent");
    writeFileSync(join(d, "served-1.json"), "{ broken");
    assert.equal(readServedIdentity(d, 1), null, "malformed — never throws");
    writeFileSync(join(d, "served-2.json"), JSON.stringify({ round: 2, served_identity: "a|b|c" }));
    assert.deepEqual(readServedIdentity(d, 2), { round: 2, served_identity: "a|b|c" });
  } finally { rmSync(d, { recursive: true, force: true }); }
});

// --- capturePin (round required; served-<n>.json on EVERY served round) ---

test("capture is an idempotent first-write on the pin; rounds ≥ 2 never overwrite round 1's pin", () => {
  const d = mkdtempSync(join(tmpdir(), "faff-srp-"));
  try {
    assert.equal(capturePin(d, CFG.adversarial.backends, 0, 1).written, true);
    assert.equal(JSON.parse(readFileSync(join(d, "pinned-reviewer.json"), "utf8")).model, "mA");
    assert.equal(capturePin(d, CFG.adversarial.backends, 1, 2).written, false, "second write is a no-op");
    assert.equal(JSON.parse(readFileSync(join(d, "pinned-reviewer.json"), "utf8")).model, "mA", "still round 1's pin");
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("capture round 1 → pin-capture.json{captured} + served-1.json, both naming the served identity", () => {
  const d = mkdtempSync(join(tmpdir(), "faff-srp-cap1-"));
  try {
    capturePin(d, CFG.adversarial.backends, 0, 1);
    const cap = readCaptureOutcome(d);
    assert.equal(cap.state, "captured");
    assert.equal(cap.round, 1);
    assert.equal(cap.backend_identity, backendIdentity(CFG.adversarial.backends[0]));
    const served = readServedIdentity(d, 1);
    assert.equal(served.served_identity, backendIdentity(CFG.adversarial.backends[0]));
    assert.equal(served.round, 1);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("the round-2 regression fix: an idempotent no-op capture at round ≥ 2 STILL writes served-<n>.json", () => {
  const d = mkdtempSync(join(tmpdir(), "faff-srp-cap2-"));
  try {
    capturePin(d, CFG.adversarial.backends, 0, 1); // pins backends[0]
    const r2 = capturePin(d, CFG.adversarial.backends, 1, 2); // a DIFFERENT backend serves round 2
    assert.equal(r2.written, false, "the pin write is still a no-op");
    const served2 = readServedIdentity(d, 2);
    assert.ok(served2, "served-2.json exists even though the pin write was a no-op");
    assert.equal(served2.served_identity, backendIdentity(CFG.adversarial.backends[1]), "records round 2's ACTUAL served backend");
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("capture out-of-range / non-array / non-object element is fail-loud, writes pin-capture.json{failed}, and leaves no pin", () => {
  const d = mkdtempSync(join(tmpdir(), "faff-srp-"));
  try {
    assert.equal(capturePin(d, CFG.adversarial.backends, 9, 1).error, "bad-capture");
    let cap = readCaptureOutcome(d);
    assert.equal(cap.state, "failed");
    assert.equal(cap.round, 1);
    assert.ok(typeof cap.reason === "string" && cap.reason.length > 0, "a failed capture is never silent");

    const d2 = mkdtempSync(join(tmpdir(), "faff-srp-oor2-"));
    try {
      assert.equal(capturePin(d2, "nope", 0, 1).error, "bad-capture");
      assert.equal(readCaptureOutcome(d2).state, "failed");
    } finally { rmSync(d2, { recursive: true, force: true }); }

    assert.equal(existsSync(join(d, "pinned-reviewer.json")), false, "no pin left behind");
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("captureNoLensServed: a legitimate no-op — no pin, no served-<n>.json, exit-0 recorded outcome", () => {
  const d = mkdtempSync(join(tmpdir(), "faff-srp-nolens-"));
  try {
    const r = captureNoLensServed(d, 1);
    assert.equal(r.state, "skipped-no-lens");
    assert.equal(existsSync(join(d, "pinned-reviewer.json")), false);
    assert.equal(readServedIdentity(d, 1), null, "no served identity recorded");
    const cap = readCaptureOutcome(d);
    assert.equal(cap.state, "skipped-no-lens");
    assert.equal(cap.round, 1);
    assert.equal(resolvePinChain(CFG, d, undefined).pinned, false, "a subsequent resolve is a plain unpinned full chain");
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("captureNoLensServed: a no-lens round after a served round PRESERVES the captured marker", () => {
  // FAFF-1307 regression: clobbering the marker leaves a pin on disk whose state is no
  // longer "captured", which --govern scores pin-marker-contradiction and then reads
  // capRound = 1 for this round and every later one — a permanent latch that disables
  // late-pin-advance for the rest of the loop.
  const d = mkdtempSync(join(tmpdir(), "faff-srp-nolens-after-pin-"));
  try {
    const chain = CFG.adversarial.backends;
    assert.equal(capturePin(d, chain, 1, 2).written, true, "round 2 established the pin");
    const pinned = readCaptureOutcome(d);
    assert.equal(pinned.state, "captured");
    assert.equal(pinned.round, 2);

    const r = captureNoLensServed(d, 3);
    assert.equal(r.state, "skipped-no-lens");
    assert.equal(r.marker_preserved, true);

    const cap = readCaptureOutcome(d);
    assert.equal(cap.state, "captured", "the captured state survives the no-lens round");
    assert.equal(cap.round, 2, "the PINNING round survives, not the no-lens round");
    assert.equal(cap.backend_identity, pinned.backend_identity);
    assert.equal(cap.ts, pinned.ts, "the capture timestamp is not rewritten");
    assert.equal(cap.last_no_lens_round, 3, "the no-lens round is still a disk-recorded fact");
    assert.equal(typeof cap.last_no_lens_ts, "string");
    assert.equal(existsSync(join(d, "served-3.json")), false, "still no served identity for a no-lens round");
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("captureNoLensServed: a non-captured prior marker is replaced, not preserved", () => {
  const d = mkdtempSync(join(tmpdir(), "faff-srp-nolens-replace-"));
  try {
    assert.equal(capturePin(d, "nope", 0, 1).error, "bad-capture", "a failed capture leaves state:failed");
    assert.equal(readCaptureOutcome(d).state, "failed");

    const r = captureNoLensServed(d, 2);
    assert.equal(r.state, "skipped-no-lens");
    assert.equal(r.marker_preserved, undefined);
    const cap = readCaptureOutcome(d);
    assert.equal(cap.state, "skipped-no-lens");
    assert.equal(cap.round, 2);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("captureReadFailure: a read failure after a served round FOLDS beside the captured marker", () => {
  // FAFF-1332: replacing the marker leaves a pin beside a non-captured state, which --govern
  // scores pin-marker-contradiction and narrows to the governed round on every later round.
  const d = mkdtempSync(join(tmpdir(), "faff-srp-readfail-fold-"));
  try {
    assert.equal(capturePin(d, CFG.adversarial.backends, 1, 1).written, true);
    captureNoLensServed(d, 2); // a pre-existing last_no_lens_* fold must survive
    const pinned = readCaptureOutcome(d);
    assert.equal(pinned.state, "captured");

    const r = captureReadFailure(d, 3, "--backends-json could not be read as JSON: boom");
    assert.deepEqual(r, { state: "failed", marker_preserved: true });

    const cap = readCaptureOutcome(d);
    assert.equal(cap.state, "captured");
    assert.equal(cap.round, 1);
    assert.equal(cap.reason, undefined);
    assert.equal(cap.winner_index, pinned.winner_index);
    assert.equal(cap.backend_identity, pinned.backend_identity);
    assert.equal(cap.ts, pinned.ts, "the capture timestamp is not rewritten");
    assert.equal(cap.last_failure_round, 3);
    assert.equal(cap.last_failure_reason, "--backends-json could not be read as JSON: boom");
    assert.equal(typeof cap.last_failure_ts, "string");
    assert.equal(cap.last_no_lens_round, pinned.last_no_lens_round, "last_no_lens_* kept");
    assert.equal(cap.last_no_lens_ts, pinned.last_no_lens_ts);
    const added = Object.keys(cap).filter((k) => !(k in pinned)).sort();
    assert.deepEqual(added, ["last_failure_reason", "last_failure_round", "last_failure_ts"], "exactly the three last_failure_* keys are added");
    assert.equal(existsSync(join(d, "served-3.json")), false);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("captureReadFailure: the folded reason is scrub-bounded to 200 chars, like the fresh-write arm", () => {
  const d = mkdtempSync(join(tmpdir(), "faff-srp-readfail-scrub-"));
  const f = mkdtempSync(join(tmpdir(), "faff-srp-readfail-scrub-fresh-"));
  try {
    capturePin(d, CFG.adversarial.backends, 0, 1);
    captureReadFailure(d, 2, "y".repeat(500));
    assert.equal(readCaptureOutcome(d).last_failure_reason.length, 200);
    captureReadFailure(f, 2, "y".repeat(500));
    assert.equal(readCaptureOutcome(f).reason.length, 200);
  } finally { rmSync(d, { recursive: true, force: true }); rmSync(f, { recursive: true, force: true }); }
});

for (const [label, stage] of [
  ["absent", () => {}],
  ["torn (unparseable JSON)", (d) => writeFileSync(join(d, "pin-capture.json"), "{ torn")],
  ["failed", (d) => capturePin(d, "nope", 0, 1)],
  ["skipped-no-lens", (d) => captureNoLensServed(d, 1)],
]) {
  test(`captureReadFailure: a ${label} prior is replaced by a fresh {failed} marker, not folded`, () => {
    const d = mkdtempSync(join(tmpdir(), "faff-srp-readfail-fresh-"));
    try {
      stage(d);
      let r;
      assert.doesNotThrow(() => { r = captureReadFailure(d, 3, "read failed"); });
      assert.deepEqual(r, { state: "failed" });
      const cap = readCaptureOutcome(d);
      assert.deepEqual(Object.keys(cap).sort(), ["reason", "round", "state", "ts"]);
      assert.equal(cap.state, "failed");
      assert.equal(cap.round, 3);
      assert.equal(cap.reason, "read failed");
      assert.equal(typeof cap.ts, "string");
    } finally { rmSync(d, { recursive: true, force: true }); }
  });
}

// --- CLI seam ---

test("CLI resolve unpinned prints a chain byte-identical to `adversarial-backends`", () => {
  const repo = fixtureRepo("adversarial:\n  backends:\n    - provider: openai\n      model: mA\n      host: https://a/v1\n      api_key_env: KA\n    - provider: nvidia\n      model: mB\n      host: https://b/v1\n      api_key_env: KB\n");
  try {
    const scratch = mkdtempSync(join(tmpdir(), "faff-srp-scr-"));
    const pin = runCli(["spec-review-pin", "--resolve", "--dir", scratch, "--consumer", "spec_review"], { cwd: repo });
    const adv = runCli(["adversarial-backends", "--consumer", "spec_review"], { cwd: repo });
    assert.equal(pin.code, 0);
    assert.equal(adv.code, 0);
    assert.equal(pin.stdout.trim(), adv.stdout.trim(), "unpinned resolve is a drop-in for adversarial-backends");
    rmSync(scratch, { recursive: true, force: true });
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test("CLI resolve --json wraps as {chain, pinned}; pinned resolve prints bare [pin, ...rest]", () => {
  const repo = fixtureRepo("adversarial:\n  backends:\n    - provider: openai\n      model: mA\n      host: https://a/v1\n      api_key_env: KA\n    - provider: nvidia\n      model: mB\n      host: https://b/v1\n      api_key_env: KB\n");
  try {
    const scratch = mkdtempSync(join(tmpdir(), "faff-srp-scr-"));
    const wrapped = runCli(["spec-review-pin", "--resolve", "--dir", scratch, "--consumer", "spec_review", "--json"], { cwd: repo });
    const w = JSON.parse(wrapped.stdout);
    assert.equal(w.pinned, false);
    assert.ok(Array.isArray(w.chain));

    writeFileSync(join(scratch, "pinned-reviewer.json"), JSON.stringify({ provider: "nvidia", model: "mB", host: "https://b/v1", api_key_env: "KB" }));
    const bare = runCli(["spec-review-pin", "--resolve", "--dir", scratch, "--consumer", "spec_review"], { cwd: repo });
    const chain = JSON.parse(bare.stdout);
    assert.ok(Array.isArray(chain), "default output is a bare array");
    assert.equal(chain[0].model, "mB", "pin first");
    assert.equal(chain.filter((b) => b.model === "mB").length, 1, "pin de-duped");
    rmSync(scratch, { recursive: true, force: true });
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test("CLI resolve on a malformed pin → exit 2, never a chain on stdout", () => {
  const repo = fixtureRepo("adversarial:\n  backends:\n    - provider: openai\n      model: mA\n      host: https://a/v1\n      api_key_env: KA\n");
  try {
    const scratch = mkdtempSync(join(tmpdir(), "faff-srp-scr-"));
    writeFileSync(join(scratch, "pinned-reviewer.json"), "{ broken");
    const r = runCli(["spec-review-pin", "--resolve", "--dir", scratch, "--consumer", "spec_review"], { cwd: repo });
    assert.equal(r.code, 2);
    assert.equal(r.stdout.trim(), "", "no chain printed on a broken pin");
    rmSync(scratch, { recursive: true, force: true });
  } finally { rmSync(repo, { recursive: true, force: true }); }
});

test("CLI capture: served path requires --round, idempotent first-write, exit-2 on out-of-range", () => {
  const scratch = mkdtempSync(join(tmpdir(), "faff-srp-scr-"));
  const bj = join(scratch, "backends.json");
  try {
    writeFileSync(bj, JSON.stringify(CFG.adversarial.backends));
    const c1 = runCli(["spec-review-pin", "--capture", "--dir", scratch, "--backends-json", bj, "--winner-index", "0", "--round", "1"]);
    assert.equal(c1.code, 0);
    assert.equal(JSON.parse(c1.stdout).written, true);
    const c2 = runCli(["spec-review-pin", "--capture", "--dir", scratch, "--backends-json", bj, "--winner-index", "1", "--round", "2"]);
    assert.equal(JSON.parse(c2.stdout).written, false, "idempotent no-op");
    assert.ok(existsSync(join(scratch, "served-2.json")), "served-2.json written even on the idempotent no-op");
    const oor = runCli(["spec-review-pin", "--capture", "--dir", join(scratch, "fresh"), "--backends-json", bj, "--winner-index", "9", "--round", "1"]);
    assert.equal(oor.code, 2);
  } finally { rmSync(scratch, { recursive: true, force: true }); }
});

test("CLI capture: missing --round is a usage error (exit 2) on both the served and no-lens-served forms", () => {
  const scratch = mkdtempSync(join(tmpdir(), "faff-srp-noround-"));
  const bj = join(scratch, "backends.json");
  try {
    writeFileSync(bj, JSON.stringify(CFG.adversarial.backends));
    assert.equal(runCli(["spec-review-pin", "--capture", "--dir", scratch, "--backends-json", bj, "--winner-index", "0"]).code, 2);
    assert.equal(runCli(["spec-review-pin", "--capture", "--dir", scratch, "--no-lens-served"]).code, 2);
  } finally { rmSync(scratch, { recursive: true, force: true }); }
});

test("CLI capture: --no-lens-served writes the skip marker, exits 0, no pin, no served-<n>.json", () => {
  const scratch = mkdtempSync(join(tmpdir(), "faff-srp-nolens-cli-"));
  try {
    const r = runCli(["spec-review-pin", "--capture", "--dir", scratch, "--no-lens-served", "--round", "1"]);
    assert.equal(r.code, 0);
    assert.equal(JSON.parse(r.stdout).state, "skipped-no-lens");
    assert.equal(existsSync(join(scratch, "pinned-reviewer.json")), false);
    assert.equal(existsSync(join(scratch, "served-1.json")), false);
    const cap = JSON.parse(readFileSync(join(scratch, "pin-capture.json"), "utf8"));
    assert.equal(cap.state, "skipped-no-lens");
    assert.equal(cap.round, 1);
  } finally { rmSync(scratch, { recursive: true, force: true }); }
});

test("CLI capture: --winner-index and --no-lens-served are mutually exclusive", () => {
  const scratch = mkdtempSync(join(tmpdir(), "faff-srp-mutex-"));
  const bj = join(scratch, "backends.json");
  try {
    writeFileSync(bj, JSON.stringify(CFG.adversarial.backends));
    const r = runCli(["spec-review-pin", "--capture", "--dir", scratch, "--no-lens-served", "--backends-json", bj, "--winner-index", "0", "--round", "1"]);
    assert.notEqual(r.code, 0);
  } finally { rmSync(scratch, { recursive: true, force: true }); }
});

test("CLI capture: a hostile/oversize/newline-laden --backends-json is scrubbed on every persisted field", () => {
  const scratch = mkdtempSync(join(tmpdir(), "faff-srp-hostile-"));
  const bj = join(scratch, "backends.json");
  try {
    const hostile = "x".repeat(500) + "\x00\x1f" + "\n\n\n";
    writeFileSync(bj, JSON.stringify([{ provider: "openai", model: hostile, host: "https://a/v1" }]));
    const r = runCli(["spec-review-pin", "--capture", "--dir", scratch, "--backends-json", bj, "--winner-index", "0", "--round", "1"]);
    assert.equal(r.code, 0);
    const cap = JSON.parse(readFileSync(join(scratch, "pin-capture.json"), "utf8"));
    // eslint-disable-next-line no-control-regex
    assert.ok(!/[\x00-\x1f\x7f]/.test(cap.backend_identity), "backend_identity has no control chars");
    assert.ok(cap.backend_identity.length <= 200, "backend_identity is bounded");
    const served = JSON.parse(readFileSync(join(scratch, "served-1.json"), "utf8"));
    // eslint-disable-next-line no-control-regex
    assert.ok(!/[\x00-\x1f\x7f]/.test(served.served_identity), "served_identity has no control chars");
    assert.ok(served.served_identity.length <= 200, "served_identity is bounded");

    const bad = join(scratch, "bad.json");
    writeFileSync(bad, "not json at all " + "y".repeat(400));
    const r2 = runCli(["spec-review-pin", "--capture", "--dir", join(scratch, "fresh"), "--backends-json", bad, "--winner-index", "0", "--round", "1"]);
    assert.equal(r2.code, 2);
    const cap2 = JSON.parse(readFileSync(join(scratch, "fresh", "pin-capture.json"), "utf8"));
    assert.equal(cap2.state, "failed");
    assert.ok(cap2.reason.length <= 200, "reason is bounded even for an oversize parse-failure detail");
    // eslint-disable-next-line no-control-regex
    assert.ok(!/[\x00-\x1f\x7f]/.test(cap2.reason));
  } finally { rmSync(scratch, { recursive: true, force: true }); }
});

test("CLI smoke (FAFF-1332): a round-2 read failure leaves the captured marker, and round 3 governs clean", () => {
  const scratch = mkdtempSync(join(tmpdir(), "faff-srp-readfail-cli-"));
  const bj = join(scratch, "backends.json");
  try {
    writeFileSync(bj, JSON.stringify(CFG.adversarial.backends));
    const c1 = runCli(["spec-review-pin", "--capture", "--dir", scratch, "--backends-json", bj, "--winner-index", "0", "--round", "1"]);
    assert.equal(c1.code, 0);
    assert.deepEqual(JSON.parse(c1.stdout), { written: true });
    assert.ok(existsSync(join(scratch, "pinned-reviewer.json")));
    const m1 = JSON.parse(readFileSync(join(scratch, "pin-capture.json"), "utf8"));
    assert.equal(m1.state, "captured");
    assert.equal(m1.round, 1);

    const c2 = runCli(["spec-review-pin", "--capture", "--dir", scratch, "--backends-json", join(scratch, "missing.json"), "--winner-index", "0", "--round", "2"]);
    assert.equal(c2.code, 2);
    assert.match(c2.stderr, /--backends-json could not be read as JSON/);
    assert.deepEqual(JSON.parse(c2.stdout), { state: "failed", marker_preserved: true });

    const m2 = JSON.parse(readFileSync(join(scratch, "pin-capture.json"), "utf8"));
    assert.equal(m2.state, "captured");
    assert.equal(m2.round, 1);
    assert.equal(m2.backend_identity, m1.backend_identity);
    assert.equal(m2.ts, m1.ts);
    assert.equal(m2.last_failure_round, 2);
    assert.ok(m2.last_failure_reason.length > 0);
    assert.equal(typeof m2.last_failure_ts, "string");

    const c3 = runCli(["spec-review-pin", "--capture", "--dir", scratch, "--backends-json", bj, "--winner-index", "0", "--round", "3"]);
    assert.equal(c3.code, 0);
    assert.deepEqual(JSON.parse(c3.stdout), { written: false });
    assert.ok(existsSync(join(scratch, "served-3.json")));

    const g = runCli(["spec-review-window", "--govern", "--dir", scratch, "--round", "3", "--any-served"]);
    assert.equal(g.code, 0, g.stderr);
    const rec = JSON.parse(g.stdout);
    assert.equal(rec.anomaly, null);
    assert.equal(rec.action, "unchanged");
    assert.notEqual(rec.window_start, 3, "the window is not narrowed to the governed round");
    assert.equal(rec.capture_state, "captured");
    assert.equal(rec.capture_round, 1);
  } finally { rmSync(scratch, { recursive: true, force: true }); }
});

test("governance (FAFF-1332): a read failure at round 2 does not latch round 3 into unpinnable-reset", () => {
  // Asserts only what --govern records, so a clobbering writer fails here on the latch itself
  // (pin-marker-contradiction / unpinnable-reset / window_start 3 / capture_round 2).
  const scratch = mkdtempSync(join(tmpdir(), "faff-srp-readfail-govern-"));
  const bj = join(scratch, "backends.json");
  try {
    writeFileSync(bj, JSON.stringify(CFG.adversarial.backends));
    const capture = (backends, round) => runCli(["spec-review-pin", "--capture", "--dir", scratch, "--backends-json", backends, "--winner-index", "0", "--round", String(round)]);
    assert.equal(capture(bj, 1).code, 0);
    assert.equal(capture(join(scratch, "missing.json"), 2).code, 2);
    assert.equal(capture(bj, 3).code, 0);

    const g = runCli(["spec-review-window", "--govern", "--dir", scratch, "--round", "3", "--any-served"]);
    assert.equal(g.code, 0, g.stderr);
    const rec = JSON.parse(g.stdout);
    assert.equal(rec.anomaly, null);
    assert.notEqual(rec.action, "unpinnable-reset");
    assert.notEqual(rec.window_start, 3);
    assert.equal(rec.capture_state, "captured");
    assert.equal(rec.capture_round, 1);
  } finally { rmSync(scratch, { recursive: true, force: true }); }
});

test("CLI spec-review-dir: both modes + --run-dir wins over $FAFF_RUN_DIR", () => {
  const viaFlag = runCli(["spec-review-dir", "--issue", "FAFF-886", "--run-dir", "/flag/run"], { env: { ...process.env, FAFF_RUN_DIR: "/env/run" } });
  assert.equal(viaFlag.stdout.trim(), join("/flag/run", "FAFF-886", "spec-review"), "flag wins over env");
  const viaEnv = runCli(["spec-review-dir", "--issue", "FAFF-886"], { env: { ...process.env, FAFF_RUN_DIR: "/env/run" } });
  assert.equal(viaEnv.stdout.trim(), join("/env/run", "FAFF-886", "spec-review"));
  const env = { ...process.env }; delete env.FAFF_RUN_DIR;
  const none = runCli(["spec-review-dir", "--issue", "FAFF-886"], { env });
  assert.equal(none.stdout.trim(), join(".faff", "spec-review", "FAFF-886"), "interactive .faff path");
});

test("CLI --dir is required for resolve/capture; exactly one of --resolve/--capture", () => {
  assert.notEqual(runCli(["spec-review-pin", "--resolve", "--consumer", "spec_review"]).code, 0);
  assert.notEqual(runCli(["spec-review-pin", "--dir", "/x"]).code, 0); // neither resolve nor capture
});

// --- Pin helpers and the two command handlers, one test per case ---

function tempFolder(t, prefix) {
  const d = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  return d;
}

// Calls a command handler in process and returns its exit code with what it printed through console.log.
function runInProcess(handler, args) {
  const origLog = console.log;
  let stdout = "";
  console.log = (s) => { stdout += String(s) + "\n"; };
  try { const code = handler(args); return { code, stdout }; }
  finally { console.log = origLog; }
}

// pure resolvePinChain

test("resolve unpinned → pinned:false", (t) => {
  const res = resolvePinChain(CFG, tempFolder(t, "faff-srp-unpinned-"), undefined);
  assert.equal(res.pinned, false);
});

test("resolve unpinned → full assembled chain (3)", (t) => {
  const res = resolvePinChain(CFG, tempFolder(t, "faff-srp-unpinned-"), undefined);
  assert.ok(Array.isArray(res.chain));
  assert.equal(res.chain.length, 3);
});

// Pins the second backend (mB): the resolved chain is [mB, mA, mC].
function resolveWithSecondBackendPinned(t) {
  const tmp = tempFolder(t, "faff-srp-pinned-");
  writeFileSync(join(tmp, "pinned-reviewer.json"), JSON.stringify({ provider: "nvidia", model: "mB", host: "https://b/v1", api_key_env: "KB" }));
  return resolvePinChain(CFG, tmp, undefined);
}

test("resolve pinned → pinned:true", (t) => {
  const res = resolveWithSecondBackendPinned(t);
  assert.equal(res.pinned, true);
});

test("resolve pinned → pin FIRST", (t) => {
  const res = resolveWithSecondBackendPinned(t);
  assert.equal(res.chain[0].model, "mB");
});

test("resolve pinned → pin de-duped out of tail", (t) => {
  const res = resolveWithSecondBackendPinned(t);
  assert.equal(res.chain.filter((b) => b.model === "mB").length, 1);
});

test("resolve pinned → tail is the rest (mA, mC), pin-first order", (t) => {
  const res = resolveWithSecondBackendPinned(t);
  assert.equal(res.chain.length, 3);
  assert.equal(res.chain[1].model, "mA");
  assert.equal(res.chain[2].model, "mC");
});

function resolveWithMalformedPin(t) {
  const tmp = tempFolder(t, "faff-srp-badpin-");
  writeFileSync(join(tmp, "pinned-reviewer.json"), "not json at all");
  return resolvePinChain(CFG, tmp, undefined);
}

test("malformed pin → error pin-malformed", (t) => {
  const res = resolveWithMalformedPin(t);
  assert.equal(res.error, "pin-malformed");
});

test("malformed pin → NO chain emitted", (t) => {
  const res = resolveWithMalformedPin(t);
  assert.equal(res.chain, undefined);
});

test("unset adversarial → error unset", () => {
  assert.equal(resolvePinChain({}, "/nonexistent", undefined).error, "unset");
});

test("malformed config fallbacks → error malformed", () => {
  const bad = { adversarial: { provider: "nvidia", model: "m1", host: "https://a/v1", fallbacks: "{not json" } };
  assert.equal(resolvePinChain(bad, "/nonexistent", undefined).error, "malformed");
});

// capturePin: round is required, and served-<n>.json is written on every served round

function capturedRound1(t) {
  const tmp = tempFolder(t, "faff-srp-cap-");
  const r1 = capturePin(tmp, CFG.adversarial.backends, 0, 1);
  return { tmp, r1 };
}

// Round 2 is served by chain[1]; the pin write is idempotent and must not overwrite round 1's pin.
function capturedRounds1And2(t) {
  const { tmp } = capturedRound1(t);
  const r2 = capturePin(tmp, CFG.adversarial.backends, 1, 2);
  return { tmp, r2 };
}

test("capture first-write → written:true", (t) => {
  const { r1 } = capturedRound1(t);
  assert.equal(r1.written, true);
});

test("capture wrote chain[0] verbatim", (t) => {
  const { tmp } = capturedRound1(t);
  assert.equal(JSON.parse(readFileSync(join(tmp, "pinned-reviewer.json"), "utf8")).model, "mA");
});

test("capture round 1 → pin-capture.json{captured, round:1}", (t) => {
  const { tmp } = capturedRound1(t);
  const c = readCaptureOutcome(tmp);
  assert.ok(c);
  assert.equal(c.state, "captured");
  assert.equal(c.round, 1);
  assert.equal(c.backend_identity, backendIdentity(CFG.adversarial.backends[0]));
});

test("capture round 1 → served-1.json records the served identity", (t) => {
  const { tmp } = capturedRound1(t);
  const s = readServedIdentity(tmp, 1);
  assert.ok(s);
  assert.equal(s.served_identity, backendIdentity(CFG.adversarial.backends[0]));
});

test("capture idempotent second-write → written:false (no overwrite)", (t) => {
  const { r2 } = capturedRounds1And2(t);
  assert.equal(r2.written, false);
});

test("capture idempotent → pin still chain[0]", (t) => {
  const { tmp } = capturedRounds1And2(t);
  assert.equal(JSON.parse(readFileSync(join(tmp, "pinned-reviewer.json"), "utf8")).model, "mA");
});

test("capture idempotent round >= 2 STILL writes served-<n>.json (the round-2 regression fix)", (t) => {
  const { tmp } = capturedRounds1And2(t);
  const s = readServedIdentity(tmp, 2);
  assert.ok(s);
  assert.equal(s.served_identity, backendIdentity(CFG.adversarial.backends[1]));
});

// An out-of-range index, then a chain that is not an array, in one folder.
function failedCaptures(t) {
  const tmp = tempFolder(t, "faff-srp-cap-oor-");
  const outOfRange = capturePin(tmp, CFG.adversarial.backends, 9, 1);
  const nonArray = capturePin(tmp, "nope", 0, 1);
  return { tmp, outOfRange, nonArray };
}

test("capture out-of-range index → error bad-capture", (t) => {
  const { outOfRange } = failedCaptures(t);
  assert.equal(outOfRange.error, "bad-capture");
});

test("capture non-array chain → error bad-capture", (t) => {
  const { nonArray } = failedCaptures(t);
  assert.equal(nonArray.error, "bad-capture");
});

test("capture out-of-range wrote NO pin", (t) => {
  const { tmp } = failedCaptures(t);
  assert.equal(existsSync(join(tmp, "pinned-reviewer.json")), false);
});

test("capture failure → pin-capture.json{failed} written before exit (never silent)", (t) => {
  const { tmp } = failedCaptures(t);
  const c = readCaptureOutcome(tmp);
  assert.ok(c);
  assert.equal(c.state, "failed");
  assert.equal(typeof c.reason, "string");
  assert.ok(c.reason.length > 0);
});

// captureNoLensServed: a legitimate no-op, distinguishable from a silent non-run.

function noLensRound1(t) {
  const tmp = tempFolder(t, "faff-srp-none-");
  const r = captureNoLensServed(tmp, 1);
  return { tmp, r };
}

test("no-lens-served → state:skipped-no-lens", (t) => {
  const { r } = noLensRound1(t);
  assert.equal(r.state, "skipped-no-lens");
});

test("no-lens-served → no pin file", (t) => {
  const { tmp } = noLensRound1(t);
  assert.equal(existsSync(join(tmp, "pinned-reviewer.json")), false);
});

test("no-lens-served → no served-1.json", (t) => {
  const { tmp } = noLensRound1(t);
  assert.ok(!readServedIdentity(tmp, 1));
});

test("no-lens-served → pin-capture.json{skipped-no-lens, round:1}", (t) => {
  const { tmp } = noLensRound1(t);
  const c = readCaptureOutcome(tmp);
  assert.ok(c);
  assert.equal(c.state, "skipped-no-lens");
  assert.equal(c.round, 1);
});

test("nothing served → resolve is unpinned", (t) => {
  const { tmp } = noLensRound1(t);
  assert.equal(resolvePinChain(CFG, tmp, undefined).pinned, false);
});

// captureReadFailure: fold beside an established capture; fresh-write otherwise.

function readFailureWithNoPrior(t) {
  const tmp = tempFolder(t, "faff-srp-readfail-");
  const fresh = captureReadFailure(tmp, 2, "boom");
  return { tmp, fresh };
}

// Round 1 is captured over the first failure, then a second failure folds into the captured marker.
function readFailureOnCapturedPrior(t) {
  const { tmp } = readFailureWithNoPrior(t);
  capturePin(tmp, CFG.adversarial.backends, 0, 1);
  const before = readCaptureOutcome(tmp);
  const folded = captureReadFailure(tmp, 3, "x".repeat(500));
  return { tmp, before, folded };
}

test("read-failure, no prior → {failed} without marker_preserved", (t) => {
  const { fresh } = readFailureWithNoPrior(t);
  assert.equal(fresh.state, "failed");
  assert.equal(fresh.marker_preserved, undefined);
});

test("read-failure, no prior → pin-capture.json{failed, round:2, reason}", (t) => {
  const { tmp } = readFailureWithNoPrior(t);
  const c = readCaptureOutcome(tmp);
  assert.ok(c);
  assert.equal(c.state, "failed");
  assert.equal(c.round, 2);
  assert.equal(c.reason, "boom");
});

test("read-failure on captured prior → marker_preserved", (t) => {
  const { folded } = readFailureOnCapturedPrior(t);
  assert.equal(folded.state, "failed");
  assert.equal(folded.marker_preserved, true);
});

test("read-failure fold keeps state/round/ts and records last_failure_* (reason bounded)", (t) => {
  const { tmp, before } = readFailureOnCapturedPrior(t);
  const c = readCaptureOutcome(tmp);
  assert.equal(c.state, "captured");
  assert.equal(c.round, 1);
  assert.equal(c.ts, before.ts);
  assert.equal(c.backend_identity, before.backend_identity);
  assert.equal(c.last_failure_round, 3);
  assert.equal(c.last_failure_reason.length, 200);
  assert.equal(typeof c.last_failure_ts, "string");
});

// scrub / isWellFormedIdentity round-trip + tolerance

test("scrub strips control chars", () => {
  assert.equal(scrub("a\x00b\x1fc"), "abc");
});

test("scrub bounds to 200 chars", () => {
  assert.equal(scrub("x".repeat(500)).length, 200);
});

test("isWellFormedIdentity accepts a well-formed 3-segment identity", () => {
  assert.equal(isWellFormedIdentity("openai|mA|https://a/v1"), true);
});

test("isWellFormedIdentity rejects the degenerate backendIdentity(null) '|'", () => {
  assert.equal(isWellFormedIdentity(backendIdentity(null)), false);
});

test("isWellFormedIdentity rejects a torn '||' identity", () => {
  assert.equal(isWellFormedIdentity("||"), false);
});

test("isWellFormedIdentity rejects a non-string", () => {
  assert.equal(isWellFormedIdentity(undefined), false);
  assert.equal(isWellFormedIdentity(null), false);
});

test("scrub(backendIdentity()) format round-trip stays well-formed", () => {
  assert.equal(isWellFormedIdentity(scrub(backendIdentity({ provider: "p", model: "m", host: "h" }))), true);
});

// readCaptureOutcome / readServedIdentity tolerate absent + malformed

test("readCaptureOutcome absent → null", (t) => {
  assert.equal(readCaptureOutcome(tempFolder(t, "faff-srp-reader-")), null);
});

test("readServedIdentity absent → null", (t) => {
  assert.equal(readServedIdentity(tempFolder(t, "faff-srp-reader-"), 1), null);
});

test("readCaptureOutcome malformed → null (never throws)", (t) => {
  const tmp = tempFolder(t, "faff-srp-reader-");
  writeFileSync(pinCapturePath(tmp), "not json");
  assert.equal(readCaptureOutcome(tmp), null);
});

test("readServedIdentity malformed → null (never throws)", (t) => {
  const tmp = tempFolder(t, "faff-srp-reader-");
  writeFileSync(pinCapturePath(tmp), "not json");
  writeFileSync(servedIdentityPath(tmp, 3), "{ broken");
  assert.equal(readServedIdentity(tmp, 3), null);
});

// CLI cases: the handler runs in process. Each test replays the self-test's round 1 and round 2 captures in a new folder; the later cases then make their own call.

function cliCaptured(t) {
  const tmp = tempFolder(t, "faff-srp-cli-");
  const bj = join(tmp, "backends.json");
  writeFileSync(bj, JSON.stringify(CFG.adversarial.backends));
  const cap = runInProcess(cmdSpecReviewPin, ["--capture", "--dir", tmp, "--backends-json", bj, "--winner-index", "0", "--round", "1"]);
  const capAgain = runInProcess(cmdSpecReviewPin, ["--capture", "--dir", tmp, "--backends-json", bj, "--winner-index", "1", "--round", "2"]);
  return { tmp, bj, cap, capAgain };
}

test("CLI capture exit 0", (t) => {
  const { cap } = cliCaptured(t);
  assert.equal(cap.code, 0);
  assert.equal(JSON.parse(cap.stdout).written, true);
});

test("CLI capture idempotent exit 0 written:false", (t) => {
  const { capAgain } = cliCaptured(t);
  assert.equal(capAgain.code, 0);
  assert.equal(JSON.parse(capAgain.stdout).written, false);
});

test("CLI capture out-of-range → exit 2", (t) => {
  const { tmp, bj } = cliCaptured(t);
  const badIdx = runInProcess(cmdSpecReviewPin, ["--capture", "--dir", join(tmp, "fresh"), "--backends-json", bj, "--winner-index", "9", "--round", "1"]);
  assert.equal(badIdx.code, 2);
});

test("CLI capture missing --round → exit 2 (usage error)", (t) => {
  const { tmp, bj } = cliCaptured(t);
  const noRound = runInProcess(cmdSpecReviewPin, ["--capture", "--dir", tmp, "--backends-json", bj, "--winner-index", "0"]);
  assert.equal(noRound.code, 2);
});

test("CLI --no-lens-served exit 0, state:skipped-no-lens", (t) => {
  const { tmp } = cliCaptured(t);
  const noLens = runInProcess(cmdSpecReviewPin, ["--capture", "--dir", join(tmp, "empty"), "--no-lens-served", "--round", "1"]);
  assert.equal(noLens.code, 0);
  assert.equal(JSON.parse(noLens.stdout).state, "skipped-no-lens");
});

test("CLI both --no-lens-served and --winner-index → usage error", (t) => {
  const { tmp, bj } = cliCaptured(t);
  const both = runInProcess(cmdSpecReviewPin, ["--capture", "--dir", tmp, "--no-lens-served", "--backends-json", bj, "--winner-index", "0", "--round", "1"]);
  assert.ok(both.code !== 0);
});

// specReviewDir and the spec-review-dir handler

test("no run-dir → .faff/spec-review/<issue>", () => {
  assert.equal(specReviewDir("FAFF-886", null), join(".faff", "spec-review", "FAFF-886"));
});

test("run-dir set → <run-dir>/<issue>/spec-review", () => {
  assert.equal(specReviewDir("FAFF-886", "/runs/r1"), join("/runs/r1", "FAFF-886", "spec-review"));
});

test("uses path.sep, no double slash", () => {
  assert.ok(!specReviewDir("FAFF-886", null).includes(sep + sep));
});

// Sets $FAFF_RUN_DIR for one test (or clears it, with undefined) and restores it afterwards.
function setRunDirEnv(t, value) {
  const saved = process.env.FAFF_RUN_DIR;
  t.after(() => {
    if (saved === undefined) delete process.env.FAFF_RUN_DIR; else process.env.FAFF_RUN_DIR = saved;
  });
  if (value === undefined) delete process.env.FAFF_RUN_DIR; else process.env.FAFF_RUN_DIR = value;
}

test("CLI --run-dir wins over $FAFF_RUN_DIR", (t) => {
  setRunDirEnv(t, "/env/run");
  const viaFlag = runInProcess(cmdSpecReviewDir, ["--issue", "FAFF-886", "--run-dir", "/flag/run"]);
  assert.equal(viaFlag.code, 0);
  assert.equal(viaFlag.stdout.trim(), join("/flag/run", "FAFF-886", "spec-review"));
});

test("CLI falls back to $FAFF_RUN_DIR when no flag", (t) => {
  setRunDirEnv(t, "/env/run");
  const viaEnv = runInProcess(cmdSpecReviewDir, ["--issue", "FAFF-886"]);
  assert.equal(viaEnv.code, 0);
  assert.equal(viaEnv.stdout.trim(), join("/env/run", "FAFF-886", "spec-review"));
});

test("CLI no run-dir at all → interactive .faff path", (t) => {
  setRunDirEnv(t, undefined);
  const noneSet = runInProcess(cmdSpecReviewDir, ["--issue", "FAFF-886"]);
  assert.equal(noneSet.code, 0);
  assert.equal(noneSet.stdout.trim(), join(".faff", "spec-review", "FAFF-886"));
});

// --- Prep scratch directory and swap-reset wiring. ---

test("prep takes its prepared scratch directory into the round; carry-check can resolve it before review", () => {
  const body = readFileSync(PREP_SKILL, "utf8");
  assert.match(body, /scratch_dir.*prep-context/, "prep reuses the directory freshly resolved by context preparation");
  assert.match(body, /spec-review-dir --issue/, "carry-check resolves its directory before a review may be necessary");
  assert.match(body, /"\$faff" spec-review round --issue <ISSUE-XX> --dir "\$scratch"/, "the round call records and reads under the resolved dir");
  assert.doesNotMatch(body, /faff spec-review-convergence --dir/, "convergence is read inside the round call, never beside it");
  assert.doesNotMatch(body, /faff spec-review-convergence --dir <the run's spec-review dir>/, "no stale hardcoded-dir wording");
});

test("prep SKILL governs the window through `spec-review round --served`, never a hand-derived swap comparison", () => {
  const body = readFileSync(PREP_SKILL, "utf8");
  assert.match(body, /--occupant <adversarial\|single-pass> \[--served any\|none\]/, "the round call carries the occupant and its servedness");
  assert.match(body, /--served any/);
  assert.match(body, /--served none/);
  assert.doesNotMatch(body, /spec-review-window --govern/, "prep no longer calls the governance CLI by hand — the round call runs it");
  assert.doesNotMatch(body, /the served backend \(read from the occupant's.*header\) differs from the pinned backend/, "the old hand-derived swap-comparison prose is gone");
  assert.doesNotMatch(body, /"\$faff" spec-review-window --set \$n --dir \$scratch/, "prep never hand-sets window_start on a swap");
});

test("prep SKILL asserts the governance step ran: the round call fails safe on a missing governance-<n>.json", () => {
  const body = readFileSync(PREP_SKILL, "utf8");
  assert.match(body, /governance-<n>\.json/);
  assert.match(body, /window_start := n/, "a fault or a missing governance record resets the window to n");
  assert.match(body, /Copy every `warnings` line into `prep\.md`/, "the governance anomaly, fault and missing-record warnings are surfaced loud into prep.md");
});

test("prep SKILL bounds churn to the window: the round call compares against the previous round in the window", () => {
  const body = readFileSync(PREP_SKILL, "utf8");
  assert.match(body, /checks churn against the previous round in the window/);
  assert.match(body, /spec-review round --open-window --dir \$scratch/, "a human unpark opens a new window through the round call");
});
