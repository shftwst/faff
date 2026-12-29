// ===========================================================================
// === region:factory — spec-review-churn — FAFF-707: detect a non-converging prep↔review loop ===
// The prep↔review Spec-review gate's 2-iteration cap (faff-prep/SKILL.md's Loop cap
// paragraph) bounds how many revise/reject-approach rounds run, but it counts rounds,
// not agreement — a reviewer that raises a genuinely NEW objecting lens every round
// looks identical, to that cap, as one that's steadily converging toward `approve`.
// Under the FAFF-694 codex run this let a spec balloon v1→v5 before the cap forced a
// decision, two rounds late.
//
// This resolver answers one narrow question — "did a lens that wasn't objecting in the
// prior round start objecting now?" — from two persisted round records (each the
// `{verdict, objections}` extraction JSON faff-prep already parses for the
// `faff contract spec-review-verdict` pipe, written verbatim to
// `.faff/runs/<run-id>/ISSUE-XX/spec-review/round-<n>.json`). It is PURE (no tracker/
// network writes — parity with review-iteration-cap.js / park-history.js): faff-prep
// reads the round records off disk and passes both paths in; this module never resolves
// a run-id or issue itself.
//
// Deliberately coarse: the objection shape (`spec-review-verdict.schema.json`) is exactly
// `{lens, severity}`, no stable id — so "the architectural objection cleared" and "a
// different architectural objection just replaced it" are indistinguishable at this
// granularity. The check tracks the LENS-SET only (did a new lens start objecting),
// never individual objections. See FAFF-707's spec, Design Decision Rationale, for the
// accepted narrow gap this leaves (a same-lens swap can read as convergence).
// ===========================================================================

"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { parseArgs, usageError } = require("./argv");

const { SPEC_REVIEW_LENSES } = require("./review-vocab");

// lensSet(objections) -> sorted, deduped array of lens strings appearing in a round
// record's `objections` array. Defensive against a missing/malformed `objections` field
// (mirrors computeSpecReviewVerdict's own tolerance in contract-defs.js) — an absent or
// non-array `objections`, or an entry with no string `lens`, contributes nothing rather
// than throwing; this module validates SHAPE for its own purposes only, it is not the
// contract's own schema check (that already ran, at write time, via
// `faff contract spec-review-verdict`).
function lensSet(objections) {
  const arr = Array.isArray(objections) ? objections : [];
  const set = new Set();
  for (const o of arr) {
    if (o && typeof o === "object" && typeof o.lens === "string" && o.lens) set.add(o.lens);
  }
  return Array.from(set).sort();
}

// roundNumberFromPath("…/round-3.json") -> 3; anything else -> null.
// The persisted round record body is exactly `{verdict, objections}` (WHAT decision (b)
// — no shape extension), so the round number this resolver cites in `reason` text is
// read from the `--prev` filename, never invented as a body field.
function roundNumberFromPath(p) {
  const m = path.basename(String(p || "")).match(/^round-(\d+)\.json$/);
  return m ? parseInt(m[1], 10) : null;
}

// detectSpecReviewChurn(prev, curr, prevRoundNumber) -> SpecReviewChurnResult
//   prev             — the parsed prior round record ({verdict, objections}), or `null`
//                       when no prior round exists on disk (the defensive default; faff-prep
//                       never calls this for round 1 — there is nothing yet to compare).
//   curr             — the parsed current round record. Required; the caller (faff-prep) only
//                       ever calls this once the current round's own record has been written.
//   prevRoundNumber  — the prior round's 1-indexed number (from its filename), or `null` when
//                       `prev` is null. Cosmetic only — it never affects the `churn` verdict.
// Pure: no I/O, no tracker/network calls. `churn` is true iff `curr`'s objecting lens-set
// contains a lens that was NOT objecting in `prev` — i.e. the lens-set grew, never merely
// held steady or shrank.
function detectSpecReviewChurn(prev, curr, prevRoundNumber) {
  const currLenses = lensSet(curr && curr.objections);
  if (prev === null || prev === undefined) {
    return { churn: false, prev_lenses: [], curr_lenses: currLenses, new_lenses: [], reason: "no prior round on disk" };
  }
  const prevLenses = lensSet(prev.objections);
  const prevAsSet = new Set(prevLenses);
  const newLenses = currLenses.filter((l) => !prevAsSet.has(l));
  const churn = newLenses.length > 0;
  const roundLabel = prevRoundNumber != null ? String(prevRoundNumber) : "the previous round";
  const reason = churn
    ? `new objecting lens(es) since round ${roundLabel}: ${newLenses.join(", ")}`
    : `objecting lens-set held steady or shrank since round ${roundLabel}`;
  return { churn, prev_lenses: prevLenses, curr_lenses: currLenses, new_lenses: newLenses, reason };
}

// readRoundRecord(p) -> { record } | { missing: true, error } | { malformed: string }
// Distinguishes "the file isn't there / can't be read" (ENOENT, permission, etc. — the
// degrade-to-no-churn case for `--prev`) from "the file is there but isn't valid JSON"
// (plumbing corruption — always fail-loud, for BOTH --prev and --curr; a file this same
// mechanism wrote being unparseable is never a legitimate degrade case).
function readRoundRecord(p) {
  let raw;
  try {
    raw = fs.readFileSync(p, "utf8");
  } catch (e) {
    return { missing: true, error: e };
  }
  try {
    return { record: JSON.parse(raw), raw };
  } catch (e) {
    return { malformed: e.message };
  }
}

// `faff spec-review-churn --prev <path> --curr <path>` — reads the two round-record JSON
// files, prints a SpecReviewChurnResult as JSON to stdout, exit 0. `--prev`/`--curr` are
// both required flags; a missing/malformed `--curr` (the just-computed current round) is
// always fail-loud (exit 2) — there is nothing to compare against otherwise. A missing/
// unreadable `--prev` degrades to `churn:false` (see detectSpecReviewChurn); a malformed
// `--prev` (present but corrupt JSON) is fail-loud (exit 2) — plumbing breakage, not a
// legitimate degrade case.
const SPEC_REVIEW_CHURN_SPEC = { flags: { "--prev": { arity: 1 }, "--curr": { arity: 1 } } };
const SPEC_REVIEW_CHURN_USAGE = "usage: faff spec-review-churn --prev <path> --curr <path>";

function cmdSpecReviewChurn(args) {
  const { values, errors } = parseArgs(args, SPEC_REVIEW_CHURN_SPEC);
  if (errors.length) return usageError(errors, SPEC_REVIEW_CHURN_USAGE);
  if (values["--prev"] == null || values["--curr"] == null) {
    return usageError([{ code: "missing-value", detail: "--prev and --curr are both required" }], SPEC_REVIEW_CHURN_USAGE);
  }
  const prevPath = values["--prev"];
  const currPath = values["--curr"];

  const currRead = readRoundRecord(currPath);
  if (currRead.malformed) {
    process.stderr.write(`faff spec-review-churn: --curr ${currPath} is not valid JSON (${currRead.malformed})\n`);
    return 2;
  }
  if (currRead.missing) {
    process.stderr.write(`faff spec-review-churn: --curr ${currPath} could not be read (${currRead.error && currRead.error.message})\n`);
    return 2;
  }

  const prevRead = readRoundRecord(prevPath);
  if (prevRead.malformed) {
    process.stderr.write(`faff spec-review-churn: --prev ${prevPath} is not valid JSON (${prevRead.malformed})\n`);
    return 2;
  }
  const prevRecord = prevRead.missing ? null : prevRead.record;
  const prevRoundNumber = prevRead.missing ? null : roundNumberFromPath(prevPath);

  const result = detectSpecReviewChurn(prevRecord, currRead.record, prevRoundNumber);
  console.log(JSON.stringify(result));
  return 0;
}

module.exports = {
  SPEC_REVIEW_LENSES,
  cmdSpecReviewChurn,
  detectSpecReviewChurn,
  lensSet,
  readRoundRecord,
  roundNumberFromPath,
};
