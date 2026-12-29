// Fixture rows for the pure comparator in plugin/skills/faff/bin/lib/build-review-convergence.js.
// Read by test/build-review-convergence.test.mjs, which runs one test per row and field, and by
// test/finding-id.test.mjs, which feeds every row's findings through id resolution.
// Row: [name, rounds, wantConverging, wantStrictlyDecreasing, wantNoNewFinding]

function mkFindings(n, prefix = "f") {
  const arr = [];
  for (let i = 0; i < n; i++) arr.push({ finding_id: `${prefix}${i}.js::t`, severity: "critical" });
  return arr;
}

export const BUILD_REVIEW_CONVERGENCE_CASES = [
  [
    "strictly converging 3→2→1, no new finding — converging",
    [
      { signal: "needs-human", findings: mkFindings(3) },
      { signal: "needs-human", findings: mkFindings(2) },
      { signal: "needs-human", findings: mkFindings(1) },
    ],
    true,
    true,
    true,
  ],
  [
    "flat count 2→2→1 — not strictly decreasing, parks",
    [
      { signal: "needs-human", findings: mkFindings(2) },
      { signal: "needs-human", findings: mkFindings(2) },
      { signal: "needs-human", findings: mkFindings(1) },
    ],
    false,
    false,
    true,
  ],
  [
    "a new finding_id appears at a step (count still falls) — not converging",
    [
      { signal: "needs-human", findings: mkFindings(3) },
      { signal: "needs-human", findings: [{ finding_id: "f0.js::t", severity: "critical" }, { finding_id: "new.js::u", severity: "critical" }] },
    ],
    false,
    true,
    false,
  ],
  [
    "single round (<2) — defensive converging:false",
    [{ signal: "needs-human", findings: mkFindings(2) }],
    false,
    false,
    true,
  ],
  [
    "verdict-agnostic: mixed signals, converging on standing-critical count alone",
    [
      { signal: "fail", findings: mkFindings(3) },
      { signal: "needs-human", findings: mkFindings(2) },
      { signal: "needs-human", findings: mkFindings(1) },
    ],
    true,
    true,
    true,
  ],
];
