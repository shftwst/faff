// ===========================================================================
// === region:factory — build-review-convergence — FAFF-996: let the fix-cap yield to a converging reviewer ===
// The build-review dialogue loop's fix cap (`review-iteration-cap`, appetite-scaled 1/3/5/10)
// would force the loop to the would-be-park point on the Nth fix round even when the
// independent reviewer is measurably converging — its standing-critical count strictly
// falling round-on-round, with no new critical identity appearing. This resolver is the
// sibling of `spec-review-convergence.js`, ported one altitude down: same directory-read +
// numeric-ordering + `--window-start` scaffolding, but the comparator tracks the
// STANDING-CRITICAL finding_id SET (p-10 digest), never a lens-set, and carries no
// `blocker_free_latest`-style third clause.
//
// [folded 2026-09-19] Exact, single definition (WHAT/HOW/DONE all state it identically):
// `converging: true` iff, over the rounds in `[window-start .. n]`, (i) the standing-critical
// COUNT strictly decreases every round, AND (ii) no new `finding_id` appeared since the prior
// round. There is NO third "latest round critical-free" clause — convergence is only ever
// consulted while standing criticals are non-empty (the fix-cap-exhaustion yield check), so a
// zero-blockers-in-latest requirement would return `converging:false` on every call. A
// strictly-decreasing sequence of non-negative integers is self-terminating, so a yielding loop
// always terminates.
//
// Reuses `roundFilesInDir` from `spec-review-convergence.js` (the directory lister + numeric
// sort — shape-agnostic, a legal factory-to-factory require edge, ADR-0042, the same edge
// `spec-review-window.js` already uses to reach it) and `standingCriticalIds` /
// `readRoundRecord` from `build-review-churn.js` / `spec-review-churn.js` respectively — no
// second copy of either.
// ===========================================================================

"use strict";

const { parseArgs, usageError } = require("./argv");
const { roundFilesInDir } = require("./spec-review-convergence");
const { readRoundRecord } = require("./spec-review-churn");
const { standingCriticalIds } = require("./build-review-churn");
const { resolveRoundChain } = require("./finding-id");

// standingCriticalCount(findings) -> the standing-critical count for a round (the number of
// distinct standing-critical finding_id's — dedupes a same-identity double-report).
function standingCriticalCount(findings, round) {
  return standingCriticalIds(findings, round).length;
}

function criticalIdSet(findings, entries) {
  const set = new Set();
  findings.forEach((f, i) => {
    if (f && typeof f === "object" && f.severity === "critical") set.add(entries[i].id);
  });
  return Array.from(set).sort();
}

// computeConvergence(rounds, windowStart, roundNumbers) -> BuildReviewConvergenceResult
//   rounds       — the parsed DialogueRoundRecords ({signal, findings, author_replies}), ALREADY
//                  ordered by round number (the CLI wrapper owns the directory read + sort).
//   windowStart  — optional: only rounds numbered `windowStart` or later are compared; earlier
//                  rounds only resolve carried ids (FAFF-1276). The step into the window is not
//                  compared.
//   roundNumbers — optional: each round's number (the CLI passes file numbers); defaults to the
//                  1-based list position.
// Pure: no I/O. Ids come from `resolveRoundChain` over every given round. `converging` is true
// iff, across the window, the standing-critical count strictly decreases at every consecutive
// step AND no new standing-critical finding_id appears at any step.
function computeConvergence(rounds, windowStart = 1, roundNumbers = null) {
  const all = Array.isArray(rounds) ? rounds : [];
  const numbers = all.map((_, i) => (Array.isArray(roundNumbers) && roundNumbers[i] != null ? roundNumbers[i] : i + 1));
  const findingsAt = all.map((r) => (r && Array.isArray(r.findings) ? r.findings : []));
  const resolved = resolveRoundChain(all.map((_, i) => ({ round: numbers[i], findings: findingsAt[i] })));
  const inWindow = all.map((_, i) => i).filter((i) => numbers[i] >= windowStart);
  const list = inWindow.map((i) => all[i]);
  const idSets = inWindow.map((i) => criticalIdSet(findingsAt[i], resolved[i]));
  const totals = idSets.map((ids) => ids.length);

  if (list.length < 2) {
    return {
      converging: false,
      totals,
      strictly_decreasing: false,
      no_new_finding: true,
      new_finding_ids_by_step: [],
      reason: "need >=2 rounds to assess a trend",
    };
  }

  const new_finding_ids_by_step = [];
  for (let i = 0; i < list.length - 1; i++) {
    const prevAsSet = new Set(idSets[i]);
    new_finding_ids_by_step.push(idSets[i + 1].filter((id) => !prevAsSet.has(id)));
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

  const firstNewStep = new_finding_ids_by_step.findIndex((step) => step.length > 0);
  const no_new_finding = firstNewStep === -1;

  const converging = strictly_decreasing && no_new_finding;

  let reason;
  if (converging) {
    reason = `strictly converging: standing-critical totals ${totals.join("→")}, no new finding_id`;
  } else if (!strictly_decreasing) {
    const k = firstNonDecreasingStep;
    reason = `not strictly decreasing at step ${k + 1} (totals ${totals[k]}→${totals[k + 1]})`;
  } else {
    const k = firstNewStep;
    reason = `new standing-critical finding_id(s) at step ${k + 1}: ${new_finding_ids_by_step[k].join(", ")}`;
  }

  return { converging, totals, strictly_decreasing, no_new_finding, new_finding_ids_by_step, reason };
}

// `faff build-review-convergence --dir <build-review-dir> [--window-start N]` — reads every
// round-<n>.json in DIR, orders by <n>, computes a BuildReviewConvergenceResult, prints it as
// JSON to stdout, exit 0. A missing/unreadable directory degrades to `converging:false`
// (fail-safe = do not yield = park). A malformed round record is fail-loud (exit 2).
// `--window-start N` bounds the comparison to `[N .. max]` (an integer >= 1, else usage error).
const BUILD_REVIEW_CONVERGENCE_SPEC = { flags: { "--dir": { arity: 1 }, "--window-start": { arity: 1 } } };
const BUILD_REVIEW_CONVERGENCE_USAGE = "usage: faff build-review-convergence --dir <build-review-dir> [--window-start N]";

function cmdBuildReviewConvergence(args) {
  const { values, errors } = parseArgs(args, BUILD_REVIEW_CONVERGENCE_SPEC);
  if (errors.length) return usageError(errors, BUILD_REVIEW_CONVERGENCE_USAGE);
  if (values["--dir"] == null) {
    return usageError([{ code: "missing-value", detail: "--dir is required" }], BUILD_REVIEW_CONVERGENCE_USAGE);
  }
  const dir = values["--dir"];

  let windowStart = null;
  if (values["--window-start"] != null) {
    const raw = values["--window-start"];
    if (!/^\d+$/.test(String(raw)) || parseInt(raw, 10) < 1) {
      return usageError(
        [{ code: "invalid-value", detail: `--window-start expects an integer >= 1, got "${raw}"` }],
        BUILD_REVIEW_CONVERGENCE_USAGE,
      );
    }
    windowStart = parseInt(raw, 10);
  }

  let files;
  try {
    files = roundFilesInDir(dir);
  } catch (e) {
    console.log(JSON.stringify({ converging: false, reason: "build-review dir unreadable" }));
    return 0;
  }

  const rounds = [];
  for (const f of files) {
    const read = readRoundRecord(f.path);
    if (read.malformed) {
      process.stderr.write(`faff build-review-convergence: ${f.path} is not valid JSON (${read.malformed})\n`);
      return 2;
    }
    if (read.missing) {
      process.stderr.write(`faff build-review-convergence: ${f.path} could not be read (${read.error && read.error.message})\n`);
      return 2;
    }
    rounds.push(read.record);
  }

  const result = computeConvergence(rounds, windowStart != null ? windowStart : 1, files.map((f) => f.n));
  console.log(JSON.stringify(result));
  return 0;
}

module.exports = {
  cmdBuildReviewConvergence,
  computeConvergence,
  standingCriticalCount,
};
