// FAFF-276 — `faff evaluator-preflight` + the `lane-boundary` contract.
// The rung-2 assert-in primitive that makes evaluator code-blindness a physical fact:
// exercises the real entrypoint via runCli (arg parsing, exit codes, JSON shape) and the
// pure evaluatorPreflight(env, fsq, repoPath) core in-process with an injected fsq. Per
// ADR 0002 — assert the deterministic seam (holds/refusals/exit), never prose.

import { test } from "node:test";
import assert from "node:assert/strict";
import { runCli, repoRoot } from "./helpers/run-cli.mjs";
import { evaluatorPreflight } from "../plugin/skills/faff/bin/lib/evaluator-preflight.js";
import { realFsq } from "../plugin/skills/faff/bin/lib/container-check.js";

// An injectable fsq matching container-check's realFsq shape.
const mkFsq = (present, dirs) => ({
  exists: (p) => present.has(p),
  readEnviron: () => "",
  isDirectory: (p) => dirs.has(p),
});
const CONTAINED = new Set(["/.dockerenv"]);   // a docker marker → containerCheck contained
const NOSIGNAL = new Set();

// --- pure core (the in-process seam) ---

test("evaluatorPreflight: contained + repo absent → holds, no refusals", () => {
  const r = evaluatorPreflight({}, mkFsq(CONTAINED, new Set()), "/gone");
  assert.equal(r.holds, true);
  assert.deepEqual(r.refusals, []);
});

test("evaluatorPreflight: contained + repo readable → refuse, repo-absent leg (physical probe, not a claim)", () => {
  const r = evaluatorPreflight({}, mkFsq(CONTAINED, new Set(["/repo"])), "/repo");
  assert.equal(r.holds, false);
  assert.deepEqual(r.refusals.map((x) => x.leg), ["repo-absent"]);
});

test("evaluatorPreflight: not contained + repo absent → refuse, in-container leg", () => {
  const r = evaluatorPreflight({}, mkFsq(NOSIGNAL, new Set()), "/gone");
  assert.equal(r.holds, false);
  assert.deepEqual(r.refusals.map((x) => x.leg), ["in-container"]);
});

test("evaluatorPreflight: both legs fail → reports EVERY refusal, not just the first", () => {
  const r = evaluatorPreflight({}, mkFsq(NOSIGNAL, new Set(["/repo"])), "/repo");
  assert.equal(r.holds, false);
  assert.deepEqual(r.refusals.map((x) => x.leg).sort(), ["in-container", "repo-absent"]);
});

test("evaluatorPreflight: an absent/non-directory repoPath passes the repo-absent leg (blind state) — never throws", () => {
  // realFsq's never-throws guarantee: statSync on an absent path is caught → isDirectory false.
  const r = evaluatorPreflight({}, mkFsq(CONTAINED, new Set(["/somewhere-else"])), "/no/such/repo/xyz");
  assert.equal(r.holds, true);
  assert.equal(r.refusals.some((x) => x.leg === "repo-absent"), false);
});

// --- CLI seam (the real entrypoint) ---

test("evaluator-preflight --repo-path <real dir> in a container marker → exit 1, refusals name repo-absent", () => {
  // Force the in-container leg to pass via k8s marker so the repo-absent leg is isolated.
  const env = { ...process.env, KUBERNETES_SERVICE_HOST: "10.0.0.1" };
  const { stdout, code } = runCli(["evaluator-preflight", "--repo-path", repoRoot, "--json"], { env });
  assert.equal(code, 1, stdout);
  const out = JSON.parse(stdout);
  assert.equal(out.holds, false);
  assert.deepEqual(out.refusals.map((x) => x.leg), ["repo-absent"]);
});

test("evaluator-preflight --repo-path <nonexistent> in a container marker → exit 0 (holds)", () => {
  const env = { ...process.env, KUBERNETES_SERVICE_HOST: "10.0.0.1" };
  const { stdout, code } = runCli(["evaluator-preflight", "--repo-path", "/no/such/path/xyz", "--json"], { env });
  assert.equal(code, 0, stdout);
  const out = JSON.parse(stdout);
  assert.equal(out.holds, true);
  assert.deepEqual(out.refusals, []);
});

test("evaluator-preflight: human (non-JSON) output lists each refusal leg", () => {
  const { stdout, code } = runCli(["evaluator-preflight", "--repo-path", repoRoot], { env: { ...process.env, KUBERNETES_SERVICE_HOST: "10.0.0.1" } });
  assert.equal(code, 1, stdout);
  assert.match(stdout, /REFUSE/);
  assert.match(stdout, /repo-absent/);
});

test("evaluator-preflight --repo-path with no value → usage exit 2", () => {
  const { code } = runCli(["evaluator-preflight", "--repo-path"]);
  assert.equal(code, 2);
});

test("evaluator-preflight --repo-path '' → fail-closed usage exit 2 (empty path never silently holds)", () => {
  const { code } = runCli(["evaluator-preflight", "--repo-path", ""]);
  assert.equal(code, 2);
});

// --- the lane-boundary contract (intent-out half) ---

test("contract lane-boundary: conformant evaluator intent → exit 0, host between container and accesses", () => {
  const input = JSON.stringify({ version: 1, lane: "evaluator", container: "own", host: "local", accesses: { repo: "absent", host_socket: "absent" }, integrity_signal: false });
  const { stdout, code } = runCli(["contract", "lane-boundary"], { input });
  assert.equal(code, 0, stdout);
  const out = JSON.parse(stdout);
  assert.equal(out.violations.length, 0);
  assert.equal(out.lane, "evaluator");
  assert.equal(out.host, "local");
  assert.deepEqual(out.accesses, { repo: "absent", host_socket: "absent" });
  // FAFF-859: host is a top-level sibling of container, ordered between it and accesses.
  assert.deepEqual(Object.keys(out), ["version", "lane", "container", "host", "accesses", "integrity_signal", "violations"]);
});

test("contract lane-boundary: conformant host: remote → exit 0 (locality axis is orthogonal to containment)", () => {
  const input = JSON.stringify({ version: 1, lane: "evaluator", container: "own", host: "remote", accesses: { repo: "absent", host_socket: "absent" }, integrity_signal: false });
  const { stdout, code } = runCli(["contract", "lane-boundary"], { input });
  assert.equal(code, 0, stdout);
  assert.equal(JSON.parse(stdout).host, "remote");
});

test("contract lane-boundary: out-of-enum container → violations, exit 1 (not fail-loud)", () => {
  const input = JSON.stringify({ version: 1, lane: "evaluator", container: "vm", host: "local", accesses: { repo: "absent", host_socket: "absent" }, integrity_signal: false });
  const { stdout, code } = runCli(["contract", "lane-boundary"], { input });
  assert.equal(code, 1, stdout);
  const out = JSON.parse(stdout);
  assert.ok(out.violations.some((v) => /container/.test(v)));
});

test("contract lane-boundary: out-of-enum host (banana) → violations, exit 1 (NOT fail-loud — arms the merge-gate, never throws)", () => {
  const input = JSON.stringify({ version: 1, lane: "evaluator", container: "own", host: "banana", accesses: { repo: "absent", host_socket: "absent" }, integrity_signal: false });
  const { stdout, code } = runCli(["contract", "lane-boundary"], { input });
  assert.equal(code, 1, stdout);
  const out = JSON.parse(stdout);
  assert.ok(out.violations.some((v) => /host .*banana.* not in \{local,remote\}/.test(v)), stdout);
});

test("contract lane-boundary: missing host → violations, exit 1 (host is required)", () => {
  const input = JSON.stringify({ version: 1, lane: "evaluator", container: "own", accesses: { repo: "absent", host_socket: "absent" }, integrity_signal: false });
  const { stdout, code } = runCli(["contract", "lane-boundary"], { input });
  assert.equal(code, 1, stdout);
  assert.ok(JSON.parse(stdout).violations.some((v) => /host/.test(v)));
});

test("contract lane-boundary: non-object → fail-loud, exit 2", () => {
  const { code } = runCli(["contract", "lane-boundary"], { input: '"not an object"' });
  assert.equal(code, 2);
});

// --- FAFF-859: the assert-in isolation-mismatch leg (pure core, additive) ---

test("evaluatorPreflight: no declared boundary → isolation leg skipped, byte-for-byte two-leg behaviour", () => {
  const r = evaluatorPreflight({}, mkFsq(CONTAINED, new Set()), "/gone");
  assert.equal(r.holds, true);
  assert.deepEqual(r.refusals, []);
});

test("evaluatorPreflight: declared container own but observed shared → isolation-mismatch refusal (additive to in-container)", () => {
  const r = evaluatorPreflight({}, mkFsq(NOSIGNAL, new Set()), "/gone", { container: "own", host: "local" });
  assert.equal(r.holds, false);
  assert.deepEqual(r.refusals.map((x) => x.leg).sort(), ["in-container", "isolation-mismatch"]);
});

test("evaluatorPreflight: declared container matches observed (own) → no isolation refusal", () => {
  const r = evaluatorPreflight({}, mkFsq(CONTAINED, new Set()), "/gone", { container: "own", host: "local" });
  assert.equal(r.holds, true);
  assert.deepEqual(r.refusals, []);
});

test("evaluatorPreflight: declared host: remote is NOT evaluated (deferred) — no host-axis refusal, no hold change", () => {
  const r = evaluatorPreflight({}, mkFsq(CONTAINED, new Set()), "/gone", { container: "own", host: "remote" });
  assert.equal(r.holds, true);
  assert.equal(r.refusals.some((x) => x.leg === "isolation-mismatch"), false);
});

test("evaluatorPreflight: the isolation leg is strictly ADDITIVE — a matching declaration never suppresses the physical repo-absent refusal", () => {
  const r = evaluatorPreflight({}, mkFsq(CONTAINED, new Set(["/repo"])), "/repo", { container: "own", host: "local" });
  assert.equal(r.holds, false);
  assert.deepEqual(r.refusals.map((x) => x.leg), ["repo-absent"]);
});

// --- The module's former --selftest: two fixture tables and the real-adapter check, one test per case ---

const CASES = [
  // [container-present, dirs, repoPath, want-holds, want-legs (sorted), label]
  [CONTAINED, new Set(), "/gone", true, [], "contained + repo absent → holds"],
  [CONTAINED, new Set(["/repo"]), "/repo", false, ["repo-absent"], "contained + repo readable → refuse repo-absent"],
  [NOSIGNAL, new Set(), "/gone", false, ["in-container"], "not contained + repo absent → refuse in-container"],
  [NOSIGNAL, new Set(["/repo"]), "/repo", false, ["in-container", "repo-absent"], "both fail → both refusals (reports every leg)"],
  [CONTAINED, new Set(["/other"]), "/repo", true, [], "contained + repoPath not a dir → holds (blind state)"],
];

for (const [present, dirs, repoPath, wantHolds, wantLegs, label] of CASES) {
  test(label, () => {
    const { holds, refusals } = evaluatorPreflight({}, mkFsq(present, dirs), repoPath);
    const legs = refusals.map((r) => r.leg).sort();
    const want = [...wantLegs].sort();
    assert.equal(holds, wantHolds);
    assert.deepEqual(legs, want);
  });
}

test("never-throws (real adapter): an absent repo path does not throw and is not a repo-absent refusal", () => {
  const r = evaluatorPreflight({}, realFsq(), "/no/such/repo/xyz");
  assert.equal(r.refusals.some((x) => x.leg === "repo-absent"), false);
});

// FAFF-859, the isolation-mismatch leg (declaredBoundary passed by the caller). Additive:
// it raises a refusal on declared-vs-observed divergence, never suppresses a physical refusal.
// [container-present, dirs, repoPath, declaredBoundary, want-holds, want-legs (sorted), label]
const ISO_CASES = [
  // no declared boundary → byte-for-byte the two-leg behaviour (guards the SHIP-NOT-WIRE default).
  [CONTAINED, new Set(), "/gone", undefined, true, [], "no declared boundary → skipped, holds"],
  // declared own + physically contained (own) → match, no isolation refusal.
  [CONTAINED, new Set(), "/gone", { container: "own", host: "local" }, true, [], "declared own + observed own → holds (match)"],
  // declared own but physically NOT contained (observed shared) → isolation-mismatch refusal (additive to in-container).
  [NOSIGNAL, new Set(), "/gone", { container: "own", host: "local" }, false, ["in-container", "isolation-mismatch"], "declared own + observed shared → isolation-mismatch + in-container (both, none suppressed)"],
  // declared shared but physically contained (observed own) → over-provisioned isolation is still a mismatch.
  [CONTAINED, new Set(), "/gone", { container: "shared", host: "local" }, false, ["isolation-mismatch"], "declared shared + observed own → isolation-mismatch (over-provisioned still refuses)"],
  // declared host: remote → NOT evaluated on the host axis (no refusal, no hold change); container still matches.
  [CONTAINED, new Set(), "/gone", { container: "own", host: "remote" }, true, [], "declared host remote → host axis not evaluated (deferred), container matches → holds"],
  // additivity: a declared boundary NEVER suppresses the physical repo-absent refusal.
  [CONTAINED, new Set(["/repo"]), "/repo", { container: "own", host: "local" }, false, ["repo-absent"], "declared own matches, but repo readable → repo-absent still refuses (declaration never relaxes)"],
];

for (const [present, dirs, repoPath, declared, wantHolds, wantLegs, label] of ISO_CASES) {
  test(label, () => {
    const { holds, refusals } = evaluatorPreflight({}, mkFsq(present, dirs), repoPath, declared);
    const legs = refusals.map((r) => r.leg).sort();
    const want = [...wantLegs].sort();
    assert.equal(holds, wantHolds);
    assert.deepEqual(legs, want);
  });
}
