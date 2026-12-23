// ===========================================================================
// === region:factory — review-iteration-cap — FAFF-341: single-owner the review fail→fix→review loop bound ===
// Graft passes the configured appetite. The reviewer judges a single diff and
// leaves iteration and escalation to graft. Keep this resolver pure.
// ===========================================================================

const { VALID_APPETITES } = require("./config");

// Both skills defer to this map. The CLI tests pin the four values.
const APPETITE_CAP = { low: 1, medium: 3, high: 5, full: 10 };

const LEGAL_SET = Array.from(VALID_APPETITES).join(" | ");

// resolveReviewIterationCap(appetite) -> { cap } | { error }
// Case-insensitive; an absent/unrecognised appetite is a usage fault (fail-loud,
// never a silent default) — mirrors `dispatch resolve`'s invalid-token shape.
function resolveReviewIterationCap(appetite) {
  const key = appetite != null ? String(appetite).trim().toLowerCase() : "";
  if (!key || !Object.prototype.hasOwnProperty.call(APPETITE_CAP, key)) {
    return {
      error: `faff review-iteration-cap: unrecognised appetite "${appetite ?? ""}" — legal set: ${LEGAL_SET}`,
    };
  }
  return { cap: APPETITE_CAP[key] };
}

const REVIEW_ITERATION_CAP_CASES = [
  ["low", 1],
  ["medium", 3],
  ["high", 5],
  ["full", 10],
  ["HIGH", 5], // case-insensitive
];

function reviewIterationCapSelftest() {
  let fail = 0;
  const ok = (name, cond) => { if (!cond) { console.log(`FAIL ${name}`); fail++; } else console.log(`ok   ${name}`); };
  for (const [appetite, want] of REVIEW_ITERATION_CAP_CASES) {
    const res = resolveReviewIterationCap(appetite);
    ok(`appetite=${appetite} → cap ${want}`, res.cap === want);
  }
  // fail-loud: unrecognised appetite
  const bad = resolveReviewIterationCap("bogus");
  ok("unrecognised appetite fails loud", !!bad.error);
  ok("unrecognised appetite names the legal set", bad.error.includes("low | medium | high | full"));
  // fail-loud: absent appetite
  const absent = resolveReviewIterationCap(undefined);
  ok("absent appetite fails loud", !!absent.error);
  ok("absent appetite names the legal set", absent.error.includes("low | medium | high | full"));
  console.log(`\nRESULT: ${fail ? "FAIL" : "PASS"} (review-iteration-cap resolver, ${fail} failed)`);
  return fail ? 1 : 0;
}

// `faff review-iteration-cap --appetite <low|medium|high|full>` — print the resolved
// integer cap on stdout, exit 0. Absent/unrecognised appetite: nothing on stdout, the
// legal set named on stderr, exit 2 (fail-loud, parity with `dispatch resolve`).
const { parseArgs, usageError } = require("./argv");
const REVIEW_ITERATION_CAP_SPEC = { flags: { "--selftest": { arity: 0 }, "--appetite": { arity: 1 } } };
const REVIEW_ITERATION_CAP_USAGE = "usage: faff review-iteration-cap --appetite low|medium|high|full";

function cmdReviewIterationCap(args) {
  if (args.includes("--selftest")) return reviewIterationCapSelftest();
  const { values, errors } = parseArgs(args, REVIEW_ITERATION_CAP_SPEC);
  if (errors.length) return usageError(errors, REVIEW_ITERATION_CAP_USAGE);
  const appetite = values["--appetite"]; // undefined when absent — resolveReviewIterationCap validates
  const res = resolveReviewIterationCap(appetite);
  if (res.error) { process.stderr.write(res.error + "\n"); return 2; }
  console.log(String(res.cap));
  return 0;
}

module.exports = {
  APPETITE_CAP,
  REVIEW_ITERATION_CAP_CASES,
  cmdReviewIterationCap,
  resolveReviewIterationCap,
  reviewIterationCapSelftest,
};
