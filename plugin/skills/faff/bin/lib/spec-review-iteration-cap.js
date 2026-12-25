// ===========================================================================
// === region:factory — spec-review-iteration-cap — the spec-review reject-loop cap ===
// The spec-stage counterpart of `review-iteration-cap` (the code-review loop bound).
// faff-prep's Spec-review gate used to force-park on a fixed count of unresolved
// revise/reject-approach rounds; this resolver makes that cap appetite-scaled
// (1/3/5/10 by low/medium/high/full) so the loop persistence matches the run's
// appetite, exactly as the code-review loop already does.
//
// It carries NO cap literals of its own: `APPETITE_CAP` and `resolveReviewIterationCap`
// are RE-EXPORTED verbatim from `review-iteration-cap.js`, the single authoritative
// literal source — so the spec-review cap and the code-review cap can never silently
// diverge, and there is no second copy of the map to drift. PURE (no tracker/network/
// file writes): the appetite is passed in by the caller (already resolved via
// `faff config get appetite`), never re-resolved here.
// ===========================================================================

"use strict";

const {
  APPETITE_CAP,
  resolveReviewIterationCap,
} = require("./review-iteration-cap");

// `faff spec-review-iteration-cap --appetite <low|medium|high|full>` — print the resolved
// integer cap on stdout, exit 0. Absent/unrecognised appetite: nothing on stdout, the legal
// set named on stderr, exit 2 (fail-loud, parity with `review-iteration-cap`).
const { parseArgs, usageError } = require("./argv");
const SPEC_REVIEW_ITERATION_CAP_SPEC = { flags: { "--appetite": { arity: 1 } } };
const SPEC_REVIEW_ITERATION_CAP_USAGE = "usage: faff spec-review-iteration-cap --appetite low|medium|high|full";

function cmdSpecReviewIterationCap(args) {
  const { values, errors } = parseArgs(args, SPEC_REVIEW_ITERATION_CAP_SPEC);
  if (errors.length) return usageError(errors, SPEC_REVIEW_ITERATION_CAP_USAGE);
  const appetite = values["--appetite"]; // undefined when absent — resolveReviewIterationCap validates
  const res = resolveReviewIterationCap(appetite);
  if (res.error) { process.stderr.write(res.error + "\n"); return 2; }
  console.log(String(res.cap));
  return 0;
}

module.exports = {
  APPETITE_CAP,
  resolveReviewIterationCap,
  cmdSpecReviewIterationCap,
};
