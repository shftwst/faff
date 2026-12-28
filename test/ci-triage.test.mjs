// FAFF-391 — ci-triage CLI surface + contract.
// Exercises the deterministic seam (exit codes / the action table / arg validation / the pure
// classifiers and the flaky-register fold) of the new CI failure-triage mechanism. The impure gh/git
// path (observing the PR head + main head check-runs) is covered by the spec's own integration smoke
// test, not here — parity with merge-gate.test.mjs's own precedent for the identical impure-shell split.
// Per ADR 0002 (assert at the CLI/module seam, never narrative text).

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { runCli } from "./helpers/run-cli.mjs";

const require = createRequire(import.meta.url);
const {
  classifyFaultDomainFromMetadata, classifyOrigin, cmdCiTriage, failingCheckNames,
  flakyRegisterPath, readFlakyRegister, recordFlakyEvent, writeFlakyRegister,
} = require("../plugin/skills/faff/bin/lib/ci-triage.js");
const { deriveTriageAction } = require("../plugin/skills/faff/bin/lib/contract-defs.js");

// --- ci-triage arg validation (fail-loud before any gh call) ---
test("ci-triage: missing --pr/--issue/--run-dir -> exit 2, before any gh call", () => {
  const { code, stderr } = runCli(["ci-triage"]);
  assert.equal(code, 2);
  assert.match(stderr, /--pr, --issue and --run-dir are required/);
});

test("ci-triage: --json is accepted (still exits 2 on missing required flags, never crashes on the flag)", () => {
  const { code } = runCli(["ci-triage", "--issue", "FAFF-1", "--json"]);
  assert.equal(code, 2);
});

// --- deriveTriageAction (contract-defs.js): the CONSTRAINT that action is a pure fn of the 3 axes ---
const AXIS = {
  transience: ["transient", "persistent", "unknown"],
  fault_domain: ["infra", "code", "unknown"],
  origin: ["mine", "main-was-red", "unknown"],
};
function wantAction(transience, fault_domain, origin) {
  if (origin === "main-was-red" || origin === "unknown") return "park-needs-human";
  if (transience === "transient") return "proceed-to-merge-gate";
  if (transience === "unknown") return "park-needs-human";
  if (fault_domain === "infra") return "park-errored";
  if (fault_domain === "code") return "fix-attempt";
  return "park-needs-human";
}
for (const transience of AXIS.transience) {
  for (const fault_domain of AXIS.fault_domain) {
    for (const origin of AXIS.origin) {
      test(`deriveTriageAction(${transience},${fault_domain},${origin})`, () => {
        assert.equal(deriveTriageAction(transience, fault_domain, origin), wantAction(transience, fault_domain, origin));
      });
    }
  }
}
test("deriveTriageAction: main-was-red wins even over a transient result (never spends the fix attempt on a pre-broken main)", () => {
  assert.equal(deriveTriageAction("transient", "code", "main-was-red"), "park-needs-human");
});
test("deriveTriageAction: transient proceeds regardless of an unknown fault domain (the real procedure never asks the fault-domain question on a green re-run)", () => {
  assert.equal(deriveTriageAction("transient", "unknown", "mine"), "proceed-to-merge-gate");
});

// --- classifyFaultDomainFromMetadata: mechanical-first, never guesses "code" ---
test("fault-domain: startup_failure -> infra", () => {
  assert.equal(classifyFaultDomainFromMetadata([{ name: "build", conclusion: "startup_failure" }]), "infra");
});
test("fault-domain: timed_out -> infra", () => {
  assert.equal(classifyFaultDomainFromMetadata([{ name: "build", conclusion: "timed_out" }]), "infra");
});
test("fault-domain: a plain failure conclusion -> unknown, never mechanically guessed as code", () => {
  assert.equal(classifyFaultDomainFromMetadata([{ name: "build", conclusion: "failure" }]), "unknown");
});

// --- classifyOrigin: per-check, fail-closed on an unreadable main ---
test("origin: main unreadable (null) -> unknown, fail-closed (never silently 'mine')", () => {
  assert.equal(classifyOrigin(["build"], null), "unknown");
});
test("origin: main red on the SAME check -> main-was-red", () => {
  assert.equal(classifyOrigin(["build"], [{ name: "build", status: "completed", conclusion: "failure" }]), "main-was-red");
});
test("origin: main red on a DIFFERENT check -> mine (main-was-red is per-check, not per-repo)", () => {
  assert.equal(classifyOrigin(["build"], [{ name: "lint", status: "completed", conclusion: "failure" }]), "mine");
});

// --- failingCheckNames: pending never reads as failing; an unrecognised conclusion fails closed ---
test("failingCheckNames: a pending (non-completed) run is excluded", () => {
  assert.equal(failingCheckNames([{ name: "build", status: "in_progress", conclusion: null }]).length, 0);
});
test("failingCheckNames: an unrecognised terminal conclusion still counts as failing (fail-closed)", () => {
  assert.deepEqual(failingCheckNames([{ name: "build", status: "completed", conclusion: "weird" }]), ["build"]);
});

// --- the flaky register: pure in-memory fold + a real fs round-trip (no network) ---
test("recordFlakyEvent: quarantines at exactly 3 events and never re-quarantines an already-ticketed signature", () => {
  const ev = (n) => ({ observed_at: `t${n}`, head_sha: `sha${n}`, run_ref: `pr:${n}` });
  let reg = { entries: [] };
  let r = recordFlakyEvent(reg, "build", ev(1));
  assert.equal(r.justQuarantined, false);
  r = recordFlakyEvent(r.register, "build", ev(2));
  assert.equal(r.justQuarantined, false);
  r = recordFlakyEvent(r.register, "build", ev(3));
  assert.equal(r.justQuarantined, true);
  const ticket = r.register.entries.find((e) => e.signature === "build").quarantine_ticket;
  assert.ok(ticket);
  const r4 = recordFlakyEvent(r.register, "build", ev(4));
  assert.equal(r4.justQuarantined, false);
  assert.equal(r4.register.entries.find((e) => e.signature === "build").quarantine_ticket, ticket);
});

test("recordFlakyEvent: a different signature gets its own independent entry", () => {
  const reg = { entries: [{ signature: "build", events: [{ observed_at: "t1", head_sha: "s1", run_ref: "pr:1" }], quarantine_ticket: null }] };
  const r = recordFlakyEvent(reg, "lint", { observed_at: "t2", head_sha: "s2", run_ref: "pr:2" });
  assert.equal(r.register.entries.length, 2);
  assert.equal(r.register.entries.find((e) => e.signature === "build").events.length, 1);
});

test("flaky register: absent file -> empty register (never crash), and a write round-trips through the single accessor", () => {
  const tmp = mkdtempSync(join(tmpdir(), "faff-ci-triage-test-"));
  try {
    assert.deepEqual(readFlakyRegister(tmp), { entries: [] });
    const reg = { entries: [{ signature: "build", events: [{ observed_at: "t1", head_sha: "s1", run_ref: "pr:1" }], quarantine_ticket: null }] };
    writeFlakyRegister(tmp, reg);
    assert.deepEqual(readFlakyRegister(tmp), reg);
    assert.equal(flakyRegisterPath(tmp), join(tmp, "docs", "ci", "flaky-register.json"));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("flaky register: an established operations/ci store wins without changing the docs/ci fallback", () => {
  const tmp = mkdtempSync(join(tmpdir(), "faff-ci-triage-operations-"));
  try {
    mkdirSync(join(tmp, "operations", "ci"), { recursive: true });
    writeFileSync(join(tmp, "operations", "ci", "flaky-register.json"), '{"entries":[]}\n');
    assert.equal(flakyRegisterPath(tmp), join(tmp, "operations", "ci", "flaky-register.json"));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

// --- moved from the module's own self-test (FAFF-1419); each test builds its own state ---

// deriveTriageAction: every axis combination, no network (imported from contract-defs.js).
for (const transience of ["transient", "persistent", "unknown"]) {
  for (const fault_domain of ["infra", "code", "unknown"]) {
    for (const origin of ["mine", "main-was-red", "unknown"]) {
      let want;
      if (origin === "main-was-red" || origin === "unknown") want = "park-needs-human";
      else if (transience === "transient") want = "proceed-to-merge-gate";
      else if (transience === "unknown") want = "park-needs-human";
      else if (fault_domain === "infra") want = "park-errored";
      else if (fault_domain === "code") want = "fix-attempt";
      else want = "park-needs-human";
      test(`deriveTriageAction(${transience},${fault_domain},${origin}) -> ${want}`, () => {
        assert.equal(deriveTriageAction(transience, fault_domain, origin), want);
      });
    }
  }
}

// classifyFaultDomainFromMetadata: mechanical-first read, never guesses "code".
test("fault-domain metadata: startup_failure -> infra", () => {
  assert.equal(classifyFaultDomainFromMetadata([{ name: "build", conclusion: "startup_failure" }]), "infra");
});
test("fault-domain metadata: timed_out -> infra", () => {
  assert.equal(classifyFaultDomainFromMetadata([{ name: "build", conclusion: "timed_out" }]), "infra");
});
test("fault-domain metadata: plain failure -> unknown (never guesses code)", () => {
  assert.equal(classifyFaultDomainFromMetadata([{ name: "build", conclusion: "failure" }]), "unknown");
});
test("fault-domain metadata: empty set -> unknown", () => {
  assert.equal(classifyFaultDomainFromMetadata([]), "unknown");
});

// classifyOrigin: per-check, fail-closed on an unreadable main (two-argument calls: no history or
// threshold, the head-only behaviour).
test("origin: main unreadable (null) -> unknown, fail-closed", () => {
  assert.equal(classifyOrigin(["build"], null), "unknown");
});
test("origin: main failing the SAME check -> main-was-red", () => {
  assert.equal(classifyOrigin(["build"], [{ name: "build", status: "completed", conclusion: "failure" }]), "main-was-red");
});
test("origin: main failing a DIFFERENT check -> mine (per-check, not per-repo)", () => {
  assert.equal(classifyOrigin(["build"], [{ name: "lint", status: "completed", conclusion: "failure" }]), "mine");
});
test("origin: main all-green -> mine", () => {
  assert.equal(classifyOrigin(["build"], [{ name: "build", status: "completed", conclusion: "success" }]), "mine");
});

// classifyOrigin (FAFF-1050): history-aware widening. All pure, no network: `history` is a
// caller-supplied per-check {failures, window} map, as `fetchMainHistory` would return it.
const greenHead = [{ name: "validate-macos", status: "completed", conclusion: "success" }];
test("origin+history: intermittent main flake (green HEAD, 3/8 recent failures >= threshold) -> main-was-red", () => {
  assert.equal(classifyOrigin(["validate-macos"], greenHead, { "validate-macos": { failures: 3, window: 8 } }, 2), "main-was-red");
});
test("origin+history: clean recent history (green HEAD, 0/10) -> mine (a clean history never manufactures main-was-red)", () => {
  assert.equal(classifyOrigin(["validate-macos"], greenHead, { "validate-macos": { failures: 0, window: 10 } }, 2), "mine");
});
test("origin+history: a single one-off (green HEAD, 1/10, below threshold) -> mine (not too eager)", () => {
  assert.equal(classifyOrigin(["unit"], [{ name: "unit", status: "completed", conclusion: "success" }], { unit: { failures: 1, window: 10 } }, 2), "mine");
});
test("origin+history: red at HEAD still wins even with history unreadable (today's path preserved)", () => {
  assert.equal(classifyOrigin(["build"], [{ name: "build", status: "completed", conclusion: "failure" }], null, 2), "main-was-red");
});
test("origin+history: both HEAD and history unreadable -> unknown (fail-closed, never worse than today)", () => {
  assert.equal(classifyOrigin(["build"], null, null, 2), "unknown");
});
test("origin+history: a flake on a DIFFERENT check than the one failing here -> mine (per-check, not per-repo)", () => {
  assert.equal(classifyOrigin(["build"], greenHead, { "validate-macos": { failures: 5, window: 8 } }, 2), "mine");
});

// failingCheckNames: pending never reads as failing; unknown conclusions fail closed.
test("failingCheckNames: pending excluded", () => {
  assert.equal(failingCheckNames([{ name: "build", status: "in_progress", conclusion: null }]).length, 0);
});
test("failingCheckNames: success/skipped/neutral excluded", () => {
  assert.equal(failingCheckNames([{ name: "a", status: "completed", conclusion: "success" }, { name: "b", status: "completed", conclusion: "skipped" }]).length, 0);
});
test("failingCheckNames: unrecognised conclusion still counts (fail-closed)", () => {
  assert.equal(failingCheckNames([{ name: "build", status: "completed", conclusion: "weird" }]).length, 1);
});

// recordFlakyEvent: pure in-memory register fold (quarantine at the threshold, never re-file).
// registerRows() returns the results of recording 1 to 4 events on "build" in turn (r1 to r4), the
// ticket the third event sets, and the result of recording one event on another signature in an
// empty register (r5).
function registerRows() {
  const reg = { entries: [] };
  const ev = (n) => ({ observed_at: `t${n}`, head_sha: `sha${n}`, run_ref: `pr:${n}` });
  const r1 = recordFlakyEvent(reg, "build", ev(1));
  const r2 = recordFlakyEvent(r1.register, "build", ev(2));
  const r3 = recordFlakyEvent(r2.register, "build", ev(3));
  const ticketAfterQuarantine = r3.register.entries.find((e) => e.signature === "build").quarantine_ticket;
  const r4 = recordFlakyEvent(r3.register, "build", ev(4));
  const r5 = recordFlakyEvent(reg, "other-check", ev(1));
  return { r1, r2, r3, ticketAfterQuarantine, r4, r5 };
}
test("register: 1st event -> not yet quarantined", () => {
  const { r1 } = registerRows();
  assert.equal(r1.justQuarantined, false);
  assert.equal(r1.eventsCount, 1);
});
test("register: 2nd event -> still not quarantined", () => {
  const { r2 } = registerRows();
  assert.equal(r2.justQuarantined, false);
  assert.equal(r2.eventsCount, 2);
});
test("register: 3rd event -> quarantined (threshold)", () => {
  const { r3 } = registerRows();
  assert.equal(r3.justQuarantined, true);
  assert.equal(r3.eventsCount, 3);
});
test("register: quarantine_ticket now set (non-null)", () => {
  const { ticketAfterQuarantine } = registerRows();
  assert.ok(ticketAfterQuarantine);
});
test("register: 4th event on an already-quarantined signature -> never re-quarantines", () => {
  const { r4 } = registerRows();
  assert.equal(r4.justQuarantined, false);
});
test("register: an already-quarantined signature keeps its ticket (never overwritten)", () => {
  const { r4, ticketAfterQuarantine } = registerRows();
  assert.equal(r4.register.entries.find((e) => e.signature === "build").quarantine_ticket, ticketAfterQuarantine);
});
test("register: a DIFFERENT signature gets its own independent entry", () => {
  const { r5 } = registerRows();
  assert.equal(r5.register.entries.length, 1);
  assert.equal(r5.register.entries[0].signature, "other-check");
});

// readFlakyRegister/writeFlakyRegister: real fs round-trip (no network).
test("readFlakyRegister: absent file -> empty register (never crash)", (t) => {
  const tmp = mkdtempSync(join(tmpdir(), "faff-ci-triage-"));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  assert.equal(readFlakyRegister(tmp).entries.length, 0);
});
test("writeFlakyRegister/readFlakyRegister: round-trips", (t) => {
  const tmp = mkdtempSync(join(tmpdir(), "faff-ci-triage-"));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  writeFlakyRegister(tmp, registerRows().r3.register);
  const reread = readFlakyRegister(tmp);
  assert.equal(reread.entries.length, 1);
  assert.equal(reread.entries[0].signature, "build");
  assert.equal(reread.entries[0].events.length, 3);
});

// cmdCiTriage: usage validation (fail-loud before any gh call; no network needed to reach exit 2).
test("cmd: missing --pr/--issue/--run-dir -> exit 2 usage, before any gh call", (t) => {
  // cmdCiTriage reports the missing flags on stderr; keep that out of the test output.
  const write = process.stderr.write;
  process.stderr.write = () => true;
  t.after(() => { process.stderr.write = write; });
  assert.equal(cmdCiTriage(["--issue", "FAFF-1"]), 2);
});
