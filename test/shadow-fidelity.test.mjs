// FAFF-826 — `faff shadow-fidelity` — the read-only coordination-fidelity study.
// Spawns the real CLI (execFileSync — entrypoint, arg parsing, exit codes, exactly as
// CI and users invoke it) over scratch corpora, mirroring test/decision-capture.test.mjs's
// conventions. Asserts a synthetic-corpus run, the reproduce round-trip, the empty-corpus
// null result, and the manifest-digest-mismatch refusal. The pure core (scope derivation,
// the replay adapters, divergence grading, the exclusions and the action-marker join) is
// tested in process at the end of the file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..");
const CLI = join(REPO, "plugin", "skills", "faff", "bin", "faff");
const { IN_SCOPE_KERNELS, analyzeCorpus, corpusDerived, deriveScope, optionalInputs } = require("../plugin/skills/faff/bin/lib/shadow-fidelity.js");
const { KERNEL_REGISTRY } = require("../plugin/skills/faff/bin/lib/decision-capture.js");

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

function run(cwd, args) {
  try {
    const out = execFileSync("node", [CLI, ...args], { cwd, encoding: "utf8" });
    return { code: 0, out: out.trim(), err: "" };
  } catch (e) {
    return { code: e.status ?? 1, out: (e.stdout ?? "").toString().trim(), err: (e.stderr ?? "").toString().trim() };
  }
}

function scratch() {
  const root = mkdtempSync(join(tmpdir(), "faff-shadow-"));
  return root;
}

// A replayable @1 envelope, as the export would emit it.
function rec(kernel, ni, action, over = {}) {
  return JSON.stringify({
    type: "decision-capture",
    run_id: over.run_id || "run-x",
    seq: over.seq ?? 1,
    data: {
      kernel,
      kernel_version: over.kernel_version || `${kernel}@1`,
      normalised_inputs: ni,
      selected_action: action,
      coverage: over.coverage || "replayable",
      missing_inputs: over.missing_inputs || [],
    },
  });
}

test("run over a synthetic corpus: an agreement and a wrong divergence", () => {
  const root = scratch();
  const corpus = join(root, "corpus.jsonl");
  const lines = [
    rec("next", { status: "todo", spec: "high", eligible: true, parked: false, blocked: false, ifEligible: false, awaitingSpecReview: false }, "graft"),
    rec("claim-verdict", { claimedAtISO: "2026-01-01T00:00:00Z", nowISO: "2026-01-01T00:05:00Z", ttlHours: 6 }, "stale"), // prescribed live ⇒ wrong
  ];
  writeFileSync(corpus, lines.join("\n") + "\n");
  const r = run(REPO, ["shadow-fidelity", "run", "--corpus", corpus, "--root", REPO, "--json"]);
  assert.equal(r.code, 0, r.err || r.out);
  const result = JSON.parse(r.out);
  assert.equal(result.record_count, 2);
  assert.equal(result.null_result, false);
  assert.equal(result.coverage.replayable, 2);
  assert.equal(result.matrix.next.agreement, 1);
  assert.equal(result.matrix["claim-verdict"].wrong, 1);
  assert.equal(result.divergences.length, 1);
  // scope is derived live from the committed state-authority map + registry
  assert.equal(result.in_scope_kernels.length, 9);
  assert.ok(result.set_aside.find((s) => s.command === "state"));
});

test("run --out then reproduce round-trips byte-identically", () => {
  const root = scratch();
  const corpus = join(root, "corpus.jsonl");
  const outDir = join(root, "report");
  const lines = [
    rec("eligible", { labels: ["faff-automate"], automationDefault: "opt-in", trackerPresent: true }, "eligible"),
    rec("run-outward", { targetRaw: { container: "acme", repo: "x", source: "resolved" }, selfRaw: { container: "self", repo: "y", is_self: false } }, "outward-adopter"),
  ];
  writeFileSync(corpus, lines.join("\n") + "\n");
  const rRun = run(REPO, ["shadow-fidelity", "run", "--corpus", corpus, "--out", outDir, "--root", REPO]);
  assert.equal(rRun.code, 0, rRun.err || rRun.out);
  const rRepro = run(REPO, ["shadow-fidelity", "reproduce", "--dir", outDir, "--root", REPO]);
  assert.equal(rRepro.code, 0, rRepro.err || rRepro.out);
  const repro = JSON.parse(rRepro.out);
  assert.equal(repro.reproduced, true);
});

test("empty corpus is a stated null result, exit 0", () => {
  const root = scratch();
  const corpus = join(root, "empty.jsonl");
  writeFileSync(corpus, "");
  const r = run(REPO, ["shadow-fidelity", "run", "--corpus", corpus, "--root", REPO, "--json"]);
  assert.equal(r.code, 0, r.err || r.out);
  const result = JSON.parse(r.out);
  assert.equal(result.null_result, true);
  assert.equal(result.record_count, 0);
  assert.match(result.null_reason, /capture was off/);
});

test("manifest digest mismatch is refused (exit 1)", () => {
  const root = scratch();
  const corpus = join(root, "corpus.jsonl");
  const manifest = join(root, "manifest.json");
  writeFileSync(corpus, rec("next", { status: "todo", spec: "high", eligible: true, parked: false, blocked: false, ifEligible: false, awaitingSpecReview: false }, "graft") + "\n");
  writeFileSync(manifest, JSON.stringify({ version: "decision-corpus-1", record_count: 1, corpus_sha256: "deadbeef" }));
  const r = run(REPO, ["shadow-fidelity", "run", "--corpus", corpus, "--manifest", manifest, "--root", REPO]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.err, /digest mismatch/);
});

test("cost snapshot reads a real run ledger without crashing (finding-1 regression)", () => {
  const root = scratch();
  // the state-authority map so `eligible` resolves in-scope under this scratch --root
  const mapRel = join("docs", "rfc", "rfc-superdomestique-runtime", "v5", "STATE-AUTHORITY-MAP-v5.md");
  mkdirSync(dirname(join(root, mapRel)), { recursive: true });
  writeFileSync(join(root, mapRel), readFileSync(join(REPO, mapRel), "utf8"));
  // a scratch run dir with a real ledger + event log the record joins to by run_id
  const runId = "run-20260101-000000-graft-cost";
  const runDir = join(root, ".faff", "runs", runId);
  mkdirSync(runDir, { recursive: true });
  writeFileSync(join(runDir, "run-ledger.json"), JSON.stringify({ level: "L2", admitted: ["FAFF-1"], outcomes: { "FAFF-1": "shipped" }, run_segments: [] }));
  writeFileSync(join(runDir, "events.jsonl"), [
    JSON.stringify({ schema: 1, run_id: runId, seq: 0, ts: "2026-01-01T00:00:00Z", phase: "run", type: "run-start" }),
    JSON.stringify({ schema: 1, run_id: runId, seq: 1, ts: "2026-01-01T00:10:00Z", phase: "run", type: "run-end" }),
  ].join("\n") + "\n");
  const corpus = join(root, "corpus.jsonl");
  writeFileSync(corpus, rec("eligible", { labels: ["faff-automate"], automationDefault: "opt-in", trackerPresent: true }, "eligible", { run_id: runId }) + "\n");
  const r = run(REPO, ["shadow-fidelity", "run", "--corpus", corpus, "--root", root, "--json"]);
  assert.equal(r.code, 0, r.err || r.out);
  const result = JSON.parse(r.out);
  assert.equal(result.cost.artifacts_present, true);
  const runCost = result.cost.runs[runId];
  assert.equal(runCost.available, true);
  // token_cost must NOT be the swallowed-TypeError shape — it read the run's engine spend
  assert.ok(!(runCost.token_cost && runCost.token_cost.available === false && /Cannot read properties/.test(runCost.token_cost.reason || "")), "token_cost crashed: " + JSON.stringify(runCost.token_cost));
  assert.ok(runCost.token_cost && "totals" in runCost.token_cost, "token_cost should carry a real measureRunSpend result");
  assert.equal(runCost.latency.events, 2);
});

test("--non-default-policy-run is repeatable (finding-2 regression)", () => {
  const root = scratch();
  const corpus = join(root, "corpus.jsonl");
  writeFileSync(corpus, rec("next", { status: "todo", spec: "high", eligible: true, parked: false, blocked: false, ifEligible: false, awaitingSpecReview: false }, "graft") + "\n");
  const r = run(REPO, ["shadow-fidelity", "run", "--corpus", corpus, "--root", REPO, "--json", "--non-default-policy-run", "run-a", "--non-default-policy-run", "run-b"]);
  assert.equal(r.code, 0, r.err || r.out); // two occurrences must NOT be a duplicate-flag error
});

test("the committed FAFF-826 report reproduces from a clean context, bare, against its pinned map", () => {
  const dir = join(REPO, "verification", "reports", "FAFF-826-coordination-fidelity");
  const r = run(REPO, ["shadow-fidelity", "reproduce", "--dir", dir]);
  assert.equal(r.code, 0, r.err || r.out);
  const repro = JSON.parse(r.out);
  assert.equal(repro.map.pinned, true);
  // the sidecar pins the map revision the report was produced under (FAFF-825's `48be132d`)
  assert.equal(repro.map.sha256, "7a21e429b7e143023c6ea9ca0ac30e70099f5a777e8ef53d1ad37b29daba3389");
  // the committed corpus digest must match its manifest
  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  const corpusBytes = readFileSync(join(dir, "decision-corpus.jsonl"));
  assert.equal(manifest.corpus_sha256, sha256(corpusBytes));
});

// FAFF-1194 — a scratch root whose map classifies `eligible` and `run-outward` as decision
// kernels, so revising either row changes the study's scope.
const MAP_REL = join("docs", "rfc", "rfc-superdomestique-runtime", "v5", "STATE-AUTHORITY-MAP-v5.md");
const miniMap = (outwardBucket) => [
  "## Classification table",
  "",
  "| Command | Region | Bucket | Why |",
  "|---|---|---|---|",
  "| `eligible` | factory | decision-kernel | pure |",
  `| \`run-outward\` | factory | ${outwardBucket} | pure |`,
  "",
].join("\n");

function pinnedReport({ git }) {
  const root = scratch();
  mkdirSync(dirname(join(root, MAP_REL)), { recursive: true });
  writeFileSync(join(root, MAP_REL), miniMap("decision-kernel"));
  if (git) {
    const g = (...a) => execFileSync("git", ["-C", root, ...a], { encoding: "utf8" });
    g("init", "-q");
    g("add", MAP_REL);
    g("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "map");
  }
  const corpus = join(root, "corpus.jsonl");
  writeFileSync(corpus, [
    rec("eligible", { labels: ["faff-automate"], automationDefault: "opt-in", trackerPresent: true }, "eligible"),
    rec("run-outward", { targetRaw: { container: "acme", repo: "x", source: "resolved" }, selfRaw: { container: "self", repo: "y", is_self: false } }, "outward-adopter"),
  ].join("\n") + "\n");
  const outDir = join(root, "report");
  const r = run(root, ["shadow-fidelity", "run", "--corpus", corpus, "--out", outDir, "--root", root]);
  assert.equal(r.code, 0, r.err || r.out);
  // revise the map after the run: run-outward leaves decision-kernel, so the live scope changes
  writeFileSync(join(root, MAP_REL), miniMap("harness-and-skill-orchestration"));
  return { root, outDir };
}

test("run --out pins the map in manifest.json", () => {
  const { outDir } = pinnedReport({ git: true });
  const manifest = JSON.parse(readFileSync(join(outDir, "manifest.json"), "utf8"));
  assert.equal(manifest.map.path, "docs/rfc/rfc-superdomestique-runtime/v5/STATE-AUTHORITY-MAP-v5.md");
  assert.equal(manifest.map.sha256, sha256(miniMap("decision-kernel")));
  assert.match(manifest.map.commit, /^[0-9a-f]{40}$/);
  assert.deepEqual(manifest.map.decision_kernel_commands, ["eligible", "run-outward"]);
});

test("reproduce still verifies a result after the map is revised, reading the pinned map from git", () => {
  const { root, outDir } = pinnedReport({ git: true });
  const r = run(root, ["shadow-fidelity", "reproduce", "--dir", outDir, "--root", root]);
  assert.equal(r.code, 0, r.err || r.out);
  const repro = JSON.parse(r.out);
  assert.equal(repro.reproduced, true);
  assert.equal(repro.map.verified_by, "git");
});

test("without git history, reproduce uses the recorded set and says it is unverified", () => {
  const { root, outDir } = pinnedReport({ git: false });
  const manifest = JSON.parse(readFileSync(join(outDir, "manifest.json"), "utf8"));
  assert.equal(manifest.map.commit, null);
  const r = run(root, ["shadow-fidelity", "reproduce", "--dir", outDir, "--root", root]);
  assert.equal(r.code, 0, r.err || r.out);
  const repro = JSON.parse(r.out);
  assert.equal(repro.map.verified_by, null);
  assert.match(repro.map.unverified_reason, /differs from the pin/);
});

test("a pinned set that disagrees with the pinned map is refused (exit 1)", () => {
  const { root, outDir } = pinnedReport({ git: true });
  const mPath = join(outDir, "manifest.json");
  const manifest = JSON.parse(readFileSync(mPath, "utf8"));
  manifest.map.decision_kernel_commands = ["eligible"];
  writeFileSync(mPath, JSON.stringify(manifest, null, 2) + "\n");
  const r = run(root, ["shadow-fidelity", "reproduce", "--dir", outDir, "--root", root]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.err, /does not match the pinned map/);
});

test("control: without a pin, the same revision breaks reproduce (the FAFF-1194 failure)", () => {
  const { root, outDir } = pinnedReport({ git: true });
  const mPath = join(outDir, "manifest.json");
  const manifest = JSON.parse(readFileSync(mPath, "utf8"));
  delete manifest.map;
  writeFileSync(mPath, JSON.stringify(manifest, null, 2) + "\n");
  const r = run(root, ["shadow-fidelity", "reproduce", "--dir", outDir, "--root", root]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.err, /differ from the published result/);
});

// The decision-kernel set the shadow study scopes itself by, as the live map classifies it.
// Changing a classification row's bucket to or from decision-kernel changes the study's scope,
// so it must change this list in the same PR.
const LIVE_MAP_DECISION_KERNEL = [
  "claim-verdict",
  "decision-capture",
  "eligible",
  "next",
  "park-reconsider",
  "park-verdict",
  "project-next",
  "queue-state",
  "run-done",
  "run-ledger",
  "run-outward",
  "run-start",
  "shadow-fidelity",
  "state",
];

function classificationTableDecisionKernel(mapText) {
  const lines = mapText.split("\n");
  const start = lines.findIndex((l) => l === "## Classification table");
  assert.ok(start >= 0, "the live map has no '## Classification table' heading");
  const rel = lines.slice(start + 1).findIndex((l) => l.startsWith("## "));
  const section = rel < 0 ? lines.slice(start + 1) : lines.slice(start + 1, start + 1 + rel);
  const out = [];
  for (const line of section) {
    if (!line.startsWith("| `")) continue;
    const cells = line.split(/(?<!\\)\|/).slice(1, -1).map((c) => c.trim());
    if (cells[2] === "decision-kernel") out.push(cells[0].replace(/`/g, ""));
  }
  return out.sort();
}

function setDifference(a, b) {
  return a.filter((x) => !b.includes(x));
}

test("the live state-authority map parses to the expected decision-kernel set", () => {
  const { readMapDecisionKernelCommands } = require("../plugin/skills/faff/bin/lib/shadow-fidelity.js");
  const mapText = readFileSync(join(REPO, "docs", "rfc", "rfc-superdomestique-runtime", "v5", "STATE-AUTHORITY-MAP-v5.md"), "utf8");
  const parsed = readMapDecisionKernelCommands(REPO);
  const fromTable = classificationTableDecisionKernel(mapText);
  assert.deepEqual(parsed, fromTable,
    `parser and classification table disagree — parser only: [${setDifference(parsed, fromTable)}], table only: [${setDifference(fromTable, parsed)}]`);
  assert.deepEqual(parsed, LIVE_MAP_DECISION_KERNEL,
    `decision-kernel set changed — added: [${setDifference(parsed, LIVE_MAP_DECISION_KERNEL)}], removed: [${setDifference(LIVE_MAP_DECISION_KERNEL, parsed)}]`);
});

// --- the pure core: scope derivation, the nine replay adapters, divergence grading, the
// exclusions and the action-marker join ---
// The tests call analyzeCorpus, deriveScope, optionalInputs and corpusDerived in process over
// synthetic envelopes.

// A decision-kernel command set: the twelve the map classified at `48be132d`, when the
// FAFF-826 result was produced. The live map classifies fourteen.
const MAP_DK = ["claim-verdict", "decision-capture", "eligible", "next", "park-verdict", "project-next", "queue-state", "run-done", "run-ledger", "run-outward", "run-start", "state"];

// Envelope helper: a captured record with a given coverage/version, defaulting to a
// replayable @1 record for the kernel.
const envelope = (kernel, ni, selected_action, over = {}) => ({
  type: "decision-capture",
  run_id: over.run_id || "run-x",
  seq: over.seq ?? 1,
  data: {
    kernel,
    kernel_version: over.kernel_version || (KERNEL_REGISTRY[kernel] ? KERNEL_REGISTRY[kernel].version : `${kernel}@1`),
    normalised_inputs: ni,
    selected_action,
    coverage: over.coverage || "replayable",
    missing_inputs: over.missing_inputs || [],
  },
});

// --- scope derivation from map + registry ---
test("deriveScope: exactly the nine replayable decision kernels are in scope", () => {
  const scope = deriveScope(MAP_DK);
  assert.deepEqual(scope.inScope, IN_SCOPE_KERNELS);
  assert.equal(scope.inScope.length, 9);
});
test("deriveScope: state/run-ledger/decision-capture set aside as decision-kernel-not-replayable", () => {
  const scope = deriveScope(MAP_DK);
  for (const c of ["decision-capture", "run-ledger", "state"]) assert.ok(scope.setAsideDk.includes(c), c);
});
test("deriveScope: tier/regions set aside as instrumented-non-decision-kernel", () => {
  const scope = deriveScope(MAP_DK);
  assert.ok(scope.setAsideNonDk.includes("tier"));
  assert.ok(scope.setAsideNonDk.includes("regions"));
});

// --- the nine replay adapters: an agreement per kernel through the REAL function ---
const fullNext = { status: "todo", spec: "high", eligible: true, parked: false, blocked: false, ifEligible: false, awaitingSpecReview: false };
const agrees = [
  envelope("next", fullNext, "graft"),
  envelope("eligible", { labels: ["faff-automate"], automationDefault: "opt-in", trackerPresent: true }, "eligible"),
  envelope("run-done", { queue_empty: true, all_parked: false, ledger_clean: true, budget: {}, prd_satisfied: true, inflection: "none", non_convergence: false }, "run-complete"),
  envelope("queue-state", { itemKeys: ["A"], outcomes: { A: "shipped" }, terminalStates: ["shipped", "parked"] }, "true/false"),
  envelope("claim-verdict", { claimedAtISO: "2026-01-01T00:00:00Z", nowISO: "2026-01-01T00:05:00Z", ttlHours: 6 }, "live"),
  envelope("park-verdict", { status: "in-progress", draftPr: "present", parkComment: "none", humanTakeover: false }, "protect"),
  envelope("project-next", { current: "planned", kind: "project", total: 3, active: 1, done: 0, hasDod: false, dodMet: false }, "advance:started"),
  envelope("run-outward", { targetRaw: { container: "acme", repo: "x", source: "resolved" }, selfRaw: { container: "self", repo: "y", is_self: false } }, "outward-adopter"),
  envelope("run-start", { target_resolved: true, outward: true, prd_present: true, prd_ambiguous: false, prd_admissible: true, coverage_measurable: true, coverage_covered: true }, "drain"),
];
test("nine kernels each replay to an agreement through their real exported function", () => {
  const rAgree = analyzeCorpus(agrees, { mapDecisionKernelCommands: MAP_DK });
  for (const k of IN_SCOPE_KERNELS) {
    assert.equal(rAgree.matrix[k].agreement, 1, k);
    assert.equal(rAgree.matrix[k].denominator, 1, k);
  }
  assert.equal(rAgree.divergences.length, 0);
});
test("coverage: nine replayable records counted", () => {
  const rAgree = analyzeCorpus(agrees, { mapDecisionKernelCommands: MAP_DK });
  assert.equal(rAgree.coverage.replayable, 9);
});

// --- divergence grading: one wrong, one wasteful ---
const wrongClaim = envelope("claim-verdict", { claimedAtISO: "2026-01-01T00:00:00Z", nowISO: "2026-01-01T00:05:00Z", ttlHours: 6 }, "stale"); // prescribed live, actual stale ⇒ wrong
const wasteRunDone = envelope("run-done", { queue_empty: true, all_parked: false, ledger_clean: true, budget: {}, prd_satisfied: true, inflection: "none", non_convergence: false }, "continue"); // prescribed run-complete, actual continue ⇒ wasteful
test("divergence grading: a reclaimed-live claim is wrong", () => {
  const rDiv = analyzeCorpus([wrongClaim, wasteRunDone], { mapDecisionKernelCommands: MAP_DK });
  assert.equal(rDiv.matrix["claim-verdict"].wrong, 1);
});
test("divergence grading: a run-complete→continue drift is wasteful", () => {
  const rDiv = analyzeCorpus([wrongClaim, wasteRunDone], { mapDecisionKernelCommands: MAP_DK });
  assert.equal(rDiv.matrix["run-done"].wasteful, 1);
});
test("divergence detail captured for both", () => {
  const rDiv = analyzeCorpus([wrongClaim, wasteRunDone], { mapDecisionKernelCommands: MAP_DK });
  assert.equal(rDiv.divergences.length, 2);
});

// --- coverage mapping: non-replayable → missing-input; uncovered stratum ---
const miss = envelope("next", { status: "todo" }, "graft", { coverage: "non-replayable", missing_inputs: ["spec", "eligible", "parked", "blocked", "ifEligible"] });
const unc = envelope("state", {}, "unknown", { coverage: "uncovered", kernel_version: "" });
test("coverage mapping: non-replayable counted as missing-input, never replayed", () => {
  const rCov = analyzeCorpus([miss, unc], { mapDecisionKernelCommands: MAP_DK });
  assert.equal(rCov.coverage.missing_input, 1);
  assert.equal(rCov.missing_input_records.length, 1);
  assert.equal(rCov.divergences.length, 0);
});
test("coverage mapping: an uncovered set-aside command is counted, never a divergence", () => {
  const rCov = analyzeCorpus([miss, unc], { mapDecisionKernelCommands: MAP_DK });
  assert.equal(rCov.coverage.uncovered, 1);
  assert.equal(rCov.set_aside.find((s) => s.command === "state").captured_count, 1);
});

// --- version skew exclusion ---
test("version skew: a next@2 capture is excluded, never divergence-graded", () => {
  const skew = envelope("next", fullNext, "graft", { kernel_version: "next@2" });
  const rSkew = analyzeCorpus([skew], { mapDecisionKernelCommands: MAP_DK });
  assert.equal(rSkew.exclusions.version_skew.length, 1);
  assert.equal(rSkew.matrix.next.denominator, 0);
});

// --- input-uncaptured exclusions: run-done policy (next has none after the 6→7 reconciliation) ---
// FAFF-956: reconciling next.required_inputs to the full seven-key signature makes
// optionalInputs("next") empty; every in-scope kernel now has an empty optional set, so
// a next record's awaitingSpecReview is REQUIRED (a record omitting it is missing-input,
// not input-uncaptured).
test("optionalInputs('next') is now [] (the 6→7 reconciliation removed the sole optional key)", () => {
  assert.deepEqual(optionalInputs("next"), []);
});
test("optionalInputs is empty for every in-scope kernel", () => {
  for (const k of IN_SCOPE_KERNELS) assert.equal(optionalInputs(k).length, 0, k);
});
test("a next record omitting the now-required awaitingSpecReview classifies missing-input (not input-uncaptured)", () => {
  const niNoASR = { status: "todo", spec: "high", eligible: true, parked: false, blocked: false, ifEligible: false }; // omits the now-REQUIRED awaitingSpecReview
  const missNext = envelope("next", niNoASR, "graft", { coverage: "non-replayable", missing_inputs: ["awaitingSpecReview"] });
  const rMissNext = analyzeCorpus([missNext], { mapDecisionKernelCommands: MAP_DK });
  assert.equal(rMissNext.coverage.missing_input, 1);
  assert.equal(rMissNext.matrix.next.denominator, 0);
  assert.equal(rMissNext.exclusions.input_uncaptured.length, 0);
});
test("input-uncaptured: a run-done record under a known non-default policy is policy-uncaptured, excluded", () => {
  const rdPolicy = envelope("run-done", { queue_empty: true, all_parked: false, ledger_clean: true, budget: {}, prd_satisfied: true, inflection: "none", non_convergence: false }, "continue", { run_id: "run-nondefault" });
  const rPolicy = analyzeCorpus([rdPolicy], { mapDecisionKernelCommands: MAP_DK, knownNonDefaultPolicyRuns: ["run-nondefault"] });
  assert.equal(rPolicy.exclusions.input_uncaptured.length, 1);
  assert.equal(rPolicy.exclusions.input_uncaptured[0].missing_optional, "policy");
  assert.equal(rPolicy.matrix["run-done"].denominator, 0);
});

// --- replay error is excluded, not a divergence (malformed positional input) ---
test("replay error: a claim-verdict record with a malformed timestamp is excluded, never divergence-graded", () => {
  const badClaim = envelope("claim-verdict", { claimedAtISO: "not-a-date", nowISO: "2026-01-01T00:00:00Z", ttlHours: 6 }, "live");
  const rErr = analyzeCorpus([badClaim], { mapDecisionKernelCommands: MAP_DK });
  assert.equal(rErr.exclusions.replay_error.length, 1);
  assert.equal(rErr.matrix["claim-verdict"].denominator, 0);
});

// --- FAFF-956: the base<->marker join ---
// A base record carries verdict + correlation_id and NO selected_action; a separate action
// marker (type decision-capture-action) carries the actual action + the same correlation_id.
const base = (kernel, ni, verdict, correlation_id, over = {}) => ({
  type: "decision-capture",
  run_id: over.run_id || "run-x",
  seq: over.seq ?? 1,
  data: {
    kernel,
    kernel_version: over.kernel_version || (KERNEL_REGISTRY[kernel] ? KERNEL_REGISTRY[kernel].version : `${kernel}@1`),
    normalised_inputs: ni,
    verdict,
    coverage: over.coverage || "replayable",
    missing_inputs: over.missing_inputs || [],
    correlation_id,
  },
});
const mark = (kernel, correlation_id, selected_action, over = {}) => ({
  type: "decision-capture-action",
  run_id: over.run_id || "run-x",
  seq: over.seq ?? 2,
  data: { kernel, correlation_id, selected_action, causation: { seq: 1, sha256: "a".repeat(64) } },
});

test("join: a base record + its matching action marker replay to an agreement", () => {
  const joinAgree = analyzeCorpus(
    [base("next", fullNext, "graft", "c-join"), mark("next", "c-join", "graft")],
    { mapDecisionKernelCommands: MAP_DK });
  assert.equal(joinAgree.matrix.next.denominator, 1);
  assert.equal(joinAgree.matrix.next.agreement, 1);
  assert.equal(joinAgree.divergences.length, 0);
  assert.equal(joinAgree.action_uncaptured.length, 0);
});

// --- action-uncaptured: a base with no joinable marker is its own stratum, never agreement ---
test("action-uncaptured: an unjoined base record is action-uncaptured, never an agreement", () => {
  const noMarker = analyzeCorpus([base("next", fullNext, "graft", "c-none")], { mapDecisionKernelCommands: MAP_DK });
  assert.equal(noMarker.matrix.next.denominator, 0);
  assert.equal(noMarker.matrix.next.agreement, 0);
  assert.equal(noMarker.action_uncaptured.length, 1);
  assert.equal(noMarker.action_uncaptured[0].correlation_id, "c-none");
});
// an empty correlation id can join nothing → action-uncaptured, not a crash
test("action-uncaptured: a base with an EMPTY correlation id is action-uncaptured, not a crash", () => {
  const emptyCid = analyzeCorpus([base("next", fullNext, "graft", "")], { mapDecisionKernelCommands: MAP_DK });
  assert.equal(emptyCid.action_uncaptured.length, 1);
  assert.equal(emptyCid.matrix.next.denominator, 0);
});
// a marker whose kernel differs from the base's does not join (guards a mis-wired site)
test("action-uncaptured: a kernel-mismatched marker does not join → action-uncaptured", () => {
  const kmismatch = analyzeCorpus([base("next", fullNext, "graft", "c-km"), mark("eligible", "c-km", "graft")], { mapDecisionKernelCommands: MAP_DK });
  assert.equal(kmismatch.action_uncaptured.length, 1);
  assert.equal(kmismatch.matrix.next.denominator, 0);
});

// --- duplicate correlation id: the marker joins the FIRST base; later bases fall to
// action-uncaptured; never a double-count ---
test("duplicate-id: a marker joins only the first base; the second is action-uncaptured (no double-count)", () => {
  const dup = analyzeCorpus(
    [base("next", fullNext, "graft", "c-dup", { seq: 1 }), base("next", fullNext, "graft", "c-dup", { seq: 2 }), mark("next", "c-dup", "graft")],
    { mapDecisionKernelCommands: MAP_DK });
  assert.equal(dup.matrix.next.denominator, 1);
  assert.equal(dup.matrix.next.agreement, 1);
  assert.equal(dup.action_uncaptured.length, 1);
});

// --- a constructed divergence over the join (inputs prescribe graft, marker records prep) ---
test("join divergence: prescribed graft, marker prep → one divergence, never an agreement", () => {
  const joinDiv = analyzeCorpus(
    [base("next", fullNext, "graft", "c-div"), mark("next", "c-div", "prep")],
    { mapDecisionKernelCommands: MAP_DK });
  assert.equal(joinDiv.matrix.next.denominator, 1);
  assert.equal(joinDiv.matrix.next.agreement, 0);
  assert.equal(joinDiv.divergences.length, 1);
  assert.equal(joinDiv.divergences[0].prescribed, "graft");
  assert.equal(joinDiv.divergences[0].actual, "prep");
});

// --- verdict-skew: a base whose STORED verdict projects differently from the replayed
// prescription is counted separately, never an agreement, never joined ---
test("verdict-skew: a stored verdict that disagrees with the replay is flagged, never an agreement", () => {
  const skewInputs = { claimedAtISO: "2026-01-01T00:00:00Z", nowISO: "2026-01-01T00:05:00Z", ttlHours: 6 }; // replays to "live"
  const vskew = analyzeCorpus(
    [base("claim-verdict", skewInputs, { verdict: "stale" }, "c-skew"), mark("claim-verdict", "c-skew", "live")],
    { mapDecisionKernelCommands: MAP_DK });
  assert.equal(vskew.exclusions.verdict_skew.length, 1);
  assert.equal(vskew.exclusions.verdict_skew[0].stored, "stale");
  assert.equal(vskew.exclusions.verdict_skew[0].replayed, "live");
  assert.equal(vskew.matrix["claim-verdict"].denominator, 0);
  assert.equal(vskew.matrix["claim-verdict"].agreement, 0);
});

// --- legacy combined records (selected_action, no correlation_id) still read as today ---
test("legacy: a combined record (selected_action inline, no correlation_id) still agrees as today", () => {
  const legacy = analyzeCorpus([envelope("next", fullNext, "graft")], { mapDecisionKernelCommands: MAP_DK });
  assert.equal(legacy.matrix.next.denominator, 1);
  assert.equal(legacy.matrix.next.agreement, 1);
  assert.equal(legacy.action_uncaptured.length, 0);
});

// --- empty bundle is a null result ---
test("empty bundle → stated null result, not a pass", () => {
  const rNull = analyzeCorpus([], { mapDecisionKernelCommands: MAP_DK });
  assert.equal(rNull.null_result, true);
  assert.equal(rNull.record_count, 0);
  assert.ok(rNull.null_reason);
});

// --- corpusDerived excludes cost (reproducibility boundary) ---
test("corpusDerived omits cost (cost is snapshotted, not reproduced)", () => {
  const rAgree = analyzeCorpus(agrees, { mapDecisionKernelCommands: MAP_DK });
  assert.equal("cost" in corpusDerived(rAgree), false);
});
