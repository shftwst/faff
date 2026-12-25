// Fixture rows for the pure comparator in plugin/skills/faff/bin/lib/build-review-churn.js.
// Read by test/build-review-churn.test.mjs, which runs one test per row and field, and by
// test/finding-id.test.mjs, which feeds every row's findings through id resolution.
// Row: [name, prev, curr, prevRoundNumber, wantChurn, wantNewIds]

export const BUILD_REVIEW_CHURN_CASES = [
  [
    "identical standing-critical set (line shift, same finding_id) — no churn",
    { signal: "needs-human", findings: [{ finding_id: "foo.js::t", severity: "critical", location: "foo.js:120", title: "T" }] },
    { signal: "needs-human", findings: [{ finding_id: "foo.js::t", severity: "critical", location: "foo.js:121", title: "T" }] },
    1,
    false,
    [],
  ],
  [
    "strict-subset shrink (a critical resolved) — no churn",
    { signal: "needs-human", findings: [{ finding_id: "a.js::x", severity: "critical" }, { finding_id: "b.js::y", severity: "critical" }] },
    { signal: "needs-human", findings: [{ finding_id: "a.js::x", severity: "critical" }] },
    1,
    false,
    [],
  ],
  [
    "a genuinely new finding_id appears alongside the old — churn",
    { signal: "needs-human", findings: [{ finding_id: "a.js::x", severity: "critical" }] },
    { signal: "needs-human", findings: [{ finding_id: "a.js::x", severity: "critical" }, { finding_id: "u.js::u", severity: "critical" }] },
    1,
    true,
    ["u.js::u"],
  ],
  [
    "a fully disjoint finding_id swap — churn",
    { signal: "needs-human", findings: [{ finding_id: "a.js::x", severity: "critical" }] },
    { signal: "needs-human", findings: [{ finding_id: "b.js::y", severity: "critical" }] },
    2,
    true,
    ["b.js::y"],
  ],
  [
    "missing prior round — degrades to no-churn, never crashes",
    null,
    { signal: "needs-human", findings: [{ finding_id: "a.js::x", severity: "critical" }] },
    null,
    false,
    [],
  ],
  [
    "empty findings both rounds — no churn",
    { signal: "pass", findings: [] },
    { signal: "pass", findings: [] },
    1,
    false,
    [],
  ],
  [
    "non-critical findings never enter the standing-critical set — no churn",
    { signal: "fail", findings: [{ finding_id: "a.js::x", severity: "major" }] },
    { signal: "fail", findings: [{ finding_id: "a.js::x", severity: "major" }, { finding_id: "b.js::y", severity: "minor" }] },
    1,
    false,
    [],
  ],
];
