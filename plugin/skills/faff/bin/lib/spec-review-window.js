// ===========================================================================
// === region:factory — spec-review-window — FAFF-909: persist the convergence window ===
// The prep↔review Spec-review loop grants the next round only while the reviewer is
// CONVERGING across one continuous conversation — the round range `[window_start .. n]`
// the convergence + churn checks are allowed to compare over. Before this module both
// halves of that state lived only in the prep agent's head: `window_start` and the round
// counter `n`. A sentry kill or a human unpark dropped `window_start` (re-initialised to
// 1) AND rewound the counter to 1, so a resumed loop OVERWROTE its own earlier
// `round-<n>.json` records and then compared convergence across records from different
// conversations — both a false yield and a false park, plus outright data loss.
//
// This module owns the two deterministic pieces that close both halves:
//   - `nextRoundNumber(dir)` — the next round number derived FROM DISK
//     (`max(roundFilesInDir) + 1`, or 1 for an empty/absent/unreadable dir), so a resumed
//     loop APPENDS `round-<max+1>.json` rather than rewriting `round-1.json`. The prep
//     agent stops holding a counter and asks disk each round.
//   - `readWindowStart(dir)` / `writeWindowStart(dir, n)` — the `$scratch/window.json`
//     sidecar holding a single persisted integer, read back on resume/unpark. An absent
//     marker defaults to 1 (fail-SAFE: a wider window can only make convergence harder to
//     reach, never easier, so it can only over-park, never over-yield).
//
// It parallels spec-review-pin.js (which groups the pin sidecar + `specReviewDir`) and
// reuses `roundFilesInDir` from spec-review-convergence.js — factory → factory is a legal
// require edge (ADR-0042), the same edge convergence already uses to reach churn.
//
// NO fingerprints, no hashing: the window is one persisted integer, so nothing here
// depends on byte-stable re-serialisation across a restart. ADDITIVE ONLY: the
// `round-<n>.json` body stays exactly `{verdict, objections}`; the window marker is a
// separate sidecar, exactly as `pinned-reviewer.json` (FAFF-886) sits beside the round
// records without touching them.
// ===========================================================================

"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { parseArgs, usageError } = require("./argv");
const { roundFilesInDir, rejectedRoundFilesInDir } = require("./spec-review-convergence");
const {
  backendIdentity, isWellFormedIdentity, readCaptureOutcome, readServedIdentity, atomicWriteJSON,
  captureNoLensServed,
} = require("./spec-review-pin");

const WINDOW_MARKER = "window.json";

// nextRoundNumber(dir) -> the next 1-indexed round number to write.
//   max(n over roundFilesInDir and rejectedRoundFilesInDir) + 1, or 1 when the directory is empty, absent, or
//   unreadable. This is the WRITE-path counter, so an unreadable dir returning 1 can
//   never silently overwrite anything — there is nothing on disk to overwrite.
function nextRoundNumber(dir) {
  let files;
  try {
    files = [...roundFilesInDir(dir), ...rejectedRoundFilesInDir(dir)];
  } catch (e) {
    // ENOENT / unreadable directory — a fresh loop starts at round 1.
    return 1;
  }
  if (!files.length) return 1;
  let max = 0;
  for (const f of files) if (f.n > max) max = f.n;
  return max + 1;
}

// A fail-loud marker error the CLI wrapper maps to exit 2. readWindowStart THROWS this
// only on a present-but-broken marker (a non-ENOENT read error, unparseable JSON, or an
// out-of-shape `window_start`) — never on an absent marker, which is the fail-safe
// default-to-1 path. Parity with the round-record readers' fail-loud policy.
class WindowMarkerError extends Error {
  constructor(detail) {
    super(detail);
    this.name = "WindowMarkerError";
    this.failLoud = true;
  }
}

// readWindowStart(dir) -> the persisted window_start integer.
//   Absent window.json                        -> 1 (fail-safe default; see the header).
//   Present but unreadable / corrupt / invalid -> throws WindowMarkerError (CLI exit 2).
// Extra fields in the marker are ignored (additive-tolerant), exactly as the round-record
// reader tolerates extra keys — only `window_start` is read.
function readWindowStart(dir) {
  const p = path.join(dir, WINDOW_MARKER);
  let raw;
  try {
    raw = fs.readFileSync(p, "utf8");
  } catch (e) {
    if (e && e.code === "ENOENT") return 1;
    // A present-but-unreadable sidecar (permission, etc.) is plumbing corruption.
    throw new WindowMarkerError(`${p} could not be read: ${e && e.message}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    throw new WindowMarkerError(`${p} is not valid JSON: ${e && e.message}`);
  }
  const ws = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed.window_start : undefined;
  if (!Number.isInteger(ws) || ws < 1) {
    throw new WindowMarkerError(`${p} window_start is not an integer >= 1`);
  }
  return ws;
}

// writeWindowStart(dir, n) -> writes { "window_start": n } to $dir/window.json, creating
// the scratch dir if absent. Owns one write; the caller has already validated `n`.
function writeWindowStart(dir, n) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, WINDOW_MARKER), JSON.stringify({ window_start: n }));
}

// A strict integer-string check for the CLI's `--set N` / `--round N`: exactly one or
// more digits, value >= 1. Rejects "1.5", "1e2", "-1", "abc", "" — a usage error, never
// silently coerced.
function parsePositiveIntArg(s) {
  if (!/^\d+$/.test(String(s == null ? "" : s))) return null;
  const n = parseInt(s, 10);
  return n >= 1 ? n : null;
}

// ===========================================================================
// === FAFF-1052 — `--govern`: deterministic window governance ===
// The swap/window rule prep used to hand-derive (parse the occupant's served-backend
// header, compare against the pin, --set the window by hand) now lives here as one
// pure, unit-testable state machine, reading the occupant-written served-<n>.json (the
// SOLE served-identity source — no caller override, no prep-side re-derivation from a
// pin-first --resolve, which would compare the pin against itself on a fallback-served
// round and miss the swap). It writes governance-<n>.json on EVERY path it reaches —
// the exit-0 actions AND the served-path exit-2 faults — mirroring spec-review-pin.js's
// "records on every path" property for pin-capture.json, so the governance seam is
// mechanically symmetric to the capture seam rather than another silently-skippable
// prose step one seam up.
// ===========================================================================

function governanceRecordPath(dir, n) { return path.join(dir, `governance-${n}.json`); }

// readPinForGovernance(dir) -> the parsed pin object, or:
//   null  — pinned-reviewer.json is genuinely ABSENT (ENOENT)      -> the pin==null branch
//   {}    — pinned-reviewer.json is PRESENT but unreadable/torn/non-object -> a degenerate
//           "||" identity via backendIdentity({}), which isWellFormedIdentity() rejects,
//           taking the pin-identity-malformed fault path. A torn pin is never silently
//           read as "no pin" (that would wrongly take the softer unpinnable-reset instead
//           of the fault the spec names for this exact case).
function readPinForGovernance(dir) {
  const p = path.join(dir, "pinned-reviewer.json");
  let raw;
  try { raw = fs.readFileSync(p, "utf8"); }
  catch (e) {
    if (e && e.code === "ENOENT") return null;
    return {}; // present but unreadable — torn, not absent
  }
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed;
  } catch (e) {
    return {}; // torn JSON — degenerate identity, never a silent "no pin"
  }
}

// The GovernanceResult's capture_state/capture_round cross-refs (Rev 6): "absent" /
// null when no pin-capture.json marker exists at all, else the marker's own state/round.
function captureCrossRefs(cap) {
  return {
    capture_state: cap && cap.state ? cap.state : "absent",
    capture_round: cap && Number.isInteger(cap.round) ? cap.round : null,
  };
}

// govern(dir, n, servedness) -> { code, result, detail? }. servedness is "no-lens" or
// "any-served" (the CLI has already enforced exactly-one-of + a validated round >= 1
// BEFORE calling this — this function does no arg validation of its own).
//   code 0 -> result is the persisted GovernanceResult.
//   code 2 -> a served-path fault (torn pin / missing-or-malformed served identity) OR a
//             malformed window.json; result is the persisted GovernanceResult on the
//             fault path (so a caller can log the anomaly), or null on the window.json
//             read fault (no governance record — the round never reached a decision).
function govern(dir, n, servedness) {
  const ts = new Date().toISOString();

  let ws;
  try {
    ws = readWindowStart(dir);
  } catch (e) {
    // A malformed window.json is plumbing corruption discovered before any governance
    // decision can be reached — fail loud exactly as --read already does. No record is
    // written (mirrors the pre-read arg-validation errors: the round never reached a
    // decision point this artifact could describe).
    return { code: 2, result: null, detail: e && e.message };
  }

  const pin = readPinForGovernance(dir);
  const cap = readCaptureOutcome(dir);
  const { capture_state, capture_round } = captureCrossRefs(cap);

  if (servedness === "no-lens") {
    // Nothing served this round: no comparable objections produced. window.json is NOT
    // rewritten — a legitimate no-op, recorded, never turned into a failure.
    const result = { round: n, window_start: ws, action: "no-lens", anomaly: null, served_identity: null, capture_state, capture_round, ts };
    atomicWriteJSON(governanceRecordPath(dir, n), result);
    return { code: 0, result };
  }

  // --any-served from here.
  // Served but NO pin -> UNPINNABLE. Checked BEFORE the served-identity requirement: a
  // FAFF-996 recurrence (occupant serves but dies before capture, so neither pin nor
  // served-<n>.json exists) MUST take this fail-safe, never the exit-2 below.
  if (pin === null) {
    writeWindowStart(dir, n);
    const anomaly = n === 1 ? "round1-capture-missed" : "unpinnable";
    const servedRec = readServedIdentity(dir, n);
    const result = {
      round: n, window_start: n, action: "unpinnable-reset", anomaly,
      served_identity: servedRec ? servedRec.served_identity : null,
      capture_state, capture_round, ts,
    };
    atomicWriteJSON(governanceRecordPath(dir, n), result);
    return { code: 0, result };
  }

  // Pin present -> a swap comparison is meaningful, so BOTH operands must be well-formed
  // ("one identity function, both sides", applied symmetrically) — the stored pin
  // identity first, since a torn pin makes the served-identity question moot.
  const pinIdentity = backendIdentity(pin);
  if (!isWellFormedIdentity(pinIdentity)) {
    writeWindowStart(dir, n);
    const result = { round: n, window_start: n, action: "fault", anomaly: "pin-identity-malformed", served_identity: null, capture_state, capture_round, ts };
    atomicWriteJSON(governanceRecordPath(dir, n), result);
    return { code: 2, result };
  }

  const servedRec = readServedIdentity(dir, n);
  const servedIdentity = servedRec ? servedRec.served_identity : undefined;
  if (servedIdentity == null || !isWellFormedIdentity(servedIdentity)) {
    // Pin present but no readable well-formed served reviewer for THIS round -> a
    // served-path fault + unpinnable fail-safe, never a silent compare.
    writeWindowStart(dir, n);
    const result = { round: n, window_start: n, action: "fault", anomaly: "served-identity-missing-or-malformed", served_identity: null, capture_state, capture_round, ts };
    atomicWriteJSON(governanceRecordPath(dir, n), result);
    return { code: 2, result };
  }

  let capRound;
  let anomaly;
  if (cap && cap.state === "captured") { capRound = cap.round; anomaly = null; }
  // The marker cannot vouch for the pin's capture round, so the window narrows to n for the
  // same reason the pin === null arm above does: no unvouched round is compared across.
  else { capRound = n; anomaly = cap ? "pin-marker-contradiction" : "pin-marker-missing"; } // recorded, exit 0

  let action = "unchanged";
  let newWs = ws;
  if (newWs < capRound) { newWs = capRound; action = anomaly === null ? "late-pin-advance" : "unpinnable-reset"; } // (L) late pin
  if (servedIdentity !== pinIdentity) { newWs = n; action = "swap-reset"; } // (S) swap within a pinned span

  writeWindowStart(dir, newWs);
  const result = { round: n, window_start: newWs, action, anomaly, served_identity: servedIdentity, capture_state, capture_round, ts };
  atomicWriteJSON(governanceRecordPath(dir, n), result);
  return { code: 0, result };
}

// ---------------------------------------------------------------------------
// CLI wrapper
// ---------------------------------------------------------------------------
// `faff spec-review-window (--next-round | --read | --set N | --govern) --dir <scratch>`
//   --next-round : prints the next round integer (max+1, or 1 for empty/absent/unreadable)
//   --read       : prints the persisted window_start (1 when window.json absent; exit 2 on a
//                  present-but-malformed marker)
//   --set N      : writes { "window_start": N } (N an integer >= 1, else usage error exit 2)
//   --govern --round N (--any-served | --no-lens) : the FAFF-1052 deterministic window-
//                  governance state machine — see `govern()` above. --round and exactly
//                  one of the servedness flags are required; both are validated BEFORE
//                  any read (a bad combination or degenerate round writes no record and
//                  leaves window.json byte-unchanged).
// Exactly one of --next-round / --read / --set / --govern is required; --dir is required.
const SPEC_REVIEW_WINDOW_SPEC = {
  flags: {
    "--next-round": { arity: 0 },
    "--read": { arity: 0 },
    "--set": { arity: 1 },
    "--govern": { arity: 0 },
    "--round": { arity: 1 },
    "--any-served": { arity: 0 },
    "--no-lens": { arity: 0 },
    "--dir": { arity: 1 },
  },
};
const SPEC_REVIEW_WINDOW_USAGE =
  "usage: faff spec-review-window (--next-round | --read | --set N | " +
  "--govern --round N (--any-served | --no-lens)) --dir <scratch>";

function cmdSpecReviewWindow(args) {
  const { values, errors } = parseArgs(args, SPEC_REVIEW_WINDOW_SPEC);
  if (errors.length) return usageError(errors, SPEC_REVIEW_WINDOW_USAGE);

  const isNext = !!values["--next-round"];
  const isRead = !!values["--read"];
  const isSet = values["--set"] != null;
  const isGovern = !!values["--govern"];
  const modeCount = (isNext ? 1 : 0) + (isRead ? 1 : 0) + (isSet ? 1 : 0) + (isGovern ? 1 : 0);
  if (modeCount !== 1) {
    return usageError(
      [{ code: "missing-value", detail: "exactly one of --next-round / --read / --set / --govern is required" }],
      SPEC_REVIEW_WINDOW_USAGE,
    );
  }

  // --govern's own arg validation (servedness exactly-one-of, --round an integer >= 1)
  // runs BEFORE --dir is required and BEFORE any read — a bad combination or a
  // degenerate round is a pure usage error: no governance record, window.json untouched.
  // (Rev 10, judge UPHOLD p-03: mirrors --capture's --round requirement and
  // writeWindowStart's own window_start >= 1 gate, so no degenerate round ever reaches
  // writeWindowStart or the governance-<n>.json filename.)
  if (isGovern) {
    const anyServed = !!values["--any-served"];
    const noLens = !!values["--no-lens"];
    if (anyServed === noLens) {
      return usageError(
        [{ code: "missing-value", detail: "exactly one of --any-served / --no-lens is required for --govern" }],
        SPEC_REVIEW_WINDOW_USAGE,
      );
    }
    const n = parsePositiveIntArg(values["--round"]);
    if (n == null) {
      return usageError(
        [{ code: "invalid-value", detail: `--govern requires --round to be an integer >= 1, got "${values["--round"]}"` }],
        SPEC_REVIEW_WINDOW_USAGE,
      );
    }
    if (values["--dir"] == null) {
      return usageError([{ code: "missing-value", detail: "--dir is required" }], SPEC_REVIEW_WINDOW_USAGE);
    }
    const { code, result, detail } = govern(values["--dir"], n, anyServed ? "any-served" : "no-lens");
    if (result == null) {
      process.stderr.write(`faff spec-review-window: ${detail}\n`);
      return 2;
    }
    console.log(JSON.stringify(result));
    return code;
  }

  if (values["--dir"] == null) {
    return usageError([{ code: "missing-value", detail: "--dir is required" }], SPEC_REVIEW_WINDOW_USAGE);
  }
  const dir = values["--dir"];

  if (isNext) {
    console.log(String(nextRoundNumber(dir)));
    return 0;
  }

  if (isRead) {
    let ws;
    try {
      ws = readWindowStart(dir);
    } catch (e) {
      process.stderr.write(`faff spec-review-window: ${e && e.message}\n`);
      return 2;
    }
    console.log(String(ws));
    return 0;
  }

  // --set N
  const n = parsePositiveIntArg(values["--set"]);
  if (n == null) {
    return usageError(
      [{ code: "invalid-value", detail: `--set expects an integer >= 1, got "${values["--set"]}"` }],
      SPEC_REVIEW_WINDOW_USAGE,
    );
  }
  writeWindowStart(dir, n);
  console.log(JSON.stringify({ window_start: n }));
  return 0;
}

module.exports = {
  nextRoundNumber,
  readWindowStart,
  writeWindowStart,
  WindowMarkerError,
  govern,
  cmdSpecReviewWindow,
};
