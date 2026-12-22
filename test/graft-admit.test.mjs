// FAFF-1414 — `faff graft admit`: graft's Step 2 admission chain as one read-only command.
// Every case spawns the real CLI against a scratch root (its own config, run dir and, for the
// claim cases, a git repo holding local build-claim refs), so the dispositions, the exit-2
// causes and the decision-capture marker table are pinned through the shipped entrypoint.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { rmSync, symlinkSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..");
const CLI = join(REPO, "plugin", "skills", "faff", "bin", "faff");
const require = createRequire(import.meta.url);
const { buildClaimStore } = require("../plugin/skills/faff/bin/lib/bundle.js");

const RUN_ID = "run-20260101-000000-graft-FAFF-901";
const NOW = "2026-10-29T12:00:00.000Z";

// An admissible spec (a scenario, concrete DONE items, a runnable check) and two variants.
const GOOD_SPEC = [
  "## Scenarios", "", "```", "Given a concrete spec", "When the gate evaluates it", "Then the verdict is admissible", "```", "",
  "## 8. DONE", "", "- [ ] `faff admissible` MUST emit the verdict JSON", "- [ ] exit code MUST be 0 admissible / 1 inadmissible", "",
  "**Integration smoke test.**", "```", "faff admissible --selftest", "```", "",
].join("\n");
const NO_SCENARIO_SPEC = ["## 8. DONE", "", "- [ ] `faff admissible` MUST emit the verdict JSON", ""].join("\n");
const NO_RUNNABLE_SPEC = GOOD_SPEC.split("**Integration smoke test.**")[0];

function scratch({ config = "", git = false, run = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), "faff-graft-admit-"));
  if (git) {
    spawnSync("git", ["-C", root, "init", "-q"]);
    spawnSync("git", ["-C", root, "config", "user.email", "faff-test@example.com"]);
    spawnSync("git", ["-C", root, "config", "user.name", "faff-test"]);
  }
  writeFileSync(join(root, ".faffrc.yaml"), "capture:\n  decision_kernel: on\n" + config);
  writeFileSync(join(root, "spec-good.md"), GOOD_SPEC);
  writeFileSync(join(root, "spec-no-scenario.md"), NO_SCENARIO_SPEC);
  writeFileSync(join(root, "spec-no-runnable.md"), NO_RUNNABLE_SPEC);
  const runDir = join(root, ".faff", "runs", RUN_ID);
  if (run) {
    mkdirSync(runDir, { recursive: true });
    const g = cli(root, ["events", "append", "--run", RUN_ID, "--ts", "2026-01-01T00:00:00Z", "--root", root], {}, JSON.stringify({ phase: "run", type: "run-start" }));
    assert.equal(g.code, 0, g.err);
  }
  return { root, runDir };
}

function cli(root, args, env = {}, input = "") {
  const base = { ...process.env };
  delete base.FAFF_RUN_DIR;
  delete base.FAFF_SESSION_ID;
  delete base.FAFF_DECISION_CORRELATION_ID;
  delete base.FAFF_DECISION_ISSUE;
  const r = spawnSync("node", [CLI, ...args], { cwd: root, encoding: "utf8", input, env: { ...base, ...env } });
  return { code: r.status, out: (r.stdout || "").trim(), err: (r.stderr || "").trim() };
}

function facts(over = {}) {
  return {
    issue: "FAFF-901",
    status: "todo",
    labels: ["faff-automate"],
    spec: { found: true, confidence: "high" },
    externally_blocked: false,
    claimed_at: null,
    tracker: { mode: "tracker", configured: true, pinned: false, reachable: true },
    ...over,
  };
}

// Run `graft admit` with a facts object written to a file; --json always, --root always.
function admit(root, mode, f, { specFile = "spec-good.md", runDir = true, extra = [], env = {}, now = NOW } = {}) {
  const factsPath = join(root, "facts.json");
  writeFileSync(factsPath, typeof f === "string" ? f : JSON.stringify(f));
  const args = ["graft", "admit", "--json", "--root", root, "--now", now, "--facts", factsPath];
  if (mode) args.push("--mode", mode);
  if (specFile) args.push("--spec-file", join(root, specFile));
  if (runDir) args.push("--run-dir", join(root, ".faff", "runs", RUN_ID));
  args.push(...extra);
  const r = cli(root, args, env);
  let json = null;
  try { json = JSON.parse(r.out); } catch { /* exit-2 text paths */ }
  return { ...r, json };
}

function events(runDir) {
  const p = join(runDir, "events.jsonl");
  return readFileSync(p, "utf8").trim().split("\n").map((l) => JSON.parse(l));
}
const bases = (runDir) => events(runDir).filter((e) => e.type === "decision-capture");
const markers = (runDir) => events(runDir).filter((e) => e.type === "decision-capture-action");
const markerFor = (runDir, kernel) => markers(runDir).filter((m) => m.data.kernel === kernel).map((m) => m.data.selected_action);

// Plant a build-claim ref the way acquire writes it. heartbeating:false judges staleness by the
// claim_ttl_hours age, so `--now` decides live versus stale.
function plantClaim(root, issue, sessionId) {
  const store = buildClaimStore(root);
  const r = store.acquire({ issue }, { status: "running", epoch: 1, session_id: sessionId, pid: 1, started_at: new Date().toISOString(), last_heartbeat: new Date().toISOString(), machine_id: "M-test", heartbeating: false });
  assert.equal(r.acquired, true, JSON.stringify(r));
  return r;
}

// ---------------------------------------------------------------------------
// Exit 2: inputs the command cannot establish.
// ---------------------------------------------------------------------------

test("unreachable tracker: configured or pinned but not reachable exits 2 with tracker-unreachable", () => {
  const { root } = scratch();
  const a = admit(root, "autonomous", facts({ tracker: { mode: "tracker", configured: true, pinned: false, reachable: false } }));
  assert.equal(a.code, 2);
  assert.equal(a.json.reason, "tracker-unreachable");
  const b = admit(root, "interactive", facts({ tracker: { mode: "tracker", configured: false, pinned: true, reachable: false } }));
  assert.equal(b.code, 2);
  assert.equal(b.json.reason, "tracker-unreachable");
});

test("malformed facts exit 2: not JSON, a missing field, a bad status, an unsafe issue id", () => {
  const { root } = scratch();
  for (const bad of ["{not json", JSON.stringify({ ...facts(), externally_blocked: undefined }), JSON.stringify(facts({ status: "doing" })), JSON.stringify(facts({ issue: "../../etc/passwd" })), JSON.stringify(facts({ claimed_at: "yesterday" }))]) {
    const r = admit(root, "autonomous", bad);
    assert.equal(r.code, 2, bad);
    assert.equal(r.json.reason, "facts-invalid", bad);
  }
});

test("--mode is required and must be interactive or autonomous", () => {
  const { root } = scratch();
  assert.equal(admit(root, null, facts()).code, 2);
  assert.equal(admit(root, "lights-out", facts()).code, 2);
});

test("missing spec file: autonomous with a found spec and no readable --spec-file exits 2", () => {
  const { root } = scratch();
  const a = admit(root, "autonomous", facts(), { specFile: null });
  assert.equal(a.code, 2);
  assert.equal(a.json.reason, "spec-file-unreadable");
  const b = admit(root, "autonomous", facts(), { specFile: "nope.md" });
  assert.equal(b.code, 2);
  assert.equal(b.json.reason, "spec-file-unreadable");
});

test("claim store unavailable exit 2: a claim status whose store cannot be reached is never claimed-by-peer", () => {
  // bundle_store: git-remote with no origin remote: the ref read cannot reach the store.
  const { root } = scratch({ config: "bundle_store: git-remote\n", git: true });
  const r = admit(root, "autonomous", facts({ status: "in-review" }));
  assert.equal(r.code, 2);
  assert.equal(r.json.reason, "claim-store-unavailable");
});

// ---------------------------------------------------------------------------
// next's routing, as dispositions.
// ---------------------------------------------------------------------------

test("no spec → needs-prep", () => {
  const { root } = scratch();
  const r = admit(root, "autonomous", facts({ status: "backlog", spec: { found: false, confidence: "none" } }));
  assert.equal(r.code, 0);
  assert.equal(r.json.disposition, "needs-prep");
});

test("absence without a capture requires a successful tracker read", () => {
  const { root } = scratch();
  const spec = { found: false, confidence: "none" };
  const tracker = { mode: "tracker", configured: true, pinned: true, reachable: true };
  for (const mode of ["interactive", "autonomous"]) {
    const absent = admit(root, mode, facts({ spec, tracker }), { specFile: null });
    assert.equal(absent.code, 0);
    assert.equal(absent.json.disposition, "needs-prep");

    const failed = admit(root, mode, facts({ spec, tracker: { ...tracker, reachable: false } }), { specFile: null });
    assert.equal(failed.code, 2);
    assert.equal(failed.json.reason, "tracker-unreachable");
  }
});

test("next routing per step: medium → needs-human with next's reason; external blocker → excluded blocked; parked → needs-human; awaiting spec review → needs-prep", () => {
  const { root } = scratch();
  const medium = admit(root, "autonomous", facts({ spec: { found: true, confidence: "medium" } }));
  assert.equal(medium.json.disposition, "needs-human");
  assert.equal(medium.json.reason, "needs-decision-first (medium spec)");
  const blocked = admit(root, "autonomous", facts({ externally_blocked: true }));
  assert.equal(blocked.json.disposition, "excluded");
  assert.equal(blocked.json.reason, "blocked");
  const parked = admit(root, "autonomous", facts({ labels: ["faff-automate", "faff-parked"] }));
  assert.equal(parked.json.disposition, "needs-human");
  const held = admit(root, "autonomous", facts({ status: "backlog", labels: ["faff-automate", "faff-awaiting-spec-review"] }));
  assert.equal(held.json.disposition, "needs-prep");
});

test("terminal and ineligible: a done issue without faff-automate is excluded, never ineligible", () => {
  const { root, runDir } = scratch();
  const r = admit(root, "autonomous", facts({ status: "done", labels: [] }));
  assert.equal(r.json.disposition, "excluded");
  assert.equal(r.json.reason, "done");
  assert.deepEqual(markerFor(runDir, "next"), ["done"]);
});

// ---------------------------------------------------------------------------
// Eligibility and intake.
// ---------------------------------------------------------------------------

test("autonomous ineligible records next skip-ineligible", () => {
  const { root, runDir } = scratch();
  const r = admit(root, "autonomous", facts({ labels: ["faff"] }));
  assert.equal(r.json.disposition, "ineligible");
  const next = bases(runDir).find((b) => b.data.kernel === "next");
  assert.equal(next.data.verdict, "skip-ineligible");
  assert.deepEqual(markerFor(runDir, "next"), ["skip-ineligible"]);
  assert.deepEqual(markerFor(runDir, "eligible"), ["ineligible"]);
});

test("intake_gate block with no marker and no faff-automate is ineligible, because eligibility is checked before intake", () => {
  const { root } = scratch({ config: "intake_gate: block\n" });
  const r = admit(root, "autonomous", facts({ labels: [] }));
  assert.equal(r.json.disposition, "ineligible");
});

test("eligible issue never intake-blocked: an eligible autonomous issue under intake_gate block with no marker proceeds", () => {
  const { root } = scratch({ config: "intake_gate: block\n" });
  const r = admit(root, "autonomous", facts());
  assert.equal(r.json.disposition, "proceed");
  assert.equal(r.json.kernels.intake.basis, "eligibility-gesture");
});

test("intake_gate off: the guard reports gate-off and proceeds", () => {
  const { root } = scratch({ config: "intake_gate: off\n" });
  const r = admit(root, "autonomous", facts());
  assert.equal(r.json.disposition, "proceed");
  assert.equal(r.json.kernels.intake.basis, "gate-off");
});

test("intake warn: an interactive ineligible issue with no provenance warns under intake_gate warn", () => {
  const { root } = scratch();
  const r = admit(root, "interactive", facts({ labels: [] }));
  assert.equal(r.json.disposition, "proceed");
  assert.ok(r.json.warnings.some((w) => /intake: no intake provenance/.test(w)), JSON.stringify(r.json.warnings));
});

test("interactive intake bypass: under intake_gate block an interactive ineligible issue with no marker proceeds with a warning", () => {
  const { root } = scratch({ config: "intake_gate: block\n" });
  const r = admit(root, "interactive", facts({ labels: [] }));
  assert.equal(r.json.disposition, "proceed");
  assert.ok(r.json.warnings.some((w) => /human at the keyboard/.test(w)));
});

test("malformed marker warns: a malformed provenance marker with another basis satisfied is a warning, not a refusal", () => {
  const { root } = scratch({ config: "intake_gate: block\n" });
  mkdirSync(join(root, ".faff", "provenance"), { recursive: true });
  writeFileSync(join(root, ".faff", "provenance", "FAFF-901.json"), "{torn");
  const r = admit(root, "autonomous", facts());
  assert.equal(r.json.disposition, "proceed");
  assert.ok(r.json.warnings.some((w) => /malformed/.test(w)));
});

test("interactive ineligible proceeds with a warning naming the missing eligibility label", () => {
  const { root } = scratch();
  const r = admit(root, "interactive", facts({ labels: ["faff"] }));
  assert.equal(r.json.disposition, "proceed");
  assert.ok(r.json.warnings.some((w) => /not automation-eligible \(no faff-automate\)/.test(w)));
});

test("custom prefix: under label_prefix sd, sd-automate is eligible and the intake guard sees the same label", () => {
  const { root } = scratch({ config: "intake_gate: block\ntracking:\n  label_prefix: sd\n" });
  const r = admit(root, "autonomous", facts({ labels: ["sd-automate"] }));
  assert.equal(r.json.disposition, "proceed");
  assert.equal(r.json.kernels.intake.basis, "eligibility-gesture");
  const stale = admit(root, "autonomous", facts({ labels: ["faff-automate"] }));
  assert.equal(stale.json.disposition, "ineligible", "the default-prefix literal does not satisfy a custom prefix");
});

test("automate-name override: a renamed automate label is eligible, the intake guard sees it, and the stale default literal does not satisfy", () => {
  const { root } = scratch({ config: "intake_gate: block\ntracking:\n  control_labels:\n    automate: \"Pipeline: eligible\"\n" });
  const r = admit(root, "autonomous", facts({ labels: ["Pipeline: eligible"] }));
  assert.equal(r.json.disposition, "proceed", r.err);
  assert.equal(r.json.kernels.intake.basis, "eligibility-gesture");
  const old = admit(root, "autonomous", facts({ labels: ["faff-automate"] }));
  assert.equal(old.json.disposition, "ineligible");
});

test("comma in label: labels arrive as a JSON array, so a label containing a comma survives intact", () => {
  const { root, runDir } = scratch();
  const r = admit(root, "autonomous", facts({ labels: ["faff-automate", "area: a,b"] }));
  assert.equal(r.json.disposition, "proceed");
  const eligible = bases(runDir).find((b) => b.data.kernel === "eligible");
  assert.deepEqual(eligible.data.normalised_inputs.labels, ["faff-automate", "area: a,b"]);
});

// ---------------------------------------------------------------------------
// Admissibility.
// ---------------------------------------------------------------------------

test("inadmissible: an autonomous spec the lights-out floor refuses is inadmissible, and the next base verdict is graft", () => {
  const { root, runDir } = scratch();
  const r = admit(root, "autonomous", facts(), { specFile: "spec-no-scenario.md" });
  assert.equal(r.json.disposition, "inadmissible");
  assert.match(r.json.reason, /scenario/);
  const next = bases(runDir).find((b) => b.data.kernel === "next");
  assert.equal(next.data.verdict, "graft");
  assert.deepEqual(markerFor(runDir, "next"), ["none"]);
  assert.deepEqual(markerFor(runDir, "eligible"), []);
});

test("admissible warnings pass: R3 advisory warnings surface and never gate", () => {
  const { root } = scratch();
  const r = admit(root, "autonomous", facts(), { specFile: "spec-no-runnable.md" });
  assert.equal(r.json.disposition, "proceed");
  assert.ok(r.json.warnings.some((w) => /R3 advisory/.test(w)), JSON.stringify(r.json.warnings));
});

test("interactive skips admissibility: an inadmissible spec still proceeds interactively", () => {
  const { root } = scratch();
  const r = admit(root, "interactive", facts(), { specFile: "spec-no-scenario.md" });
  assert.equal(r.json.disposition, "proceed");
  assert.equal(r.json.kernels.admissible, null);
});

// ---------------------------------------------------------------------------
// The claim check.
// ---------------------------------------------------------------------------

test("in-review peer: an autonomous In Review issue with no build-claim ref is claimed-by-peer, with a next marker none and no eligible marker", () => {
  const { root, runDir } = scratch({ git: true });
  const r = admit(root, "autonomous", facts({ status: "in-review" }));
  assert.equal(r.json.disposition, "claimed-by-peer");
  assert.equal(r.json.kernels.claim.ref, "missing");
  assert.deepEqual(markerFor(runDir, "next"), ["none"]);
  assert.deepEqual(markerFor(runDir, "eligible"), []);
});

test("in-progress peer (in-progress no ref): an autonomous In Progress issue with no ref is claimed-by-peer", () => {
  const { root } = scratch({ git: true });
  const r = admit(root, "autonomous", facts({ status: "in-progress" }));
  assert.equal(r.json.disposition, "claimed-by-peer");
});

test("claimed-by-peer emits no eligible marker: a non-eligibility skip writes the eligible base record but no eligible marker", () => {
  const { root, runDir } = scratch({ git: true });
  const r = admit(root, "autonomous", facts({ status: "in-progress" }));
  assert.equal(r.json.disposition, "claimed-by-peer");
  assert.equal(bases(runDir).filter((b) => b.data.kernel === "eligible").length, 1);
  assert.deepEqual(markerFor(runDir, "eligible"), []);
  assert.deepEqual(markerFor(runDir, "next"), ["none"]);
});

test("own claim proceeds: a ref whose owner.session_id equals --session-id is the caller's own", () => {
  const { root } = scratch({ git: true });
  plantClaim(root, "FAFF-901", "sess-mine");
  const r = admit(root, "autonomous", facts({ status: "in-review" }), { extra: ["--session-id", "sess-mine"] });
  assert.equal(r.json.disposition, "proceed");
  assert.equal(r.json.kernels.claim.own, true);
});

test("own claim from the environment: --session-id defaults to $FAFF_SESSION_ID", () => {
  const { root } = scratch({ git: true });
  plantClaim(root, "FAFF-901", "sess-env");
  const r = admit(root, "autonomous", facts({ status: "in-progress" }), { env: { FAFF_SESSION_ID: "sess-env" } });
  assert.equal(r.json.disposition, "proceed");
});

test("own claim from the run dir: with no session id set, the run dir's basename is the caller's identity, as acquire stamps it", () => {
  const { root, runDir } = scratch({ git: true });
  plantClaim(root, "FAFF-901", RUN_ID);
  const r = admit(root, "autonomous", facts({ status: "in-progress" }), { runDir: false, env: { FAFF_RUN_DIR: runDir } });
  assert.equal(r.json.disposition, "proceed", r.out);
  assert.equal(r.json.kernels.claim.own, true);
});

test("live peer ref: a live ref held by another session is claimed-by-peer", () => {
  const { root } = scratch({ git: true });
  plantClaim(root, "FAFF-901", "sess-peer");
  const r = admit(root, "autonomous", facts({ status: "in-progress" }), { extra: ["--session-id", "sess-mine"], now: new Date().toISOString() });
  assert.equal(r.json.disposition, "claimed-by-peer");
  assert.equal(r.json.kernels.claim.stale, false);
});

test("stale ref proceeds: a peer's ref that buildClaimStaleAware judges stale is proceed with a warning", () => {
  const { root } = scratch({ git: true });
  plantClaim(root, "FAFF-901", "sess-peer");
  const r = admit(root, "autonomous", facts({ status: "in-progress" }), { extra: ["--session-id", "sess-mine"], now: "2099-01-01T00:00:00.000Z" });
  assert.equal(r.json.disposition, "proceed");
  assert.equal(r.json.kernels.claim.stale, true);
  assert.ok(r.json.warnings.some((w) => /stale build claim held by sess-peer; Step 5's acquire reclaims it/.test(w)));
});

test("interactive peer warns and proceeds: a live ref held by another session only warns interactively", () => {
  const { root } = scratch({ git: true });
  plantClaim(root, "FAFF-901", "sess-peer");
  const r = admit(root, "interactive", facts({ status: "in-progress" }), { extra: ["--session-id", "sess-mine"], now: new Date().toISOString() });
  assert.equal(r.json.disposition, "proceed");
  assert.ok(r.json.warnings.some((w) => /held by another claimant \(sess-peer\)/.test(w)));
});

test("ordering: claim before prep — an In Review issue with no spec is claimed-by-peer, not needs-prep", () => {
  const { root, runDir } = scratch({ git: true });
  const r = admit(root, "autonomous", facts({ status: "in-review", spec: { found: false, confidence: "none" } }));
  assert.equal(r.json.disposition, "claimed-by-peer");
  assert.equal(bases(runDir).find((b) => b.data.kernel === "next").data.verdict, "prep");
});

test("claim-verdict is consulted when claimed_at is present on a claim status, reported under kernels.claim.ttl, and never changes the disposition", () => {
  const { root, runDir } = scratch({ git: true });
  const r = admit(root, "autonomous", facts({ status: "in-review", claimed_at: "2026-10-01T00:00:00.000Z" }));
  assert.equal(r.json.disposition, "claimed-by-peer");
  assert.equal(r.json.kernels.claim.ttl.verdict, "stale");
  assert.deepEqual(markerFor(runDir, "claim-verdict"), ["claimed-by-peer"]);
  // A Todo proceed writes no claim-verdict record, whatever claimed_at says.
  const { root: r2, runDir: d2 } = scratch({ git: true });
  const p = admit(r2, "autonomous", facts({ claimed_at: "2026-10-01T00:00:00.000Z" }));
  assert.equal(p.json.disposition, "proceed");
  assert.equal(p.json.kernels.claim, null);
  assert.equal(bases(d2).filter((b) => b.data.kernel === "claim-verdict").length, 0);
});

// ---------------------------------------------------------------------------
// Decision capture.
// ---------------------------------------------------------------------------

test("marker per disposition: proceed marks next graft and eligible eligible, and every marker shares its base record's correlation id", () => {
  const { root, runDir } = scratch();
  const r = admit(root, "autonomous", facts());
  assert.equal(r.json.disposition, "proceed");
  assert.deepEqual(markerFor(runDir, "next"), ["graft"]);
  assert.deepEqual(markerFor(runDir, "eligible"), ["eligible"]);
  const baseIds = new Set(bases(runDir).map((b) => b.data.correlation_id));
  for (const m of markers(runDir)) assert.ok(baseIds.has(m.data.correlation_id), m.data.correlation_id);
  assert.deepEqual([...baseIds].sort(), [`${RUN_ID}/FAFF-901/eligible/1`, `${RUN_ID}/FAFF-901/next/1`]);
});

test("marker per disposition: needs-prep marks next prep, and a second call mints the next consult ordinal", () => {
  const { root, runDir } = scratch();
  admit(root, "autonomous", facts({ status: "backlog", spec: { found: false, confidence: "none" } }));
  admit(root, "autonomous", facts({ status: "backlog", spec: { found: false, confidence: "none" } }));
  assert.deepEqual(markerFor(runDir, "next"), ["prep", "prep"]);
  assert.deepEqual(markers(runDir).filter((m) => m.data.kernel === "next").map((m) => m.data.correlation_id), [`${RUN_ID}/FAFF-901/next/1`, `${RUN_ID}/FAFF-901/next/2`]);
});

test("base records carry kernel inputs: next records all seven nextStep keys, eligible the normalised labels", () => {
  const { root, runDir } = scratch();
  admit(root, "interactive", facts());
  const next = bases(runDir).find((b) => b.data.kernel === "next");
  assert.deepEqual(Object.keys(next.data.normalised_inputs).sort(), ["awaitingSpecReview", "blocked", "eligible", "ifEligible", "parked", "spec", "status"]);
  assert.equal(next.data.normalised_inputs.ifEligible, true);
  assert.equal(next.data.coverage, "replayable");
  const eligible = bases(runDir).find((b) => b.data.kernel === "eligible");
  assert.deepEqual(eligible.data.normalised_inputs, { labels: ["faff-automate"], automationDefault: "opt-in", trackerPresent: true });
});

test("no run dir, no capture: without --run-dir or $FAFF_RUN_DIR nothing is written", () => {
  const { root, runDir } = scratch();
  const before = events(runDir).length;
  const r = admit(root, "autonomous", facts(), { runDir: false });
  assert.equal(r.json.disposition, "proceed");
  assert.equal(events(runDir).length, before);
  assert.equal(existsSync(join(root, ".faff", "logs", "decision-capture.jsonl")), false);
});

test("no tracker or label writes (no writes): the command writes no provenance marker, no claim ref and no prep marker", () => {
  const { root } = scratch({ git: true });
  admit(root, "autonomous", facts({ status: "in-review" }));
  admit(root, "autonomous", facts());
  assert.equal(existsSync(join(root, ".faff", "provenance")), false);
  const refs = spawnSync("git", ["-C", root, "for-each-ref", "refs/faff"], { encoding: "utf8" }).stdout.trim();
  assert.equal(refs, "");
  const prep = existsSync(join(root, ".faff", "prep")) ? readdirSync(join(root, ".faff", "prep")) : [];
  assert.deepEqual(prep, []);
});

test("text mode prints one summary line and the warnings", () => {
  const { root } = scratch();
  writeFileSync(join(root, "facts.json"), JSON.stringify(facts({ labels: [] })));
  const r = cli(root, ["graft", "admit", "--mode", "interactive", "--facts", join(root, "facts.json"), "--root", root, "--now", NOW]);
  assert.equal(r.code, 0, r.err);
  const lines = r.out.split("\n");
  assert.equal(lines[0], "FAFF-901: proceed (build-eligible)");
  assert.ok(lines.slice(1).every((l) => l.startsWith("[warn] ")));
});

test("facts from stdin: --facts - reads the object from standard input", () => {
  const { root } = scratch();
  const r = cli(root, ["graft", "admit", "--json", "--mode", "autonomous", "--facts", "-", "--spec-file", join(root, "spec-good.md"), "--root", root, "--now", NOW], {}, JSON.stringify(facts()));
  assert.equal(r.code, 0, r.err);
  assert.equal(JSON.parse(r.out).disposition, "proceed");
});

test("inline spec text receives the same grade as a file, and an explicit file stays authoritative", () => {
  const { root } = scratch();
  const run = (text, extra = []) => cli(root, ["graft", "admit", "--json", "--mode", "autonomous",
    "--facts", "-", "--root", root, ...extra], {}, JSON.stringify(facts({spec: {found: true, confidence: "high", text}})));
  assert.equal(JSON.parse(run(GOOD_SPEC).out).disposition, "proceed");
  assert.equal(JSON.parse(run(NO_SCENARIO_SPEC).out).disposition, "inadmissible");
  assert.equal(run(null).code, 2);
  assert.equal(run(GOOD_SPEC, ["--spec-file", "missing.md"]).code, 2);
  assert.equal(JSON.parse(run(NO_SCENARIO_SPEC, ["--spec-file", "spec-good.md"]).out).disposition, "proceed");
});

test("fail closed on a corrupt config: a control-label map that is not a map exits 2 with config-invalid, never a guessed label", () => {
  const { root } = scratch({ config: "tracking:\n  control_labels:\n    - parked\n" });
  const r = admit(root, "autonomous", facts());
  assert.equal(r.code, 2, r.err);
  assert.equal(r.json.reason, "config-invalid");
  assert.equal(r.json.disposition, null);
});

test("--wave pins every base record and its marker to that wave", () => {
  const { root, runDir } = scratch();
  admit(root, "autonomous", facts(), { extra: ["--wave", "7"] });
  const ids = bases(runDir).map((b) => b.data.correlation_id).sort();
  assert.deepEqual(ids, [`${RUN_ID}/FAFF-901/eligible/7`, `${RUN_ID}/FAFF-901/next/7`]);
  assert.deepEqual(markers(runDir).map((m) => m.data.correlation_id).sort(), ids);
});

test("eligible capture parity: graft admit's eligible base record has the same inputs and verdict faff eligible records", () => {
  const { root, runDir } = scratch();
  admit(root, "autonomous", facts({ labels: ["faff-automate", "x"] }));
  const mine = bases(runDir).find((b) => b.data.kernel === "eligible");
  const r = cli(root, ["eligible", "--label", "faff-automate", "--label", "x", "--root", root],
    { FAFF_RUN_DIR: runDir, FAFF_DECISION_CORRELATION_ID: `${RUN_ID}/FAFF-901/eligible/99`, FAFF_DECISION_ISSUE: "FAFF-901" });
  assert.equal(r.code, 0, r.err);
  const theirs = bases(runDir).find((b) => b.data.kernel === "eligible" && b.data.correlation_id.endsWith("/99"));
  assert.deepEqual(mine.data.normalised_inputs, theirs.data.normalised_inputs);
  assert.deepEqual(mine.data.verdict, theirs.data.verdict);
  assert.equal(mine.data.kernel_version, theirs.data.kernel_version);
});

test("converging run admits its contained discoveries through prep and graft until run-end", () => {
  const {root, runDir} = scratch({git:true});
  writeFileSync(join(runDir, "run-ledger.json"), JSON.stringify({run_id: RUN_ID, level:"L3"}));
  const issue = "FAFF-901";
  const ctx = {FAFF_RUN_DIR:runDir};
  const labelled = () => cli(root, ["eligible", "--issue", issue], ctx).out;
  const mode = flag => cli(root, ["run","wave-mode","--run-dir",runDir,flag]);
  const append = (type, id, source) => {
    const event = {phase:"run",type,issue:id,data:{source}};
    const r = cli(root, ["events","append","--run",RUN_ID,"--root",root], {}, JSON.stringify(event));
    assert.equal(r.code, 0, r.err);
  };
  const batch = blocked => JSON.parse(cli(root, ["next","prep-queue"], ctx, JSON.stringify({
    complete:true, issues:[{id:issue, status:"backlog",spec:"none",labels:[],blocked}]
  })).out).prep;
  const route = () => {
    const response = cli(root, ["next", "routes"], ctx, JSON.stringify({
      complete: true, issues: [{ id: issue, status: "backlog", spec: "none", labels: [], blocked: false }],
    }));
    assert.equal(response.code, 0, response.err);
    return JSON.parse(response.out).routes[0].next;
  };
  assert.equal(mode("--converge").code,0);
  append("discovered-scope-filed",issue,"outward-self-intake");
  append("discovered-scope-filed","FAFF-902","contained");
  assert.equal(labelled(),"false");
  assert.equal(route(), "skip-ineligible");
  append("discovered-scope-filed",issue,"contained");
  assert.equal(labelled(),"true");
  assert.equal(route(), "prep");
  assert.deepEqual(batch(false),[issue]);
  assert.deepEqual(batch(true),[]);
  assert.equal(admit(root,"autonomous",facts({labels:[]})).json.disposition,"proceed");
  assert.notEqual(admit(root,"autonomous",facts({labels:[],externally_blocked:true})).json.disposition,"proceed");
  assert.equal(cli(root,["eligible","--issue",issue]).out,"false");
  assert.equal(cli(root,["eligible","--issue",issue,"--run-dir",join(root,"other")],ctx).out,"false");
  assert.equal(mode("--no-converge").code,0);
  assert.equal(labelled(),"false");
  assert.equal(route(), "skip-ineligible");
  assert.equal(mode("--converge").code,0);
  const close=cli(root,["events","append","--run",RUN_ID,"--root",root],{},JSON.stringify({phase:"run",type:"run-end"}));
  assert.equal(close.code,0,close.err);
  assert.equal(labelled(),"false");
  assert.equal(route(), "skip-ineligible");
});

test("explicit final admission records one ledger fold and event across retries", () => {
  const {root, runDir} = scratch();
  const file = join(runDir, "run-ledger.json");
  writeFileSync(file, JSON.stringify({run_id: RUN_ID, level:"L3", admitted:[], outcomes:{}, owner:{status:"running"}}));
  const final = () => admit(root, "autonomous", facts(), {extra:["--record-admitted"]});
  assert.equal(admit(root, "autonomous", facts()).json.disposition, "proceed");
  assert.deepEqual(JSON.parse(readFileSync(file)).admitted, []);
  for (let i=0; i<2; i++) {
    const r=final();
    assert.equal(r.code, 0, r.err + r.out);
    assert.equal(r.json.disposition, "proceed");
  }
  assert.deepEqual(JSON.parse(readFileSync(file)).admitted, ["FAFF-901"]);
  assert.equal(events(runDir).filter(e => e.type==="issue-admitted").length, 1);
  assert.equal(events(runDir).filter(e => e.type==="ledger-write").length, 1);
});

test("recording requires an eligible autonomous final call on an open run", () => {
  const {root, runDir} = scratch();
  const file = join(runDir, "run-ledger.json");
  writeFileSync(file, JSON.stringify({run_id:RUN_ID,level:"L3",admitted:[],outcomes:{},owner:{status:"running"}}));
  const opts = {extra:["--record-admitted"]};
  assert.equal(admit(root,"interactive",facts(),opts).code, 2);
  assert.equal(admit(root,"autonomous",facts(),{...opts,runDir:false}).code, 2);
  for (const f of [facts({externally_blocked:true}), facts({status:"in-review"})]) {
    admit(root,"autonomous",f,opts);
    assert.deepEqual(JSON.parse(readFileSync(file)).admitted, []);
  }
  cli(root,["events","append","--run",RUN_ID,"--root",root],{},JSON.stringify({phase:"run",type:"run-end"}));
  assert.equal(admit(root,"autonomous",facts(),opts).code, 2);
  assert.deepEqual(JSON.parse(readFileSync(file)).admitted, []);
});

test("concurrent final admissions preserve both issues and finish a missing admission event once", async () => {
  const {root, runDir} = scratch();
  const ledger = join(runDir, "run-ledger.json");
  writeFileSync(ledger, JSON.stringify({run_id:RUN_ID,level:"L3",admitted:[],outcomes:{},owner:{status:"running"}}));
  function run(issue) {
    const f = join(root, issue + ".json");
    writeFileSync(f, JSON.stringify(facts({issue})));
    const child = spawn(process.execPath, [CLI,"graft","admit","--mode","autonomous","--facts",f,
      "--spec-file",join(root,"spec-good.md"),"--run-dir",runDir,"--root",root,"--json","--record-admitted"], {cwd:root});
    let diagnostic = "";
    child.stdout.on("data", b => diagnostic += b);
    child.stderr.on("data", b => diagnostic += b);
    return new Promise((resolve,reject) => {
      child.once("error",reject);
      child.once("close", status => status === 0 ? resolve() : reject(new Error(diagnostic)));
    });
  }
  await Promise.all([run("FAFF-901"),run("FAFF-902"),run("FAFF-901")]);
  assert.deepEqual(JSON.parse(readFileSync(ledger)).admitted.sort(), ["FAFF-901","FAFF-902"]);
  const file=join(runDir,"events.jsonl");
  const log=readFileSync(file,"utf8").trimEnd().split("\n");
  const index = log.findLastIndex(line => JSON.parse(line).type === "issue-admitted");
  assert.ok(index >= 0);
  const final = JSON.parse(log[index]);
  writeFileSync(file, log.slice(0, index).join("\n") + "\n");
  await run(final.issue);
  assert.deepEqual(events(runDir).filter(e => e.type==="issue-admitted").map(e => e.issue).sort(), ["FAFF-901","FAFF-902"]);
});

test("stack admission requires a pinned committed handoff for an earlier-run open parent", () => {
  const {root,runDir}=scratch({git:true,config:"graft:\n  dependency_wait: stack\n"});
  const git = (...args) => {
    const r = spawnSync("git", ["-c", "commit.gpgsign=false", "-C", root, ...args], {encoding:"utf8"});
    assert.equal(r.status,0,r.stderr); return r.stdout.trim();
  };
  git("remote","add","origin",root);
  git("commit","--allow-empty","-qm","parent");
  const parent={issue:"OLD-1",state:"OPEN",draft:false,pr:77,branch:"feature/OLD-1",head_sha:git("rev-parse","HEAD")};
  const input=facts({externally_blocked:true,open_blockers:["OLD-1"],dependency_prs:[parent]});
  const candidate=admit(root,"autonomous",input);
  assert.equal(candidate.code,0,candidate.err);
  assert.equal(candidate.json.disposition,"excluded");
  assert.equal(candidate.json.reason, "blocked");
  assert.equal(candidate.json.stack_handoff.ready, false);
  assert.equal(candidate.json.stack_handoff.anchor.dependent, "FAFF-901");
  for (const [change, disposition, reason] of [
    [{ status: "done" }, "excluded", "done"],
    [{ status: "cancelled" }, "excluded", "none"],
    [{ status: "duplicate" }, "excluded", "none"],
    [{ labels: [] }, "ineligible"],
    [{ status: "in-review" }, "claimed-by-peer"],
    [{ labels: ["faff-automate", "faff-parked"] }, "needs-human"],
  ]) {
    const check = admit(root, "autonomous", { ...input, ...change });
    assert.equal(check.code, 0, check.err);
    assert.equal(check.json.disposition, disposition);
    if (reason) assert.equal(check.json.reason, reason);
    assert.equal(check.json.stack_handoff, undefined, JSON.stringify(change));
    assert.equal(check.json.stack_base, undefined);
    assert.equal(check.json.stack_parents, undefined);
    assert.doesNotMatch(check.json.warnings.join(" "), /handoff/);
  }
  assert.deepEqual(candidate.json.stack_base,parent);
  assert.match(candidate.json.warnings.join(" "),/handoff/);
  const dir=join(root,".faff","anchors",RUN_ID,"FAFF-901"); mkdirSync(dir,{recursive:true});
  writeFileSync(join(dir,"stack-parent.json"),JSON.stringify({run_id:RUN_ID,dependent:"FAFF-901",parent_issue:parent.issue,
    parent_pr:parent.pr,parent_branch:parent.branch,parent_tip_sha:parent.head_sha,parents:[parent]}));
  git("add","-f",join(dir,"stack-parent.json")); git("commit","-qm","stack anchor");
  const env={FAFF_WORKTREE_BASE_REF:parent.head_sha,FAFF_STACK_ANCHOR_COMMIT:git("rev-parse","HEAD")};
  const result=admit(root,"autonomous",input,{env});
  assert.equal(result.json.disposition,"proceed");
  assert.deepEqual(result.json.stack_parents,[parent]);
  assert.equal(result.json.stack_handoff.ready,true);
  assert.notEqual(admit(root,"autonomous",{...input,labels:[]},{env}).json.disposition,"proceed");
  assert.notEqual(admit(root,"autonomous",{...input,labels:["faff-automate","faff-parked"]},{env}).json.disposition,"proceed");
  const terminal = admit(root, "autonomous", { ...input, status: "done" }, { env });
  assert.equal(terminal.json.disposition, "excluded");
  assert.equal(terminal.json.stack_handoff, undefined);
  assert.notEqual(admit(root,"autonomous",{...input,tracker:{...input.tracker,mode:"git-only"}},{env}).json.disposition,"proceed");
  for (const invalid of [{...parent,state:"CLOSED"},{...parent,draft:true},{...parent,head_sha:"a".repeat(40)}]) {
    assert.equal(admit(root,"autonomous",{...input,dependency_prs:[invalid]},{env}).json.disposition,"excluded");
  }
  assert.equal(admit(root,"autonomous",input,{env:{...env,FAFF_WORKTREE_BASE_REF:"b".repeat(40)}}).json.disposition,"excluded");
});

for (const source of ["discovered", "split", "chain-gap"]) {
  test(`post-ack ${source} intake records same-run eligibility through every admission path`, () => {
    const { root, runDir } = scratch({ git: true });
    writeFileSync(join(runDir, "run-ledger.json"), JSON.stringify({ run_id: RUN_ID, level: "L3" }));
    assert.equal(cli(root, ["run", "wave-mode", "--run-dir", runDir]).code, 0);
    const issue = "FAFF-901", ctx = { FAFF_RUN_DIR: runDir };
    const args = ["intake-record", issue, "--via", "jot", "--initiated", "autonomous", "--created-in-run", runDir,
      "--containment", "contained", "--creation-source", source, "--json"];
    const first = cli(root, args, ctx);
    assert.equal(first.code, 0, first.err);
    const markerFile = join(root, ".faff", "provenance", issue + ".json");
    const before = readFileSync(markerFile, "utf8");
    assert.equal(cli(root, args, ctx).code, 0);
    const receipt = events(runDir).at(-1);
    const repeat = cli(root, ["events", "append", "--run", RUN_ID], ctx,
      JSON.stringify({ phase: "run", type: "discovered-scope-filed", issue, data: { source: "contained" } }));
    assert.equal(repeat.code, 0, repeat.err);
    assert.deepEqual(JSON.parse(repeat.out), receipt);
    assert.equal(readFileSync(markerFile, "utf8"), before);
    assert.equal(events(runDir).filter(e => e.type === "discovered-scope-filed" && e.issue === issue).length, 1);
    assert.equal(cli(root, ["eligible", "--issue", issue], ctx).out, "true");
    const row = { id: issue, status: "backlog", spec: "none", labels: [], blocked: false };
    const snapshot = JSON.stringify({ complete: true, issues: [row] });
    assert.deepEqual(JSON.parse(cli(root, ["next", "prep-queue"], ctx, snapshot).out).prep, [issue]);
    assert.equal(JSON.parse(cli(root, ["next", "routes"], ctx, snapshot).out).routes[0].next, "prep");
    assert.equal(admit(root, "autonomous", facts({ labels: [] })).json.disposition, "proceed");
    assert.notEqual(admit(root, "autonomous", facts({ labels: ["faff-parked"] })).json.disposition, "proceed");
    assert.notEqual(admit(root, "autonomous", facts({ labels: [], externally_blocked: true })).json.disposition, "proceed");
    assert.notEqual(admit(root, "autonomous", facts({ labels: [], status: "done" })).json.disposition, "proceed");
    assert.equal(cli(root, ["eligible", "--issue", issue]).out, "false");
  });
}

test("old autonomous intake cannot be re-enrolled as a fresh same-run create", () => {
  const { root, runDir } = scratch({ git: true });
  writeFileSync(join(runDir, "run-ledger.json"), JSON.stringify({ run_id: RUN_ID, level: "L3" }));
  assert.equal(cli(root, ["run", "wave-mode", "--run-dir", runDir]).code, 0);
  assert.equal(cli(root, ["intake-record", "FAFF-901", "--via", "jot", "--initiated", "autonomous"]).code, 0);
  const result = cli(root, ["intake-record", "FAFF-901", "--via", "jot", "--initiated", "autonomous", "--created-in-run", runDir,
    "--containment", "contained", "--creation-source", "split"]);
  assert.equal(result.code, 2);
  assert.equal(cli(root, ["eligible", "--issue", "FAFF-901"], { FAFF_RUN_DIR: runDir }).out, "false");
});

for (const invalid of ["outside-run", "no-converge", "stopped", "run-end", "wrong-run-id", "outward-self-intake", "outward-new-root", "no-start", "foreign-ambient"]) {
  test(`created-in-run refuses ${invalid} before writing intake or eligibility`, () => {
    const { root, runDir } = scratch({ git: true });
    const ledger = { run_id: RUN_ID, level: "L3", ...(invalid === "stopped" ? { stop_reason: "budget-hit" } : {}) };
    writeFileSync(join(runDir, "run-ledger.json"), JSON.stringify(ledger));
    assert.equal(cli(root, ["run", "wave-mode", "--run-dir", runDir, ...(invalid === "no-converge" ? ["--no-converge"] : [])]).code, 0);
    if (invalid === "run-end") assert.equal(cli(root, ["events", "append", "--run", RUN_ID], {}, '{"phase":"run","type":"run-end"}').code, 0);
    if (invalid === "wrong-run-id") writeFileSync(join(runDir, "run-ledger.json"), JSON.stringify({ ...ledger, run_id: "other" }));
    if (invalid === "no-start") writeFileSync(join(runDir, "events.jsonl"), "");
    const result = cli(root, ["intake-record", "FAFF-901", "--via", "jot", "--initiated", "autonomous",
      "--created-in-run", invalid === "outside-run" ? root : runDir, "--containment", invalid.startsWith("outward-") ? invalid : "contained", "--creation-source", "split"],
      invalid === "foreign-ambient" ? { FAFF_RUN_DIR: join(root, "other-run") } : {});
    assert.equal(result.code, 2, result.err);
    assert.equal(result.out, "");
    assert.equal(existsSync(join(root, ".faff", "provenance", "FAFF-901.json")), false);
    assert.doesNotMatch(readFileSync(join(runDir, "events.jsonl"), "utf8"), /discovered-scope-filed/);
  });
}

test("failed receipt append is loud and retry repairs the same creation without duplication", () => {
  const { root, runDir } = scratch({ git: true });
  writeFileSync(join(runDir, "run-ledger.json"), JSON.stringify({ run_id: RUN_ID, level: "L3" }));
  assert.equal(cli(root, ["run", "wave-mode", "--run-dir", runDir]).code, 0);
  const preload = join(root, "fail-event.cjs");
  writeFileSync(preload, 'const fs = require("node:fs"), original = fs.appendFileSync; fs.appendFileSync = function(file, ...args) { if (String(file).endsWith("events.jsonl")) throw new Error("fixture event write failed"); return original.call(this, file, ...args); };');
  const args = ["intake-record", "FAFF-901", "--via", "jot", "--initiated", "autonomous", "--created-in-run", runDir,
    "--containment", "contained", "--creation-source", "split", "--json"];
  const failed = cli(root, args, { NODE_OPTIONS: '--require "' + preload + '"' });
  assert.equal(failed.code, 2, failed.err);
  assert.equal(failed.out, "");
  assert.match(failed.err, /receipt.*not recorded|receipt.*missing/);
  assert.equal(JSON.parse(readFileSync(join(root, ".faff", "provenance", "FAFF-901.json"))).created_in_run.run_id, RUN_ID);
  assert.equal(cli(root, ["eligible", "--issue", "FAFF-901"], { FAFF_RUN_DIR: runDir }).out, "false");
  assert.equal(cli(root, args).code, 0);
  assert.equal(cli(root, args).code, 0);
  assert.equal(events(runDir).filter(e => e.type === "discovered-scope-filed").length, 1);
  assert.equal(cli(root, ["eligible", "--issue", "FAFF-901"], { FAFF_RUN_DIR: runDir }).out, "true");
});

test("a prior run creation receipt never carries eligibility into the next run", () => {
  const { root, runDir } = scratch({ git: true });
  writeFileSync(join(runDir, "run-ledger.json"), JSON.stringify({ run_id: RUN_ID, level: "L3" }));
  assert.equal(cli(root, ["run", "wave-mode", "--run-dir", runDir]).code, 0);
  const args = ["intake-record", "FAFF-901", "--via", "jot", "--initiated", "autonomous", "--containment", "contained", "--creation-source", "split"];
  assert.equal(cli(root, [...args, "--created-in-run", runDir]).code, 0);
  const nextId = "run-next", nextDir = join(root, ".faff", "runs", nextId);
  mkdirSync(nextDir);
  writeFileSync(join(nextDir, "run-ledger.json"), JSON.stringify({ run_id: nextId, level: "L3" }));
  assert.equal(cli(root, ["events", "append", "--run", nextId], {}, '{"phase":"run","type":"run-start"}').code, 0);
  assert.equal(cli(root, ["run", "wave-mode", "--run-dir", nextDir]).code, 0);
  assert.equal(cli(root, ["eligible", "--issue", "FAFF-901"], { FAFF_RUN_DIR: nextDir }).out, "false");
  assert.equal(cli(root, [...args, "--created-in-run", nextDir]).code, 2);
  assert.equal(events(nextDir).filter(e => e.type === "discovered-scope-filed").length, 0);
});

for (const source of ["discovered","split","chain-gap"]) {
  test("an unrecorded ledger change cannot grant "+source+" eligibility via direct intake", t => {
    const {root,runDir} = scratch({git:true});
    t.after(() => require("node:fs").rmSync(root, {recursive:true,force:true}));
    const ledger = join(runDir,"run-ledger.json");
    const initial = JSON.stringify({run_id:RUN_ID,level:"L3"});
    writeFileSync(ledger,initial);
    assert.equal(cli(root,["run","wave-mode","--run-dir",runDir,"--converge"]).code,0);
    const write = cli(root,["events","append","--run",RUN_ID],{},JSON.stringify({phase:"run",type:"ledger-write"}));
    assert.equal(write.code,0,write.err);
    const path = join(runDir,"events.jsonl"), before = readFileSync(path,"utf8");
    const issue = "FAFF-291";
    const args = ["intake-record",issue,"--via","jot","--initiated","autonomous","--created-in-run",runDir,
      "--containment","contained","--creation-source",source,"--json"];
    const eligible = () => cli(root,["eligible","--issue",issue,"--run-dir",runDir]).out;
    assert.equal(eligible(),"false");
    writeFileSync(ledger,initial+" ");
    const refused = cli(root,args);
    assert.equal(refused.code,2,refused.out+refused.err);
    assert.match(refused.err,/ledger fold mismatch/);
    assert.equal(existsSync(join(root,".faff","provenance",issue+".json")),false);
    assert.equal(readFileSync(path,"utf8"),before);
    assert.equal(readFileSync(ledger,"utf8"),initial+" ");
    assert.equal(eligible(),"false");
    writeFileSync(ledger,initial);
    const accepted = cli(root,args);
    assert.equal(accepted.code,0,accepted.err);
    assert.equal(eligible(),"true");
    assert.equal(cli(root,args).code,0);
    assert.equal(events(runDir).filter(row=>row.type==="discovered-scope-filed").length,1);
  });
}

test("same-run intake refuses an edited event prefix even when the ledger still matches",t=>{
  const {root,runDir}=scratch({git:true});
  t.after(()=>require("node:fs").rmSync(root,{recursive:true,force:true}));
  writeFileSync(join(runDir,"run-ledger.json"),JSON.stringify({run_id:RUN_ID,level:"L3"}));
  assert.equal(cli(root,["run","wave-mode","--run-dir",runDir,"--converge"]).code,0);
  const seal=cli(root,["events","append","--run",RUN_ID],{},JSON.stringify({phase:"run",type:"ledger-write"}));
  assert.equal(seal.code,0,seal.err);
  const path=join(runDir,"events.jsonl");
  const original=readFileSync(path,"utf8");
  const changed=original.replace("2026-01-01T00:00:00Z","2026-01-01T00:00:01Z");
  assert.notEqual(changed,original);
  writeFileSync(path,changed);
  const result=cli(root,["intake-record","FAFF-291","--via","jot","--initiated","autonomous",
    "--created-in-run",runDir,"--containment","contained","--creation-source","discovered"]);
  assert.equal(result.code,2,result.out+result.err);
  assert.equal(existsSync(join(root,".faff","provenance","FAFF-291.json")),false);
  assert.equal(readFileSync(path,"utf8"),changed);
});

test("a grouped final read rechecks both label and spec, and a decline suppresses only unchanged work", () => {
  const { root, runDir } = scratch();
  const path = join(runDir, "run-ledger.json");
  writeFileSync(path, JSON.stringify({ run_id: RUN_ID, level: "L3", admitted: [], outcomes: {}, owner: { status: "running" } }));
  const [ready, withdrawn, edited] = ["FAFF-901", "FAFF-902", "FAFF-903"].map(issue => facts({ issue }));
  for (const f of [ready, withdrawn, edited]) assert.equal(admit(root, "autonomous", f).json.disposition, "proceed");
  const final = { extra: ["--record-admitted"] };
  assert.equal(admit(root, "autonomous", ready, final).json.disposition, "proceed");
  assert.equal(admit(root, "autonomous", { ...withdrawn, labels: [] }, final).json.disposition, "ineligible");
  const result = admit(root, "autonomous", { ...edited, spec: { ...edited.spec, text: NO_SCENARIO_SPEC } },
    { ...final, specFile: null }).json;
  assert.equal(result.disposition, "inadmissible");
  const before = "2026-01-01T00:01:00.000Z";
  const decline = cli(root, ["run-ledger", "record-declined", "--run-dir", runDir, "--issue", edited.issue,
    "--reason", result.disposition, "--observed-at", before]);
  assert.equal(decline.code, 0, decline.err);
  const ledger = JSON.parse(readFileSync(path));
  assert.deepEqual(ledger.admitted, [ready.issue]);
  assert.deepEqual(ledger.outcomes, {});
  assert.deepEqual(Object.keys(ledger.declined), [edited.issue]);
  assert.equal(ledger.declined[edited.issue].at, before);
  assert.deepEqual(events(runDir).filter(e => e.type === "issue-admitted").map(e => e.issue), [ready.issue]);
  const filter = changed_at => {
    const r = cli(root, ["drain-filter", "--runs-dir", dirname(runDir), "--now", "2026-01-01T00:02:00Z", "--json"],
      {}, JSON.stringify([{ issue: edited.issue, changed_at }]));
    assert.equal(r.code, 0, r.err);
    return JSON.parse(r.out).kept;
  };
  assert.deepEqual(filter(before), []);
  assert.deepEqual(filter("2026-01-01T00:01:01.000Z"), [edited.issue]);
});

function captureTrial(t, newline = "\n", run = false) {
  const { root, runDir } = scratch({ run });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const source = GOOD_SPEC.trimEnd().replace(/\n/g, newline) + newline;
  const approved = source + "spec-review: approve" + newline;
  const digest = createHash("sha256").update(approved).digest("hex");
  const marker = { issue: "FAFF-901", spec_produced: true, mode: "tracker", attached: true,
    confirmed_source: true, spec_sha256: digest, comment_id: "approved",
    reviewed_attachment: { staged_sha256: digest } };
  const dir = join(root, ".faff", "prep");
  const file = join(dir, "FAFF-901.json");
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, JSON.stringify(marker));
  const specFile = join(".faff", "graft", "FAFF-901", "captured-spec.md");
  const capture = join(root, specFile);
  mkdirSync(dirname(capture), { recursive: true });
  writeFileSync(capture, source);
  const check = (args = {}) => admit(root, "autonomous", facts(), { specFile, runDir: false, ...args });
  const confirmed = join(dir, "FAFF-901.confirmed.md");
  writeFileSync(confirmed, approved);
  return { root, runDir, marker, file, capture, check, source, approved, specFile, confirmed };
}

test("admission spots a capture missing precisely the confirmed approval line, without supplying approval", t => {
  for (const line of ["\n", "\r\n"]) {
    const { source, capture, check, approved, file } = captureTrial(t, line);
    const before = readFileSync(file);
    const r = check();
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json.disposition, "proceed");
    assert.equal(r.json.capture_check, "approval-line-absent");
    assert.match(r.json.warnings.join("\n"), /selected live spec/);
    assert.equal(readFileSync(capture, "utf8"), source);
    assert.deepEqual(readFileSync(file), before);
    writeFileSync(capture, approved);
    const fixed = check();
    assert.equal(fixed.json.disposition, r.json.disposition);
    assert.equal(fixed.json.capture_check, undefined);
    assert.deepEqual(fixed.json.kernels, r.json.kernels);
  }
});

test("other source edits, inline queue text and unrelated admission modes keep their existing routes", t => {
  const { root, capture, check, source, approved, specFile } = captureTrial(t);
  for (const text of [source.trimEnd(), source + "\n", approved.trimEnd(), source + "A later edit.\n"]) {
    writeFileSync(capture, text);
    const r = check();
    assert.equal(r.json.disposition, "proceed");
    assert.equal(r.json.capture_check, undefined);
  }
  writeFileSync(capture, source);
  const offline = admit(root, "autonomous", facts({ tracker: { ...facts().tracker, reachable: false } }), { specFile, runDir: false });
  assert.equal(offline.code, 2);
  assert.equal(offline.json.reason, "tracker-unreachable");
  assert.equal(offline.json.capture_check, undefined);
  const local = { mode: "git-only", configured: false, pinned: false, reachable: false };
  for (const r of [
    admit(root, "interactive", facts(), { specFile, runDir: false }),
    admit(root, "autonomous", facts({ tracker: local }), { specFile, runDir: false }),
    admit(root, "autonomous", facts({ spec: { found: true, confidence: "high", text: source } }), { specFile: null, runDir: false }),
  ]) {
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json.capture_check, undefined);
  }
});

test("missing, unreadable, unattached or different prep evidence cannot identify an omitted approval", t => {
  const { marker, file, check } = captureTrial(t);
  function unchanged() {
    const r = check();
    assert.equal(r.json.disposition, "proceed");
    assert.equal(r.json.capture_check, undefined);
  }
  for (const delta of [
    { issue: "FAFF-902" }, { mode: "git-only" }, { attached: false }, { spec_produced: false },
    { confirmed_source: false }, { comment_id: "" }, { disposition: "parked" },
    { reviewed_attachment: null }, { reviewed_attachment: { staged_sha256: "0".repeat(64) } },
  ]) {
    writeFileSync(file, JSON.stringify({ ...marker, ...delta }));
    unchanged();
  }
  writeFileSync(file, "{");
  unchanged();
  rmSync(file);
  unchanged();
  writeFileSync(file + ".real", JSON.stringify(marker));
  symlinkSync(file + ".real", file);
  unchanged();
});

test("the queue recording call stays separate from the later automated worker's capture", t => {
  const { runDir, check } = captureTrial(t, "\n", true);
  const ledger = join(runDir, "run-ledger.json");
  writeFileSync(ledger, JSON.stringify({ run_id: RUN_ID, level: "L3", admitted: [], outcomes: {}, owner: { status: "running" } }));
  const queue = check({ runDir: true, extra: ["--record-admitted"] });
  assert.equal(queue.code, 0, queue.err);
  assert.equal(queue.json.capture_check, undefined);
  const worker = check({ runDir: true });
  assert.equal(worker.json.capture_check, "approval-line-absent");
  assert.deepEqual(JSON.parse(readFileSync(ledger)).admitted, ["FAFF-901"]);
  assert.equal(events(runDir).filter(e => e.type === "issue-admitted").length, 1);
});

test("recognise an approval inside confirmed metadata even without a separate review attachment", t => {
  for (const newline of ["\n", "\r\n"]) {
    const { marker, file, capture, source, check, confirmed } = captureTrial(t, newline);
    delete marker.reviewed_attachment;
    const tail = "confidence: high" + newline + "admissibility: admissible" + newline;
    const approved = source + "spec-review: approve" + newline + tail;
    const draft = source + tail;
    writeFileSync(capture, draft);
    writeFileSync(confirmed, approved);
    marker.spec_sha256 = createHash("sha256").update(approved).digest("hex");
    writeFileSync(file, JSON.stringify(marker));
    const result = check();
    assert.equal(result.json.capture_check, "approval-line-absent");
    assert.equal(result.json.disposition, "proceed");
    assert.equal(readFileSync(capture, "utf8"), draft);
    writeFileSync(capture, draft + newline);
    assert.equal(check().json.capture_check, undefined);
    writeFileSync(capture, approved);
    assert.equal(check().json.capture_check, undefined);
  }
});

test("do not infer approval from the marker alone or from a damaged or linked local copy", t => {
  const { confirmed, approved, check } = captureTrial(t);
  writeFileSync(confirmed, approved + " ");
  assert.equal(check().json.capture_check, undefined);
  rmSync(confirmed);
  assert.equal(check().json.capture_check, undefined);
  writeFileSync(confirmed + ".real", approved);
  symlinkSync(confirmed + ".real", confirmed);
  assert.equal(check().json.capture_check, undefined);
});

test("an approval appended to an unterminated draft is missing with or without its separator", t => {
  for (const newline of ["\n", "\r\n"]) {
    const { marker, file, capture, source, check, confirmed } = captureTrial(t, newline);
    const draft = source.slice(0, -newline.length);
    const approved = draft + newline + "spec-review: approve";
    writeFileSync(confirmed, approved);
    marker.spec_sha256 = createHash("sha256").update(approved).digest("hex");
    marker.reviewed_attachment.staged_sha256 = marker.spec_sha256;
    writeFileSync(file, JSON.stringify(marker));
    for (const text of [draft, source]) {
      writeFileSync(capture, text);
      const result = check();
      assert.equal(result.json.capture_check, "approval-line-absent");
      assert.equal(result.json.disposition, "proceed");
      assert.equal(readFileSync(capture, "utf8"), text);
    }
    for (const text of [approved, draft + " ", draft + newline + newline, draft.slice(0, -1)]) {
      writeFileSync(capture, text);
      assert.equal(check().json.capture_check, undefined);
    }
  }
});

function confirmedReadiness(t, newline, fence = "```", compose = (base, block) => base + newline + block) {
  const fixture = captureTrial(t, newline);
  const { approved, marker, file, confirmed } = fixture;
  const block = [fence + "faff-contract:spec-readiness", '{"confidence":"high","decisions":[],"self_review":[]}', fence, ""].join(newline);
  const saved = compose(approved, block);
  writeFileSync(confirmed, saved);
  marker.spec_sha256 = createHash("sha256").update(saved).digest("hex");
  marker.reviewed_attachment.staged_sha256 = marker.spec_sha256;
  writeFileSync(file, JSON.stringify(marker));
  return { ...fixture, saved, block };
}

test("a capture can omit readiness but retain approval, including with CRLF and tilde fences", t => {
  for (const nl of ["\n", "\r\n"]) {
    for (const fence of ["```", "~~~"]) {
      const { capture, approved, saved, check, file } = confirmedReadiness(t, nl, fence);
      const marker = readFileSync(file);
      writeFileSync(capture, approved);
      const r = check();
      assert.equal(r.code, 0, r.err);
      assert.equal(r.json.disposition, "proceed");
      assert.equal(r.json.capture_check, "readiness-block-absent");
      assert.match(r.json.warnings.join("\n"), /selected live spec/);
      assert.equal(readFileSync(capture, "utf8"), approved);
      assert.deepEqual(readFileSync(file), marker);
      writeFileSync(capture, saved);
      assert.equal(check().json.capture_check, undefined);
    }
  }
});

test("an internal omission is distinct from an edited contract, changed wording or extra whitespace", t => {
  const suffix = "\nEnd\n";
  const { approved, block, saved, capture, check } = confirmedReadiness(t, "\n", "```",
    (base, body) => base + "\n" + body + suffix);
  writeFileSync(capture, approved + suffix);
  assert.equal(check().json.capture_check, "readiness-block-absent");
  for (const body of [saved.replace("high", "medium"), approved + "\nEnd.\n", approved + " " + suffix,
    approved.replace("approve", "revise") + suffix, approved + block + suffix]) {
    writeFileSync(capture, body);
    const r = check();
    assert.equal(r.json.disposition, "proceed");
    assert.equal(r.json.capture_check, undefined);
  }
});

test("example fences, incomplete blocks, ambiguous or unverifiable local copies give no readiness signal", t => {
  for (const wrap of [
    body => "~~~~example\n" + body + "~~~~\n",
    body => body.replace("```\n", ""),
    body => body + body,
    body => body.replace('"high"', '"high"\ufffd'),
  ]) {
    const { capture, approved, check } = confirmedReadiness(t, "\n", "```", (base, body) => base + wrap(body));
    writeFileSync(capture, approved);
    assert.equal(check().json.capture_check, undefined);
  }
  const { capture, approved, confirmed, check } = confirmedReadiness(t, "\n");
  writeFileSync(capture, approved);
  writeFileSync(confirmed, approved + "```faff-contract:spec-readiness\n{}\n```\n");
  assert.equal(check().json.capture_check, undefined);
});
