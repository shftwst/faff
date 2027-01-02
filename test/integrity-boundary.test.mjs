// FAFF-514 — the `faff integrity-boundary` emitter: faff originates the (version, dir-set)
// CONTENT of the FAFF_INTEGRITY_BOUNDARY declaration the cage/hand-operator exports, so a
// future dir-set change is a faff-only change. Origin only — never reads pid-1 environ.
// Exercised end-to-end via the real CLI seam. The cases at the end of the file, which were the
// module's --selftest round-trip table, call its functions in process.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { runCli } from "./helpers/run-cli.mjs";
import { correctiveIntegrityDirs, correctiveIntegrityProbe, integrityBoundaryDeclaration } from "../plugin/skills/faff/bin/lib/corrective-integrity.js";

function markerDir() {
  const d = realpathSync(mkdtempSync(path.join(tmpdir(), "faff-ib-")));
  mkdirSync(path.join(d, ".faff"), { recursive: true }); // a resolvable root marker
  return d;
}
function bareDir() { return realpathSync(mkdtempSync(path.join(tmpdir(), "faff-ib-bare-"))); }

test("default (launch grain) prints exactly v1:<abs-root>/.faff/runs + newline, exit 0", () => {
  const d = markerDir();
  try {
    const r = runCli(["integrity-boundary"], { cwd: d });
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.stdout, `v1:${path.join(d, ".faff", "runs")}\n`);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("--json emits {version, mode, dirs, declaration} matching the plain print", () => {
  const d = markerDir();
  try {
    const plain = runCli(["integrity-boundary"], { cwd: d }).stdout.trim();
    const j = JSON.parse(runCli(["integrity-boundary", "--json"], { cwd: d }).stdout);
    assert.equal(j.version, "v1");
    assert.equal(j.mode, "launch");
    assert.equal(j.dirs.length, 1);
    assert.equal(j.declaration, plain);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("--run-dir --issue --events prints v1: + the exact correctiveIntegrityDirs join (14 paths)", () => {
  const r = runCli(["integrity-boundary", "--run-dir", "/tmp/faff-run-x", "--issue", "FAFF-9", "--events"]);
  assert.equal(r.code, 0, r.stderr);
  const out = r.stdout.trim();
  assert.ok(out.startsWith("v1:/tmp/faff-run-x/corrective,/tmp/faff-run-x/run-ledger.json,"));
  assert.equal(out.split(",").length, 14); // 2 base + 11 per-issue, including the review acceptance, the ratification, scope/spec custody + events.jsonl
  assert.ok(out.includes("/tmp/faff-run-x/FAFF-9/holdout.json,/tmp/faff-run-x/FAFF-9/human-only-acs.json,/tmp/faff-run-x/FAFF-9/review-acceptance.json,/tmp/faff-run-x/FAFF-9/ac-exception-ratification.json,/tmp/faff-run-x/FAFF-9/ac-tool-evidence.json,/tmp/faff-run-x/FAFF-9/merge-record.json"));
  assert.ok(out.includes("/tmp/faff-run-x/FAFF-9/delivery-scope.json,/tmp/faff-run-x/FAFF-9/spec-commit.json"));
  assert.ok(out.endsWith("/tmp/faff-run-x/events.jsonl"));
});

test("strict root: an existing --root wins; a marker-less tree with no --root exits 2 (never a guess)", () => {
  const bare = bareDir();
  try {
    // With no marker ANYWHERE up the temp path, the emitter must refuse rather than guess.
    const r = runCli(["integrity-boundary"], { cwd: bare });
    assert.equal(r.code, 2);
    assert.equal(r.stdout, "");
    assert.match(r.stderr, /never printing a guessed path|no .*marker/i);
  } finally { rmSync(bare, { recursive: true, force: true }); }
});

test("--root naming a nonexistent path exits 2 with nothing on stdout", () => {
  const r = runCli(["integrity-boundary", "--root", "/tmp/faff-does-not-exist-xyz-123"]);
  assert.equal(r.code, 2);
  assert.equal(r.stdout, "");
});

test("--issue / --events without --run-dir exit 2 (they modify the per-run set only)", () => {
  assert.equal(runCli(["integrity-boundary", "--issue", "FAFF-9"]).code, 2);
  assert.equal(runCli(["integrity-boundary", "--events"]).code, 2);
});

test("an unknown flag exits 2", () => {
  assert.equal(runCli(["integrity-boundary", "--bogus"]).code, 2);
});

test("--issue containing a path separator or '..' exits 2 (never escapes the run-dir)", () => {
  assert.equal(runCli(["integrity-boundary", "--run-dir", "/tmp/r", "--issue", "../corrective"]).code, 2);
  assert.equal(runCli(["integrity-boundary", "--run-dir", "/tmp/r", "--issue", "a/b"]).code, 2);
  assert.equal(runCli(["integrity-boundary", "--run-dir", "/tmp/r", "--issue", "FAFF-9"]).code, 0); // a normal id still works
});

// --- in-process: the module's former --selftest, one test per case ----------------------------------

const INTEGRITY_DECL_ENV = "FAFF_INTEGRITY_BOUNDARY";
const mkFsq = (environText) => ({ readEnviron: () => environText || "" });
const R = path.join("/tmp", "faff-ib-root");
const runsAncestor = path.join(R, ".faff", "runs");
const someRun = path.join(runsAncestor, "run-20260716");

// launch grain
test("launch: v1:<root>/.faff/runs, single dir", () => {
  const launch = integrityBoundaryDeclaration({ root: R });
  assert.equal(launch.declaration, `v1:${runsAncestor}`);
  assert.equal(launch.mode, "launch");
  assert.equal(launch.dirs.length, 1);
});

// ROUND-TRIP: the default launch print for root R makes a pid-1 environ fixture assert over the
// per-run forge surface, up to the full per-issue, events-on set (the ancestor covers it).
for (const [iss, ev] of [[null, false], ["FAFF-9", false], ["FAFF-9", true]]) {
  test(`round-trip: launch ancestor asserts over correctiveIntegrityDirs(issue=${iss}, events=${ev})`, () => {
    const launch = integrityBoundaryDeclaration({ root: R });
    const req = correctiveIntegrityDirs(someRun, iss, ev ? { events: true } : undefined);
    assert.equal(correctiveIntegrityProbe({ [INTEGRITY_DECL_ENV]: launch.declaration },
      mkFsq(`${INTEGRITY_DECL_ENV}=${launch.declaration}`), req).asserted, true);
  });
}

// run-dir grain: the declaration is v1: plus exactly the correctiveIntegrityDirs set joined by commas, for the
// three issue and events combinations of this table. The expected value is built by correctiveIntegrityDirs,
// the function the emitter calls.
for (const [iss, ev] of [[null, false], ["FAFF-9", false], ["FAFF-9", true]]) {
  test(`run-dir grain equals correctiveIntegrityDirs join (issue=${iss}, events=${ev})`, () => {
    const d = integrityBoundaryDeclaration({ runDir: someRun, issue: iss, events: ev });
    const expect = `v1:${correctiveIntegrityDirs(someRun, iss, ev ? { events: true } : undefined).join(",")}`;
    assert.equal(d.declaration, expect);
    assert.equal(d.mode, "run-dir");
  });
}

// reader stays version-ungated: an arbitrary token still asserts
test("reader ungated: arbitrary version token still asserts", () => {
  const weird = `weird-7:${correctiveIntegrityDirs(someRun, "FAFF-9", { events: true }).join(",")}`;
  assert.equal(correctiveIntegrityProbe({ [INTEGRITY_DECL_ENV]: weird }, mkFsq(`${INTEGRITY_DECL_ENV}=${weird}`),
    correctiveIntegrityDirs(someRun, "FAFF-9", { events: true })).asserted, true);
});

// NEGATIVE round-trip: a SIBLING of the runs ancestor must NOT assert over a run under .faff/runs.
test("negative round-trip: a sibling `.faff/runs-other` ancestor does NOT assert over a run under `.faff/runs`", () => {
  const siblingDecl = `v1:${path.join(R, ".faff", "runs-other")}`;
  assert.equal(correctiveIntegrityProbe({ [INTEGRITY_DECL_ENV]: siblingDecl }, mkFsq(`${INTEGRITY_DECL_ENV}=${siblingDecl}`),
    correctiveIntegrityDirs(someRun, "FAFF-9", { events: true })).asserted, false);
});

// comma-in-path fails loud
test("comma in any emitted path -> err (never a corrupt declaration)", () => {
  assert.ok(integrityBoundaryDeclaration({ root: path.join("/tmp", "has,comma") }).err != null);
});
