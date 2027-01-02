// FAFF-1417 — `faff spec-review round`: prep's post-dispatch spec-review sequence as one verb.
// The decision table is driven through the pure `decideRound`; the procedure through the shipped
// CLI over temp scratch dirs; the corpus replay over committed historical round records. Case
// names are the ones the spec's rule inventory cites.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, "..", "plugin", "skills", "faff", "bin", "faff");
const CORPUS = join(HERE, "fixtures", "spec-review-round-corpus");
const PARKS = join(HERE, "fixtures", "spec-review-churn-parks");
const srr = require("../plugin/skills/faff/bin/lib/spec-review-round.js");

// --- Fixtures ---

const o = (lens, severity, extra = {}) => ({ lens, severity, ...extra });
const rec = (verdict, objections) => ({ verdict, objections });
const REVISE_ARCH = rec("revise", [o("architectural", "major")]);

function scratch(records = {}, extra = {}) {
  const root = mkdtempSync(join(tmpdir(), "faff-srr-"));
  const dir = join(root, "s");
  mkdirSync(dir, { recursive: true });
  for (const [n, r] of Object.entries(records)) writeFileSync(join(dir, `round-${n}.json`), JSON.stringify(r));
  for (const [name, body] of Object.entries(extra)) writeFileSync(join(dir, name), typeof body === "string" ? body : JSON.stringify(body));
  return { root, dir };
}
function block(body) {
  return "Review done.\n\n```faff-contract:spec-review-verdict\n" + (typeof body === "string" ? body : JSON.stringify(body)) + "\n```\n";
}
function runDirAt(root, level) {
  const runDir = join(root, "run");
  mkdirSync(runDir, { recursive: true });
  writeFileSync(join(runDir, "run-ledger.json"), JSON.stringify(level === undefined ? {} : { level }));
  return runDir;
}
// round(fx, verdictText, flags) -> { code, res, stderr }; defaults: single-pass, autonomous, high.
function round(fx, verdictText, flags = {}, env = {}) {
  const f = join(fx.root, "out.md");
  writeFileSync(f, verdictText);
  const opts = { occupant: "single-pass", mode: "autonomous", appetite: "high", ...flags };
  const args = ["spec-review", "round", "--issue", opts.issue ?? "FAFF-9001", "--dir", fx.dir, "--verdict-file", f, "--root", fx.root, "--json"];
  if (opts.actionGuide) args.push("--action-guide");
  for (const k of ["occupant", "mode", "appetite", "served", "run-dir", "retry-limit"]) if (opts[k] !== undefined && opts[k] !== null) args.push(`--${k}`, String(opts[k]));
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", env: { ...process.env, FAFF_RUN_DIR: "", FAFF_APPETITE: "", ...env } });
  let res = null;
  try { res = JSON.parse(r.stdout); } catch { res = null; }
  return { code: r.status, res, stderr: r.stderr };
}
function cli(args, env = {}) {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", env: { ...process.env, FAFF_RUN_DIR: "", FAFF_APPETITE: "", ...env } });
  let res = null;
  try { res = JSON.parse(r.stdout); } catch { res = null; }
  return { code: r.status, res, stdout: r.stdout, stderr: r.stderr };
}
const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
const PIN = { provider: "p", model: "m", host: "h" };
function adversarialFx(records = {}, n = Object.keys(records).length + 1) {
  return scratch(records, {
    "pinned-reviewer.json": PIN,
    "pin-capture.json": { state: "captured", round: 1 },
    [`served-${n}.json`]: { served_identity: "p|m|h" },
  });
}

// --- The six spec scenarios ---

test("scenario 1: a minor-only new lens at round 3 continues with fix-and-rerun and keeps round-3.json", () => {
  const fx = scratch({ 1: REVISE_ARCH, 2: rec("revise", [o("architectural", "minor")]) });
  const { code, res } = round(fx, block(rec("revise", [o("architectural", "minor"), o("QA", "minor")])), { appetite: "high" });
  assert.equal(code, 0);
  assert.equal(res.action, "fix-and-rerun");
  assert.equal(res.cause, null);
  assert.equal(res.churn.churn, false);
  assert.deepEqual(res.churn.new_lenses, ["QA"]);
  assert.deepEqual(res.churn.parking_lenses, []);
  assert.equal(readJson(join(fx.dir, "round-3.json")).verdict, "revise");
});

test("scenario 1 twin: churn at round 3 from a new lens with a major parks with the exact cause and keeps round-3.json", () => {
  const fx = scratch({ 1: REVISE_ARCH, 2: rec("revise", [o("architectural", "minor")]) });
  const { code, res } = round(fx, block(rec("revise", [o("architectural", "minor"), o("QA", "major")])), { appetite: "high" });
  assert.equal(code, 0);
  assert.equal(res.action, "park");
  assert.equal(res.cause, "spec-review churn detected — new objecting lens(es) since round 2: QA");
  assert.equal(readJson(join(fx.dir, "round-3.json")).verdict, "revise");
  assert.equal(res.cap.reached, false, "churn parks before the remaining cap iterations are spent");
  assert.equal(res.convergence, null, "churn parks before the cap and the yield are consulted");
});

test("scenario 2: an approve carrying objections parks exit 1 and leaves no round-1.json", () => {
  const fx = scratch();
  const { code, res } = round(fx, block(rec("approve", [o("QA", "minor")])), { mode: "interactive" });
  assert.equal(code, 0);
  assert.equal(res.action, "park");
  assert.equal(res.cause, "spec-review contract not satisfied (exit 1)");
  assert.equal(existsSync(join(fx.dir, "round-1.json")), false);
});

test("scenario 3: a converging loop at the cap yields (cap 3, used 3, yielded)", () => {
  const arch = (k) => Array.from({ length: k }, () => o("architectural", "major"));
  const fx = scratch({ 1: rec("revise", arch(3)), 2: rec("revise", arch(2)) });
  const { res } = round(fx, block(rec("revise", [o("architectural", "minor")])), { appetite: "medium" });
  assert.equal(res.action, "fix-and-rerun");
  assert.equal(res.cap.limit, 3);
  assert.equal(res.cap.used, 3);
  assert.equal(res.cap.yielded, true);
});

test("scenario 4: L3 autonomous, plateaued at the cap, goes to the judge", () => {
  const qa = rec("revise", [o("QA", "minor"), o("QA", "minor")]);
  const fx = scratch({ 1: qa, 2: qa });
  const { res } = round(fx, block(qa), { appetite: "medium", "run-dir": runDirAt(fx.root, "L3") });
  assert.equal(res.action, "judge");
  assert.equal(res.cause, "spec-review loop cap reached — revise");
  assert.equal(res.convergence.converging, false);
});

// --- Window and governance (P2–P10) ---

test("window read: window_start comes from window.json on disk", () => {
  const fx = scratch({ 1: REVISE_ARCH, 2: REVISE_ARCH }, { "window.json": { window_start: 2 } });
  const { res } = round(fx, block(REVISE_ARCH));
  assert.equal(res.window_start, 2);
});

test("govern any-served: an adversarial round with a matching served identity keeps the window", () => {
  const fx = adversarialFx({ 1: REVISE_ARCH });
  const { res } = round(fx, block(rec("revise", [o("architectural", "minor")])), { occupant: "adversarial", served: "any" });
  assert.equal(res.governance.action, "unchanged");
  assert.equal(res.window_start, 1);
  assert.ok(existsSync(join(fx.dir, "governance-2.json")));
});

test("govern no-lens: a round where no lens served records a no-lens governance", () => {
  const fx = adversarialFx({ 1: REVISE_ARCH });
  const { res } = round(fx, block(rec("unavailable", [o("QA", "major")])), { occupant: "adversarial", served: "none", mode: "interactive" });
  assert.equal(res.governance.action, "no-lens");
});

test("govern anomaly: a missed round-1 pin capture is surfaced as a warning", () => {
  const fx = scratch({}, { "served-1.json": { served_identity: "p|m|h" } });
  const { res } = round(fx, block(REVISE_ARCH), { occupant: "adversarial", served: "any" });
  assert.equal(res.governance.anomaly, "round1-capture-missed");
  assert.ok(res.warnings.some((w) => /govern-anomaly: unpinnable-reset round1-capture-missed/.test(w)), JSON.stringify(res.warnings));
});

test("govern fault: a missing served identity under a pin resets window_start to n with a warning", () => {
  const fx = scratch({ 1: REVISE_ARCH }, { "pinned-reviewer.json": PIN, "pin-capture.json": { state: "captured", round: 1 }, "window.json": { window_start: 1 } });
  const { res } = round(fx, block(rec("revise", [o("architectural", "minor")])), { occupant: "adversarial", served: "any" });
  assert.equal(res.window_start, 2);
  assert.ok(res.warnings.some((w) => w.startsWith("govern-fault: ")), JSON.stringify(res.warnings));
});

test("govern fault forces n: a faulting govern that reports an older window still resets window_start to n", () => {
  const fx = scratch({ 1: REVISE_ARCH }, { "window.json": { window_start: 1 } });
  const govern = (dir, n) => { writeFileSync(join(dir, `governance-${n}.json`), "{}"); return { code: 2, result: { round: n, window_start: 1, action: "fault", anomaly: "x" } }; };
  const res = srr.runRound({ issue: "FAFF-9001", dir: fx.dir, verdictText: block(rec("revise", [o("architectural", "minor")])), mode: "autonomous", occupant: "adversarial", served: "any", runDir: null, appetite: "high", retryLimit: 2, root: fx.root }, { govern });
  assert.equal(res.window_start, 2);
  assert.equal(res.governance.window_start, 2);
});

test("unexpected errors: an I/O failure exits 2 with errored, never a crash", () => {
  const fx = scratch();
  mkdirSync(join(fx.dir, "round-1.json")); // a directory where the round record is written
  const { code, res } = round(fx, block(REVISE_ARCH));
  assert.equal(code, 2);
  assert.equal(res.action, "errored");
});

test("govern record missing: an absent governance-<n>.json resets window_start to n", () => {
  const fx = scratch({ 1: REVISE_ARCH }, { "window.json": { window_start: 1 } });
  const govern = () => ({ code: 0, result: { round: 2, window_start: 1, action: "unchanged", anomaly: null } }); // writes no record
  const res = srr.runRound({ issue: "FAFF-9001", dir: fx.dir, verdictText: block(rec("revise", [o("architectural", "minor")])), mode: "autonomous", occupant: "adversarial", served: "any", runDir: null, appetite: "high", retryLimit: 2, root: fx.root }, { govern });
  assert.equal(res.window_start, 2);
  assert.ok(res.warnings.includes("govern-record-missing"));
});

test("single-pass no govern: a single-pass round writes no governance record", () => {
  const fx = scratch({ 1: REVISE_ARCH });
  const { res } = round(fx, block(REVISE_ARCH));
  assert.equal(res.governance, null);
  assert.equal(existsSync(join(fx.dir, "governance-2.json")), false);
});

test("served required: --occupant adversarial without --served exits 2", () => {
  const fx = scratch();
  const { code, res } = round(fx, block(REVISE_ARCH), { occupant: "adversarial" });
  assert.equal(code, 2);
  assert.equal(res.action, "errored");
});

test("single-pass served this round: single-pass with --served, or with this round's served-<n>.json, exits 2", () => {
  const fx = scratch();
  assert.equal(round(fx, block(REVISE_ARCH), { served: "any" }).code, 2);
  const fx2 = scratch({ 1: REVISE_ARCH }, { "served-2.json": { served_identity: "p|m|h" } });
  assert.equal(round(fx2, block(REVISE_ARCH)).code, 2);
});

test("single-pass after old adversarial rounds: earlier rounds' pin files do not refuse a single-pass round", () => {
  const fx = scratch({ 1: REVISE_ARCH }, { "pinned-reviewer.json": PIN, "served-1.json": { served_identity: "p|m|h" } });
  const { code, res } = round(fx, block(REVISE_ARCH));
  assert.equal(code, 0);
  assert.equal(res.action, "fix-and-rerun");
});

test("window bounds churn: a round before window_start is never the churn comparand", () => {
  const fx = scratch({ 1: rec("revise", [o("architectural", "major")]), 2: rec("revise", [o("QA", "major")]) }, { "window.json": { window_start: 3 } });
  const { res } = round(fx, block(rec("revise", [o("QA", "major"), o("infosec", "major")])));
  assert.equal(res.churn, null);
  assert.equal(res.action, "fix-and-rerun");
});

test("window bounds convergence: the yield reads only rounds [window_start .. n]", () => {
  const arch = (k) => Array.from({ length: k }, () => o("architectural", "major"));
  // Rounds 1–2 are flat (2 → 2), so a whole-directory read is not converging; inside the window
  // (rounds 2 → 3) the count falls, so the windowed read yields.
  const fx = scratch({ 1: rec("revise", arch(2)), 2: rec("revise", arch(2)) }, { "window.json": { window_start: 2 } });
  const { res } = round(fx, block(rec("revise", arch(1))), { appetite: "low" });
  assert.equal(res.action, "fix-and-rerun");
  assert.equal(res.cap.yielded, true);
  assert.deepEqual(res.convergence.totals, [2, 1]);
});

// --- The default appetite resolves exactly as `faff config get appetite` (fix 1) ---

test("appetite resolves like config get: FAFF_APPETITE applies when no --appetite is passed", () => {
  const fx = scratch({ 1: REVISE_ARCH });
  const { res } = round(fx, block(REVISE_ARCH), { appetite: null }, { FAFF_APPETITE: "low" });
  assert.equal(res.cap.limit, 1);
  assert.equal(res.action, "park", "cap 1 reached at round 2 without convergence");
});

test("appetite resolves like config get: a live L4 run forces full", () => {
  const fx = scratch({ 1: REVISE_ARCH });
  const runDir = join(fx.root, "run");
  mkdirSync(runDir);
  writeFileSync(join(runDir, "run-ledger.json"), JSON.stringify({ level: "L4", owner: { status: "running", last_heartbeat: new Date().toISOString() } }));
  const { res } = round(fx, block(REVISE_ARCH), { appetite: null }, { FAFF_RUN_DIR: runDir });
  assert.equal(res.cap.limit, 10);
});

// --- Human-only verbs refuse under any named run (fixes 2, 3) ---

function runLedger(root, name, ledger) {
  const d = join(root, name);
  mkdirSync(d, { recursive: true });
  if (ledger !== undefined) writeFileSync(join(d, "run-ledger.json"), JSON.stringify(ledger));
  return d;
}

test("mark-ratified refused under any run: empty --run-dir, a missing run dir, L1/L2 ledgers and $FAFF_RUN_DIR all refuse", () => {
  const fx = scratch({ 1: REVISE_ARCH }, { "decision-1.json": { action: "fix-and-rerun" } });
  const base = ["spec-review", "round", "--dir", fx.dir, "--mark-ratified", "1", "--comment-id", "c", "--mode", "interactive", "--json"];
  const l3 = runLedger(fx.root, "l3", { level: "L3" });
  assert.equal(cli([...base, "--run-dir", ""], { FAFF_RUN_DIR: l3 }).code, 2, "an empty --run-dir does not mask $FAFF_RUN_DIR");
  assert.equal(cli([...base, "--run-dir", join(fx.root, "nope")]).code, 2, "a named run dir with no readable ledger refuses");
  assert.equal(cli([...base, "--run-dir", runLedger(fx.root, "l1", { level: "L1" })]).code, 2, "an L1 run refuses");
  assert.equal(cli(base, { FAFF_RUN_DIR: runLedger(fx.root, "l2", { level: "L2" }) }).code, 2, "an L2 run from the env refuses");
  assert.equal(existsSync(join(fx.dir, "ratified-1.json")), false);
  assert.equal(cli(base).code, 0, "no run dir: the present human ratifies");
});

test("open window refused under any run: a named run dir, the env, or an unreadable ledger refuses", () => {
  const fx = scratch({ 1: REVISE_ARCH }, { "decision-1.json": { action: "park" } });
  const base = ["spec-review", "round", "--open-window", "--dir", fx.dir, "--json"];
  assert.equal(cli([...base, "--run-dir", runLedger(fx.root, "l2", { level: "L2" })]).code, 2);
  assert.equal(cli(base, { FAFF_RUN_DIR: runLedger(fx.root, "l4", { level: "L4" }) }).code, 2);
  assert.equal(cli([...base, "--run-dir", runLedger(fx.root, "torn")]).code, 2, "a run dir with no ledger refuses");
  assert.equal(existsSync(join(fx.dir, "cap-reset.json")), false);
  assert.equal(cli([...base, "--run-dir", ""]).code, 0, "an empty --run-dir and no env: the human unpark proceeds");
});

// --- Limit flags may lower, never raise, under a run (fix 4) ---

test("limit flags under a run: --appetite and --retry-limit may lower the resolved ceilings but never raise them", () => {
  const fx = scratch();
  const run = runLedger(fx.root, "l3", { level: "L3" });
  assert.equal(round(fx, block(REVISE_ARCH), { appetite: "full", "run-dir": run }).code, 2, "full (cap 10) raises the resolved high (cap 5)");
  const low = round(scratch(), block(REVISE_ARCH), { appetite: "low", "run-dir": run });
  assert.equal(low.code, 0);
  assert.equal(low.res.cap.limit, 1, "lowering is allowed");
  assert.equal(round(scratch(), block(REVISE_ARCH), { "retry-limit": 3, "run-dir": run }).code, 2, "3 raises the configured 2");
  assert.equal(round(scratch(), block(rec("unavailable", [o("QA", "major")])), { "retry-limit": 1, "run-dir": run }).res.retry_limit, 1, "lowering is allowed");
  assert.equal(round(scratch(), block(REVISE_ARCH), { appetite: "full" }).code, 0, "with no run, the flag is the interactive operator's call");
});

// --- Retry boundary and govern returning nothing (fix 6) ---

test("outage retry boundary: with retry limit 2 exactly two dispatches retry and the third holds", () => {
  const fx = scratch();
  const U = rec("unavailable", [o("QA", "major")]);
  const actions = [1, 2, 3].map(() => round(fx, block(U), { "retry-limit": 2 }).res.action);
  assert.deepEqual(actions, ["retry-outage", "retry-outage", "hold-outage"]);
});

test("govern returns nothing: a govern with no result resets window_start to n and warns", () => {
  const fx = scratch({ 1: REVISE_ARCH }, { "window.json": { window_start: 1 } });
  const govern = (dir, n) => { writeFileSync(join(dir, `governance-${n}.json`), "{}"); return { code: 2, result: null, detail: "window marker unreadable" }; };
  const res = srr.runRound({ issue: "FAFF-9001", dir: fx.dir, verdictText: block(rec("revise", [o("architectural", "minor")])), mode: "autonomous", occupant: "adversarial", served: "any", runDir: null, appetite: "high", retryLimit: 2, root: fx.root }, { govern });
  assert.equal(res.window_start, 2);
  assert.ok(res.warnings.includes("govern-fault: window marker unreadable"), JSON.stringify(res.warnings));
});

test("govern anomaly carries the pin-capture reason", () => {
  const fx = scratch({}, { "served-1.json": { served_identity: "p|m|h" }, "pin-capture.json": { state: "failed", round: 1, reason: "backends-json unreadable" } });
  const { res } = round(fx, block(REVISE_ARCH), { occupant: "adversarial", served: "any" });
  assert.ok(res.warnings.some((w) => w.includes("round1-capture-missed") && w.includes("(pin-capture: backends-json unreadable)")), JSON.stringify(res.warnings));
});

test("open window: after a recorded park, --open-window moves window_start and the cap reset", () => {
  const fx = scratch({ 1: REVISE_ARCH, 2: REVISE_ARCH }, { "decision-2.json": { action: "park" } });
  const r = cli(["spec-review", "round", "--open-window", "--dir", fx.dir, "--json"]);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(r.res, { window_start: 3, cap_from: 3 });
  assert.equal(readJson(join(fx.dir, "window.json")).window_start, 3);
  const reset = readJson(join(fx.dir, "cap-reset.json"));
  assert.equal(reset.from_round, 3);
  assert.equal(reset.reason, "human-unpark");
  assert.equal(reset.after_decision, 2);
});

test("open window refused mid-loop: --open-window exits 2 unless the latest decision is park or judge", () => {
  const fx = scratch({ 1: REVISE_ARCH }, { "decision-1.json": { action: "fix-and-rerun" } });
  assert.equal(cli(["spec-review", "round", "--open-window", "--dir", fx.dir, "--json"]).code, 2);
  const empty = scratch();
  assert.equal(cli(["spec-review", "round", "--open-window", "--dir", empty.dir]).code, 2);
});

// --- Block location and the contract (P13–P17, P33–P36) ---

test("no block: output with no verdict block parks exit 2 and writes no round record", () => {
  const fx = scratch();
  const { res } = round(fx, "the reviewer said nothing structured\n");
  assert.equal(res.action, "park");
  assert.equal(res.cause, "spec-review contract not satisfied (exit 2)");
  assert.equal(existsSync(join(fx.dir, "round-1.json")), false);
});

test("bad json: an unparseable block parks exit 2", () => {
  const fx = scratch();
  const { res } = round(fx, block("{ not json"));
  assert.equal(res.cause, "spec-review contract not satisfied (exit 2)");
});

test("two blocks: more than one verdict block parks exit 2", () => {
  const fx = scratch();
  const { res } = round(fx, block(REVISE_ARCH) + block(REVISE_ARCH));
  assert.equal(res.cause, "spec-review contract not satisfied (exit 2)");
  assert.equal(existsSync(join(fx.dir, "round-1.json")), false);
});

test("fail loud: a block whose verdict is outside the vocabulary parks exit 2 and deletes the record", () => {
  const fx = scratch();
  const { res } = round(fx, block(rec("maybe", [o("QA", "minor")])));
  assert.equal(res.cause, "spec-review contract not satisfied (exit 2)");
  assert.equal(existsSync(join(fx.dir, "round-1.json")), false);
});

test("approve: a conformant approve returns approve and the retained line", () => {
  const fx = scratch({ 1: REVISE_ARCH });
  const { res } = round(fx, block(rec("approve", [])));
  assert.equal(res.action, "approve");
  assert.equal(res.retain, "spec-review: approve");
});

test("approve round 1: an approve on round 1 is backed by the record written before the pipe", () => {
  const fx = scratch();
  const { res } = round(fx, block(rec("approve", [])), { mode: "interactive" });
  assert.equal(res.action, "approve");
  assert.equal(res.round, 1);
  assert.ok(existsSync(join(fx.dir, "round-1.json")));
});

test("write before pipe: the written round record deep-equals {verdict, objections} from the block", () => {
  const fx = scratch();
  const objections = [o("architectural", "major", { claim: "c", evidence: "e", spec_anchor: "§3" })];
  round(fx, block({ verdict: "revise", objections, extra_top_level: true }));
  assert.deepEqual(readJson(join(fx.dir, "round-1.json")), { verdict: "revise", objections });
});

test("resume appends: the round number comes from disk, never overwriting round-1.json", () => {
  const fx = scratch({ 1: REVISE_ARCH, 2: REVISE_ARCH });
  const before = readFileSync(join(fx.dir, "round-1.json"), "utf8");
  const { res } = round(fx, block(REVISE_ARCH));
  assert.equal(res.round, 3);
  assert.equal(readFileSync(join(fx.dir, "round-1.json"), "utf8"), before);
});

test("revise: a revise below the cap is fix-and-rerun", () => {
  const fx = scratch();
  assert.equal(round(fx, block(REVISE_ARCH)).res.action, "fix-and-rerun");
});

test("no churn: a steady lens-set proceeds", () => {
  const fx = scratch({ 1: REVISE_ARCH });
  const { res } = round(fx, block(rec("revise", [o("architectural", "minor")])));
  assert.equal(res.churn.churn, false);
  assert.equal(res.action, "fix-and-rerun");
});

// --- Reject-approach routing (P19–P22, P27) ---

test("route prep: reject-approach with no methodology major loops in place", () => {
  const fx = scratch();
  assert.equal(round(fx, block(rec("reject-approach", [o("architectural", "major")]))).res.action, "fix-and-rerun");
});

test("route plot: reject-approach with a methodology major parks for /faff-plot", () => {
  const fx = scratch();
  const { res } = round(fx, block(rec("reject-approach", [o("methodology", "major")])));
  assert.equal(res.action, "park");
  assert.equal(res.cause, "spec-review reject-approach (methodology at major or above) — needs /faff-plot re-slice");
});

test("plot park carried: carried design-lens objections ride in the cause and the field", () => {
  const fx = scratch();
  const { res } = round(fx, block(rec("reject-approach", [o("methodology", "blocker"), o("infosec", "minor"), o("QA", "major")])));
  assert.equal(res.cause, "spec-review reject-approach (methodology at major or above) — needs /faff-plot re-slice; design-lens objections carried: infosec:minor, QA:major");
  assert.deepEqual(res.carried_design_objections, [o("infosec", "minor"), o("QA", "major")]);
});

test("plot L4: autonomous at L4 re-slices instead of parking", () => {
  const fx = scratch();
  const { res } = round(fx, block(rec("reject-approach", [o("methodology", "major"), o("QA", "minor")])), { "run-dir": runDirAt(fx.root, "L4") });
  assert.equal(res.action, "re-slice");
  assert.equal(res.action_guide, undefined);
  assert.deepEqual(res.carried_design_objections, [o("QA", "minor")]);
});

test("action guides accompany only the requested cold decision and stay out of its ledger", () => {
  for (const [verdict, history, level, expected, file] of [
    [rec("approve", []), {}, "L4", "approve", null],
    [rec("reject-approach", [o("methodology", "major")]), {}, "L4", "re-slice", "spec-review-reslice.md"],
    [REVISE_ARCH, { 1: REVISE_ARCH, 2: REVISE_ARCH }, "L3", "judge", "spec-review-judge.md"],
  ]) {
    const fx = scratch(history);
    const { code, res } = round(fx, block(verdict), { actionGuide: true, appetite: "medium", "run-dir": runDirAt(fx.root, level) });
    assert.equal(code, 0);
    assert.equal(res.action, expected);
    const { action_guide, ...decision } = res;
    assert.equal(action_guide, file ? readFileSync(join(HERE, "../plugin/skills/faff/references", file), "utf8") : undefined);
    assert.deepEqual(decision, readJson(join(fx.dir, `decision-${res.round}.json`)));
  }
});

test("interactive ratification guidance follows qualifying design findings and never enters the decision", () => {
  const guide = join(HERE, "../plugin/skills/faff/references/spec-review-ratify.md");
  for (const [lens, severity] of [["architectural", "major"], ["infosec", "minor"], ["QA", "major"]]) {
    const fx = scratch();
    const verdict = rec("revise", [o(lens, severity, { claim: "Consider the other store" })]);
    const { code, res } = round(fx, block(verdict), { mode: "interactive", actionGuide: true });
    assert.equal(code, 0);
    const { action_guide, ...decision } = res;
    assert.equal(typeof action_guide, "string");
    assert.equal(action_guide, readFileSync(guide, "utf8"));
    assert.match(action_guide, /explicit human/);
    assert.match(action_guide, /quote the human/);
    assert.match(action_guide, /verbatim spec decision/);
    assert.match(action_guide, /--mark-ratified/);
    assert.deepEqual(decision, readJson(join(fx.dir, "decision-1.json")));
    assert.equal(existsSync(join(fx.dir, "ratified-1.json")), false);
    assert.deepEqual(decision, round(scratch(), block(verdict), { mode: "interactive" }).res);
  }
});

test("automatic, invalid, unavailable, methodology and blocker findings cannot supply ratification guidance", () => {
  for (const [mode, verdict] of [
    ["autonomous", REVISE_ARCH],
    ["interactive", rec("approve", [])],
    ["interactive", rec("approve", [o("architectural", "major")])],
    ["interactive", rec("reject-approach", [o("methodology", "major")])],
    ["interactive", rec("revise", [o("methodology", "minor"), o("QA", "blocker")])],
    ["interactive", rec("unavailable", [o("architectural", "major")])],
  ]) {
    const fx = scratch();
    const { code, res } = round(fx, block(verdict), { mode, actionGuide: true });
    assert.equal(code, 0);
    assert.equal(res.action_guide, undefined);
    assert.deepEqual(res, readJson(join(fx.dir, "decision-1.json")));
  }
});

test("a mixed interactive round can still surface an eligible choice at the cap", () => {
  const fx = scratch({ 1: REVISE_ARCH, 2: REVISE_ARCH });
  const input = rec("reject-approach", [o("methodology", "major"), o("QA", "minor")]);
  const { code, res } = round(fx, block(input), { mode: "interactive", appetite: "medium", actionGuide: true });
  assert.equal(code, 0);
  assert.equal(res.action, "park");
  assert.ok(res.cap.reached);
  assert.match(res.action_guide, /must-fix/);
  assert.equal(existsSync(join(fx.dir, "ratified-3.json")), false);
});

test("level whitelist: only the exact strings L3 and L4 count as levels", () => {
  for (const level of ["l4", "L4 ", "4", undefined]) {
    const fx = scratch();
    const { res } = round(fx, block(rec("reject-approach", [o("methodology", "major")])), { "run-dir": runDirAt(fx.root, level) });
    assert.equal(res.level, null, String(level));
    assert.equal(res.action, "park", String(level));
  }
  assert.equal(srr.readLevel("/nonexistent/run/dir"), null);
});

test("route error: a reject-approach the router refuses parks with the route cause", () => {
  const d = srr.decideRound(inputs({ verdict: "reject-approach", objections: [o("nonlens", "major")], conformant: true }));
  assert.equal(d.action, "park");
  assert.equal(d.cause, "spec-review route failed (exit 2)");
});

// --- needs-human, outage (P23, P24, P40, P42–P44) ---

test("needs-human: parks with the lensed objections in the cause", () => {
  const fx = scratch();
  const { res } = round(fx, block(rec("needs-human", [o("infosec", "blocker"), o("QA", "major")])));
  assert.equal(res.action, "park");
  assert.equal(res.cause, "spec-review needs-human — infosec:blocker, QA:major");
});

test("needs-human no judge: needs-human parks directly even at L3–L4 autonomous", () => {
  const fx = scratch();
  const { res } = round(fx, block(rec("needs-human", [o("QA", "blocker")])), { "run-dir": runDirAt(fx.root, "L4") });
  assert.equal(res.action, "park");
});

test("unavailable routes: an autonomous unavailable round retries within the limit", () => {
  const fx = scratch();
  const { res } = round(fx, block(rec("unavailable", [o("QA", "major")])), { "retry-limit": 2 });
  assert.equal(res.action, "retry-outage");
  assert.equal(res.attempt, 1);
  assert.equal(res.retry_limit, 2);
});

test("interactive outage: an interactive unavailable round surfaces, never retries", () => {
  const fx = scratch();
  const { res } = round(fx, block(rec("unavailable", [o("QA", "major")])), { mode: "interactive" });
  assert.equal(res.action, "surface-outage");
  assert.deepEqual(res.outaged_lenses, ["QA"]);
});

test("outage retry count: the attempt counts trailing unavailable records above held_at_round", () => {
  const U = rec("unavailable", [o("QA", "major")]);
  const fx = scratch({ 1: REVISE_ARCH, 2: U, 3: U });
  const third = round(fx, block(U), { "retry-limit": 2 });
  assert.equal(third.res.attempt, 3);
  assert.equal(third.res.action, "hold-outage");
  // A resumed drain: the store's held_at_round 4 means only rounds above it count.
  const fx2 = scratch({ 1: U, 2: U, 3: U, 4: U });
  mkdirSync(join(fx2.root, ".faff", "resume", "FAFF-9001"), { recursive: true });
  writeFileSync(join(fx2.root, ".faff", "resume", "FAFF-9001", "spec-review-hold.json"), JSON.stringify({ outage_holds: 1, held_at_round: 4 }));
  const resumed = round(fx2, block(U), { "retry-limit": 2 });
  assert.equal(resumed.res.attempt, 1);
  assert.equal(resumed.res.action, "retry-outage");
});

test("outaged lenses: only the claim-less objections of an unavailable round are outaged", () => {
  const fx = scratch();
  const { res } = round(fx, block(rec("unavailable", [o("QA", "major"), o("architectural", "major", { claim: "served and objecting" })])));
  assert.deepEqual(res.outaged_lenses, ["QA"]);
});

// --- The cap (P26, P29, P30, P37, P38, P39) ---

test("cap by appetite: the limit is the appetite-scaled cap", () => {
  for (const [appetite, limit] of [["low", 1], ["medium", 3], ["high", 5], ["full", 10]]) {
    const fx = scratch();
    assert.equal(round(fx, block(REVISE_ARCH), { appetite }).res.cap.limit, limit, appetite);
  }
});

test("cap interactive park: at the cap without convergence an interactive round parks", () => {
  const fx = scratch({ 1: REVISE_ARCH });
  const { res } = round(fx, block(REVISE_ARCH), { appetite: "low", mode: "interactive" });
  assert.equal(res.action, "park");
  assert.equal(res.cause, "spec-review loop cap reached — revise");
});

test("interactive never judge: interactive never goes to the judge, even with an L4 run dir", () => {
  const fx = scratch({ 1: REVISE_ARCH });
  const { res } = round(fx, block(REVISE_ARCH), { appetite: "low", mode: "interactive", "run-dir": runDirAt(fx.root, "L4") });
  assert.equal(res.action, "park");
});

test("cap from disk: the cap counts loop rounds on disk, not unavailable or approve records", () => {
  const fx = scratch({ 1: REVISE_ARCH, 2: rec("unavailable", [o("architectural", "major")]) });
  const { res } = round(fx, block(REVISE_ARCH), { appetite: "medium" });
  assert.equal(res.cap.used, 2);
  assert.equal(res.action, "fix-and-rerun");
});

test("cap after unpark: loop rounds before the cap reset no longer count", () => {
  const fx = scratch({ 1: REVISE_ARCH, 2: REVISE_ARCH, 3: REVISE_ARCH }, { "cap-reset.json": { from_round: 4, reason: "human-unpark", after_decision: 3 } });
  const { res } = round(fx, block(REVISE_ARCH), { appetite: "low" });
  assert.equal(res.cap.from_round, 4);
  assert.equal(res.cap.used, 1);
});

test("ratified round not counted: a round marked ratified is excluded from the cap", () => {
  const fx = scratch({ 1: REVISE_ARCH }, { "decision-1.json": { action: "fix-and-rerun" } });
  const mark = cli(["spec-review", "round", "--mark-ratified", "1", "--comment-id", "c-123", "--dir", fx.dir, "--mode", "interactive", "--json"]);
  assert.equal(mark.code, 0, mark.stderr);
  assert.deepEqual(mark.res, { round: 1, ratified: true });
  assert.equal(readJson(join(fx.dir, "ratified-1.json")).comment_id, "c-123");
  const { res } = round(fx, block(REVISE_ARCH), { appetite: "low", mode: "interactive" });
  assert.equal(res.cap.used, 1);
});

test("ratify refused autonomous: --mark-ratified needs interactive mode, a comment id, a loop round and a recorded decision", () => {
  const fx = scratch({ 1: REVISE_ARCH, 2: rec("approve", []) }, { "decision-1.json": { action: "fix-and-rerun" }, "decision-2.json": { action: "approve" } });
  const base = ["spec-review", "round", "--dir", fx.dir, "--json"];
  assert.equal(cli([...base, "--mark-ratified", "1", "--comment-id", "c", "--mode", "autonomous"]).code, 2);
  assert.equal(cli([...base, "--mark-ratified", "1", "--mode", "interactive"]).code, 2);
  assert.equal(cli([...base, "--mark-ratified", "2", "--comment-id", "c", "--mode", "interactive"]).code, 2);
  const l3 = runDirAt(fx.root, "L3");
  assert.equal(cli([...base, "--mark-ratified", "1", "--comment-id", "c", "--mode", "interactive", "--run-dir", l3]).code, 2, "an L3 run cannot claim interactive mode to ratify");
  const nodec = scratch({ 1: REVISE_ARCH });
  assert.equal(cli(["spec-review", "round", "--dir", nodec.dir, "--mark-ratified", "1", "--comment-id", "c", "--mode", "interactive"]).code, 2);
});

// --- Faults (§3 exit 2) ---

test("fault exits: usage, an unreadable verdict file and a corrupt window.json exit 2 with errored", () => {
  const fx = scratch();
  const missing = cli(["spec-review", "round", "--issue", "FAFF-9001", "--dir", fx.dir, "--verdict-file", join(fx.root, "nope.md"), "--mode", "autonomous", "--occupant", "single-pass", "--appetite", "high", "--json"]);
  assert.equal(missing.code, 2);
  assert.equal(missing.res.action, "errored");
  const corrupt = scratch({ 1: REVISE_ARCH }, { "window.json": "{ torn" });
  assert.equal(round(corrupt, block(REVISE_ARCH)).code, 2);
  const noMode = cli(["spec-review", "round", "--issue", "FAFF-9001", "--dir", fx.dir, "--verdict-file", "-", "--occupant", "single-pass", "--json"]);
  assert.equal(noMode.code, 2);
  const badIssue = round(scratch(), block(REVISE_ARCH), { issue: "../x" });
  assert.equal(badIssue.code, 2);
});

test("decision record: every round call writes decision-<n>.json with its RoundResult", () => {
  const fx = scratch();
  const { res } = round(fx, block(REVISE_ARCH));
  assert.deepEqual(readJson(join(fx.dir, "decision-1.json")), res);
});

test("text output: without --json one line names the action and round", () => {
  const fx = scratch();
  writeFileSync(join(fx.root, "out.md"), block(REVISE_ARCH));
  const r = cli(["spec-review", "round", "--issue", "FAFF-9001", "--dir", fx.dir, "--verdict-file", join(fx.root, "out.md"), "--mode", "autonomous", "--occupant", "single-pass", "--appetite", "high", "--root", fx.root]);
  assert.equal(r.stdout, "fix-and-rerun round 1\n");
});

// --- decideRound table (verdict × mode × level) ---

function inputs(contractData, over = {}) {
  const n = over.n ?? 1;
  const records = over.records ?? new Map([[n, { verdict: contractData.verdict, objections: contractData.objections }]]);
  return { n, records, windowStart: 1, capFrom: 1, ratified: new Set(), heldAtRound: 0, capLimit: 5, retryLimit: 2, mode: "autonomous", level: null, contractData, ...over };
}
const CD = (verdict, objections) => ({ verdict, objections, conformant: true, violations: [] });

test("decideRound table: every verdict × mode × level returns the §4.1 action", () => {
  const plateau = new Map([[1, { verdict: "revise", objections: [o("QA", "minor")] }], [2, { verdict: "revise", objections: [o("QA", "minor")] }]]);
  const cases = [
    // [verdict, objections, mode, level, records?, capLimit, want]
    ["approve", [], "interactive", null, null, 5, "approve"],
    ["approve", [], "autonomous", "L4", null, 5, "approve"],
    ["needs-human", [o("QA", "blocker")], "autonomous", "L3", null, 5, "park"],
    ["unavailable", [o("QA", "major")], "interactive", "L4", null, 5, "surface-outage"],
    ["unavailable", [o("QA", "major")], "autonomous", null, null, 5, "retry-outage"],
    ["unavailable", [o("QA", "major")], "autonomous", null, null, 5, "hold-outage", { retryLimit: 0 }],
    ["reject-approach", [o("methodology", "major")], "interactive", "L4", null, 5, "park"],
    ["reject-approach", [o("methodology", "major")], "autonomous", "L3", null, 5, "park"],
    ["reject-approach", [o("methodology", "major")], "autonomous", "L4", null, 5, "re-slice"],
    ["reject-approach", [o("QA", "major")], "autonomous", "L4", null, 5, "fix-and-rerun"],
    ["revise", [o("QA", "minor")], "interactive", null, null, 5, "fix-and-rerun"],
    ["revise", [o("QA", "minor")], "interactive", "L4", plateau, 1, "park"],
    ["revise", [o("QA", "minor")], "autonomous", null, plateau, 1, "park"],
    ["revise", [o("QA", "minor")], "autonomous", "L3", plateau, 1, "judge"],
    ["revise", [o("QA", "minor")], "autonomous", "L4", plateau, 1, "judge"],
  ];
  for (const [verdict, objections, mode, level, records, capLimit, want, over = {}] of cases) {
    const n = records ? 2 : 1;
    const d = srr.decideRound(inputs(CD(verdict, objections), { n, mode, level, capLimit, ...(records ? { records } : {}), ...over }));
    assert.equal(d.action, want, `${verdict} ${mode} ${level} cap ${capLimit}`);
  }
});

test("mode parity: interactive and autonomous decide identically except for outage and judge actions", () => {
  const verdicts = [["approve", []], ["needs-human", [o("QA", "major")]], ["revise", [o("QA", "minor")]], ["reject-approach", [o("methodology", "major")]]];
  for (const [v, objs] of verdicts) {
    const a = srr.decideRound(inputs(CD(v, objs), { mode: "interactive" }));
    const b = srr.decideRound(inputs(CD(v, objs), { mode: "autonomous" }));
    assert.deepEqual(a, b, v);
  }
});

test("park causes: every §4.3 round cause is produced as an exact string", () => {
  const causes = new Set();
  const add = (r) => { if (r.cause) causes.add(r.cause.replace(/ — .*| \d+: .*|; design-lens.*/, "")); };
  add(srr.decideRound(inputs(CD("needs-human", [o("QA", "major")]))));
  add(srr.decideRound(inputs(CD("reject-approach", [o("methodology", "major")]))));
  add(srr.decideRound(inputs(CD("reject-approach", [o("bogus", "major")]))));
  for (const want of ["spec-review needs-human", "spec-review reject-approach (methodology at major or above)", "spec-review route failed (exit 2)"]) {
    assert.ok([...causes].some((c) => c.startsWith(want)), `${want} in ${JSON.stringify([...causes])}`);
  }
  assert.equal(srr.CAUSE.contract1, "spec-review contract not satisfied (exit 1)");
  assert.equal(srr.CAUSE.contract2, "spec-review contract not satisfied (exit 2)");
});

// --- Corpus replay (§4.5) ---

test("corpus replay: every historical round re-records identically and churn and convergence match the standalone CLIs", () => {
  const dirs = readdirSync(CORPUS).sort();
  assert.ok(dirs.length >= 12, `need >= 12 corpus dirs, have ${dirs.length}`);
  const seen = { churn: false, cap: false, outage: false, plot: false };
  const pinned = new Map([
    ["FAFF-1014 round 2", { churn: true, parking: ["architectural"] }],
    ["FAFF-1058 round 2", { churn: false, minorOnlyNew: true }],
    ["FAFF-1112 round 3", { churn: false, minorOnlyNew: true }],
  ]);
  const pinSeen = new Set();
  for (const name of dirs) {
    const src = join(CORPUS, name);
    const ns = readdirSync(src).map((f) => /^round-(\d+)\.json$/.exec(f)).filter(Boolean).map((m) => Number(m[1])).sort((a, b) => a - b);
    for (const k of ns.filter((n) => n >= 2)) {
      const fx = scratch();
      for (const n of ns.filter((n) => n < k)) cpSync(join(src, `round-${n}.json`), join(fx.dir, `round-${n}.json`));
      let ws = 1;
      if (existsSync(join(src, "window.json"))) {
        const w = readJson(join(src, "window.json")).window_start;
        if (Number.isInteger(w) && w <= k) { cpSync(join(src, "window.json"), join(fx.dir, "window.json")); ws = w; }
      }
      const orig = readJson(join(src, `round-${k}.json`));
      const { code, res } = round(fx, block(orig), { appetite: "medium" });
      const where = `${name} round ${k}`;
      assert.equal(code, 0, where);
      assert.deepEqual(readJson(join(fx.dir, `round-${k}.json`)), orig, `${where}: written record`);
      const pin = pinned.get(where);
      if (pin) {
        pinSeen.add(where);
        assert.equal(res.churn.churn, pin.churn, `${where}: churn`);
        if (pin.parking) assert.deepEqual(res.churn.parking_lenses, pin.parking, `${where}: parking lenses`);
        if (pin.minorOnlyNew) {
          assert.ok(res.churn.new_lenses.length > 0, `${where}: a new lens`);
          assert.deepEqual(res.churn.parking_lenses, [], `${where}: minor-only new lens`);
        }
      }
      if (res.churn !== null) {
        const prevs = ns.filter((n) => n < k && n >= ws).flatMap((n) => ["--prev", join(src, `round-${n}.json`)]);
        const c = cli(["spec-review-churn", ...prevs, "--curr", join(src, `round-${k}.json`)]);
        assert.deepEqual(res.churn, c.res, `${where}: churn`);
        if (res.churn.churn) seen.churn = true;
      }
      if (res.convergence !== null) {
        const c = cli(["spec-review-convergence", "--dir", fx.dir, "--window-start", String(ws)]);
        assert.deepEqual(res.convergence, c.res, `${where}: convergence`);
        seen.cap = true;
      }
      if (/outage/.test(res.action)) seen.outage = true;
      if (res.cause && res.cause.includes("faff-plot")) seen.plot = true;
    }
  }
  assert.deepEqual(seen, { churn: true, cap: true, outage: true, plot: true });
  assert.deepEqual([...pinSeen].sort(), [...pinned.keys()].sort(), "every pinned corpus round was replayed");
});

test("FAFF-1014 round 2 parks on churn naming architectural", () => {
  const src = join(CORPUS, "FAFF-1014");
  const fx = scratch();
  cpSync(join(src, "round-1.json"), join(fx.dir, "round-1.json"));
  const { res } = round(fx, block(readJson(join(src, "round-2.json"))), { appetite: "medium", mode: "interactive" });
  assert.equal(res.action, "park");
  assert.equal(res.cause, "spec-review churn detected — new objecting lens(es) since round 1: architectural");
});

test("revisable methodology rejection keeps its objection and runs another full review", () => {
  const fx = scratch();
  const objection = o("methodology", "major", { remediation: "revise-spec", claim: "missing dependency link" });
  const { code, res, stderr } = round(fx, block(rec("reject-approach", [objection])), { mode: "interactive" });
  assert.equal(code, 0, stderr);
  assert.equal(res.verdict, "reject-approach");
  assert.equal(res.action, "fix-and-rerun");
  assert.deepEqual(readJson(join(fx.dir, "round-1.json")).objections, [objection]);
});

// --- FAFF-1576: churn compares with every earlier round in the window ---

test("FAFF-1559 sequence: a lens quiet for one round that objects again is not churn", () => {
  const fx = scratch({
    1: rec("revise", [o("architectural", "minor"), o("infosec", "minor"), o("QA", "minor")]),
    2: rec("revise", [o("architectural", "minor"), o("infosec", "minor")]),
  });
  const { code, res } = round(fx, block(rec("revise", [o("architectural", "minor"), o("infosec", "minor"), o("QA", "minor")])), { appetite: "high" });
  assert.equal(code, 0);
  assert.equal(res.action, "fix-and-rerun");
  assert.equal(res.churn.churn, false);
  assert.deepEqual(res.churn.prev_lenses, ["QA", "architectural", "infosec"]);
});

test("a lens objecting for the first time in the window with minors only continues, naming it in new_lenses", () => {
  const fx = scratch({ 1: REVISE_ARCH, 2: REVISE_ARCH });
  const { res } = round(fx, block(rec("revise", [o("architectural", "minor"), o("infosec", "minor")])), { appetite: "high" });
  assert.equal(res.action, "fix-and-rerun");
  assert.deepEqual(res.churn.new_lenses, ["infosec"]);
  assert.deepEqual(res.churn.parking_lenses, []);
});

test("a lens objecting for the first time in the window with a major still parks, naming the latest earlier round", () => {
  const fx = scratch({ 1: REVISE_ARCH, 2: REVISE_ARCH });
  const { res } = round(fx, block(rec("revise", [o("architectural", "minor"), o("infosec", "major")])), { appetite: "high" });
  assert.equal(res.action, "park");
  assert.equal(res.cause, "spec-review churn detected — new objecting lens(es) since round 2: infosec");
});

test("two first-time lenses with majors are named sorted by code point", () => {
  const fx = scratch({ 1: REVISE_ARCH, 2: REVISE_ARCH });
  const { res } = round(fx, block(rec("revise", [o("architectural", "minor"), o("infosec", "major"), o("QA", "blocker")])), { appetite: "high" });
  assert.equal(res.action, "park");
  assert.equal(res.cause, "spec-review churn detected — new objecting lens(es) since round 2: QA, infosec");
});

test("two first-time lenses with minors only continue and are both listed in new_lenses", () => {
  const fx = scratch({ 1: REVISE_ARCH, 2: REVISE_ARCH });
  const { res } = round(fx, block(rec("revise", [o("architectural", "minor"), o("infosec", "minor"), o("QA", "minor")])), { appetite: "high" });
  assert.equal(res.action, "fix-and-rerun");
  assert.deepEqual(res.churn.new_lenses, ["QA", "infosec"]);
  assert.deepEqual(res.churn.parking_lenses, []);
});

test("a lens that objected only before window_start is new and, with minors only, continues", () => {
  const fx = scratch(
    { 1: rec("revise", [o("QA", "minor")]), 3: REVISE_ARCH },
    { "window.json": { window_start: 3 } },
  );
  const { res } = round(fx, block(rec("revise", [o("architectural", "minor"), o("QA", "minor")])), { appetite: "high" });
  assert.equal(res.action, "fix-and-rerun");
  assert.deepEqual(res.churn.new_lenses, ["QA"]);
  assert.deepEqual(res.churn.parking_lenses, []);
  assert.deepEqual(res.churn.prev_lenses, ["architectural"]);
});

test("a lens that objected only before window_start is new and, with a major, parks", () => {
  const fx = scratch(
    { 1: rec("revise", [o("QA", "minor")]), 3: REVISE_ARCH },
    { "window.json": { window_start: 3 } },
  );
  const { res } = round(fx, block(rec("revise", [o("architectural", "minor"), o("QA", "major")])), { appetite: "high" });
  assert.equal(res.action, "park");
  assert.deepEqual(res.churn.new_lenses, ["QA"]);
  assert.deepEqual(res.churn.parking_lenses, ["QA"]);
  assert.deepEqual(res.churn.prev_lenses, ["architectural"]);
});

test("a down lens in an unavailable earlier round is not an earlier objection (minors only continue)", () => {
  const fx = scratch({
    1: rec("revise", [o("architectural", "minor", { claim: "c" })]),
    2: rec("unavailable", [o("infosec", "minor")]),
  });
  const { res } = round(fx, block(rec("revise", [o("architectural", "minor", { claim: "c" }), o("infosec", "minor", { claim: "c" })])), { appetite: "high" });
  assert.equal(res.action, "fix-and-rerun");
  assert.deepEqual(res.churn.new_lenses, ["infosec"]);
});

test("a down lens in an unavailable earlier round is not an earlier objection (a major parks)", () => {
  const fx = scratch({
    1: rec("revise", [o("architectural", "minor", { claim: "c" })]),
    2: rec("unavailable", [o("infosec", "minor")]),
  });
  const { res } = round(fx, block(rec("revise", [o("architectural", "minor", { claim: "c" }), o("infosec", "major", { claim: "c" })])), { appetite: "high" });
  assert.equal(res.action, "park");
  assert.deepEqual(res.churn.new_lenses, ["infosec"]);
  assert.deepEqual(res.churn.parking_lenses, ["infosec"]);
});

// --- FAFF-1650: a lens new to the window stops the review only with a major or a blocker ---

test("a minor-only new lens at L4 continues with fix-and-rerun, not the judge", () => {
  const fx = scratch({ 1: rec("revise", [o("architectural", "minor")]) });
  const { res } = round(fx, block(rec("revise", [o("QA", "minor")])), { "run-dir": runDirAt(fx.root, "L4") });
  assert.equal(res.action, "fix-and-rerun");
  assert.deepEqual(res.churn.new_lenses, ["QA"]);
  assert.deepEqual(res.churn.parking_lenses, []);
});

test("a new lens with a blocker goes to the judge at L3, naming the lens", () => {
  const fx = scratch({ 1: rec("revise", [o("architectural", "minor")]) });
  const { res } = round(fx, block(rec("revise", [o("QA", "blocker")])), { "run-dir": runDirAt(fx.root, "L3") });
  assert.equal(res.action, "judge");
  assert.match(res.cause, /new objecting lens\(es\) since round 1: QA$/);
});

test("a new lens with a blocker goes to the judge at L4, naming the lens", () => {
  const fx = scratch({ 1: rec("revise", [o("architectural", "minor")]) });
  const { res } = round(fx, block(rec("revise", [o("QA", "blocker")])), { "run-dir": runDirAt(fx.root, "L4") });
  assert.equal(res.action, "judge");
  assert.match(res.cause, /new objecting lens\(es\) since round 1: QA$/);
});

test("scenario: a minor QA new lens beside a repeated minor architectural objection is fix-and-rerun in interactive mode", () => {
  const fx = scratch({ 1: rec("revise", [o("architectural", "minor"), o("architectural", "minor")]) });
  const { res } = round(fx, block(rec("revise", [o("architectural", "minor"), o("QA", "minor")])), { mode: "interactive", appetite: "high" });
  assert.equal(res.action, "fix-and-rerun");
  assert.equal(res.churn.churn, false);
  assert.deepEqual(res.churn.new_lenses, ["QA"]);
  assert.deepEqual(res.churn.parking_lenses, []);
});

test("scenario: a major infosec new lens parks with a cause that names only infosec, though QA and architectural are also there", () => {
  const fx = scratch({ 1: rec("revise", [o("QA", "minor")]) });
  const { res } = round(fx, block(rec("revise", [o("architectural", "minor"), o("infosec", "major")])), { mode: "interactive", appetite: "high" });
  assert.equal(res.action, "park");
  assert.equal(res.cause, "spec-review churn detected — new objecting lens(es) since round 1: infosec");
});

test("a round with one parking lens and one minor-only new lens names only the parking lens", () => {
  const fx = scratch({ 1: rec("revise", [o("architectural", "minor")]) });
  const { res } = round(fx, block(rec("revise", [o("QA", "minor"), o("infosec", "major")])), { mode: "interactive" });
  assert.equal(res.action, "park");
  assert.equal(res.cause, "spec-review churn detected \u2014 new objecting lens(es) since round 1: infosec");
  assert.deepEqual(res.churn.new_lenses, ["QA", "infosec"]);
  assert.deepEqual(res.churn.parking_lenses, ["infosec"]);
});

test("scenario: a minor-only new lens at L3 is fix-and-rerun", () => {
  const fx = scratch({ 1: rec("revise", [o("architectural", "minor")]) });
  const { res } = round(fx, block(rec("revise", [o("QA", "minor")])), { "run-dir": runDirAt(fx.root, "L3") });
  assert.equal(res.action, "fix-and-rerun");
});

test("scenario: a blocker QA new lens at L3 goes to the judge and the cause names QA", () => {
  const fx = scratch({ 1: rec("revise", [o("architectural", "minor")]) });
  const { res } = round(fx, block(rec("revise", [o("QA", "blocker")])), { "run-dir": runDirAt(fx.root, "L3") });
  assert.equal(res.action, "judge");
  assert.match(res.cause, /QA/);
});

test("holdout scenario: a minor-only new lens at the cap parks on the cap, not on churn", () => {
  const fx = scratch({ 1: rec("revise", [o("architectural", "minor")]) });
  const { res } = round(fx, block(rec("revise", [o("architectural", "minor"), o("methodology", "minor")])), { mode: "interactive", appetite: "low" });
  assert.equal(res.action, "park");
  assert.equal(res.cause, "spec-review loop cap reached \u2014 revise");
  assert.equal(res.churn.churn, false);
  assert.deepEqual(res.churn.new_lenses, ["methodology"]);
});

// --- FAFF-1650 replay of the recorded churn parks (the merge gate) ---

const PARK_CASES = readJson(join(PARKS, "cases.json"));

test("replay fixture: the parks directory holds one directory per source and 30 cases", () => {
  assert.equal(PARK_CASES.cases.length, 30);
  assert.equal(Object.keys(PARK_CASES.sources).length, 15);
  for (const [ticket, files] of Object.entries(PARK_CASES.sources)) {
    const rounds = readdirSync(join(PARKS, ticket)).filter((f) => /^round-\d+\.json$/.test(f)).sort();
    assert.deepEqual(rounds.sort(), Object.keys(files).sort(), `${ticket}: reduced rounds match the recorded sources`);
    for (const f of rounds) assert.notEqual(readJson(join(PARKS, ticket, f)).verdict, "unavailable", `${ticket} ${f}`);
    for (const [f, digest] of Object.entries(files)) assert.match(digest, /^[0-9a-f]{64}$/, `${ticket} ${f}: sha256 of the source`);
  }
});

test("replay fixture: every reduced round matches the summary faff wrote at the time", () => {
  const sevRank = { blocker: 3, major: 2, minor: 1 };
  for (const ticket of Object.keys(PARK_CASES.sources)) {
    const dir = join(PARKS, ticket);
    const summaries = readdirSync(dir).filter((f) => /^summary-\d+\.json$/.test(f));
    assert.equal(summaries.length, Object.keys(PARK_CASES.sources[ticket]).length, `${ticket}: one summary per round`);
    for (const f of summaries) {
      const k = /^summary-(\d+)\.json$/.exec(f)[1];
      const summary = readJson(join(dir, f));
      const { objections } = readJson(join(dir, `round-${k}.json`));
      const counts = { blocker: 0, major: 0, minor: 0 };
      for (const ob of objections) counts[ob.severity] += 1;
      let max = null;
      for (const ob of objections) if (max === null || sevRank[ob.severity] > sevRank[max]) max = ob.severity;
      assert.deepEqual(summary.counts, counts, `${ticket} round ${k}: counts`);
      assert.equal(summary.max_severity, max, `${ticket} round ${k}: max_severity`);
      assert.deepEqual(summary.lenses, [...new Set(objections.map((ob) => ob.lens))].sort(), `${ticket} round ${k}: lenses`);
    }
  }
});

function replayRow(c, level) {
  const fx = scratch();
  const src = join(PARKS, c.ticket);
  for (let n = 1; n < c.round; n++) cpSync(join(src, `round-${n}.json`), join(fx.dir, `round-${n}.json`));
  writeFileSync(join(fx.dir, "window.json"), JSON.stringify({ window_start: c.window_start }));
  writeFileSync(join(fx.dir, "cap-reset.json"), JSON.stringify({ from_round: c.window_start, reason: "human-unpark", after_decision: c.round - 1, ts: "2027-01-02T00:00:00.000Z" }));
  const flags = level ? { "run-dir": runDirAt(fx.root, level) } : { mode: "interactive" };
  return round(fx, block(readJson(join(src, `round-${c.round}.json`))), { appetite: "high", ...flags });
}

for (const c of PARK_CASES.cases) {
  test(`replay ${c.ticket} round ${c.round}: interactive ${c.interactive}, L3 ${c.l3}, new ${c.new_lenses.join(",") || "none"}, parking ${c.parking_lenses.join(",") || "none"}`, () => {
    const a = replayRow(c, null);
    assert.equal(a.code, 0, a.stderr);
    assert.equal(a.res.action, c.interactive);
    assert.deepEqual([...a.res.churn.new_lenses].sort(), [...c.new_lenses].sort());
    assert.deepEqual([...a.res.churn.parking_lenses].sort(), [...c.parking_lenses].sort());
    if (c.park_cause === "churn") assert.match(a.res.cause, /^spec-review churn detected /);
    if (c.park_cause === "cap") assert.match(a.res.cause, /^spec-review loop cap reached /);
    const b = replayRow(c, "L3");
    assert.equal(b.code, 0, b.stderr);
    assert.equal(b.res.action, c.l3);
  });
}
