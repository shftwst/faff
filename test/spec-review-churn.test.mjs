// FAFF-707 — spec-review-churn: detect a non-converging prep↔review loop. Covers the
// pure comparator (all fixture cases in SPEC_REVIEW_CHURN_CASES), the CLI subcommand
// (stdout/exit-code contract), the missing-vs-malformed --prev/--curr split,
// and the faff-prep/SKILL.md wiring (Loop cap paragraph + Park causes entry) this
// resolver plugs into.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runCli } from "./helpers/run-cli.mjs";
import {
  detectSpecReviewChurn,
  lensSet,
  readRoundRecord,
  roundNumberFromPath,
} from "../plugin/skills/faff/bin/lib/spec-review-churn.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..");
const PREP_SKILL = join(REPO, "plugin", "skills", "faff-prep", "SKILL.md");

function tmpDir(t) {
  const dir = mkdtempSync(join(tmpdir(), "faff-spec-review-churn-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// --- Pure comparator: every fixture case ------------------------------------------------

// [name, prev, curr, prevRoundNumber, wantChurn, wantNewLenses]
const SPEC_REVIEW_CHURN_CASES = [
  [
    "identical lens-sets — no churn",
    { verdict: "revise", objections: [{ lens: "architectural", severity: "major" }] },
    { verdict: "revise", objections: [{ lens: "architectural", severity: "minor" }] },
    1,
    false,
    [],
  ],
  [
    "strict-subset shrink — no churn",
    { verdict: "revise", objections: [{ lens: "architectural", severity: "major" }, { lens: "QA", severity: "minor" }, { lens: "infosec", severity: "minor" }] },
    { verdict: "revise", objections: [{ lens: "architectural", severity: "minor" }] },
    1,
    false,
    [],
  ],
  [
    "a genuinely new lens appears alongside the old — churn",
    { verdict: "revise", objections: [{ lens: "architectural", severity: "major" }] },
    { verdict: "revise", objections: [{ lens: "architectural", severity: "major" }, { lens: "infosec", severity: "blocker" }] },
    1,
    true,
    ["infosec"],
  ],
  [
    "a fully disjoint lens-set swap — churn",
    { verdict: "revise", objections: [{ lens: "architectural", severity: "major" }] },
    { verdict: "revise", objections: [{ lens: "QA", severity: "minor" }] },
    2,
    true,
    ["QA"],
  ],
  [
    "missing prior round — degrades to no-churn, never crashes",
    null,
    { verdict: "revise", objections: [{ lens: "infosec", severity: "blocker" }] },
    null,
    false,
    [],
  ],
  [
    "empty objections both rounds — no churn (e.g. two non-approve edge records)",
    { verdict: "revise", objections: [] },
    { verdict: "revise", objections: [] },
    1,
    false,
    [],
  ],
];

test("detectSpecReviewChurn: fixture cases (identical/shrink/new-lens/disjoint-swap/missing-prev)", () => {
  for (const [name, prev, curr, prevRoundNumber, wantChurn, wantNewLenses] of SPEC_REVIEW_CHURN_CASES) {
    const res = detectSpecReviewChurn(prev, curr, prevRoundNumber);
    assert.equal(res.churn, wantChurn, name);
    assert.deepEqual(res.new_lenses, wantNewLenses, name);
  }
});

test("detectSpecReviewChurn: Scenario 1 (steady/shrinking lens-set) — no churn", () => {
  const prev = { verdict: "revise", objections: [{ lens: "architectural", severity: "major" }, { lens: "QA", severity: "minor" }] };
  const curr = { verdict: "revise", objections: [{ lens: "architectural", severity: "minor" }] };
  const res = detectSpecReviewChurn(prev, curr, 1);
  assert.equal(res.churn, false);
  assert.deepEqual(res.new_lenses, []);
});

test("detectSpecReviewChurn: Scenario 2 (new lens appears) — churn, names the new lens", () => {
  const prev = { verdict: "revise", objections: [{ lens: "architectural", severity: "major" }] };
  const curr = { verdict: "revise", objections: [{ lens: "architectural", severity: "major" }, { lens: "infosec", severity: "blocker" }] };
  const res = detectSpecReviewChurn(prev, curr, 1);
  assert.equal(res.churn, true);
  assert.deepEqual(res.new_lenses, ["infosec"]);
  assert.match(res.reason, /new objecting lens\(es\) since round 1: infosec/);
});

test("detectSpecReviewChurn: round 1 (no prior record) — never invoked in practice, but degrades safely", () => {
  const curr = { verdict: "revise", objections: [{ lens: "architectural", severity: "major" }] };
  const res = detectSpecReviewChurn(null, curr, null);
  assert.equal(res.churn, false);
  assert.equal(res.reason, "no prior round on disk");
});

test("detectSpecReviewChurn: mixed verdict types (revise vs reject-approach) — comparator only looks at objections", () => {
  const prev = { verdict: "revise", objections: [{ lens: "architectural", severity: "major" }] };
  const curr = { verdict: "reject-approach", objections: [{ lens: "architectural", severity: "blocker" }] };
  const res = detectSpecReviewChurn(prev, curr, 1);
  assert.equal(res.churn, false, "same lens-set regardless of which verdict type produced it");
});

// Each row is two tests, one per field. The em dash in a row's name is written as "; " in the test name.
for (const [name, prev, curr, prevRoundNumber, wantChurn, wantNewLenses] of SPEC_REVIEW_CHURN_CASES) {
  const label = name.replace(" \u2014 ", "; ");
  test(`${label} (churn)`, () => {
    const res = detectSpecReviewChurn(prev, curr, prevRoundNumber);
    assert.equal(res.churn, wantChurn);
  });
  test(`${label} (new_lenses)`, () => {
    const res = detectSpecReviewChurn(prev, curr, prevRoundNumber);
    assert.equal(JSON.stringify(res.new_lenses), JSON.stringify(wantNewLenses));
  });
}

// --- lensSet / roundNumberFromPath helpers -----------------------------------------------

test("lensSet: dedupes, sorts, tolerates malformed input", () => {
  assert.deepEqual(lensSet([{ lens: "QA" }, { lens: "architectural" }, { lens: "QA" }]), ["QA", "architectural"]);
  assert.deepEqual(lensSet(undefined), []);
  assert.deepEqual(lensSet("not-an-array"), []);
  assert.deepEqual(lensSet([{ notLens: 1 }, null, { lens: "infosec" }]), ["infosec"]);
});

test("roundNumberFromPath: parses round-<n>.json, null otherwise", () => {
  assert.equal(roundNumberFromPath("/a/b/round-1.json"), 1);
  assert.equal(roundNumberFromPath("/a/b/round-12.json"), 12);
  assert.equal(roundNumberFromPath("/a/b/prev.json"), null);
  assert.equal(roundNumberFromPath(undefined), null);
});

test("lensSet tolerates non-array objections", () => {
  assert.equal(JSON.stringify(lensSet(undefined)), "[]");
});

test("lensSet tolerates a garbage entry", () => {
  assert.equal(JSON.stringify(lensSet([{ notLens: 1 }, { lens: "QA", severity: "minor" }])), '["QA"]');
});

test("lensSet dedupes + sorts", () => {
  assert.equal(JSON.stringify(lensSet([{ lens: "QA" }, { lens: "architectural" }, { lens: "QA" }])), '["QA","architectural"]');
});

test("roundNumberFromPath parses round-<n>.json", () => {
  assert.equal(roundNumberFromPath("/x/y/round-3.json"), 3);
});

test("roundNumberFromPath returns null for a non-matching name", () => {
  assert.equal(roundNumberFromPath("/x/y/prev.json"), null);
});

// --- readRoundRecord: missing vs malformed ------------------------------------------------

test("readRoundRecord: distinguishes missing (ENOENT) from malformed (bad JSON)", () => {
  const tmp = mkdtempSync(join(tmpdir(), "faff-spec-review-churn-test-"));
  try {
    const missing = readRoundRecord(join(tmp, "does-not-exist.json"));
    assert.equal(missing.missing, true);
    assert.equal(missing.malformed, undefined);

    const badPath = join(tmp, "bad.json");
    writeFileSync(badPath, "{ not json");
    const malformed = readRoundRecord(badPath);
    assert.equal(malformed.missing, undefined);
    assert.ok(malformed.malformed);

    const goodPath = join(tmp, "good.json");
    writeFileSync(goodPath, JSON.stringify({ verdict: "revise", objections: [] }));
    const good = readRoundRecord(goodPath);
    assert.deepEqual(good.record, { verdict: "revise", objections: [] });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("readRoundRecord reports missing (not malformed) for an absent file", (t) => {
  const readMissing = readRoundRecord(join(tmpDir(t), "round-1.json"));
  assert.equal(readMissing.missing, true);
  assert.ok(!readMissing.malformed);
});

test("readRoundRecord reports malformed (not missing) for corrupt JSON", (t) => {
  const prevPath = join(tmpDir(t), "round-1.json");
  writeFileSync(prevPath, "{ not valid json");
  const readMalformed = readRoundRecord(prevPath);
  assert.ok(readMalformed.malformed);
  assert.ok(!readMalformed.missing);
});

// --- CLI subcommand -------------------------------------------------------------------------

test("faff spec-review-churn --prev --curr: prints a SpecReviewChurnResult, exit 0 (integration smoke test)", () => {
  const tmp = mkdtempSync(join(tmpdir(), "faff-spec-review-churn-cli-"));
  try {
    const round1 = join(tmp, "round-1.json");
    const round2 = join(tmp, "round-2.json");
    writeFileSync(round1, JSON.stringify({ verdict: "revise", objections: [{ lens: "architectural", severity: "major" }] }));
    writeFileSync(round2, JSON.stringify({
      verdict: "revise",
      objections: [{ lens: "architectural", severity: "major" }, { lens: "infosec", severity: "blocker" }],
    }));
    const r = runCli(["spec-review-churn", "--prev", round1, "--curr", round2]);
    assert.equal(r.code, 0, r.stderr);
    const parsed = JSON.parse(r.stdout);
    assert.equal(parsed.churn, true);
    assert.deepEqual(parsed.new_lenses, ["infosec"]);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("faff spec-review-churn: missing --prev degrades to churn:false, exit 0 (round-1 shape)", () => {
  const tmp = mkdtempSync(join(tmpdir(), "faff-spec-review-churn-cli-"));
  try {
    const round1 = join(tmp, "round-1.json");
    writeFileSync(round1, JSON.stringify({ verdict: "revise", objections: [{ lens: "architectural", severity: "major" }] }));
    const r = runCli(["spec-review-churn", "--prev", join(tmp, "round-0-never-written.json"), "--curr", round1]);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).churn, false);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("faff spec-review-churn: malformed --prev fails loud, exit 2, nothing on stdout", () => {
  const tmp = mkdtempSync(join(tmpdir(), "faff-spec-review-churn-cli-"));
  try {
    const badPrev = join(tmp, "round-1.json");
    writeFileSync(badPrev, "not valid json");
    const curr = join(tmp, "round-2.json");
    writeFileSync(curr, JSON.stringify({ verdict: "revise", objections: [] }));
    const r = runCli(["spec-review-churn", "--prev", badPrev, "--curr", curr]);
    assert.equal(r.code, 2);
    assert.equal(r.stdout.trim(), "");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("faff spec-review-churn: malformed --curr fails loud, exit 2", () => {
  const tmp = mkdtempSync(join(tmpdir(), "faff-spec-review-churn-cli-"));
  try {
    const prev = join(tmp, "round-1.json");
    writeFileSync(prev, JSON.stringify({ verdict: "revise", objections: [] }));
    const badCurr = join(tmp, "round-2.json");
    writeFileSync(badCurr, "not valid json");
    const r = runCli(["spec-review-churn", "--prev", prev, "--curr", badCurr]);
    assert.equal(r.code, 2);
    assert.equal(r.stdout.trim(), "");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("faff spec-review-churn: missing both flags exits 2, usage on stderr", () => {
  const r = runCli(["spec-review-churn"]);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /usage: faff spec-review-churn/);
});

test("CLI: missing --prev exits 0, degrades to churn:false", (t) => {
  const tmp = tmpDir(t);
  const currPath = join(tmp, "round-2.json");
  writeFileSync(currPath, JSON.stringify({ verdict: "revise", objections: [{ lens: "infosec", severity: "blocker" }] }));
  const cliMissing = runCli(["spec-review-churn", "--prev", join(tmp, "round-1.json"), "--curr", currPath]);
  assert.equal(cliMissing.code, 0, cliMissing.stderr);
  assert.equal(JSON.parse(cliMissing.stdout).churn, false);
});

test("CLI: malformed --curr exits 2 (fail-loud)", (t) => {
  const tmp = tmpDir(t);
  const badCurrPath = join(tmp, "round-2-bad.json");
  writeFileSync(badCurrPath, "not json at all");
  const cliBadCurr = runCli(["spec-review-churn", "--prev", join(tmp, "round-1.json"), "--curr", badCurrPath]);
  assert.equal(cliBadCurr.code, 2);
});

// --- faff-prep/SKILL.md wiring -------------------------------------------------------------

test("faff-prep/SKILL.md: the round call checks churn and prep parks on its action", () => {
  const body = readFileSync(PREP_SKILL, "utf8");
  assert.match(body, /checks churn against the previous round in the window/, "the round call runs the churn check");
  assert.match(body, /\| `park` \| Park protocol with `cause`/, "a churn would-be-park routes to the park protocol");
  assert.match(body, /\*\*Anti-pattern:\*\* running `spec-review route`, `spec-review-churn`/, "no churn check beside the round call");
});

test("faff-prep/SKILL.md: Park causes names the round call's churn cause", () => {
  const body = readFileSync(PREP_SKILL, "utf8");
  const parkCausesLine = body.split("\n").find((line) => line.startsWith("**Park causes**"));
  assert.ok(parkCausesLine, "Park causes line must exist");
  assert.match(parkCausesLine, /`faff spec-review round`/, "Park causes points at the round call's causes");
  assert.match(parkCausesLine, /spec-review churn detected/, "Park causes still names the churn-detected cause string");
});

test("faff-prep/SKILL.md: the count-cap and convergence yield run inside `spec-review round`", () => {
  const body = readFileSync(PREP_SKILL, "utf8");
  assert.match(body, /counts the appetite cap from disk and applies the convergence yield/, "the round call owns the cap and the yield");
  assert.match(body, /spec-review loop cap reached — <verdict>/, "the cap's would-be-park cause is still named");
  assert.doesNotMatch(body, /\(cap 2/, "no bare hardcoded loop-cap integer");
});
