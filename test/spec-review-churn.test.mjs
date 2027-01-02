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
  detectSpecReviewChurnInWindow,
  earlierLensSet,
  lensSet,
  parkingLenses,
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
    "a fully disjoint lens-set swap with a minor only — no churn",
    { verdict: "revise", objections: [{ lens: "architectural", severity: "major" }] },
    { verdict: "revise", objections: [{ lens: "QA", severity: "minor" }] },
    2,
    false,
    ["QA"],
  ],
  [
    "a fully disjoint lens-set swap with a major — churn",
    { verdict: "revise", objections: [{ lens: "architectural", severity: "major" }] },
    { verdict: "revise", objections: [{ lens: "QA", severity: "major" }] },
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

// --- FAFF-1576: comparison with every earlier round in the window ---

const obj = (lens, extra = {}) => ({ lens, severity: "minor", ...extra });
const revise = (...lenses) => ({ verdict: "revise", objections: lenses.map((l) => obj(l)) });
const reviseMajor = (...lenses) => ({ verdict: "revise", objections: lenses.map((l) => obj(l, { severity: "major" })) });

function writeRounds(t, files) {
  const dir = tmpDir(t);
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), typeof body === "string" ? body : JSON.stringify(body));
  return dir;
}

test("window: a lens quiet in the latest earlier round but present in an older one is not new", () => {
  const r = detectSpecReviewChurnInWindow(
    [{ round: 1, record: revise("architectural", "infosec", "QA") }, { round: 2, record: revise("architectural", "infosec") }],
    revise("architectural", "infosec", "QA"),
  );
  assert.equal(r.churn, false);
  assert.deepEqual(r.prev_lenses, ["QA", "architectural", "infosec"]);
  assert.deepEqual(r.new_lenses, []);
});

test("window: a lens absent from every earlier round is new and the reason names the highest round", () => {
  const r = detectSpecReviewChurnInWindow(
    [{ round: 1, record: revise("architectural") }, { round: 2, record: revise("architectural") }],
    revise("architectural", "infosec"),
  );
  assert.equal(r.churn, false);
  assert.deepEqual(r.new_lenses, ["infosec"]);
  assert.deepEqual(r.parking_lenses, []);
  assert.equal(r.reason, "new objecting lens(es) since round 2 raised minor objections only: infosec");
});

test("window: a new lens with a major parks and the reason names the highest round", () => {
  const earlier = [{ round: 1, record: revise("architectural") }, { round: 2, record: revise("architectural") }];
  const r = detectSpecReviewChurnInWindow(earlier, { verdict: "revise", objections: [obj("architectural"), obj("infosec", { severity: "major" })] });
  assert.equal(r.churn, true);
  assert.deepEqual(r.new_lenses, ["infosec"]);
  assert.deepEqual(r.parking_lenses, ["infosec"]);
  assert.equal(r.reason, "new objecting lens(es) since round 2: infosec");
});

test("window: an empty earlier list is no churn with no prior round on disk", () => {
  const r = detectSpecReviewChurnInWindow([], revise("QA"));
  assert.deepEqual(r, { churn: false, prev_lenses: [], curr_lenses: ["QA"], new_lenses: [], parking_lenses: [], reason: "no prior round on disk" });
});

test("window reason: no round number gives the previous-round label for churn and for steady", () => {
  const churned = detectSpecReviewChurnInWindow([{ round: null, record: revise("A") }], reviseMajor("A", "B"));
  assert.equal(churned.reason, "new objecting lens(es) since the previous round: B");
  const minorOnly = detectSpecReviewChurnInWindow([{ round: null, record: revise("A") }], revise("A", "B"));
  assert.equal(minorOnly.reason, "new objecting lens(es) since the previous round raised minor objections only: B");
  const steady = detectSpecReviewChurnInWindow([{ round: null, record: revise("A") }], revise("A"));
  assert.equal(steady.reason, "objecting lens-set held steady or shrank since the previous round");
});

test("window reason: two earlier rounds and no churn use the union wording", () => {
  const r = detectSpecReviewChurnInWindow(
    [{ round: 4, record: revise("B") }, { round: 5, record: revise("A") }],
    revise("A", "B"),
  );
  assert.equal(r.churn, false);
  assert.equal(r.reason, "every objecting lens already objected in an earlier round of the window");
});

test("detectSpecReviewChurn is the one-earlier-round form of the window function", () => {
  const prev = revise("A");
  const curr = revise("A", "B");
  assert.deepEqual(detectSpecReviewChurn(prev, curr, 3), detectSpecReviewChurnInWindow([{ round: 3, record: prev }], curr));
  assert.deepEqual(detectSpecReviewChurn(null, curr, null), detectSpecReviewChurnInWindow([], curr));
});

test("earlierLensSet skips claimless entries of an unavailable record only", () => {
  const unavailable = { verdict: "unavailable", objections: [obj("QA"), obj("architectural", { claim: "c" }), obj("infosec", { claim: "" })] };
  assert.deepEqual(earlierLensSet([{ round: 1, record: unavailable }]), ["architectural"]);
  const revised = { verdict: "revise", objections: [obj("QA"), obj("architectural", { claim: "c" })] };
  assert.deepEqual(earlierLensSet([{ round: 1, record: revised }]), ["QA", "architectural"]);
  assert.deepEqual(lensSet(unavailable.objections), ["QA", "architectural", "infosec"]);
  assert.deepEqual(earlierLensSet([{ round: 1, record: { verdict: "revise" } }, null, { round: 2, record: { objections: [null, { lens: 3 }] } }]), []);
});

test("CLI: two --prev files compare with both, in any order", (t) => {
  const dir = writeRounds(t, {
    "round-1.json": revise("QA", "architectural"),
    "round-2.json": revise("architectural"),
    "round-3.json": revise("QA"),
  });
  const a = runCli(["spec-review-churn", "--prev", join(dir, "round-1.json"), "--prev", join(dir, "round-2.json"), "--curr", join(dir, "round-3.json")]);
  assert.equal(a.code, 0);
  const out = JSON.parse(a.stdout);
  assert.equal(out.churn, false);
  assert.deepEqual(out.prev_lenses, ["QA", "architectural"]);
  const b = runCli(["spec-review-churn", "--prev", join(dir, "round-2.json"), "--prev", join(dir, "round-1.json"), "--curr", join(dir, "round-3.json")]);
  assert.deepEqual(JSON.parse(b.stdout), out);
});

test("CLI: one missing --prev among others is skipped and can make churn more likely", (t) => {
  const dir = writeRounds(t, { "round-1.json": revise("QA"), "round-3.json": revise("QA", "infosec") });
  const r = runCli(["spec-review-churn", "--prev", join(dir, "round-1.json"), "--prev", join(dir, "round-2.json"), "--curr", join(dir, "round-3.json")]);
  assert.equal(r.code, 0);
  const out = JSON.parse(r.stdout);
  assert.equal(out.churn, false);
  assert.deepEqual(out.new_lenses, ["infosec"]);
  assert.deepEqual(out.parking_lenses, []);
  assert.equal(out.reason, "new objecting lens(es) since round 1 raised minor objections only: infosec");
});

test("CLI: one missing --prev among others, a new lens with a major parks", (t) => {
  const dir = writeRounds(t, { "round-1.json": revise("QA"), "round-3.json": { verdict: "revise", objections: [obj("QA"), obj("infosec", { severity: "major" })] } });
  const r = runCli(["spec-review-churn", "--prev", join(dir, "round-1.json"), "--prev", join(dir, "round-2.json"), "--curr", join(dir, "round-3.json")]);
  assert.equal(r.code, 0);
  const out = JSON.parse(r.stdout);
  assert.equal(out.churn, true);
  assert.deepEqual(out.new_lenses, ["infosec"]);
  assert.deepEqual(out.parking_lenses, ["infosec"]);
  assert.equal(out.reason, "new objecting lens(es) since round 1: infosec");
});

test("CLI: every --prev missing degrades to churn false, exit 0", (t) => {
  const dir = writeRounds(t, { "round-3.json": revise("QA") });
  const r = runCli(["spec-review-churn", "--prev", join(dir, "round-1.json"), "--prev", join(dir, "round-2.json"), "--curr", join(dir, "round-3.json")]);
  assert.equal(r.code, 0);
  const out = JSON.parse(r.stdout);
  assert.equal(out.churn, false);
  assert.equal(out.reason, "no prior round on disk");
});

test("CLI: one malformed --prev among others exits 2 with nothing on stdout", (t) => {
  const dir = writeRounds(t, { "round-1.json": revise("QA"), "round-2.json": "{not json", "round-3.json": revise("QA") });
  const r = runCli(["spec-review-churn", "--prev", join(dir, "round-1.json"), "--prev", join(dir, "round-2.json"), "--curr", join(dir, "round-3.json")]);
  assert.equal(r.code, 2);
  assert.equal(r.stdout, "");
  assert.match(r.stderr, /round-2\.json/);
});

test("CLI: with two --prev files, no --curr is a usage error and a missing or malformed --curr exits 2", (t) => {
  const dir = writeRounds(t, { "round-1.json": revise("QA"), "round-2.json": revise("QA"), "bad.json": "{nope" });
  const prevs = ["--prev", join(dir, "round-1.json"), "--prev", join(dir, "round-2.json")];
  const none = runCli(["spec-review-churn", ...prevs]);
  assert.equal(none.code, 2);
  assert.equal(none.stdout, "");
  const missing = runCli(["spec-review-churn", ...prevs, "--curr", join(dir, "round-9.json")]);
  assert.equal(missing.code, 2);
  assert.equal(missing.stdout, "");
  const bad = runCli(["spec-review-churn", ...prevs, "--curr", join(dir, "bad.json")]);
  assert.equal(bad.code, 2);
  assert.equal(bad.stdout, "");
});

test("CLI: a single unavailable --prev counts only the entry with a claim", (t) => {
  const dir = writeRounds(t, {
    "round-1.json": { verdict: "unavailable", objections: [obj("QA"), obj("architectural", { claim: "c" })] },
    "round-2.json": revise("QA"),
  });
  const r = runCli(["spec-review-churn", "--prev", join(dir, "round-1.json"), "--curr", join(dir, "round-2.json")]);
  assert.equal(r.code, 0);
  const out = JSON.parse(r.stdout);
  assert.equal(out.churn, false);
  assert.deepEqual(out.new_lenses, ["QA"]);
  assert.deepEqual(out.parking_lenses, []);
  assert.deepEqual(out.prev_lenses, ["architectural"]);
});

test("CLI: a single unavailable --prev counts only the entry with a claim, a new lens with a major parks", (t) => {
  const dir = writeRounds(t, {
    "round-1.json": { verdict: "unavailable", objections: [obj("QA"), obj("architectural", { claim: "c" })] },
    "round-2.json": reviseMajor("QA"),
  });
  const r = runCli(["spec-review-churn", "--prev", join(dir, "round-1.json"), "--curr", join(dir, "round-2.json")]);
  assert.equal(r.code, 0);
  const out = JSON.parse(r.stdout);
  assert.equal(out.churn, true);
  assert.deepEqual(out.parking_lenses, ["QA"]);
  assert.deepEqual(out.prev_lenses, ["architectural"]);
});

// --- FAFF-1650: a new lens stops the review only with a major or a blocker ---

test("parkingLenses: names the new lenses with a non-minor objection, sorted, and tolerates bad input", () => {
  const curr = { objections: [obj("QA"), obj("infosec", { severity: "blocker" }), obj("architectural", { severity: "major" }), obj("methodology")] };
  assert.deepEqual(parkingLenses(["QA", "infosec", "methodology", "architectural"], curr), ["architectural", "infosec"]);
  assert.deepEqual(parkingLenses(["QA"], curr), []);
  assert.deepEqual(parkingLenses(["QA"], undefined), []);
  assert.deepEqual(parkingLenses(["QA"], { objections: "no" }), []);
  assert.deepEqual(parkingLenses(["QA"], { objections: [null, { lens: 3, severity: "major" }, { severity: "major" }] }), []);
});

test("window: a new lens with minors only does not churn; it stays in new_lenses with no parking lens", () => {
  const r = detectSpecReviewChurnInWindow([{ round: 1, record: revise("architectural", "architectural") }], revise("architectural", "QA"));
  assert.equal(r.churn, false);
  assert.deepEqual(r.new_lenses, ["QA"]);
  assert.deepEqual(r.parking_lenses, []);
});

test("window: a new lens with a major and a minor parks, and parking_lenses is a subset of new_lenses", () => {
  const curr = { verdict: "revise", objections: [obj("QA"), obj("QA", { severity: "major" }), obj("architectural")] };
  const r = detectSpecReviewChurnInWindow([{ round: 1, record: revise("architectural") }], curr);
  assert.equal(r.churn, true);
  assert.deepEqual(r.parking_lenses, ["QA"]);
  assert.ok(r.parking_lenses.every((l) => r.new_lenses.includes(l)));
});

test("window: two new lenses, one with a major and one with minors only, name only the major one in the reason", () => {
  const curr = { verdict: "revise", objections: [obj("QA"), obj("infosec", { severity: "major" })] };
  const r = detectSpecReviewChurnInWindow([{ round: 1, record: revise("architectural") }], curr);
  assert.equal(r.churn, true);
  assert.deepEqual(r.new_lenses, ["QA", "infosec"]);
  assert.deepEqual(r.parking_lenses, ["infosec"]);
  assert.equal(r.reason, "new objecting lens(es) since round 1: infosec");
});

test("window: a new lens with a blocker parks", () => {
  const r = detectSpecReviewChurnInWindow([{ round: 1, record: revise("architectural") }], { objections: [obj("QA", { severity: "blocker" })] });
  assert.equal(r.churn, true);
  assert.deepEqual(r.parking_lenses, ["QA"]);
});

test("window: a new lens with a severity other than blocker, major or minor is a parking lens", () => {
  for (const severity of ["critical", "", "Minor", undefined, null, 3]) {
    const r = detectSpecReviewChurnInWindow([{ round: 1, record: revise("architectural") }], { objections: [{ lens: "QA", severity }] });
    assert.equal(r.churn, true, String(severity));
    assert.deepEqual(r.parking_lenses, ["QA"], String(severity));
  }
});

test("window: a returning lens with a blocker is not new and does not churn", () => {
  const r = detectSpecReviewChurnInWindow([{ round: 1, record: revise("architectural") }], { objections: [obj("architectural", { severity: "blocker" })] });
  assert.equal(r.churn, false);
  assert.deepEqual(r.parking_lenses, []);
});

test("window reason: no new lens keeps the steady and union wordings", () => {
  const one = detectSpecReviewChurnInWindow([{ round: 1, record: revise("A") }], revise("A"));
  assert.equal(one.reason, "objecting lens-set held steady or shrank since round 1");
  assert.deepEqual(one.parking_lenses, []);
});

test("CLI scenario: a minor-only new lens prints churn false, new_lenses, empty parking_lenses and the minor-only reason", (t) => {
  const dir = writeRounds(t, { "round-1.json": revise("QA"), "round-2.json": revise("QA", "infosec") });
  const r = runCli(["spec-review-churn", "--prev", join(dir, "round-1.json"), "--curr", join(dir, "round-2.json")]);
  assert.equal(r.code, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.churn, false);
  assert.deepEqual(out.new_lenses, ["infosec"]);
  assert.deepEqual(out.parking_lenses, []);
  assert.equal(out.reason, "new objecting lens(es) since round 1 raised minor objections only: infosec");
});
