// ===========================================================================
// === region:factory — spec-review-convergence — FAFF-874: let the loop cap yield to a converging reviewer ===
// The prep↔review Spec-review gate's 2-iteration count cap (faff-prep/SKILL.md's Loop cap
// paragraph) force-parks `needs-human` on the third unresolved revise/reject-approach — it
// counts ROUNDS, not agreement, so a reviewer that is measurably CONVERGING (its total
// objection count strictly falling round-on-round, its remaining objections all in-place-
// fixable, and no new lens objecting) is parked identically to a thrashing one. This
// resolver is the deterministic convergence signal the count cap yields to: given the
// ordered round records, it answers "is this reviewer strictly converging across the whole
// window?" so faff-prep grants the next round instead of parking — and only while the
// signal holds.
//
// It reads the SAME persisted round records as spec-review-churn.js — each the
// `{verdict, objections}` extraction JSON faff-prep already parses for the
// `faff contract spec-review-verdict` pipe, written verbatim to
// `.faff/runs/<run-id>/ISSUE-XX/spec-review/round-<n>.json` — with NO schema change (total
// count = `objections.length`; blocker count = objections at `severity == "blocker"`; both
// derived). The pure comparator `detectSpecReviewConvergence(rounds)` carries no I/O
// (parity with `detectSpecReviewChurn`); the CLI wrapper owns the directory read + ordering.
//
// Convergence is ALL THREE, over the full available window, at EVERY consecutive step:
//   (1) strictly_decreasing — totals[i] > totals[i+1] every step (the raw "closing" signal),
//   (2) blocker_free_latest — the latest round has zero blocker-severity objections (a fresh
//       blocker is never waved through), and
//   (3) no_churn           — no lens objects in a round that wasn't objecting in its
//       predecessor, checked over EVERY step (extends spec-review-churn's round-1-vs-round-2
//       lens-set guard across the whole window, since round 3 can now yield to round 4).
// A strictly-decreasing sequence of non-negative integers is self-terminating (length
// <= initial+1), so a yielding loop always terminates — the first round that fails to
// strictly decrease, reintroduces a blocker, or churns re-fires the count cap and parks.
//
// The lens-set / blocker-severity granularity shares spec-review-churn's accepted narrow
// gap: objections carry no stable id (`spec-review-verdict.schema.json` is `{lens, severity}`),
// so a same-lens objection SWAP (shed two `architectural`, add one different `architectural`)
// reads as convergence. That is bounded by the self-terminating strict-decrease invariant
// (the count cannot fall forever) and left as an accepted gap — see FAFF-874's spec, HOW
// -> Failure modes. This module reuses spec-review-churn.js's `lensSet`
// / `readRoundRecord` (single source of truth for the shared shape; factory -> factory is a
// legal require edge, ADR-0042).
// ===========================================================================

"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { parseArgs, usageError } = require("./argv");
const { lensSet, readRoundRecord } = require("./spec-review-churn");

// blockerCount(objections) -> number of entries whose `severity == "blocker"`. Defensive
// against a missing/malformed `objections` field, exactly as lensSet is (an absent or
// non-array `objections`, or an entry with no string severity, contributes nothing) — this
// module validates SHAPE for its own purposes only; the contract's own schema check already
// ran at write time via `faff contract spec-review-verdict`.
function blockerCount(objections) {
  const arr = Array.isArray(objections) ? objections : [];
  let n = 0;
  for (const o of arr) {
    if (o && typeof o === "object" && o.severity === "blocker") n++;
  }
  return n;
}

// objectionCount(objections) -> total objection count for a round. Non-array -> 0.
function objectionCount(objections) {
  return Array.isArray(objections) ? objections.length : 0;
}

// detectSpecReviewConvergence(rounds) -> SpecReviewConvergenceResult
//   rounds — the parsed round records ({verdict, objections}), ALREADY ordered by round
//            number (the CLI wrapper owns the directory read + numeric sort). The comparator
//            reads only `objections`, never `verdict` — a round's counts and lens-set are
//            well-defined regardless of which loop-eligible verdict produced it (parity with
//            detectSpecReviewChurn).
// Pure: no I/O, no tracker/network calls. `converging` is true iff, across the full window,
// the total objection count strictly decreases at every consecutive step AND the latest
// round has zero blockers AND no new lens appears at any step.
function detectSpecReviewConvergence(rounds) {
  const list = Array.isArray(rounds) ? rounds : [];
  const totals = list.map((r) => objectionCount(r && r.objections));
  const blocker_counts = list.map((r) => blockerCount(r && r.objections));
  const lens_sets = list.map((r) => lensSet(r && r.objections));
  const blocker_free_latest = list.length > 0 ? blocker_counts[blocker_counts.length - 1] === 0 : false;

  // Defensive: a genuine cap-decision point always has >=3 rounds; a trend needs >=2.
  if (list.length < 2) {
    return {
      converging: false,
      totals,
      blocker_counts,
      strictly_decreasing: false,
      blocker_free_latest,
      no_churn: true,
      new_lenses_by_step: [],
      reason: "need >=2 rounds to assess a trend",
    };
  }

  const new_lenses_by_step = [];
  for (let i = 0; i < list.length - 1; i++) {
    const prevAsSet = new Set(lens_sets[i]);
    new_lenses_by_step.push(lens_sets[i + 1].filter((l) => !prevAsSet.has(l)));
  }

  let strictly_decreasing = true;
  let firstNonDecreasingStep = -1;
  for (let i = 0; i < totals.length - 1; i++) {
    if (!(totals[i] > totals[i + 1])) {
      strictly_decreasing = false;
      firstNonDecreasingStep = i;
      break;
    }
  }

  const firstChurnStep = new_lenses_by_step.findIndex((step) => step.length > 0);
  const no_churn = firstChurnStep === -1;

  const converging = strictly_decreasing && blocker_free_latest && no_churn;

  let reason;
  if (converging) {
    reason = `strictly converging: totals ${totals.join("→")}, latest round blocker-free, no new lens`;
  } else if (!strictly_decreasing) {
    const k = firstNonDecreasingStep;
    reason = `not strictly decreasing at step ${k + 1} (totals ${totals[k]}→${totals[k + 1]})`;
  } else if (!blocker_free_latest) {
    reason = `blocker(s) remain in the latest round (${blocker_counts[blocker_counts.length - 1]} blocker-severity)`;
  } else {
    const k = firstChurnStep;
    reason = `new objecting lens(es) at step ${k + 1}: ${new_lenses_by_step[k].join(", ")}`;
  }

  return {
    converging,
    totals,
    blocker_counts,
    strictly_decreasing,
    blocker_free_latest,
    no_churn,
    new_lenses_by_step,
    reason,
  };
}

// roundFilesInDir(dir) -> [{ n, path }] for entries matching /^round-(\d+)\.json$/, sorted
// ascending by the NUMERIC round number (so round-10 sorts after round-2, never lexically).
function roundFilesInDir(dir) {
  const out = [];
  for (const name of fs.readdirSync(dir)) {
    const m = name.match(/^round-(\d+)\.json$/);
    if (m) out.push({ n: parseInt(m[1], 10), path: path.join(dir, name) });
  }
  out.sort((a, b) => a.n - b.n);
  return out;
}

// rejectedRoundFilesInDir(dir) -> [{ n, path }] for entries matching /^round-(\d+)\.rejected\.json$/: the
// rounds that ran and that the verdict contract refused (FAFF-1559). They hold a number but never count
// as a review round, so only the numbering and the collation read this list.
function rejectedRoundFilesInDir(dir) {
  const out = [];
  for (const name of fs.readdirSync(dir)) {
    const m = name.match(/^round-(\d+)\.rejected\.json$/);
    if (m) out.push({ n: parseInt(m[1], 10), path: path.join(dir, name) });
  }
  out.sort((a, b) => a.n - b.n);
  return out;
}

// `faff spec-review-convergence --dir <spec-review-dir> [--window-start N]` — reads every
// round-<n>.json in the directory, orders them by <n>, computes a SpecReviewConvergenceResult,
// prints it as JSON to stdout, exit 0. A missing/unreadable directory DEGRADES to
// `converging:false` (fail-SAFE direction for a YIELD gate = do not yield = park as today, the
// opposite of churn's degrade direction). A malformed round record (present but corrupt JSON)
// is fail-loud (exit 2) — plumbing breakage, parity with spec-review-churn's `--curr`.
//
// FAFF-909: `--window-start N` bounds the comparison to the convergence window `[N .. max]` —
// after reading every record, keep only those with round number `>= N` before ordering and
// detecting, so a restart / human unpark can compare only records from one continuous
// conversation (matching how spec-review-churn is already window-scoped by its explicit
// `--prev`/`--curr` paths). Omitted → today's whole-directory behaviour, byte-identical. `N`
// must be an integer `>= 1` (else usage error exit 2); an `N` past the max round leaves fewer
// than two records in window, so detectSpecReviewConvergence returns `converging:false` with
// its existing "need >=2 rounds" reason — a park, the fail-safe direction.
const SPEC_REVIEW_CONVERGENCE_SPEC = { flags: { "--dir": { arity: 1 }, "--window-start": { arity: 1 } } };
const SPEC_REVIEW_CONVERGENCE_USAGE = "usage: faff spec-review-convergence --dir <spec-review-dir> [--window-start N]";

function cmdSpecReviewConvergence(args) {
  const { values, errors } = parseArgs(args, SPEC_REVIEW_CONVERGENCE_SPEC);
  if (errors.length) return usageError(errors, SPEC_REVIEW_CONVERGENCE_USAGE);
  if (values["--dir"] == null) {
    return usageError([{ code: "missing-value", detail: "--dir is required" }], SPEC_REVIEW_CONVERGENCE_USAGE);
  }
  const dir = values["--dir"];

  // --window-start N — a usage error (exit 2) when malformed, validated up front so it is
  // independent of whether the directory is readable (a usage error never depends on runtime
  // state). A strict integer-string check: one or more digits, value >= 1.
  let windowStart = null;
  if (values["--window-start"] != null) {
    const raw = values["--window-start"];
    if (!/^\d+$/.test(String(raw)) || parseInt(raw, 10) < 1) {
      return usageError(
        [{ code: "invalid-value", detail: `--window-start expects an integer >= 1, got "${raw}"` }],
        SPEC_REVIEW_CONVERGENCE_USAGE,
      );
    }
    windowStart = parseInt(raw, 10);
  }

  let files;
  try {
    files = roundFilesInDir(dir);
  } catch (e) {
    // Missing / unreadable directory — degrade to no-yield (park as today), never fail prep.
    console.log(JSON.stringify({ converging: false, reason: "spec-review dir unreadable" }));
    return 0;
  }

  // Bound the comparison to the window [windowStart .. max]: a read-time filter that leaves
  // every record in place for forensics (never archives/moves them).
  if (windowStart != null) {
    files = files.filter((f) => f.n >= windowStart);
  }

  const rounds = [];
  for (const f of files) {
    const read = readRoundRecord(f.path);
    if (read.malformed) {
      process.stderr.write(`faff spec-review-convergence: ${f.path} is not valid JSON (${read.malformed})\n`);
      return 2;
    }
    if (read.missing) {
      // Listed-then-vanished (a race) — treat like corrupt plumbing, fail-loud.
      process.stderr.write(`faff spec-review-convergence: ${f.path} could not be read (${read.error && read.error.message})\n`);
      return 2;
    }
    rounds.push(read.record);
  }

  const result = detectSpecReviewConvergence(rounds);
  console.log(JSON.stringify(result));
  return 0;
}

module.exports = {
  cmdSpecReviewConvergence,
  detectSpecReviewConvergence,
  blockerCount,
  objectionCount,
  roundFilesInDir,
  rejectedRoundFilesInDir,
};
