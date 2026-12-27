// FAFF-996 — build-review-convergence: let the fix cap yield to a converging build-review
// dialogue. Sibling of test/spec-review-convergence.test.mjs, ported to the standing-critical
// finding_id comparator (no blocker_free_latest-style third clause — see the module header).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli } from "./helpers/run-cli.mjs";
import { BUILD_REVIEW_CONVERGENCE_CASES } from "./helpers/build-review-convergence-cases.mjs";
import {
  cmdBuildReviewConvergence,
  computeConvergence,
  standingCriticalCount,
} from "../plugin/skills/faff/bin/lib/build-review-convergence.js";

function mkFindings(n, prefix = "f") {
  const arr = [];
  for (let i = 0; i < n; i++) arr.push({ finding_id: `${prefix}${i}.js::t`, severity: "critical" });
  return arr;
}

// --- Pure comparator: every fixture case ------------------------------------------------

test("computeConvergence: fixture cases (strictly-converging/flat/new-finding/single-round/mixed-signal)", () => {
  for (const [name, rounds, wantConverging, wantSD, wantNNF] of BUILD_REVIEW_CONVERGENCE_CASES) {
    const res = computeConvergence(rounds);
    assert.equal(res.converging, wantConverging, name);
    assert.equal(res.strictly_decreasing, wantSD, name);
    assert.equal(res.no_new_finding, wantNNF, name);
  }
});

test("computeConvergence: NO third 'latest round critical-free' clause — a non-empty latest standing-critical set can still converge (p-10/spec section 6)", () => {
  const rounds = [
    { signal: "needs-human", findings: mkFindings(3) },
    { signal: "needs-human", findings: mkFindings(2) },
    { signal: "needs-human", findings: mkFindings(1) }, // still one standing critical
  ];
  const res = computeConvergence(rounds);
  assert.equal(res.converging, true, "convergence never requires a critical-free latest round");
});

test("computeConvergence: flat count parks (not strictly decreasing)", () => {
  const rounds = [
    { signal: "needs-human", findings: mkFindings(2) },
    { signal: "needs-human", findings: mkFindings(2) },
  ];
  const res = computeConvergence(rounds);
  assert.equal(res.converging, false);
  assert.equal(res.strictly_decreasing, false);
});

test("computeConvergence: single round is defensively converging:false", () => {
  const res = computeConvergence([{ signal: "needs-human", findings: mkFindings(2) }]);
  assert.equal(res.converging, false);
  assert.match(res.reason, /need >=2 rounds/);
});

// --- standingCriticalCount --------------------------------------------------------------

test("standingCriticalCount: the deduped standing-critical finding_id count", () => {
  assert.equal(standingCriticalCount([{ finding_id: "a", severity: "critical" }, { finding_id: "a", severity: "critical" }, { finding_id: "b", severity: "major" }]), 1);
  assert.equal(standingCriticalCount(undefined), 0);
});

// --- Comparator table: one test per row and field -----------------------------------------

// Each row is four tests: one for each flag the row states (converging, strictly_decreasing and
// no_new_finding) and one for the invariant that converging equals strictly_decreasing and
// no_new_finding together. The em dash in a row's name is written as "; " in the test name.
for (const [name, rounds, wantConverging, wantSD, wantNNF] of BUILD_REVIEW_CONVERGENCE_CASES) {
  const label = name.replaceAll(" \u2014 ", "; ");

  test(`${label} (converging)`, () => {
    assert.equal(computeConvergence(rounds).converging, wantConverging);
  });

  test(`${label} (strictly_decreasing)`, () => {
    assert.equal(computeConvergence(rounds).strictly_decreasing, wantSD);
  });

  test(`${label} (no_new_finding)`, () => {
    assert.equal(computeConvergence(rounds).no_new_finding, wantNNF);
  });

  test(`${label} (converging == SD && NNF)`, () => {
    const res = computeConvergence(rounds);
    assert.ok(res.converging === (res.strictly_decreasing && res.no_new_finding));
  });
}

// --- standingCriticalCount: a repeated finding_id counts once ---------------------------------

test("standingCriticalCount is the deduped finding_id count", () => {
  assert.equal(standingCriticalCount([{ finding_id: "a", severity: "critical" }, { finding_id: "a", severity: "critical" }, { finding_id: "b", severity: "major" }]), 1);
});

// --- cmdBuildReviewConvergence called in-process ------------------------------------------

function runInProcess(args) {
  const origLog = console.log;
  let stdout = "";
  console.log = (s) => { stdout += String(s) + "\n"; };
  try {
    const code = cmdBuildReviewConvergence(args);
    return { code, stdout };
  } finally {
    console.log = origLog;
  }
}

function tmpDir(t) {
  const dir = mkdtempSync(join(tmpdir(), "faff-build-review-convergence-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// Round records 3, 2, 1 critical findings: the count falls every round and no new finding_id appears.
function writeConvergingRounds(dir) {
  writeFileSync(join(dir, "round-1.json"), JSON.stringify({ signal: "needs-human", findings: mkFindings(3) }));
  writeFileSync(join(dir, "round-2.json"), JSON.stringify({ signal: "needs-human", findings: mkFindings(2) }));
  writeFileSync(join(dir, "round-3.json"), JSON.stringify({ signal: "needs-human", findings: mkFindings(1) }));
}

test("CLI: reads+orders round-<n>.json, exit 0", (t) => {
  const dir = tmpDir(t);
  writeConvergingRounds(dir);
  assert.equal(runInProcess(["--dir", dir]).code, 0);
});

test("CLI: converging true for 3→2→1 no-new-finding", (t) => {
  const dir = tmpDir(t);
  writeConvergingRounds(dir);
  const parsed = JSON.parse(runInProcess(["--dir", dir]).stdout);
  assert.equal(parsed.converging, true);
  assert.equal(parsed.strictly_decreasing, true);
  assert.equal(parsed.no_new_finding, true);
});

test("CLI: totals in round order", (t) => {
  const dir = tmpDir(t);
  writeConvergingRounds(dir);
  const parsed = JSON.parse(runInProcess(["--dir", dir]).stdout);
  assert.equal(JSON.stringify(parsed.totals), JSON.stringify([3, 2, 1]));
});

test("CLI: unreadable --dir degrades to converging:false, exit 0", (t) => {
  const dir = tmpDir(t);
  writeConvergingRounds(dir);
  const r = runInProcess(["--dir", join(dir, "does-not-exist")]);
  assert.equal(r.code, 0);
  assert.equal(JSON.parse(r.stdout).converging, false);
});

test("CLI: malformed round record exits 2 (fail-loud)", (t) => {
  const dir = tmpDir(t);
  writeConvergingRounds(dir);
  writeFileSync(join(dir, "round-4.json"), "not json at all");
  assert.equal(runInProcess(["--dir", dir]).code, 2);
});

// --- CLI subcommand -------------------------------------------------------------------------

test("faff build-review-convergence --dir: reads+orders round-<n>.json, exit 0 (integration smoke test)", () => {
  const tmp = mkdtempSync(join(tmpdir(), "faff-build-review-convergence-cli-"));
  try {
    writeFileSync(join(tmp, "round-1.json"), JSON.stringify({ signal: "needs-human", findings: mkFindings(3) }));
    writeFileSync(join(tmp, "round-2.json"), JSON.stringify({ signal: "needs-human", findings: mkFindings(2) }));
    writeFileSync(join(tmp, "round-3.json"), JSON.stringify({ signal: "needs-human", findings: mkFindings(1) }));
    const r = runCli(["build-review-convergence", "--dir", tmp]);
    assert.equal(r.code, 0, r.stderr);
    const parsed = JSON.parse(r.stdout);
    assert.equal(parsed.converging, true);
    assert.deepEqual(parsed.totals, [3, 2, 1]);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("faff build-review-convergence: unreadable --dir degrades to converging:false, exit 0", () => {
  const r = runCli(["build-review-convergence", "--dir", "/does/not/exist/anywhere"]);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).converging, false);
});

test("faff build-review-convergence: malformed round record exits 2 (fail-loud)", () => {
  const tmp = mkdtempSync(join(tmpdir(), "faff-build-review-convergence-cli-"));
  try {
    writeFileSync(join(tmp, "round-1.json"), "not json at all");
    const r = runCli(["build-review-convergence", "--dir", tmp]);
    assert.equal(r.code, 2);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("faff build-review-convergence: --window-start bounds the comparison", () => {
  const tmp = mkdtempSync(join(tmpdir(), "faff-build-review-convergence-cli-"));
  try {
    writeFileSync(join(tmp, "round-1.json"), JSON.stringify({ signal: "needs-human", findings: mkFindings(5) }));
    writeFileSync(join(tmp, "round-2.json"), JSON.stringify({ signal: "needs-human", findings: mkFindings(1) }));
    writeFileSync(join(tmp, "round-3.json"), JSON.stringify({ signal: "needs-human", findings: mkFindings(2) })); // an increase after round-2
    // Whole-directory read would fail to converge (5->1->2 is not strictly decreasing); a
    // window starting at round-2 compares only [2,3] which likewise isn't decreasing but
    // demonstrates the filter applied (only two records considered, not three).
    const r = runCli(["build-review-convergence", "--dir", tmp, "--window-start", "2"]);
    assert.equal(r.code, 0, r.stderr);
    const parsed = JSON.parse(r.stdout);
    assert.deepEqual(parsed.totals, [1, 2]);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("faff build-review-convergence: a malformed --window-start is a usage error (exit 2)", () => {
  const r = runCli(["build-review-convergence", "--dir", "/tmp", "--window-start", "0"]);
  assert.equal(r.code, 2);
});

test("faff build-review-convergence: missing --dir exits 2, usage on stderr", () => {
  const r = runCli(["build-review-convergence"]);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /usage: faff build-review-convergence/);
});

// --- FAFF-1276: ids resolve over every round; --window-start only narrows the comparison -------

function withRoundDir(records, fn) {
  const tmp = mkdtempSync(join(tmpdir(), "faff-build-review-convergence-carry-"));
  try {
    records.forEach((rec, i) => writeFileSync(join(tmp, `round-${i + 1}.json`), typeof rec === "string" ? rec : JSON.stringify(rec)));
    return fn(tmp);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

const crit = (location, title, carried_id) => ({ severity: "critical", location, title, ...(carried_id ? { carried_id } : {}) });

test("faff build-review-convergence --window-start 2: round 2's carry resolves through round 1, and the step into the window is not compared", () => {
  withRoundDir([
    { findings: [crit("a.js:1", "leaks fd"), crit("b.js:1", "y")] },
    { findings: [crit("a.js:2", "fd never closed", "P1"), crit("b.js:1", "y"), crit("c.js:1", "z")] },
    { findings: [crit("a.js:3", "leaks fd")] },
  ], (dir) => {
    const r = runCli(["build-review-convergence", "--dir", dir, "--window-start", "2"]);
    assert.equal(r.code, 0, r.stderr);
    const parsed = JSON.parse(r.stdout);
    assert.deepEqual(parsed.totals, [3, 1]);
    assert.deepEqual(parsed.new_finding_ids_by_step, [[]], "the carried critical is not new at the round 2 to 3 step; c.js::z (new at 1 to 2) is never compared");
    assert.equal(parsed.converging, true);
  });
});

test("faff build-review-convergence --window-start 2: a malformed round-1.json exits 2 naming it", () => {
  withRoundDir(["not json", { findings: [crit("a.js:1", "x")] }, { findings: [] }], (dir) => {
    const r = runCli(["build-review-convergence", "--dir", dir, "--window-start", "2"]);
    assert.equal(r.code, 2);
    assert.match(r.stderr, /round-1\.json/);
  });
});
