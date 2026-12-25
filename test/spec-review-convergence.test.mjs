// FAFF-874 — spec-review-convergence: let the Spec-review-gate loop cap yield to a strictly
// converging reviewer. Covers the pure comparator (all fixture cases + the four spec
// scenarios), the derived count/blocker helpers, the CLI subcommand (directory read, numeric
// ordering, unreadable-dir degrade vs malformed-record fail-loud), and the
// faff-prep/SKILL.md Loop cap wiring (the convergence-yield clause) this resolver plugs into.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runCli } from "./helpers/run-cli.mjs";
import {
  detectSpecReviewConvergence,
  blockerCount,
  objectionCount,
  roundFilesInDir,
} from "../plugin/skills/faff/bin/lib/spec-review-convergence.js";
import { SPEC_REVIEW_LENSES } from "../plugin/skills/faff/bin/lib/spec-review-churn.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..");
const PREP_SKILL = join(REPO, "plugin", "skills", "faff-prep", "SKILL.md");

// obj helpers to build round objection arrays of a given size/lens/blocker-count.
function mkObjs(total, lens, blockers = 0) {
  const arr = [];
  for (let i = 0; i < total; i++) arr.push({ lens, severity: i < blockers ? "blocker" : "major" });
  return arr;
}

function tmpDir(t) {
  const dir = mkdtempSync(join(tmpdir(), "faff-spec-review-convergence-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// Round records 14→13→8: blocker-free latest round, no new lens.
function writeConvergingRounds(dir) {
  writeFileSync(join(dir, "round-1.json"), JSON.stringify({ verdict: "reject-approach", objections: mkObjs(14, "architectural", 2) }));
  writeFileSync(join(dir, "round-2.json"), JSON.stringify({ verdict: "reject-approach", objections: mkObjs(13, "architectural", 0) }));
  writeFileSync(join(dir, "round-3.json"), JSON.stringify({ verdict: "reject-approach", objections: mkObjs(8, "architectural", 0) }));
}

// --- Pure comparator: every fixture case ------------------------------------------------

// [name, rounds, wantConverging, wantStrictlyDecreasing, wantBlockerFreeLatest, wantNoChurn]
const SPEC_REVIEW_CONVERGENCE_CASES = [
  [
    "strictly converging 14→13→8, blocker-free latest, no new lens — converging",
    [
      { verdict: "reject-approach", objections: mkObjs(14, "architectural", 2) },
      { verdict: "reject-approach", objections: mkObjs(13, "architectural", 0) },
      { verdict: "reject-approach", objections: mkObjs(8, "architectural", 0) },
    ],
    true,
    true,
    true,
    true,
  ],
  [
    "flat count 13→13→8 — not strictly decreasing, parks",
    [
      { verdict: "reject-approach", objections: mkObjs(13, "architectural", 0) },
      { verdict: "reject-approach", objections: mkObjs(13, "architectural", 0) },
      { verdict: "reject-approach", objections: mkObjs(8, "architectural", 0) },
    ],
    false,
    false,
    true,
    true,
  ],
  [
    "new lens at a step 14→10 (infosec appears) — churn, parks",
    [
      { verdict: "reject-approach", objections: mkObjs(14, "architectural", 0) },
      { verdict: "reject-approach", objections: mkObjs(9, "architectural", 0).concat(mkObjs(1, "infosec", 0)) },
    ],
    false,
    true,
    true,
    false,
  ],
  [
    "strictly decreasing 14→11→8 but a blocker remains in the latest round — parks (holdout)",
    [
      { verdict: "reject-approach", objections: mkObjs(14, "architectural", 0) },
      { verdict: "reject-approach", objections: mkObjs(11, "architectural", 0) },
      { verdict: "reject-approach", objections: mkObjs(8, "architectural", 1) },
    ],
    false,
    true,
    false,
    true,
  ],
  [
    "single round (<2) — defensive converging:false",
    [{ verdict: "reject-approach", objections: mkObjs(5, "architectural", 0) }],
    false,
    false,
    true,
    true,
  ],
  [
    "verdict-agnostic: mixed revise/reject-approach, converging on objections alone",
    [
      { verdict: "revise", objections: mkObjs(6, "QA", 0) },
      { verdict: "reject-approach", objections: mkObjs(4, "QA", 0) },
      { verdict: "revise", objections: mkObjs(2, "QA", 0) },
    ],
    true,
    true,
    true,
    true,
  ],
];

test("detectSpecReviewConvergence: fixture cases (converging/flat/churn/blocker/<2/verdict-agnostic)", () => {
  for (const [name, rounds, wantConverging, wantSD, wantBFL, wantNC] of SPEC_REVIEW_CONVERGENCE_CASES) {
    const res = detectSpecReviewConvergence(rounds);
    assert.equal(res.converging, wantConverging, name);
    assert.equal(res.strictly_decreasing, wantSD, name);
    assert.equal(res.blocker_free_latest, wantBFL, name);
    assert.equal(res.no_churn, wantNC, name);
    // The load-bearing constraint: converging is exactly the conjunction of the three legs.
    assert.equal(res.converging, res.strictly_decreasing && res.blocker_free_latest && res.no_churn, name);
  }
});

// Each row is five tests, one per field of the result and one for the conjunction. The em dash
// in a row's name is written as "; " in the test name.
for (const [name, rounds, wantConverging, wantSD, wantBFL, wantNC] of SPEC_REVIEW_CONVERGENCE_CASES) {
  const label = name.replaceAll(" \u{2014} ", "; ");
  test(`${label} (converging)`, () => {
    assert.equal(detectSpecReviewConvergence(rounds).converging, wantConverging);
  });
  test(`${label} (strictly_decreasing)`, () => {
    assert.equal(detectSpecReviewConvergence(rounds).strictly_decreasing, wantSD);
  });
  test(`${label} (blocker_free_latest)`, () => {
    assert.equal(detectSpecReviewConvergence(rounds).blocker_free_latest, wantBFL);
  });
  test(`${label} (no_churn)`, () => {
    assert.equal(detectSpecReviewConvergence(rounds).no_churn, wantNC);
  });
  test(`${label} (converging == SD && BFL && NC)`, () => {
    const res = detectSpecReviewConvergence(rounds);
    assert.equal(res.converging, res.strictly_decreasing && res.blocker_free_latest && res.no_churn);
  });
}

// --- The four spec scenarios (WHAT §5) --------------------------------------------------

test("Scenario 1: 14→13→8, blocker-free latest, no new lens — converging, grants next round", () => {
  const rounds = [
    { verdict: "reject-approach", objections: mkObjs(14, "architectural", 2) },
    { verdict: "reject-approach", objections: mkObjs(13, "architectural", 0) },
    { verdict: "reject-approach", objections: mkObjs(8, "architectural", 0) },
  ];
  const res = detectSpecReviewConvergence(rounds);
  assert.equal(res.converging, true);
  assert.equal(res.strictly_decreasing, true);
  assert.equal(res.blocker_free_latest, true);
  assert.equal(res.no_churn, true);
  assert.deepEqual(res.totals, [14, 13, 8]);
});

test("Scenario 2: 13→13→8 flat first step — not strictly decreasing, parks unchanged", () => {
  const rounds = [
    { verdict: "reject-approach", objections: mkObjs(13, "architectural", 0) },
    { verdict: "reject-approach", objections: mkObjs(13, "architectural", 0) },
    { verdict: "reject-approach", objections: mkObjs(8, "architectural", 0) },
  ];
  const res = detectSpecReviewConvergence(rounds);
  assert.equal(res.converging, false);
  assert.equal(res.strictly_decreasing, false);
  assert.match(res.reason, /not strictly decreasing at step 1/);
});

test("Scenario 3: a new lens appears between rounds — no_churn false, converging false", () => {
  const rounds = [
    { verdict: "reject-approach", objections: mkObjs(14, "architectural", 0) },
    { verdict: "reject-approach", objections: mkObjs(9, "architectural", 0).concat(mkObjs(1, "infosec", 0)) },
  ];
  const res = detectSpecReviewConvergence(rounds);
  assert.equal(res.no_churn, false);
  assert.equal(res.converging, false);
  assert.deepEqual(res.new_lenses_by_step, [["infosec"]]);
});

test("Scenario 4 (holdout): strictly decreasing but a blocker remains in the latest round — parks", () => {
  const rounds = [
    { verdict: "reject-approach", objections: mkObjs(14, "architectural", 0) },
    { verdict: "reject-approach", objections: mkObjs(11, "architectural", 0) },
    { verdict: "reject-approach", objections: mkObjs(8, "architectural", 1) },
  ];
  const res = detectSpecReviewConvergence(rounds);
  assert.equal(res.strictly_decreasing, true);
  assert.equal(res.blocker_free_latest, false);
  assert.equal(res.converging, false);
  assert.match(res.reason, /blocker\(s\) remain in the latest round/);
});

// --- no_churn checks EVERY step, including round-2-vs-round-3 (D1 whole-window) ----------

test("no_churn guards the round-2-vs-round-3 step, not just round-1-vs-round-2", () => {
  const rounds = [
    { verdict: "reject-approach", objections: mkObjs(14, "architectural", 0) },
    { verdict: "reject-approach", objections: mkObjs(10, "architectural", 0) },
    // round 3 introduces a NEW lens (QA) at the second step — must be caught.
    { verdict: "reject-approach", objections: mkObjs(5, "architectural", 0).concat(mkObjs(1, "QA", 0)) },
  ];
  const res = detectSpecReviewConvergence(rounds);
  assert.equal(res.no_churn, false);
  assert.equal(res.converging, false);
  assert.deepEqual(res.new_lenses_by_step, [[], ["QA"]]);
  assert.match(res.reason, /new objecting lens\(es\) at step 2: QA/);
});

// --- verdict-agnostic: the comparator reads only objections ------------------------------

test("comparator is verdict-agnostic — same counts regardless of which verdict produced them", () => {
  const rounds = [
    { verdict: "revise", objections: mkObjs(6, "QA", 0) },
    { verdict: "reject-approach", objections: mkObjs(4, "QA", 0) },
    { verdict: "needs-human", objections: mkObjs(2, "QA", 0) },
  ];
  const res = detectSpecReviewConvergence(rounds);
  assert.equal(res.converging, true);
  assert.deepEqual(res.totals, [6, 4, 2]);
});

// --- <2 rounds defensive ----------------------------------------------------------------

test("fewer than 2 rounds → converging:false (defensive; cannot happen at a genuine cap)", () => {
  const res = detectSpecReviewConvergence([{ verdict: "reject-approach", objections: mkObjs(5, "architectural", 0) }]);
  assert.equal(res.converging, false);
  assert.equal(res.reason, "need >=2 rounds to assess a trend");
  const empty = detectSpecReviewConvergence([]);
  assert.equal(empty.converging, false);
  assert.deepEqual(empty.totals, []);
});

// --- Derived counts: no schema field --------------------------------------------------

test("blockerCount / objectionCount are derived (no schema field), tolerate malformed input", () => {
  assert.equal(blockerCount([{ severity: "blocker" }, { severity: "major" }, { severity: "blocker" }]), 2);
  assert.equal(blockerCount(undefined), 0);
  assert.equal(objectionCount([{ lens: "QA" }, { lens: "infosec" }]), 2);
  assert.equal(objectionCount(null), 0);
});

test("blockerCount counts only blocker-severity", () => {
  assert.equal(blockerCount([{ severity: "blocker" }, { severity: "major" }, { severity: "blocker" }]), 2);
});

test("blockerCount tolerates non-array", () => {
  assert.equal(blockerCount(undefined), 0);
});

test("objectionCount is the length", () => {
  assert.equal(objectionCount([{ lens: "QA" }, { lens: "infosec" }]), 2);
});

test("SPEC_REVIEW_LENSES reused from spec-review-churn", () => {
  assert.ok(Array.isArray(SPEC_REVIEW_LENSES));
  assert.ok(SPEC_REVIEW_LENSES.includes("architectural"));
});

// --- reason names the first failing condition -------------------------------------------

test("reason names not-strictly-decreasing", () => {
  assert.match(detectSpecReviewConvergence(SPEC_REVIEW_CONVERGENCE_CASES[1][1]).reason, /not strictly decreasing at step 1/);
});

test("reason names a remaining blocker", () => {
  assert.match(detectSpecReviewConvergence(SPEC_REVIEW_CONVERGENCE_CASES[3][1]).reason, /blocker\(s\) remain in the latest round/);
});

test("reason names a new lens", () => {
  assert.match(detectSpecReviewConvergence(SPEC_REVIEW_CONVERGENCE_CASES[2][1]).reason, /new objecting lens\(es\) at step 1: infosec/);
});

// --- CLI wrapper: directory read + numeric ordering + degrade/fail-loud ------------------

test("roundFilesInDir orders numerically (round-10 after round-2), ignores non-round files", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-conv-order-"));
  try {
    for (const n of [2, 10, 1]) writeFileSync(join(dir, `round-${n}.json`), "{}");
    writeFileSync(join(dir, "verdict-block.txt"), "ignored");
    assert.deepEqual(roundFilesInDir(dir).map((f) => f.n), [1, 2, 10]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("roundFilesInDir sorts numerically", (t) => {
  const dir = tmpDir(t);
  for (const n of [1, 2, 10]) writeFileSync(join(dir, `round-${n}.json`), "{}");
  writeFileSync(join(dir, "notes.txt"), "ignored");
  const ns = roundFilesInDir(dir).map((f) => f.n);
  assert.equal(JSON.stringify(ns), JSON.stringify([1, 2, 10]));
});

test("CLI: faff spec-review-convergence --dir reads+orders records, prints converging JSON, exit 0", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-conv-cli-"));
  try {
    writeFileSync(join(dir, "round-1.json"), JSON.stringify({ verdict: "reject-approach", objections: mkObjs(14, "architectural", 2) }));
    writeFileSync(join(dir, "round-2.json"), JSON.stringify({ verdict: "reject-approach", objections: mkObjs(13, "architectural", 0) }));
    writeFileSync(join(dir, "round-3.json"), JSON.stringify({ verdict: "reject-approach", objections: mkObjs(8, "architectural", 0) }));
    const r = runCli(["spec-review-convergence", "--dir", dir]);
    assert.equal(r.code, 0, r.stdout + r.stderr);
    const out = JSON.parse(r.stdout);
    assert.equal(out.converging, true);
    assert.deepEqual(out.totals, [14, 13, 8]);
    assert.equal(out.blocker_free_latest, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI: unreadable --dir degrades to converging:false (fail-safe = park), exit 0", () => {
  const r = runCli(["spec-review-convergence", "--dir", join(tmpdir(), "faff-conv-does-not-exist-xyz")]);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.equal(JSON.parse(r.stdout).converging, false);
});

test("CLI: a malformed round record is fail-loud (exit 2), never silently coerced", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-conv-bad-"));
  try {
    writeFileSync(join(dir, "round-1.json"), JSON.stringify({ verdict: "reject-approach", objections: [] }));
    writeFileSync(join(dir, "round-2.json"), "not json at all");
    const r = runCli(["spec-review-convergence", "--dir", dir]);
    assert.equal(r.code, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI: --dir is required (usage error when absent)", () => {
  const r = runCli(["spec-review-convergence"]);
  assert.notEqual(r.code, 0);
});

test("CLI: reads+orders round-<n>.json, exit 0", (t) => {
  const dir = tmpDir(t);
  writeConvergingRounds(dir);
  const r = runCli(["spec-review-convergence", "--dir", dir]);
  assert.equal(r.code, 0, r.stdout + r.stderr);
});

test("CLI: converging true for 14→13→8 blocker-free no-churn", (t) => {
  const dir = tmpDir(t);
  writeConvergingRounds(dir);
  const parsed = JSON.parse(runCli(["spec-review-convergence", "--dir", dir]).stdout);
  assert.equal(parsed.converging, true);
  assert.equal(parsed.strictly_decreasing, true);
  assert.equal(parsed.blocker_free_latest, true);
  assert.equal(parsed.no_churn, true);
});

test("CLI: totals in round order", (t) => {
  const dir = tmpDir(t);
  writeConvergingRounds(dir);
  const parsed = JSON.parse(runCli(["spec-review-convergence", "--dir", dir]).stdout);
  assert.equal(JSON.stringify(parsed.totals), JSON.stringify([14, 13, 8]));
});

test("CLI: unreadable --dir degrades to converging:false, exit 0", (t) => {
  const dir = tmpDir(t);
  writeConvergingRounds(dir);
  const r = runCli(["spec-review-convergence", "--dir", join(dir, "does-not-exist")]);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.equal(JSON.parse(r.stdout).converging, false);
});

test("CLI: malformed round record exits 2 (fail-loud)", (t) => {
  const dir = tmpDir(t);
  writeConvergingRounds(dir);
  writeFileSync(join(dir, "round-4.json"), "not json at all");
  const r = runCli(["spec-review-convergence", "--dir", dir]);
  assert.equal(r.code, 2);
});

// --- faff-prep/SKILL.md wiring ---------------------------------------------------------

test("faff-prep/SKILL.md: the convergence yield runs inside `spec-review round` and prep routes on its action", () => {
  const body = readFileSync(PREP_SKILL, "utf8");
  assert.match(body, /applies the convergence yield/, "the round call applies the yield");
  assert.match(body, /\| `fix-and-rerun` \|/, "a yielded round routes as fix-and-rerun");
  assert.match(body, /\| `judge` \|/, "a non-converging would-be-park routes to the judge");
  assert.doesNotMatch(body, /faff spec-review-convergence/, "prep never eyeballs or re-runs convergence beside the round call");
});

// --- FAFF-909: --window-start N read-time filter ----------------------------------------

test("CLI: --window-start omitted is byte-identical to today (whole-directory read)", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-conv-ws-omit-"));
  try {
    writeFileSync(join(dir, "round-1.json"), JSON.stringify({ verdict: "reject-approach", objections: mkObjs(14, "architectural", 0) }));
    writeFileSync(join(dir, "round-2.json"), JSON.stringify({ verdict: "reject-approach", objections: mkObjs(13, "architectural", 0) }));
    writeFileSync(join(dir, "round-3.json"), JSON.stringify({ verdict: "reject-approach", objections: mkObjs(8, "architectural", 0) }));
    const withFlag = runCli(["spec-review-convergence", "--dir", dir, "--window-start", "1"]);
    const without = runCli(["spec-review-convergence", "--dir", dir]);
    assert.equal(withFlag.code, 0, withFlag.stdout + withFlag.stderr);
    assert.equal(without.code, 0, without.stdout + without.stderr);
    assert.deepEqual(JSON.parse(withFlag.stdout).totals, [14, 13, 8]);
    assert.deepEqual(JSON.parse(without.stdout).totals, [14, 13, 8], "window-start 1 == whole-directory read");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Scenario (discontinuity): --window-start 4 compares only round-4 and round-5", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-conv-ws-disc-"));
  try {
    // round-1..3 belong to a pre-restart conversation; round-4..5 are the current window.
    // The pre-window rounds would poison the strictly-decreasing signal if included
    // (round-3 is smaller than round-4), so the window must exclude them.
    writeFileSync(join(dir, "round-1.json"), JSON.stringify({ verdict: "reject-approach", objections: mkObjs(14, "architectural", 0) }));
    writeFileSync(join(dir, "round-2.json"), JSON.stringify({ verdict: "reject-approach", objections: mkObjs(9, "architectural", 0) }));
    writeFileSync(join(dir, "round-3.json"), JSON.stringify({ verdict: "reject-approach", objections: mkObjs(3, "architectural", 0) }));
    writeFileSync(join(dir, "round-4.json"), JSON.stringify({ verdict: "reject-approach", objections: mkObjs(10, "architectural", 0) }));
    writeFileSync(join(dir, "round-5.json"), JSON.stringify({ verdict: "reject-approach", objections: mkObjs(6, "architectural", 0) }));
    const r = runCli(["spec-review-convergence", "--dir", dir, "--window-start", "4"]);
    assert.equal(r.code, 0, r.stdout + r.stderr);
    const out = JSON.parse(r.stdout);
    assert.deepEqual(out.totals, [10, 6], "only round-4 and round-5 contribute");
    assert.equal(out.converging, true, "10→6 strictly decreasing, blocker-free, no churn");
    // Without the window the pre-window round-3 (3) before round-4 (10) breaks strict-decrease.
    const whole = JSON.parse(runCli(["spec-review-convergence", "--dir", dir]).stdout);
    assert.equal(whole.converging, false, "whole-directory read is poisoned by the discontinuity");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("holdout scenario: round-1..4 (14,13,8,5) with --window-start 1 → converging true", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-conv-ws-holdout-"));
  try {
    writeFileSync(join(dir, "round-1.json"), JSON.stringify({ verdict: "reject-approach", objections: mkObjs(14, "architectural", 0) }));
    writeFileSync(join(dir, "round-2.json"), JSON.stringify({ verdict: "reject-approach", objections: mkObjs(13, "architectural", 0) }));
    writeFileSync(join(dir, "round-3.json"), JSON.stringify({ verdict: "reject-approach", objections: mkObjs(8, "architectural", 0) }));
    writeFileSync(join(dir, "round-4.json"), JSON.stringify({ verdict: "reject-approach", objections: mkObjs(5, "architectural", 0) }));
    const r = runCli(["spec-review-convergence", "--dir", dir, "--window-start", "1"]);
    assert.equal(r.code, 0, r.stdout + r.stderr);
    const out = JSON.parse(r.stdout);
    assert.equal(out.converging, true);
    assert.deepEqual(out.totals, [14, 13, 8, 5]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI: --window-start past the max round → converging:false with the need >=2 reason (park)", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-conv-ws-past-"));
  try {
    writeFileSync(join(dir, "round-1.json"), JSON.stringify({ verdict: "reject-approach", objections: mkObjs(9, "architectural", 0) }));
    writeFileSync(join(dir, "round-2.json"), JSON.stringify({ verdict: "reject-approach", objections: mkObjs(5, "architectural", 0) }));
    const r = runCli(["spec-review-convergence", "--dir", dir, "--window-start", "5"]);
    assert.equal(r.code, 0, r.stdout + r.stderr);
    const out = JSON.parse(r.stdout);
    assert.equal(out.converging, false);
    assert.match(out.reason, /need >=2 rounds/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI: a malformed --window-start is a usage error (exit 2)", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-conv-ws-bad-"));
  try {
    writeFileSync(join(dir, "round-1.json"), JSON.stringify({ verdict: "reject-approach", objections: [] }));
    assert.equal(runCli(["spec-review-convergence", "--dir", dir, "--window-start", "0"]).code, 2, "0 rejected");
    assert.equal(runCli(["spec-review-convergence", "--dir", dir, "--window-start", "1.5"]).code, 2, "1.5 rejected");
    assert.equal(runCli(["spec-review-convergence", "--dir", dir, "--window-start", "abc"]).code, 2, "abc rejected");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI: --window-start keeps the existing degrades (unreadable --dir → converging:false exit 0)", () => {
  const r = runCli(["spec-review-convergence", "--dir", join(tmpdir(), "faff-conv-ws-missing-xyz"), "--window-start", "2"]);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.equal(JSON.parse(r.stdout).converging, false);
});

test("CLI: a malformed round record INSIDE the window is still fail-loud (exit 2)", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-conv-ws-badrec-"));
  try {
    writeFileSync(join(dir, "round-1.json"), JSON.stringify({ verdict: "reject-approach", objections: [] }));
    writeFileSync(join(dir, "round-2.json"), "not json at all");
    // round-2 is inside the window [2..] → fail-loud.
    assert.equal(runCli(["spec-review-convergence", "--dir", dir, "--window-start", "2"]).code, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
