// ===========================================================================
// === region:factory — spec-review-churn — FAFF-707: detect a non-converging prep↔review loop ===
// The prep↔review Spec-review gate's 2-iteration cap (faff-prep/SKILL.md's Loop cap
// paragraph) bounds how many revise/reject-approach rounds run, but it counts rounds,
// not agreement — a reviewer that raises a genuinely NEW objecting lens every round
// looks identical, to that cap, as one that's steadily converging toward `approve`.
// Under the FAFF-694 codex run this let a spec balloon v1→v5 before the cap forced a
// decision, two rounds late.
//
// This resolver answers one narrow question — "did a lens that hasn't objected in any
// earlier round of the review window start objecting now with a major or a blocker?" — from the persisted round
// records of that window (each the
// `{verdict, objections}` extraction JSON faff-prep already parses for the
// `faff contract spec-review-verdict` pipe, written verbatim to
// `.faff/runs/<run-id>/ISSUE-XX/spec-review/round-<n>.json`). It is PURE (no tracker/
// network writes — parity with review-iteration-cap.js / park-history.js): faff-prep
// reads the round records off disk and passes one path for each earlier round of the
// window and one for the current round; this module never resolves a run-id or issue itself.
//
// Deliberately coarse: the objection shape (`spec-review-verdict.schema.json`) is exactly
// `{lens, severity}`, no stable id — so "the architectural objection cleared" and "a
// different architectural objection just replaced it" are indistinguishable at this
// granularity. The check tracks the LENS-SET only (did a new lens start objecting),
// never individual objections.
//
// The rule (FAFF-1650): `churn` is true only when a new lens raised an objection whose
// severity is anything other than "minor" (a parking lens). `new_lenses` still lists every
// new lens, so a minor-only new lens stays visible without stopping the review. See FAFF-707's spec, Design Decision Rationale, for the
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

// parkingLenses(newLenses, curr) -> sorted array of the new lenses with at least one
// current-round objection whose severity is not the string "minor". Tolerant of a missing or
// malformed `objections` field exactly as lensSet is.
function parkingLenses(newLenses, curr) {
  const wanted = new Set(newLenses);
  const objections = curr && Array.isArray(curr.objections) ? curr.objections : [];
  const set = new Set();
  for (const o of objections) {
    if (!o || typeof o !== "object" || typeof o.lens !== "string" || !o.lens) continue;
    if (wanted.has(o.lens) && o.severity !== "minor") set.add(o.lens);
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

// earlierLensSet(earlier) -> sorted, deduped lenses that objected in any earlier round.
//   earlier — [{ round, record }], the window's rounds below the current one.
// An entry with no claim in an `unavailable` record is a lens that was down, not an
// objection, so it is skipped here and nowhere else (lensSet keeps reading every entry).
function earlierLensSet(earlier) {
  const set = new Set();
  for (const e of Array.isArray(earlier) ? earlier : []) {
    const record = e && e.record;
    const objections = record && Array.isArray(record.objections) ? record.objections : [];
    const unavailable = !!record && record.verdict === "unavailable";
    for (const o of objections) {
      if (!o || typeof o !== "object" || typeof o.lens !== "string" || !o.lens) continue;
      if (unavailable && (o.claim === undefined || o.claim === null || o.claim === "")) continue;
      set.add(o.lens);
    }
  }
  return Array.from(set).sort();
}

// detectSpecReviewChurnInWindow(earlier, curr) -> SpecReviewChurnResult
//   earlier — [{ round, record }] for every earlier round of the window, ascending; empty
//             when none is on disk. The caller passes only in-window rounds below `curr`.
//   curr    — the parsed current round record ({verdict, objections}).
// Pure. `churn` is true iff a lens that objected in none of the earlier rounds raised a
// major or a blocker now (`parking_lenses` is non-empty); `new_lenses` lists every such new
// lens; `prev_lenses` is the union of the earlier rounds' objecting lenses.
function detectSpecReviewChurnInWindow(earlier, curr) {
  const currLenses = lensSet(curr && curr.objections);
  const rounds = Array.isArray(earlier) ? earlier : [];
  if (rounds.length === 0) {
    return { churn: false, prev_lenses: [], curr_lenses: currLenses, new_lenses: [], parking_lenses: [], reason: "no prior round on disk" };
  }
  const prevLenses = earlierLensSet(rounds);
  const prevAsSet = new Set(prevLenses);
  const newLenses = currLenses.filter((l) => !prevAsSet.has(l));
  const parking = parkingLenses(newLenses, curr);
  const churn = parking.length > 0;
  const numbers = rounds.map((e) => e && e.round).filter((r) => typeof r === "number");
  const label = numbers.length ? `round ${Math.max(...numbers)}` : "the previous round";
  let reason;
  if (churn) reason = `new objecting lens(es) since ${label}: ${parking.join(", ")}`;
  else if (newLenses.length > 0) reason = `new objecting lens(es) since ${label} raised minor objections only: ${newLenses.join(", ")}`;
  else if (rounds.length === 1) reason = `objecting lens-set held steady or shrank since ${label}`;
  else reason = "every objecting lens already objected in an earlier round of the window";
  return { churn, prev_lenses: prevLenses, curr_lenses: currLenses, new_lenses: newLenses, parking_lenses: parking, reason };
}

// detectSpecReviewChurn(prev, curr, prevRoundNumber) -> SpecReviewChurnResult
// The one-earlier-round form of detectSpecReviewChurnInWindow; `prev` is null when no
// prior round exists on disk, and `prevRoundNumber` only words the reason.
function detectSpecReviewChurn(prev, curr, prevRoundNumber) {
  const earlier = prev === null || prev === undefined ? [] : [{ round: prevRoundNumber, record: prev }];
  return detectSpecReviewChurnInWindow(earlier, curr);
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

// `faff spec-review-churn --prev <path> [--prev <path> ...] --curr <path>` — reads the
// round-record JSON files, prints a SpecReviewChurnResult as JSON to stdout, exit 0. Each
// `--prev` is one earlier round of the window (its number comes from the file name); the
// caller passes only in-window rounds below `--curr`. A missing/malformed `--curr` is
// always fail-loud (exit 2). A missing/unreadable `--prev` is skipped, so every `--prev`
// missing degrades to `churn:false`; a malformed `--prev` (present but corrupt JSON) is
// fail-loud (exit 2) — plumbing breakage, not a legitimate degrade case.
const SPEC_REVIEW_CHURN_SPEC = { flags: { "--prev": { arity: 1, repeatable: true }, "--curr": { arity: 1 } } };
const SPEC_REVIEW_CHURN_USAGE = "usage: faff spec-review-churn --prev <path> [--prev <path> ...] --curr <path>";

function cmdSpecReviewChurn(args) {
  const { values, errors } = parseArgs(args, SPEC_REVIEW_CHURN_SPEC);
  if (errors.length) return usageError(errors, SPEC_REVIEW_CHURN_USAGE);
  if (values["--prev"] == null || values["--prev"].length === 0 || values["--curr"] == null) {
    return usageError([{ code: "missing-value", detail: "--prev and --curr are both required" }], SPEC_REVIEW_CHURN_USAGE);
  }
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

  const earlier = [];
  for (const prevPath of values["--prev"]) {
    const prevRead = readRoundRecord(prevPath);
    if (prevRead.malformed) {
      process.stderr.write(`faff spec-review-churn: --prev ${prevPath} is not valid JSON (${prevRead.malformed})\n`);
      return 2;
    }
    if (!prevRead.missing) earlier.push({ round: roundNumberFromPath(prevPath), record: prevRead.record });
  }

  console.log(JSON.stringify(detectSpecReviewChurnInWindow(earlier, currRead.record)));
  return 0;
}

module.exports = {
  SPEC_REVIEW_LENSES,
  cmdSpecReviewChurn,
  detectSpecReviewChurn,
  detectSpecReviewChurnInWindow,
  earlierLensSet,
  lensSet,
  parkingLenses,
  readRoundRecord,
  roundNumberFromPath,
};
