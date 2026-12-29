// FAFF-245 — the `faff prdr` subcommand: the product-axis DECISION record (PRD content,
// ADR mechanics). Deterministic mechanics over docs/prdr/NNNN-slug.md (path / new / list /
// supersede / validate). Globally-numbered + immutable + supersedable; lean presence-only
// validate (the four body sections exist, never their content). `supersede` is a pure
// mechanical linker (no actor/authority — that is FAFF-255). Reuses the ADR machinery verbatim.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, rmSync, readdirSync, chmodSync, appendFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..");
const BIN = join(REPO, "plugin", "skills", "faff", "bin", "faff");
const require = createRequire(import.meta.url);
const { PRDR_SECTIONS, cmdPrdr, landPathAllowed, listPrdrs, parsePrdrRecord, prdrAccept, prdrGitTier, prdrLand, prdrNextNumber, prdrRenumber, prdrTemplate, prdrValidate, setPrdrDodVerdict } = require("../plugin/skills/faff/bin/lib/prdr.js");
const { recordSupersede, recordSupersededBy } = require("../plugin/skills/faff/bin/lib/adr.js");
const { resolvePrdrDocsPath } = require("../plugin/skills/faff/bin/lib/config.js");
const { computePrdCoverage, computePrdCoverageVerdict, computePrdDistance, computePrdrAdmission, computePrdrAdmissionVerdict, computePrdrYagni, computePrdrYagniVerdict, contractPrdDistance } = require("../plugin/skills/faff/bin/lib/contract-defs.js");
const { landBaseFfOnly } = require("../plugin/skills/faff/bin/lib/merge-gate.js");

const run = (args, cwd = REPO) => spawnSync(process.execPath, [BIN, "prdr", ...args], { cwd, encoding: "utf8" });

// A temp repo root with a docs/ dir (so the default resolver lands on docs/prdr) + optional fixtures.
function tmpRepo(prdrs = {}) {
  const root = mkdtempSync(join(tmpdir(), "faff-prdr-it-"));
  const dir = join(root, "docs", "prdr");
  mkdirSync(dir, { recursive: true });
  for (const [name, body] of Object.entries(prdrs)) writeFileSync(join(dir, name), body);
  return root;
}
const validPrdr = (num, slug, status = "Proposed", provenance = "human") =>
  `# PRDR ${num} — ${slug}\n\n- **Status:** ${status}\n- **Provenance:** ${provenance}\n- **Date:** 2026-06-27\n- **Container:** portal\n- **PRD-goal:** ship the booking flow\n\n## Context\nx\n\n## Decision\ny\n\n## Scope\nz\n\n## Definition of done\nw\n`;

// In-process cases. They call functions directly, from prdr.js and from the modules it uses
// (adr.js, config.js, contract-defs.js and merge-gate.js), where the other tests in this file spawn
// the real entrypoint. A test that needs files builds its own temp root and removes it afterwards.
const git = (root, a) => spawnSync("git", ["-C", root, ...a], { encoding: "utf8" });
const gitOut = (root, a) => { const r = git(root, a); return r.status === 0 ? (r.stdout || "").trim() : null; };

// An empty docs/prdr under a fresh root, with a writer for template records.
function prdrRoot(t) {
  const tmp = mkdtempSync(join(tmpdir(), "faff-prdr-"));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const dir = join(tmp, "docs", "prdr");
  mkdirSync(dir, { recursive: true });
  const mk = (num, slug, opts = {}) => writeFileSync(join(dir, `${num}-${slug}.md`),
    prdrTemplate({ num, title: opts.title || slug, date: "2026-06-27", container: opts.container || "portal", prdGoal: opts.prdGoal || "ship the booking flow", provenance: opts.provenance || "human", status: opts.status }));
  return { tmp, dir, mk };
}

// resolver
test("resolver default docs/prdr", (t) => {
  const { tmp } = prdrRoot(t);
  assert.equal(resolvePrdrDocsPath(tmp, {}, false), "docs/prdr");
});

test("resolver honours config", (t) => {
  const { tmp } = prdrRoot(t);
  assert.equal(resolvePrdrDocsPath(tmp, { tracking: { prdr_docs_path: "x/y/" } }, false), "x/y");
});

test("empty next-number → 0001", (t) => {
  const { dir } = prdrRoot(t);
  assert.equal(prdrNextNumber(dir), "0001");
});

// new template: full metadata + four sections, listed + parsed
test("new file listed + parsed", (t) => {
  const { dir, mk } = prdrRoot(t);
  mk("0001", "booking-flow");
  const l1 = listPrdrs(dir);
  assert.equal(l1.length, 1);
  assert.equal(l1[0].container, "portal");
  assert.equal(l1[0].provenance, "human");
  assert.equal(l1[0].prd_goal, "ship the booking flow");
});

test("template carries the four sections", () => {
  const tpl = prdrTemplate({ num: "0009", title: "T", date: "2026-06-27", container: "c", prdGoal: "g", provenance: "loop" });
  assert.ok(PRDR_SECTIONS.every((s) => new RegExp(`^##\\s+${s}\\s*$`, "mi").test(tpl)));
  assert.match(tpl, /\*\*Provenance:\*\* loop/);
});

test("next-number after 0001 → 0002", (t) => {
  const { dir, mk } = prdrRoot(t);
  mk("0001", "booking-flow");
  assert.equal(prdrNextNumber(dir), "0002");
});

test("validate clean", (t) => {
  const { dir, mk } = prdrRoot(t);
  mk("0001", "booking-flow");
  assert.equal(prdrValidate(dir).length, 0);
});

// presence-only: a _TODO_ DoD (template default) passes (P2)
test("a vacuous _TODO_ DoD still validates (presence-only)", (t) => {
  const { dir, mk } = prdrRoot(t);
  mk("0001", "booking-flow");
  assert.equal(prdrValidate(dir).length, 0);
});

// FAFF-850: a PRESENT-BUT-BLANK PRD-goals field reads back empty (not the following heading),
// which re-activates the missing-goal guard the phantom next-line value used to defeat.
function blankGoalRoot(t) {
  const { dir, mk } = prdrRoot(t);
  mk("0001", "booking-flow");
  writeFileSync(join(dir, "0003-blankgoal.md"),
    "# PRDR 0003 — blankgoal\n\n- **Status:** Proposed\n- **Provenance:** loop\n- **Date:** 2026-06-27\n- **Container:** portal\n- **PRD-goals:** \n\n## Context\nx\n\n## Decision\ny\n\n## Scope\nz\n\n## Definition of done\nw\n");
  return dir;
}

test("FAFF-850: blank PRD-goals yields prd_goals [] and prd_goal ''", (t) => {
  const dir = blankGoalRoot(t);
  const bg = listPrdrs(dir).find((p) => p.num === "0003");
  assert.equal(bg.prd_goals.length, 0);
  assert.equal(bg.prd_goal, "");
});

test("FAFF-850: blank PRD-goals is not captured as '## Context'", (t) => {
  const dir = blankGoalRoot(t);
  const bg = listPrdrs(dir).find((p) => p.num === "0003");
  assert.notEqual(bg.prd_goal, "## Context");
});

test("FAFF-850: re-activated goal guard flags the blank-goal PRDR", (t) => {
  const dir = blankGoalRoot(t);
  assert.ok(prdrValidate(dir).some((p) => /0003-blankgoal\.md: missing PRD-goal\(s\) citation field/.test(p)));
});

// missing-section flagged
test("missing '## Definition of done' flagged", (t) => {
  const { dir, mk } = prdrRoot(t);
  mk("0001", "booking-flow");
  writeFileSync(join(dir, "0002-nodod.md"), "# PRDR 0002 — nodod\n\n- **Status:** Proposed\n- **Provenance:** loop\n- **Date:** 2026-06-27\n- **Container:** portal\n- **PRD-goal:** g\n\n## Context\nx\n## Decision\ny\n## Scope\nz\n");
  assert.ok(prdrValidate(dir).some((p) => /missing "## Definition of done"/.test(p)));
});

// bad provenance flagged
test("bad Provenance flagged", (t) => {
  const { dir, mk } = prdrRoot(t);
  mk("0001", "booking-flow");
  writeFileSync(join(dir, "0002-badprov.md"), "# PRDR 0002 — badprov\n\n- **Status:** Proposed\n- **Provenance:** robot\n- **Date:** 2026-06-27\n- **Container:** portal\n- **PRD-goal:** g\n\n## Context\nx\n\n## Decision\ny\n\n## Scope\nz\n\n## Definition of done\nw\n");
  assert.ok(prdrValidate(dir).some((p) => /Provenance .* must be one of/.test(p)));
});

// supersession via the shared writer: 0001 superseded by 0002 is the state each of the next seven cases starts from
function supersededPair(t) {
  const { tmp, dir, mk } = prdrRoot(t);
  mk("0001", "booking-flow");
  mk("0002", "booking-flow-v2", { title: "booking flow v2" });
  const sup = recordSupersede(dir, tmp, listPrdrs(dir), "0001", "0002", "PRDR");
  return { tmp, dir, sup };
}

test("supersede returns code 0", (t) => {
  const { sup } = supersededPair(t);
  assert.equal(sup.code, 0);
});

test("OLD marked Superseded by PRDR-0002", (t) => {
  const { dir } = supersededPair(t);
  assert.match(readFileSync(join(dir, "0001-booking-flow.md"), "utf8"), /\*\*Status:\*\* Superseded by PRDR-0002/);
});

test("NEW marked Supersedes PRDR-0001", (t) => {
  const { dir } = supersededPair(t);
  assert.match(readFileSync(join(dir, "0002-booking-flow-v2.md"), "utf8"), /\*\*Supersedes:\*\* PRDR-0001/);
});

test("symmetric supersession validates clean", (t) => {
  const { dir } = supersededPair(t);
  assert.equal(prdrValidate(dir).length, 0);
});

test("double-supersede refused", (t) => {
  const { tmp, dir } = supersededPair(t);
  assert.notEqual(recordSupersede(dir, tmp, listPrdrs(dir), "0001", "0002", "PRDR").code, 0);
});

test("self-supersede refused", (t) => {
  const { tmp, dir } = supersededPair(t);
  assert.notEqual(recordSupersede(dir, tmp, listPrdrs(dir), "0002", "0002", "PRDR").code, 0);
});

// --live excludes the superseded record
test("--live excludes superseded", (t) => {
  const { dir } = supersededPair(t);
  const live = listPrdrs(dir).filter((p) => !recordSupersededBy(p.status, "PRDR"));
  assert.equal(live.length, 1);
  assert.equal(live[0].num, "0002");
});

// --- admit gate (FAFF-255): the pure two-gate producer (no fs needed). ---
const adm = (opts) => computePrdrAdmissionVerdict({ thrashMax: 3, ...opts });

test("loop→loop, gates pass → admit", () => {
  assert.equal(adm({ actor: "loop", supersedesProvenance: "loop" }).disposition, "admit");
});

test("loop→human → propose-only (needs ratification)", () => {
  assert.equal(adm({ actor: "loop", supersedesProvenance: "human" }).disposition, "propose-only");
});

test("human→human → admit (human is the encloser)", () => {
  assert.equal(adm({ actor: "human", supersedesProvenance: "human" }).disposition, "admit");
});

test("inner-loop self-supersede → reject (by-level)", () => {
  const v = adm({ actor: "loop", supersedesProvenance: "loop", self: true });
  assert.equal(v.disposition, "reject");
  assert.equal(v.authority.by_level, "violation");
});

test("new-capability + 256 absent → reject (fail-safe, no gold-plating)", () => {
  const v = adm({ actor: "loop", supersedesProvenance: "none", newCapability: true });
  assert.equal(v.disposition, "reject");
  assert.equal(v.upper.admit, false);
});

test("like-for-like + 256 absent → upper admits (fail-safe)", () => {
  assert.equal(adm({ actor: "loop", supersedesProvenance: "loop" }).upper.admit, true);
});

test("drops-last-goal + 257 absent → reject (coverage, no silent abandonment)", () => {
  const v = adm({ actor: "loop", supersedesProvenance: "loop", dropsLastGoal: true });
  assert.equal(v.disposition, "reject");
  assert.equal(v.lower.covered, false);
});

test("ratchet breach (lineage ≥ thrash_max) → reject + breached", () => {
  const v = adm({ actor: "loop", supersedesProvenance: "loop", lineageSupersessions: 3 });
  assert.equal(v.disposition, "reject");
  assert.equal(v.ratchet.breached, true);
});

test("under thrash_max → not breached", () => {
  assert.equal(adm({ actor: "loop", supersedesProvenance: "loop", lineageSupersessions: 2 }).ratchet.breached, false);
});

test("explicit --upper admit:false → reject", () => {
  assert.equal(adm({ actor: "loop", supersedesProvenance: "loop", upper: { admit: false, reason: "yagni" } }).disposition, "reject");
});

test("explicit --lower covered:false → reject", () => {
  assert.equal(adm({ actor: "loop", supersedesProvenance: "loop", lower: { covered: false, uncovered_goals: ["g"] } }).disposition, "reject");
});

test("hard violation beats propose-only (loop→human + self → reject)", () => {
  assert.equal(adm({ actor: "loop", supersedesProvenance: "human", self: true }).disposition, "reject");
});

test("every produced verdict is contract-conformant", () => {
  for (const d of ["admit", "propose-only", "reject"]) {
    const v = adm({ actor: "loop", supersedesProvenance: d === "propose-only" ? "human" : "loop", self: d === "reject" });
    assert.equal(computePrdrAdmission(v).contractData.conformant, true, d);
    assert.equal(v.disposition, d);
  }
});

// --- FAFF-256: the upper (YAGNI) gate producer ---
const yag = (opts) => computePrdrYagniVerdict({ prdGoal: "ship booking", prdGoals: ["ship booking", "reduce no-shows"], proposalVerdict: "admit", challenge: "survived", ...opts });

test("trace + propose-admit + survived → admit", () => {
  assert.equal(yag({}).admit, true);
});

test("no trace → reject, no slot needed", () => {
  const v = yag({ prdGoal: "gold-plate the dashboard" });
  assert.equal(v.admit, false);
  assert.equal(v.trace_to_goal, false);
  assert.match(v.reason, /no PRD-goal trace/);
});

test("empty prd_goal → reject (trace)", () => {
  assert.equal(yag({ prdGoal: "" }).admit, false);
});

test("methodology proposes reject → conservative reject", () => {
  const v = yag({ proposalVerdict: "reject", proposalReason: "unwarranted" });
  assert.equal(v.admit, false);
  assert.match(v.reason, /conservative reject/);
});

test("adversarial overturns → conservative reject", () => {
  const v = yag({ challenge: "overturned", challengeReason: "gold-plating" });
  assert.equal(v.admit, false);
  assert.match(v.reason, /overturned/);
});

test("Phase-2 did not conclude (challenge omitted) → conservative reject", () => {
  const v = yag({ challenge: undefined });
  assert.equal(v.admit, false);
  assert.equal(v.challenge.ran, false);
  assert.match(v.reason, /did not conclude/);
});

test("grounding advisory; absent never blocks admit", () => {
  assert.equal(yag({ groundingPresent: false }).admit, true);
});

test("grounding present is shape-carried", () => {
  assert.equal(yag({ groundingPresent: true }).grounding_present, true);
});

test("verdict emits 255's upper shape {admit,reason}", () => {
  const v = yag({});
  assert.equal(typeof v.admit, "boolean");
  assert.equal(typeof v.reason, "string");
});

test("unknown proposal verdict coerces to reject (producer side)", () => {
  assert.equal(yag({ proposalVerdict: "maybe" }).admit, false);
});

test("absent Phase-1 proposal → honest conservative reject (not 'methodology proposed reject')", () => {
  const v = yag({ proposalVerdict: undefined });
  assert.equal(v.admit, false);
  assert.match(v.reason, /no methodology \(Phase-1\) proposal supplied/);
});

test("explicit methodology reject keeps its own distinct reason", () => {
  const v = yag({ proposalVerdict: "reject", proposalReason: "off-mission" });
  assert.equal(v.admit, false);
  assert.match(v.reason, /methodology proposed reject/);
});

test("every produced yagni verdict is contract-conformant", () => {
  for (const v of [
    yag({}),
    yag({ prdGoal: "nope" }),
    yag({ proposalVerdict: "reject", proposalReason: "x" }),
    yag({ challenge: "overturned", challengeReason: "x" }),
    yag({ challenge: undefined }),
  ]) {
    const r = computePrdrYagni(v);
    assert.equal(r.contractData.conformant, true);
    assert.ok(r.failLoud == null);
  }
});

test("admit verdict round-trips through admit --upper to admit disposition", () => {
  const up = yag({});
  const v = computePrdrAdmissionVerdict({ actor: "loop", supersedesProvenance: "loop", thrashMax: 3, upper: { admit: up.admit, reason: up.reason } });
  assert.equal(v.upper.admit, true);
  assert.equal(v.disposition, "admit");
});

test("reject verdict round-trips through admit --upper to reject disposition", () => {
  const up = yag({ challenge: "overturned" });
  const v = computePrdrAdmissionVerdict({ actor: "loop", supersedesProvenance: "loop", thrashMax: 3, upper: { admit: up.admit, reason: up.reason } });
  assert.equal(v.upper.admit, false);
  assert.equal(v.disposition, "reject");
});

// --- FAFF-815: the three-goal-set model (plural citation, over-scope vs under-citation, Q7 ground) ---
// D = declared, C = cited, V = DoD-covered. The full predicate-boundary matrix (QA/minor, Q7 risk).
// D5_GOALS is the array of the five goal names; D5 further down is the same set as JSON text.
const D5_GOALS = ["g1", "g2", "g3", "g4", "g5"];
const y815 = (opts) => computePrdrYagniVerdict({ prdGoals: D5_GOALS, proposalVerdict: "admit", challenge: "survived", ...opts });

test("815 (WHY): cite-all-five + covers-all-five + survived → admit, trace, no over-scope", () => {
  const v = y815({ prdGoal: "g1,g2,g3,g4,g5", dodCovers: D5_GOALS });
  assert.equal(v.admit, true);
  assert.equal(v.trace_to_goal, true);
  assert.equal(v.over_scope, false);
});

test("815 AC#1: under-citation + overturn(over-scope) → admit, cited_goals widened to C∪V", () => {
  const v = y815({ prdGoal: "g1", dodCovers: D5_GOALS, challenge: "overturned", challengeGround: "over-scope" });
  assert.equal(v.admit, true);
  assert.equal(v.over_scope, false);
  assert.equal(JSON.stringify([...v.cited_goals].sort()), JSON.stringify([...D5_GOALS].sort()));
});

test("815 Q7: under-citation + overturn(unserved) → conservative reject (skeptic authority preserved)", () => {
  const v = y815({ prdGoal: "g1", dodCovers: D5_GOALS, challenge: "overturned", challengeGround: "unserved" });
  assert.equal(v.admit, false);
  assert.match(v.reason, /overturned \(unserved\)/);
});

test("815 Q7: under-citation + overturn(absent ground ⇒ other) → reject", () => {
  const v = y815({ prdGoal: "g1", dodCovers: D5_GOALS, challenge: "overturned" });
  assert.equal(v.admit, false);
  assert.equal(v.challenge.ground, "other");
});

test("815 AC#3: genuine over-scope (V⊄D) + survived → reject, over_scope true, names the extra goal", () => {
  const v = y815({ prdGoal: "g1", dodCovers: ["g1", "analytics dashboard"], challenge: "survived" });
  assert.equal(v.admit, false);
  assert.equal(v.over_scope, true);
  assert.match(v.reason, /analytics dashboard/);
});

test("815: C⊇V (cites all it covers) + overturn(over-scope) → reject (nothing under-cited)", () => {
  const v = y815({ prdGoal: "g1,g2,g3,g4,g5", dodCovers: D5_GOALS, challenge: "overturned", challengeGround: "over-scope" });
  assert.equal(v.admit, false);
});

test("815 back-compat: V=∅ (--dod-covers omitted) + overturn(over-scope) → reject", () => {
  const v = y815({ prdGoal: "g1", challenge: "overturned", challengeGround: "over-scope" });
  assert.equal(v.admit, false);
  assert.equal(v.dod_covers.length, 0);
  assert.equal(v.over_scope, false);
});

test("815: V=C=D + survived → admit (clean fully-cited MVP)", () => {
  assert.equal(y815({ prdGoal: "g1,g2,g3,g4,g5", dodCovers: D5_GOALS }).admit, true);
});

test("815: empty D/C/V → reject (no trace)", () => {
  assert.equal(computePrdrYagniVerdict({ prdGoals: [], prdGoal: "", dodCovers: [], proposalVerdict: "admit", challenge: "survived" }).admit, false);
});

test("815: legacy single --prd-goal traces + admits as a 1-element set", () => {
  assert.equal(y815({ prdGoal: "g3", dodCovers: ["g3"] }).admit, true);
  assert.equal(y815({ prdGoal: "g3" }).trace_to_goal, true);
});

test("815 consumer: the under-citation admit is conformant", () => {
  const v = y815({ prdGoal: "g1", dodCovers: D5_GOALS, challenge: "overturned", challengeGround: "over-scope" });
  assert.equal(computePrdrYagni(v).contractData.conformant, true);
});

test("815 consumer: a hand-forged over-scope admit is flagged non-conformant", () => {
  const forged = { admit: true, reason: "x", trace_to_goal: true, cited_goals: ["g1"], dod_covers: ["g1", "x"], over_scope: true,
    proposal: { serves_goal: true, within_scope: true, verdict: "admit", reason: "" },
    challenge: { ran: true, overturns: false, reason: "", ground: "other" }, grounding_present: false };
  assert.equal(computePrdrYagni(forged).contractData.conformant, false);
});

test("815 coverage: union of plural prd_goals over one PRDR covers all five (AC#2)", () => {
  const v = computePrdCoverageVerdict({ prdGoals: D5_GOALS, livePrdrs: [{ id: "0001", prd_goals: D5_GOALS }] });
  assert.equal(v.covered, true);
  assert.equal(v.uncovered_goals.length, 0);
});

test("815 coverage: a legacy single prd_goal is still accepted (one goal covered)", () => {
  const v = computePrdCoverageVerdict({ prdGoals: D5_GOALS, livePrdrs: [{ id: "0001", prd_goal: "g1" }] });
  assert.equal(v.covered, false);
  assert.equal(v.uncovered_goals.length, 4);
});

test("815 parse: plural PRD-goals field + legacy PRD-goal fallback, prd_goal = prd_goals[0]", (t) => {
  const tp = mkdtempSync(join(tmpdir(), "faff-prdr-815-"));
  t.after(() => rmSync(tp, { recursive: true, force: true }));
  const dd = join(tp, "docs", "prdr"); mkdirSync(dd, { recursive: true });
  // FAFF-856: prdrTemplate now always emits the canonical JSON-array citation format, so a
  // legacy bare-comma multi-goal fixture is hand-written directly (bypassing the writer) to
  // exercise the reader's legacy-fallback path, same as the sibling 0002-legacy.md fixture.
  writeFileSync(join(dd, "0001-plural.md"), "# PRDR 0001 — plural\n\n- **Status:** Proposed\n- **Provenance:** loop\n- **Date:** 2026-08-16\n- **Container:** c\n- **PRD-goals:** g1, g2, g3\n\n## Context\nx\n\n## Decision\ny\n\n## Scope\nz\n\n## Definition of done\nw\n");
  writeFileSync(join(dd, "0002-legacy.md"), "# PRDR 0002 — legacy\n\n- **Status:** Proposed\n- **Provenance:** loop\n- **Date:** 2026-08-16\n- **Container:** c\n- **PRD-goal:** only\n\n## Context\nx\n\n## Decision\ny\n\n## Scope\nz\n\n## Definition of done\nw\n");
  const ll = listPrdrs(dd);
  const a = ll.find((p) => p.num === "0001"), b = ll.find((p) => p.num === "0002");
  assert.equal(a.prd_goals.length, 3);
  assert.equal(a.prd_goals[0], "g1");
  assert.equal(a.prd_goal, "g1");
  assert.equal(b.prd_goals.length, 1);
  assert.equal(b.prd_goals[0], "only");
  assert.equal(b.prd_goal, "only");
  assert.equal(prdrValidate(dd).length, 0);
});

// === FAFF-856: PRD-goals JSON-array storage, comma-in-goal round-trip. The four record files pile
// up in one folder, so each test writes the files that come before the one it checks. ===
const goalsRoot = (t) => {
  const tp = mkdtempSync(join(tmpdir(), "faff-prdr-856-"));
  t.after(() => rmSync(tp, { recursive: true, force: true }));
  const dd = join(tp, "docs", "prdr"); mkdirSync(dd, { recursive: true });
  return dd;
};

// Comma-in-goal round-trip: the canonical writer emits a JSON array, so a goal whose own
// text contains a comma survives write→read as exactly one element (not fragmented).
const commaGoal = "Codes survive an api container restart, proving the datastore is real.";
const writeCommaGoal = (dd) => writeFileSync(join(dd, "0001-commagoal.md"), prdrTemplate({ num: "0001", title: "commagoal", date: "2026-08-18", container: "c", prdGoal: commaGoal, provenance: "loop" }));

// Legacy bare comma-joined field still parses (no migration, ADR 0111 preserved).
const writeLegacyBare = (dd) => writeFileSync(join(dd, "0002-legacybare.md"), "# PRDR 0002 — legacybare\n\n- **Status:** Proposed\n- **Provenance:** loop\n- **Date:** 2026-08-18\n- **Container:** c\n- **PRD-goals:** g1, g2, g3\n\n## Context\nx\n\n## Decision\ny\n\n## Scope\nz\n\n## Definition of done\nw\n");

// Non-string element coercion: each JSON-array element is String()-coerced + trimmed; empty/nullish dropped.
const writeCoerce = (dd) => writeFileSync(join(dd, "0003-coerce.md"), `# PRDR 0003 — coerce\n\n- **Status:** Proposed\n- **Provenance:** loop\n- **Date:** 2026-08-18\n- **Container:** c\n- **PRD-goals:** ${JSON.stringify(["ok", 42, null, " padded "])}\n\n## Context\nx\n\n## Decision\ny\n\n## Scope\nz\n\n## Definition of done\nw\n`);

// A malformed/pathological JSON-looking value never throws; it falls back to the legacy split.
const writePathological = (dd) => writeFileSync(join(dd, "0004-pathological.md"), "# PRDR 0004 — pathological\n\n- **Status:** Proposed\n- **Provenance:** loop\n- **Date:** 2026-08-18\n- **Container:** c\n- **PRD-goals:** [\"unterminated, oops\n\n## Context\nx\n\n## Decision\ny\n\n## Scope\nz\n\n## Definition of done\nw\n");

test("856: a goal with an internal comma round-trips as ONE goal, not fragments", (t) => {
  const dd = goalsRoot(t); writeCommaGoal(dd);
  const p = listPrdrs(dd).find((x) => x.num === "0001");
  assert.equal(p.prd_goals.length, 1);
  assert.equal(p.prd_goals[0], commaGoal);
  assert.equal(p.prd_goal, commaGoal);
});

test("856: prdrTemplate emits the PRD-goals field as a JSON array", (t) => {
  const dd = goalsRoot(t); writeCommaGoal(dd);
  assert.match(readFileSync(join(dd, "0001-commagoal.md"), "utf8"), /^\s*-\s*\*\*PRD-goals:\*\*\s*\[/m);
});

test("856: legacy bare comma-joined PRD-goals still parses (no migration)", (t) => {
  const dd = goalsRoot(t); writeCommaGoal(dd); writeLegacyBare(dd);
  const p = listPrdrs(dd).find((x) => x.num === "0002");
  assert.equal(p.prd_goals.length, 3);
  assert.equal(p.prd_goals[1], "g2");
});

test("856: non-string JSON-array elements are String()-coerced + trimmed, empty/nullish dropped", (t) => {
  const dd = goalsRoot(t); writeCommaGoal(dd); writeLegacyBare(dd); writeCoerce(dd);
  const p = listPrdrs(dd).find((x) => x.num === "0003");
  assert.equal(JSON.stringify(p.prd_goals), JSON.stringify(["ok", "42", "padded"]));
});

test("856: a pathological JSON-looking PRD-goals value does not throw; falls back to legacy split", (t) => {
  const dd = goalsRoot(t); writeCommaGoal(dd); writeLegacyBare(dd); writeCoerce(dd); writePathological(dd);
  const p = listPrdrs(dd).find((x) => x.num === "0004");
  assert.ok(p != null);
  assert.ok(p.prd_goals.length > 0);
});

// `prdrValidate` stays presence-only: a malformed-format citation is NOT flagged (human tie-break).
test("856: prdrValidate does not newly flag a malformed-format citation (presence-only, unchanged)", (t) => {
  const dd = goalsRoot(t); writeCommaGoal(dd); writeLegacyBare(dd); writeCoerce(dd); writePathological(dd);
  assert.ok(!prdrValidate(dd).some((p) => /0004-pathological\.md/.test(p)));
});

// `new --prd-goals` guard: pinned to the exact coverage/yagni/distance stderr shape, verb name only differs.
{
  const newRoot = (t) => {
    const tp = mkdtempSync(join(tmpdir(), "faff-prdr-856-new-"));
    t.after(() => rmSync(tp, { recursive: true, force: true }));
    return { tp, dd: join(tp, "docs", "prdr") };
  };
  // Capture both streams: a successful `new` prints the created path to real stdout, which would
  // otherwise land in the test runner's own output.
  const capture = (t) => {
    const origErr = process.stderr.write, origOut = process.stdout.write;
    let buf = "";
    const restore = () => { process.stderr.write = origErr; process.stdout.write = origOut; };
    t.after(restore);
    process.stderr.write = (s) => { buf += s; return true; };
    process.stdout.write = () => true;
    return () => { restore(); return buf; };
  };

  test("856: new --prd-goals invalid JSON → exit 2, no record, pinned stderr", (t) => {
    const { tp, dd } = newRoot(t);
    const stop = capture(t);
    const code = cmdPrdr(["new", "T", "--container", "c", "--prd-goals", "not json", "--root", tp]);
    const err = stop();
    assert.equal(code, 2);
    assert.match(err, /faff prdr new: --prd-goals is not valid JSON:/);
    assert.ok(!existsSync(dd));
  });

  test("856: new --prd-goals valid JSON but not an array (number) → exit 2, pinned stderr", (t) => {
    const { tp, dd } = newRoot(t);
    const stop = capture(t);
    const code = cmdPrdr(["new", "T", "--container", "c", "--prd-goals", "123", "--root", tp]);
    const err = stop();
    assert.equal(code, 2);
    assert.match(err, /faff prdr new: --prd-goals must be a JSON array of strings/);
    assert.ok(!existsSync(dd));
  });

  test("856: new --prd-goals valid JSON but not an array (object) → exit 2, pinned stderr", (t) => {
    const { tp, dd } = newRoot(t);
    const stop = capture(t);
    const code = cmdPrdr(["new", "T", "--container", "c", "--prd-goals", '{"a":1}', "--root", tp]);
    const err = stop();
    assert.equal(code, 2);
    assert.match(err, /faff prdr new: --prd-goals must be a JSON array of strings/);
    assert.ok(!existsSync(dd));
  });

  test("856: new with neither --prd-goal nor --prd-goals → exit 2", (t) => {
    const { tp, dd } = newRoot(t);
    const stop = capture(t);
    const code = cmdPrdr(["new", "T", "--container", "c", "--root", tp]); // neither --prd-goal nor --prd-goals
    const err = stop();
    assert.equal(code, 2);
    assert.match(err, /--prd-goal or --prd-goals is required/);
    assert.ok(!existsSync(dd));
  });

  test("856: new --prd-goals with a valid JSON array writes a record whose goals round-trip exactly", (t) => {
    const { tp, dd } = newRoot(t);
    const stop = capture(t);
    const code = cmdPrdr(["new", "T", "--container", "c", "--prd-goals", '["g1, has a comma", "g2"]', "--root", tp]);
    stop();
    const file = existsSync(dd) ? readdirSync(dd).find((f) => /^0001-/.test(f)) : null;
    const rec = file ? listPrdrs(dd).find((p) => p.num === "0001") : null;
    assert.equal(code, 0);
    assert.ok(rec != null);
    assert.equal(rec.prd_goals.length, 2);
    assert.equal(rec.prd_goals[0], "g1, has a comma");
  });
}

// --- FAFF-257: the lower (coverage) gate + prd-satisfied roll-up producer ---
const cov = (opts) => computePrdCoverageVerdict({ prdGoals: ["ship booking", "reduce no-shows"], livePrdrs: [{ id: "0001", prd_goal: "ship booking" }, { id: "0002", prd_goal: "reduce no-shows" }], ...opts });

test("every goal covered → covered (lower admits)", () => {
  assert.equal(cov({}).covered, true);
  assert.equal(cov({}).uncovered_goals.length, 0);
});

test("a goal with no live PRDR → uncovered (lower violation, no silent abandonment)", () => {
  const v = cov({ livePrdrs: [{ id: "0001", prd_goal: "ship booking" }] });
  assert.equal(v.covered, false);
  assert.ok(v.uncovered_goals.includes("reduce no-shows"));
});

test("supersession dropping a goal's last live PRDR → uncovered (prospective live set excludes it)", () => {
  // 0002 superseded with no replacement citing "reduce no-shows" → the prospective live set drops it.
  const v = cov({ livePrdrs: [{ id: "0001", prd_goal: "ship booking" }] });
  assert.equal(v.covered, false);
  assert.equal(v.satisfied, false);
  assert.match(v.reason, /uncovered goals/);
});

test("covered + every live PRDR DoD met → prd-satisfied:true (the full roll-up)", () => {
  const v = cov({ livePrdrs: [{ id: "0001", prd_goal: "ship booking", dod_verdict: "met" }, { id: "0002", prd_goal: "reduce no-shows", dod_verdict: "met" }] });
  assert.equal(v.covered, true);
  assert.equal(v.completion.all_met, true);
  assert.equal(v.satisfied, true);
  assert.equal(v.reason, "");
});

test("conservative default; absent FAFF-34 verdict ⇒ unverified ⇒ not satisfied (evaluator unbuilt)", () => {
  const v = cov({}); // no dod_verdict on any live PRDR
  assert.equal(v.covered, true);
  assert.equal(v.satisfied, false);
  assert.equal(v.completion.all_met, false);
  assert.equal(v.completion.unmet_or_unverified.length, 2);
  assert.match(v.reason, /unmet\/unverified/);
});

test("a single unverified DoD blocks prd-satisfied (no false done)", () => {
  const v = cov({ livePrdrs: [{ id: "0001", prd_goal: "ship booking", dod_verdict: "met" }, { id: "0002", prd_goal: "reduce no-shows" }] });
  assert.equal(v.covered, true);
  assert.equal(v.satisfied, false);
  assert.ok(v.completion.unmet_or_unverified.includes("0002"));
});

test("a non-'met' DoD verdict (e.g. 'unmet') is not met", () => {
  const v = cov({ livePrdrs: [{ id: "0001", prd_goal: "ship booking", dod_verdict: "unmet" }, { id: "0002", prd_goal: "reduce no-shows", dod_verdict: "met" }] });
  assert.equal(v.satisfied, false);
  assert.ok(v.completion.unmet_or_unverified.includes("0001"));
});

// FAFF-953: a DoD verdict persisted on the record makes a cold coverage read reproduce it.
const build953 = (dd) => listPrdrs(dd).map((p) => ({ id: p.num, prd_goals: p.prd_goals, prd_goal: p.prd_goal, dod_verdict: p.dod_verdict }));

test("953: setPrdrDodVerdict writes the field, parse reads it, cold coverage flips to satisfied", (t) => {
  const tp = mkdtempSync(join(tmpdir(), "faff-prdr-953-"));
  t.after(() => rmSync(tp, { recursive: true, force: true }));
  const dd = join(tp, "docs", "prdr"); mkdirSync(dd, { recursive: true });
  writeFileSync(join(dd, "0001-mvp.md"), "# PRDR 0001 — mvp\n\n- **Status:** Accepted\n- **Provenance:** loop\n- **Date:** 2026-08-31\n- **Container:** c\n- **PRD-goal:** ship it\n\n## Context\nx\n\n## Decision\ny\n\n## Scope\nz\n\n## Definition of done\nw\n");
  const before = computePrdCoverageVerdict({ prdGoals: ["ship it"], livePrdrs: build953(dd) });
  const wrote = setPrdrDodVerdict(dd, "0001", "met");
  const rec = parsePrdrRecord("0001-mvp.md", readFileSync(join(dd, "0001-mvp.md"), "utf8"));
  const after = computePrdCoverageVerdict({ prdGoals: ["ship it"], livePrdrs: build953(dd) });
  assert.equal(before.satisfied, false);
  assert.equal(wrote, true);
  assert.equal(rec.dod_verdict, "met");
  assert.equal(after.covered, true);
  assert.equal(after.satisfied, true);
});

test("953: absent DoD-verdict leaves the record byte-identical and coverage conservative", (t) => {
  const tp = mkdtempSync(join(tmpdir(), "faff-prdr-953b-"));
  t.after(() => rmSync(tp, { recursive: true, force: true }));
  const dd = join(tp, "docs", "prdr"); mkdirSync(dd, { recursive: true });
  const body = "# PRDR 0001 — mvp\n\n- **Status:** Accepted\n- **Provenance:** loop\n- **Date:** 2026-08-31\n- **Container:** c\n- **PRD-goal:** ship it\n\n## Context\nx\n\n## Definition of done\nw\n";
  writeFileSync(join(dd, "0001-mvp.md"), body);
  const rec = parsePrdrRecord("0001-mvp.md", body);
  assert.ok(!("dod_verdict" in rec));
  assert.equal(readFileSync(join(dd, "0001-mvp.md"), "utf8"), body);
});

test("953: setPrdrDodVerdict replaces an existing field (no duplicate) and returns false for a missing record", (t) => {
  const tp = mkdtempSync(join(tmpdir(), "faff-prdr-953c-"));
  t.after(() => rmSync(tp, { recursive: true, force: true }));
  const dd = join(tp, "docs", "prdr"); mkdirSync(dd, { recursive: true });
  writeFileSync(join(dd, "0001-mvp.md"), "# PRDR 0001 — mvp\n\n- **Status:** Accepted\n- **Provenance:** loop\n- **Date:** 2026-08-31\n- **Container:** c\n- **PRD-goal:** g\n- **DoD-verdict:** fails\n\n## Context\nx\n\n## Definition of done\nw\n");
  setPrdrDodVerdict(dd, "0001", "met");
  const text = readFileSync(join(dd, "0001-mvp.md"), "utf8");
  const rec = parsePrdrRecord("0001-mvp.md", text);
  assert.equal(rec.dod_verdict, "met");
  assert.equal((text.match(/DoD-verdict/g) || []).length, 1);
  assert.equal(setPrdrDodVerdict(dd, "9999", "met"), false);
});

test("empty PRD (no goals) → vacuously covered, satisfied (additive/pure: a repo with no goals is unchanged)", () => {
  const v = computePrdCoverageVerdict({ prdGoals: [], livePrdrs: [] });
  assert.equal(v.covered, true);
  assert.equal(v.satisfied, true);
  assert.equal(v.uncovered_goals.length, 0);
});

test("coverage verdict is pure; same inputs, same output (no fs/network read in the producer fn)", () => {
  const a = JSON.stringify(cov({})); const b = JSON.stringify(cov({}));
  assert.equal(a, b);
});

test("lower shape feeds prdr admit --lower → reject on uncovered", () => {
  const v = cov({ livePrdrs: [{ id: "0001", prd_goal: "ship booking" }] });
  const adm2 = computePrdrAdmissionVerdict({ actor: "loop", supersedesProvenance: "loop", thrashMax: 3, lower: { covered: v.covered, uncovered_goals: v.uncovered_goals } });
  assert.equal(adm2.lower.covered, false);
  assert.equal(adm2.disposition, "reject");
});

test("covered lower shape feeds prdr admit --lower → admits the lower gate", () => {
  const v = cov({ livePrdrs: [{ id: "0001", prd_goal: "ship booking", dod_verdict: "met" }, { id: "0002", prd_goal: "reduce no-shows", dod_verdict: "met" }] });
  const adm2 = computePrdrAdmissionVerdict({ actor: "loop", supersedesProvenance: "loop", thrashMax: 3, lower: { covered: v.covered, uncovered_goals: v.uncovered_goals } });
  assert.equal(adm2.lower.covered, true);
  assert.equal(adm2.disposition, "admit");
});

test("every produced coverage verdict is contract-conformant", () => {
  for (const v of [
    cov({}),
    cov({ livePrdrs: [{ id: "0001", prd_goal: "ship booking" }] }),
    cov({ livePrdrs: [{ id: "0001", prd_goal: "ship booking", dod_verdict: "met" }, { id: "0002", prd_goal: "reduce no-shows", dod_verdict: "met" }] }),
    computePrdCoverageVerdict({ prdGoals: [], livePrdrs: [] }),
  ]) {
    const r = computePrdCoverage(v);
    assert.equal(r.contractData.conformant, true);
    assert.ok(r.failLoud == null);
  }
});

test("consumed arrays are deduped on duplicate caller input (uncovered_goals fed to admit --lower)", () => {
  const v = computePrdCoverageVerdict({ prdGoals: ["g1", "g1", "g2"], livePrdrs: [{ id: "0001", prd_goal: "g2", dod_verdict: "met" }] });
  assert.equal(v.uncovered_goals.length, 1);
  assert.equal(v.uncovered_goals[0], "g1");
  assert.equal(computePrdCoverage(v).contractData.conformant, true);
});

// --- FAFF-535: the PRD-satisfaction-greedy drain-ordering producer (faff prdr distance) ---
const dist = (opts) => computePrdDistance({
  prdGoals: ["g1", "g2", "g3"],
  livePrdrs: [{ id: "0001", prd_goal: "g1", container: "portal", dod_verdict: "met" }, { id: "0002", prd_goal: "g2", container: "api" }],
  ...opts,
});

test("class ladder: met↦0, absent-verdict↦unverified 1, uncovered goal↦goal entry rank 3", () => {
  const v = dist({}); // g3 uncovered, A met, B unverified
  const a = v.entries[0], b = v.entries[1], g = v.entries[2];
  assert.equal(a.id, "0001");
  assert.equal(a.distance_class, "met");
  assert.equal(a.class_rank, 0);
  assert.equal(b.id, "0002");
  assert.equal(b.distance_class, "unverified");
  assert.equal(b.class_rank, 1);
  assert.equal(g.kind, "goal");
  assert.equal(g.prd_goal, "g3");
  assert.equal(g.distance_class, "uncovered");
  assert.equal(g.class_rank, 3);
});

test("entries sorted by (class_rank, id|goal) ascending; first actionable is B", () => {
  const v = dist({});
  assert.equal(v.entries.map((e) => e.class_rank).join(","), "0,1,3");
  assert.equal(v.entries.find((e) => e.class_rank > 0).id, "0002");
});

test("prd_satisfied echoes the coverage roll-up (false when uncovered)", () => {
  assert.equal(dist({}).prd_satisfied, false);
});

test("dod-verdict merge would satisfy: every goal covered + met → prd_satisfied true", () => {
  const v = computePrdDistance({ prdGoals: ["g1", "g2"], livePrdrs: [{ id: "0001", prd_goal: "g1", container: "portal", dod_verdict: "met" }, { id: "0002", prd_goal: "g2", container: "api", dod_verdict: "met" }] });
  assert.equal(v.prd_satisfied, true);
  assert.ok(v.entries.every((e) => e.distance_class === "met"));
});

test("present non-'met' verdict (incl. unknown string) ↦ unmet 2", () => {
  const v = computePrdDistance({ prdGoals: ["g1"], livePrdrs: [{ id: "0001", prd_goal: "g1", container: "c", dod_verdict: "partial" }] });
  assert.equal(v.entries[0].distance_class, "unmet");
  assert.equal(v.entries[0].class_rank, 2);
  assert.equal(v.entries[0].dod_verdict, "partial");
});

test("carries container onto prdr entries (issue↔sibling slug-match input)", () => {
  assert.equal(dist({}).entries[0].container, "portal");
});

test("goal entries carry null id/container/dod_verdict", () => {
  const g = dist({}).entries[2];
  assert.equal(g.id, null);
  assert.equal(g.container, null);
  assert.equal(g.dod_verdict, null);
});

test("empty PRD → entries:[], prd_satisfied:true", () => {
  const v = computePrdDistance({ prdGoals: [], livePrdrs: [] });
  assert.equal(v.entries.length, 0);
  assert.equal(v.prd_satisfied, true);
});

test("duplicate goals deduped (uncovered set from coverage classifier)", () => {
  const v = computePrdDistance({ prdGoals: ["g1", "g1", "g2"], livePrdrs: [{ id: "0001", prd_goal: "g2", container: "c", dod_verdict: "met" }] });
  assert.equal(v.entries.filter((e) => e.kind === "goal").length, 1);
  assert.equal(v.entries.find((e) => e.kind === "goal").prd_goal, "g1");
});

test("met-only siblings but goals uncovered → only ranked gaps point at the remaining goal", () => {
  const v = computePrdDistance({ prdGoals: ["g1", "g2"], livePrdrs: [{ id: "0001", prd_goal: "g1", container: "c", dod_verdict: "met" }] });
  assert.ok(v.entries.some((e) => e.kind === "goal" && e.prd_goal === "g2"));
  assert.equal(v.prd_satisfied, false);
});

test("distance producer is pure; same inputs, same output", () => {
  assert.equal(JSON.stringify(dist({})), JSON.stringify(dist({})));
});

test("every produced distance verdict is contract-conformant + fail-loud-free", () => {
  for (const v of [
    dist({}),
    computePrdDistance({ prdGoals: [], livePrdrs: [] }),
    computePrdDistance({ prdGoals: ["g1"], livePrdrs: [{ id: "0001", prd_goal: "g1", container: "c", dod_verdict: "partial" }] }),
  ]) {
    const r = contractPrdDistance(v);
    assert.ok(r.failLoud == null);
    assert.equal(r.contractData.conformant, true);
  }
});

test("contract validator flags a class_rank/distance_class ladder breach", () => {
  const r = contractPrdDistance({ entries: [{ kind: "prdr", id: "0001", container: "c", prd_goal: "g", dod_verdict: null, distance_class: "unverified", class_rank: 2 }], prd_satisfied: false });
  assert.ok(r.failLoud == null);
  assert.equal(r.contractData.conformant, false);
  assert.ok(r.contractData.violations.some((s) => /class_rank/.test(s)));
});

test("contract validator flags a kind/uncovered biconditional breach", () => {
  const r = contractPrdDistance({ entries: [{ kind: "goal", id: null, container: null, prd_goal: "g", dod_verdict: null, distance_class: "unmet", class_rank: 2 }], prd_satisfied: false });
  assert.ok(r.failLoud == null);
  assert.equal(r.contractData.conformant, false);
  assert.ok(r.contractData.violations.some((s) => /kind/.test(s)));
});

test("contract validator fail-loud on a non-object extraction", () => {
  assert.ok(contractPrdDistance("not an object").failLoud != null);
});

// === FAFF-463: git-landing (accept sole-writer, renumber, git-aware validate tier) ===
{
  const mkRepo = (t) => {
    const r = mkdtempSync(join(tmpdir(), "faff-prdr-git-"));
    t.after(() => rmSync(r, { recursive: true, force: true }));
    git(r, ["init", "-q"]); git(r, ["config", "user.email", "t@t"]); git(r, ["config", "user.name", "t"]);
    git(r, ["commit", "-q", "--allow-empty", "-m", "init"]); git(r, ["checkout", "-q", "-B", "main"]);
    const d = join(r, "docs", "prdr"); mkdirSync(d, { recursive: true });
    return { r, d };
  };
  const seed = (d, num = "0001", status) => writeFileSync(join(d, `${num}-smoke.md`),
    prdrTemplate({ num, title: "smoke", date: "2026-07-15", container: "c", prdGoal: "g", provenance: "human", status }));
  const statusOf = (d, num = "0001") => (readFileSync(join(d, `${num}-smoke.md`), "utf8").match(/^[\s>*-]*\*{0,2}Status[\s*]*:[\s*]*(\S+)/mi) || [])[1];
  const hasLanding = (r) => !!gitOut(r, ["for-each-ref", "--format=%(refname:short)", "refs/heads/prdr/"]);
  // A repo that is not a git work tree, with docs/prdr under it.
  const mkNoGit = (t, prefix) => {
    const noGit = mkdtempSync(join(tmpdir(), prefix));
    t.after(() => rmSync(noGit, { recursive: true, force: true }));
    const d = join(noGit, "docs", "prdr"); mkdirSync(d, { recursive: true });
    return { noGit, d };
  };

  // happy path
  const acceptHappy = (t) => {
    const { r, d } = mkRepo(t); seed(d); const res = prdrAccept(d, r, "1", {});
    return { r, d, res };
  };

  test("accept: happy path exits 0, prints branch+base", (t) => {
    const { res } = acceptHappy(t);
    assert.equal(res.code, 0);
    const out = JSON.parse(res.out);
    assert.equal(out.branch, "prdr/0001-smoke");
    assert.equal(out.base, "main");
  });

  test("accept: original branch restored (main)", (t) => {
    const { r } = acceptHappy(t);
    assert.equal(gitOut(r, ["symbolic-ref", "--short", "HEAD"]), "main");
  });

  test("accept: landing branch holds Status Accepted", (t) => {
    const { r } = acceptHappy(t);
    assert.match(gitOut(r, ["show", "prdr/0001-smoke:docs/prdr/0001-smoke.md"]), /Status:\*\* Accepted/);
  });

  test("accept: exactly one commit on the landing branch touching only the PRDR file", (t) => {
    const { r } = acceptHappy(t);
    assert.equal(gitOut(r, ["show", "--name-only", "--format=", "prdr/0001-smoke"]).trim(), "docs/prdr/0001-smoke.md");
  });

  test("accept: validate on the landing branch is clean (no FAIL, no NOTE)", (t) => {
    const { r, d } = acceptHappy(t);
    git(r, ["switch", "-q", "prdr/0001-smoke"]);
    const gt = prdrGitTier(d, r, {});
    assert.equal(gt.fails.length, 0);
    assert.equal(gt.notes.length, 0);
  });

  // refusals: each mutates nothing
  test("accept: refuses an already-terminal Status (exit 1)", (t) => {
    const { r, d } = mkRepo(t); seed(d, "0001", "Accepted"); const res = prdrAccept(d, r, "1", {});
    assert.equal(res.code, 1);
    assert.match(res.err, /terminal/);
    assert.ok(!hasLanding(r));
  });

  test("accept: refuses detached HEAD (exit 1), Status unflipped", (t) => {
    const { r, d } = mkRepo(t); seed(d); git(r, ["checkout", "-q", "--detach"]); const res = prdrAccept(d, r, "1", {});
    assert.equal(res.code, 1);
    assert.match(res.err, /detached/);
    assert.equal(statusOf(d), "Proposed");
    assert.ok(!hasLanding(r));
  });

  test("accept: refuses a staged index (exit 1), Status unflipped", (t) => {
    const { r, d } = mkRepo(t); seed(d); writeFileSync(join(r, "other.txt"), "x"); git(r, ["add", "other.txt"]); const res = prdrAccept(d, r, "1", {});
    assert.equal(res.code, 1);
    assert.match(res.err, /staged/);
    assert.equal(statusOf(d), "Proposed");
    assert.ok(!hasLanding(r));
  });

  test("accept: refuses an existing landing branch (exit 1), Status unflipped", (t) => {
    const { r, d } = mkRepo(t); seed(d); git(r, ["branch", "prdr/0001-smoke"]); const res = prdrAccept(d, r, "1", {});
    assert.equal(res.code, 1);
    assert.match(res.err, /already exists/);
    assert.equal(statusOf(d), "Proposed");
  });

  test("accept: refuses a non-git tree (exit 1)", (t) => {
    const { noGit, d } = mkNoGit(t, "faff-prdr-nogit-"); seed(d);
    const res = prdrAccept(d, noGit, "1", {});
    assert.equal(res.code, 1);
    assert.match(res.err, /not a git/);
  });

  // rollback on injected commit failure (a failing pre-commit hook): file restored, branch restored, landing gone
  const rollbackFixture = (t) => {
    const { r, d } = mkRepo(t); seed(d);
    const hooks = join(r, ".git", "hooks"); mkdirSync(hooks, { recursive: true });
    writeFileSync(join(hooks, "pre-commit"), "#!/bin/sh\nexit 1\n"); chmodSync(join(hooks, "pre-commit"), 0o755);
    const res = prdrAccept(d, r, "1", {});
    return { r, d, res };
  };

  test("accept: rollback on commit failure; exit non-zero", (t) => {
    const { res } = rollbackFixture(t);
    assert.notEqual(res.code, 0);
  });

  test("accept: rollback; Status back to Proposed", (t) => {
    const { d } = rollbackFixture(t);
    assert.equal(statusOf(d), "Proposed");
  });

  test("accept: rollback; original branch restored, landing branch deleted", (t) => {
    const { r } = rollbackFixture(t);
    assert.equal(gitOut(r, ["symbolic-ref", "--short", "HEAD"]), "main");
    assert.ok(!hasLanding(r));
  });

  // loop-actor gating: the FAFF-255 admit verdict is the key to the writer
  test("accept --actor loop without --admit-verdict → refused (exit 2), no mutation", (t) => {
    const { r, d } = mkRepo(t); seed(d); const res = prdrAccept(d, r, "1", { actor: "loop" });
    assert.equal(res.code, 2);
    assert.equal(statusOf(d), "Proposed");
    assert.ok(!hasLanding(r));
  });

  test("accept --actor loop with a non-admit disposition → refused, Status still Proposed, no branch", (t) => {
    const { r, d } = mkRepo(t); seed(d); const res = prdrAccept(d, r, "1", { actor: "loop", admitVerdictJson: JSON.stringify({ disposition: "propose-only" }) });
    assert.notEqual(res.code, 0);
    assert.equal(statusOf(d), "Proposed");
    assert.ok(!hasLanding(r));
  });

  // --no-branch: commits on the current branch, no branch ops
  test("accept --no-branch: commits on current branch, Status Accepted, no landing branch", (t) => {
    const { r, d } = mkRepo(t); seed(d); const res = prdrAccept(d, r, "1", { noBranch: true });
    assert.equal(res.code, 0);
    assert.equal(gitOut(r, ["symbolic-ref", "--short", "HEAD"]), "main");
    assert.equal(statusOf(d), "Accepted");
    assert.ok(!hasLanding(r));
    assert.match(gitOut(r, ["log", "-1", "--format=%s"]), /accept PRDR-0001/);
  });

  // validator git-tier
  test("git-tier: Accepted + untracked → FAIL accepted-uncommitted", (t) => {
    const { r, d } = mkRepo(t); seed(d, "0001", "Accepted"); const gt = prdrGitTier(d, r, {});
    assert.ok(gt.fails.some((f) => /accepted-uncommitted/.test(f)));
    assert.equal(gt.notes.length, 0);
  });

  test("git-tier: Proposed + untracked → NOTE proposed-uncommitted (no FAIL)", (t) => {
    const { r, d } = mkRepo(t); seed(d); const gt = prdrGitTier(d, r, {});
    assert.ok(gt.notes.some((n) => /proposed-uncommitted/.test(n)));
    assert.equal(gt.fails.length, 0);
  });

  test("git-tier: validate_git=off → silent (no FAIL)", (t) => {
    const { r, d } = mkRepo(t); seed(d, "0001", "Accepted"); const gt = prdrGitTier(d, r, { "prdr.validate_git": "off" });
    assert.equal(gt.fails.length, 0);
    assert.equal(gt.notes.length, 0);
  });

  test("git-tier: non-git tree → degrades silent (no FAIL)", (t) => {
    const { noGit, d } = mkNoGit(t, "faff-prdr-nogit2-"); seed(d, "0001", "Accepted");
    assert.equal(prdrGitTier(d, noGit, {}).fails.length, 0);
  });

  // renumber: the merge-collision case, a DUPLICATE number renumbered to next makes the tree contiguous
  const duplicateTree = (t) => {
    const { r, d } = mkRepo(t); seed(d, "0001"); seed(d, "0002");
    writeFileSync(join(d, "0002-dup.md"), readFileSync(join(d, "0002-smoke.md"), "utf8")); // a second 0002 (collision)
    return { r, d };
  };

  test("renumber: tree with a duplicate 0002 does not validate", (t) => {
    const { d } = duplicateTree(t);
    assert.ok(prdrValidate(d).some((p) => /duplicate PRDR number 0002/.test(p)));
  });

  test("renumber: duplicate 0002-dup → next (0003) renames + fixes heading + re-validates clean", (t) => {
    const { r, d } = duplicateTree(t);
    const res = prdrRenumber(d, r, "0002-dup.md", "next");
    assert.equal(res.code, 0);
    assert.ok(existsSync(join(d, "0003-dup.md")));
    assert.ok(!existsSync(join(d, "0002-dup.md")));
    assert.match(readFileSync(join(d, "0003-dup.md"), "utf8"), /# PRDR 0003 —/);
    assert.equal(prdrValidate(d).length, 0);
  });

  test("renumber: refuses an already-occupied target (exit 1)", (t) => {
    const { r, d } = mkRepo(t); seed(d, "0001"); seed(d, "0002");
    const res = prdrRenumber(d, r, "0002-smoke.md", "0001");
    assert.equal(res.code, 1);
    assert.match(res.err, /already occupied/);
  });

  test("renumber: refuses a non-numeric --to (exit 2), never mints a regex-invalid filename", (t) => {
    const { r, d } = mkRepo(t); seed(d, "0001");
    const res = prdrRenumber(d, r, "0001-smoke.md", "abc");
    assert.equal(res.code, 2);
    assert.match(res.err, /must be "next" or a 1–4 digit/);
    assert.ok(existsSync(join(d, "0001-smoke.md")));
    assert.equal(prdrValidate(d).length, 0);
  });

  test("renumber: to the same number is a no-op exit 0", (t) => {
    const { r, d } = mkRepo(t); seed(d, "0001"); const res = prdrRenumber(d, r, "0001-smoke.md", "0001");
    assert.equal(res.code, 0);
    assert.match(res.out, /no-op/);
  });
}

// === FAFF-875: `faff prdr land --local`, landing an Accepted doc-only PRDR onto `main` ===
{
  const mkRepo = (t) => {
    const r = mkdtempSync(join(tmpdir(), "faff-prdr-land-"));
    t.after(() => rmSync(r, { recursive: true, force: true }));
    git(r, ["init", "-q", "-b", "main"]); git(r, ["config", "user.email", "t@t"]); git(r, ["config", "user.name", "t"]);
    writeFileSync(join(r, "README.md"), "seed\n");
    const d = join(r, "docs", "prdr"); mkdirSync(d, { recursive: true });
    git(r, ["add", "-A"]); git(r, ["commit", "-q", "-m", "init"]);
    return { r, d };
  };
  // Author the PRDR WITHOUT committing it to base, then accept. This is the exact "authored
  // but stranded, coverage reads 0/5" repro shape (the record's only-ever appearance in git
  // history is the accept commit ON the landing branch): the tougher case for the
  // uncovered→covered transition (a record already committed to base as Proposed
  // already trivially "covers" its goal, since citation is status-blind, so ONLY the never-on-base
  // case actually exercises the transition this ticket exists to fix).
  // `cmdPrdr(["new", ...])` prints the created path to real stdout on success; suppress it here
  // so this block's fixture setup does not land in the test runner's output.
  const silently = (fn) => { const orig = process.stdout.write; process.stdout.write = () => true; try { return fn(); } finally { process.stdout.write = orig; } };
  const authorAndAccept = (r, d, opts = {}) => {
    const newRes = silently(() => cmdPrdr(["new", opts.title || "Widget", "--container", "c", "--prd-goal", opts.goal || "ship it", "--root", r]));
    const acceptRes = prdrAccept(d, r, "1", {});
    return { newRes, acceptRes };
  };

  // AC #2: remote present (or indeterminate) → refuse exit 2, base never advanced.
  test("land: repo WITH a remote → refuse exit 2, base unchanged", (t) => {
    const { r, d } = mkRepo(t); authorAndAccept(r, d);
    const bare = mkdtempSync(join(tmpdir(), "faff-prdr-land-bare-"));
    t.after(() => rmSync(bare, { recursive: true, force: true }));
    git(bare, ["init", "-q", "--bare"]);
    git(r, ["remote", "add", "origin", bare]);
    const before = gitOut(r, ["rev-parse", "main"]);
    const res = prdrLand(d, r, "1", {});
    assert.equal(res.code, 2);
    assert.match(res.err, /repo has a remote/);
    assert.equal(gitOut(r, ["rev-parse", "main"]), before);
  });

  // AC #3: non-Accepted (Proposed) landing branch → refuse.
  test("land: a non-Accepted (Proposed) landing branch → refuse", (t) => {
    const { r, d } = mkRepo(t); silently(() => cmdPrdr(["new", "Widget", "--container", "c", "--prd-goal", "g", "--root", r]));
    git(r, ["add", "-A"]); git(r, ["commit", "-q", "-m", "add widget"]);
    git(r, ["branch", "prdr/0001-widget"]); // a landing-shaped branch, but never actually accepted (still Proposed)
    const res = prdrLand(d, r, "1", {});
    assert.equal(res.code, 1);
    assert.match(res.err, /not Accepted/);
  });

  // AC #3: landing branch absent → refuse.
  test("land: no matching landing branch → refuse", (t) => {
    const { r, d } = mkRepo(t); silently(() => cmdPrdr(["new", "Widget", "--container", "c", "--prd-goal", "g", "--root", r]));
    const res = prdrLand(d, r, "1", {});
    assert.equal(res.code, 1);
    assert.match(res.err, /no landing branch matching/);
  });

  // AC #4: non-ff-descendant (base moved independently since accept) → refuse.
  test("land: base moved (non-ff) → refuse, names rebase remedy", (t) => {
    const { r, d } = mkRepo(t); authorAndAccept(r, d);
    appendFileSync(join(r, "README.md"), "more\n"); git(r, ["add", "-A"]); git(r, ["commit", "-q", "-m", "base moves"]);
    const res = prdrLand(d, r, "1", {});
    assert.equal(res.code, 1);
    assert.match(res.err, /not a fast-forward descendant/);
    assert.match(res.err, /rebase/);
  });

  // AC #4: the base is DIRTY in the invoking worktree (Case C) → refuse, nothing landed.
  test("land: a dirty invoking worktree (base checked out there) → refuse, base unchanged", (t) => {
    const { r, d } = mkRepo(t); authorAndAccept(r, d);
    writeFileSync(join(r, "README.md"), "uncommitted local edit\n"); // dirty, never staged/committed
    const beforeSha = gitOut(r, ["rev-parse", "main"]);
    const res = prdrLand(d, r, "1", {});
    assert.equal(res.code, 1);
    assert.match(res.err, /uncommitted changes/);
    assert.equal(gitOut(r, ["rev-parse", "main"]), beforeSha);
  });

  // AC #4: path-segment safety, unit-level: `landPathAllowed` rejects traversal segments
  // (`.`/`..`) and any path not segment-anchored under the prefix, admits a genuine record path.
  const prefix = "docs/prdr";
  test("landPathAllowed: rejects a `..` traversal segment", () => {
    assert.equal(landPathAllowed(`${prefix}/../secrets.md`, prefix), false);
  });

  test("landPathAllowed: rejects a `.` segment", () => {
    assert.equal(landPathAllowed(`${prefix}/./x.md`, prefix), false);
  });

  test("landPathAllowed: rejects a sibling-prefix escape (bare startsWith would wrongly admit this)", () => {
    assert.equal(landPathAllowed("docs/prdr-notes/evil.js", prefix), false);
  });

  test("landPathAllowed: rejects an empty segment (doubled slash)", () => {
    assert.equal(landPathAllowed(`${prefix}//x.md`, prefix), false);
  });

  test("landPathAllowed: admits a genuine record path under the prefix", () => {
    assert.equal(landPathAllowed(`${prefix}/0001-x.md`, prefix), true);
  });

  test("landPathAllowed: admits the prefix itself (the spec's own f===prefix clause)", () => {
    assert.equal(landPathAllowed(prefix, prefix), true);
  });

  // AC #4: a changed path OUTSIDE the PRDR directory (sibling-prefix escape) → refuse.
  test("land: a changed path outside the PRDR dir (sibling-prefix escape) → refuse", (t) => {
    const { r, d } = mkRepo(t); authorAndAccept(r, d);
    git(r, ["checkout", "-q", "prdr/0001-widget"]);
    mkdirSync(join(r, "docs", "prdr-notes"), { recursive: true });
    writeFileSync(join(r, "docs", "prdr-notes", "evil.js"), "x\n");
    git(r, ["add", "-A"]); git(r, ["commit", "-q", "-m", "sibling-prefix escape"]);
    git(r, ["checkout", "-q", "main"]);
    const res = prdrLand(d, r, "1", {});
    assert.equal(res.code, 1);
    assert.match(res.err, /is outside the PRDR directory/);
    assert.match(res.err, /prdr-notes\/evil\.js/);
  });

  // AC #5: candidate validation FAIL (a missing body section on the landing tree) blocks the land.
  test("land: candidate validation FAIL (missing section) blocks the land", (t) => {
    const { r, d } = mkRepo(t); authorAndAccept(r, d);
    git(r, ["checkout", "-q", "prdr/0001-widget"]);
    const p = join(d, "0001-widget.md");
    writeFileSync(p, readFileSync(p, "utf8").replace(/## Definition of done[\s\S]*$/, ""));
    git(r, ["add", "-A"]); git(r, ["commit", "-q", "-m", "drop a required section"]);
    git(r, ["checkout", "-q", "main"]);
    const res = prdrLand(d, r, "1", {});
    assert.equal(res.code, 1);
    assert.match(res.err, /missing "## Definition of done"/);
  });

  // AC #6 + #8: happy path (single-worktree, invoking worktree ON base): ff-advance via
  // in-place merge, working tree reflects the landed record, JSON result shape, persisted
  // landing record under --run-dir/--issue, and coverage moves uncovered→covered.
  const landHappy = (t) => {
    const { r, d } = mkRepo(t); authorAndAccept(r, d, { goal: "ship booking" });
    const beforeCov = computePrdCoverageVerdict({ prdGoals: ["ship booking"], livePrdrs: listPrdrs(d).map((p) => ({ id: p.num, prd_goals: p.prd_goals, prd_goal: p.prd_goal })) });
    const runDir = mkdtempSync(join(tmpdir(), "faff-prdr-land-rundir-"));
    t.after(() => rmSync(runDir, { recursive: true, force: true }));
    const beforeSha = gitOut(r, ["rev-parse", "main"]);
    const res = prdrLand(d, r, "1", { runDir, issue: "FAFF-TEST", prdGoalsRaw: JSON.stringify(["ship booking"]) });
    return { r, d, beforeCov, runDir, beforeSha, res };
  };

  test("land: happy path exits 0", (t) => {
    const { res } = landHappy(t);
    assert.equal(res.code, 0);
  });

  test("land: BEFORE land, coverage does not yet count the Accepted-but-unmerged record", (t) => {
    const { beforeCov } = landHappy(t);
    assert.equal(beforeCov.covered, false);
  });

  test("land: result carries {landed:true, old_base_sha, new_base_sha, coverage}", (t) => {
    const { beforeSha, res } = landHappy(t);
    const out = JSON.parse(res.out || "{}");
    assert.equal(out.landed, true);
    assert.equal(out.old_base_sha, beforeSha);
    assert.equal(typeof out.new_base_sha, "string");
    assert.ok(out.coverage);
    assert.equal(typeof out.coverage, "object");
  });

  test("land: AFTER land, coverage counts the now-landed record (uncovered → covered)", (t) => {
    const { res } = landHappy(t);
    const out = JSON.parse(res.out || "{}");
    assert.equal(out.coverage.covered, true);
  });

  test("land: base ref advanced to the landing tip", (t) => {
    const { r, res } = landHappy(t);
    const out = JSON.parse(res.out || "{}");
    assert.equal(gitOut(r, ["rev-parse", "main"]), out.new_base_sha);
  });

  test("land: invoking worktree's own index/working tree reflect the landed record (in-place ff)", (t) => {
    const { d } = landHappy(t);
    assert.ok(readFileSync(join(d, "0001-widget.md"), "utf8").includes("Accepted"));
  });

  test("land: a landing record is persisted under --run-dir/--issue", (t) => {
    const { runDir } = landHappy(t);
    assert.ok(existsSync(join(runDir, "FAFF-TEST", "prdr-landing-0001.json")));
  });

  test("land: the persisted record matches the stdout JSON", (t) => {
    const { runDir, res } = landHappy(t);
    const out = JSON.parse(res.out || "{}");
    assert.equal(JSON.parse(readFileSync(join(runDir, "FAFF-TEST", "prdr-landing-0001.json"), "utf8")).new_base_sha, out.new_base_sha);
  });

  // AC #7: a concurrent base move during the Case-A `update-ref` compare-and-swap aborts the
  // land (no partial advance). Exercised directly against the shared `landBaseFfOnly` (the same
  // helper `land` calls) with a deliberately STALE `baseShaBefore`: the mechanical shape of
  // "base moved between read and advance", independent of any real timing race.
  const staleAdvance = (t) => {
    const { r, d } = mkRepo(t); authorAndAccept(r, d);
    const staleBaseSha = gitOut(r, ["rev-parse", "main"]);
    // Move `main` for real (simulating a peer's concurrent advance) before our own land call.
    git(r, ["checkout", "-q", "main"]); appendFileSync(join(r, "README.md"), "peer advanced\n");
    git(r, ["add", "-A"]); git(r, ["commit", "-q", "-m", "a peer's concurrent advance"]);
    const tipSha = gitOut(r, ["rev-parse", "prdr/0001-widget"]);
    const beforeSha = gitOut(r, ["rev-parse", "main"]);
    const adv = landBaseFfOnly({ cwd: r, base: "main", tipSha, baseShaBefore: staleBaseSha, allowInPlace: true });
    return { r, beforeSha, adv };
  };

  test("land (CAS): a concurrent base move aborts the update-ref CAS; refused, not ok", (t) => {
    const { adv } = staleAdvance(t);
    assert.equal(adv.ok, false);
  });

  test("land (CAS): base ref is UNCHANGED by the aborted attempt (no partial advance)", (t) => {
    const { r, beforeSha } = staleAdvance(t);
    assert.equal(gitOut(r, ["rev-parse", "main"]), beforeSha);
  });

  // D6: `accept` alone (no `land`) never moves coverage: the goal stays uncovered until landed.
  test("land: accept alone (base copy absent) never moves coverage; still uncovered", (t) => {
    const { r, d } = mkRepo(t); authorAndAccept(r, d, { goal: "reduce no-shows" });
    const cov = computePrdCoverageVerdict({ prdGoals: ["reduce no-shows"], livePrdrs: listPrdrs(d).map((p) => ({ id: p.num, prd_goals: p.prd_goals, prd_goal: p.prd_goal })) });
    assert.equal(cov.covered, false);
  });
}

test("path: no arg → the docs/prdr dir; <number> → the record path", () => {
  const root = tmpRepo({ "0001-a.md": validPrdr("0001", "a") });
  assert.match(run(["path", "--root", root]).stdout.trim(), /docs\/prdr$/);
  const r = run(["path", "1", "--root", root]);
  assert.equal(r.status, 0);
  assert.match(r.stdout.trim(), /docs\/prdr\/0001-a\.md$/);
  assert.equal(run(["path", "9", "--root", root]).status, 1);   // missing → exit 1
  rmSync(root, { recursive: true, force: true });
});

test("new: scaffolds the record (metadata + 4 sections), prints path only, refuses overwrite", () => {
  const root = tmpRepo();
  const r = run(["new", "Booking flow", "--container", "portal", "--prd-goal", "ship bookings", "--provenance", "loop", "--date", "2026-06-27", "--root", root]);
  assert.equal(r.status, 0, r.stderr);
  const p = r.stdout.trim();
  assert.match(p, /docs\/prdr\/0001-booking-flow\.md$/);
  const body = readFileSync(p, "utf8");
  assert.match(body, /# PRDR 0001 — Booking flow/);
  assert.match(body, /\*\*Status:\*\* Proposed/);
  assert.match(body, /\*\*Provenance:\*\* loop/);
  assert.match(body, /\*\*Container:\*\* portal/);
  assert.match(body, /\*\*PRD-goals:\*\* \["ship bookings"\]/);   // FAFF-856 — canonical JSON-array citation format
  for (const s of ["## Context", "## Decision", "## Scope", "## Definition of done"]) assert.ok(body.includes(s), s);
  // append-only: a second record gets the next number, never clobbers
  const r2 = run(["new", "Booking flow", "--container", "portal", "--prd-goal", "ship bookings", "--root", root]);
  assert.equal(r2.status, 0);
  assert.match(r2.stdout.trim(), /0002-booking-flow\.md$/);
  assert.ok(existsSync(p), "the first record is untouched");
  rmSync(root, { recursive: true, force: true });
});

test("new: provenance defaults to human (fail-safe tier)", () => {
  const root = tmpRepo();
  const p = run(["new", "X", "--container", "portal", "--prd-goal", "g", "--root", root]).stdout.trim();
  assert.match(readFileSync(p, "utf8"), /\*\*Provenance:\*\* human/);
  rmSync(root, { recursive: true, force: true });
});

test("new: missing title / container / prd-goal are usage errors (exit 2)", () => {
  const root = tmpRepo();
  assert.equal(run(["new", "--root", root]).status, 2);                                        // no title
  assert.equal(run(["new", "X", "--prd-goal", "g", "--root", root]).status, 2);                // no container
  assert.equal(run(["new", "X", "--container", "portal", "--root", root]).status, 2);          // no prd-goal
  assert.equal(run(["new", "X", "--container", "portal", "--prd-goal", "g", "--provenance", "robot", "--root", root]).status, 2); // bad provenance
  rmSync(root, { recursive: true, force: true });
});

test("list --json / --container / --live filter as specified", () => {
  const root = tmpRepo({
    "0001-a.md": validPrdr("0001", "a"),
    "0002-b.md": validPrdr("0002", "b").replace("**Container:** portal", "**Container:** other"),
  });
  const all = JSON.parse(run(["list", "--json", "--root", root]).stdout);
  assert.equal(all.length, 2);
  assert.equal(all[0].container, "portal");
  const portal = JSON.parse(run(["list", "--json", "--container", "portal", "--root", root]).stdout);
  assert.equal(portal.length, 1);
  assert.equal(portal[0].id, "0001");
  // --live drops a superseded record
  run(["supersede", "1", "--by", "2", "--root", root]);
  const live = JSON.parse(run(["list", "--json", "--live", "--root", root]).stdout);
  assert.equal(live.length, 1);
  assert.equal(live[0].id, "0002");
  rmSync(root, { recursive: true, force: true });
});

test("supersede: links two records (Status + Supersedes), body untouched, validates symmetric", () => {
  const root = tmpRepo({
    "0001-old.md": validPrdr("0001", "old") + "\nThe original product decision.\n",
    "0002-new.md": validPrdr("0002", "new") + "\nThe replacement decision.\n",
  });
  const r = run(["supersede", "0001", "--by", "0002", "--root", root]);
  assert.equal(r.status, 0);
  const oldText = readFileSync(join(root, "docs", "prdr", "0001-old.md"), "utf8");
  const newText = readFileSync(join(root, "docs", "prdr", "0002-new.md"), "utf8");
  assert.match(oldText, /\*\*Status:\*\* Superseded by PRDR-0002/);
  assert.match(newText, /\*\*Supersedes:\*\* PRDR-0001/);
  assert.match(oldText, /The original product decision\./, "body must be untouched");
  assert.equal(run(["validate", "--root", root]).status, 0, "symmetric supersession validates clean");
  rmSync(root, { recursive: true, force: true });
});

test("supersede: errors on self / missing / already-superseded (pure mechanical linker, no actor concept)", () => {
  const root = tmpRepo({ "0001-a.md": validPrdr("0001", "a"), "0002-b.md": validPrdr("0002", "b") });
  assert.notEqual(run(["supersede", "0001", "--by", "0001", "--root", root]).status, 0); // self
  assert.notEqual(run(["supersede", "0001", "--by", "0099", "--root", root]).status, 0); // missing new
  run(["supersede", "0001", "--by", "0002", "--root", root]);
  const again = run(["supersede", "0001", "--by", "0002", "--root", root]);
  assert.notEqual(again.status, 0);
  assert.match(again.stderr, /already superseded/);
  rmSync(root, { recursive: true, force: true });
});

test("validate: a vacuous _TODO_ DoD passes (presence-only, P2)", () => {
  const root = tmpRepo();
  run(["new", "X", "--container", "portal", "--prd-goal", "g", "--root", root]); // template DoD is "_TODO: ..._"
  const r = run(["validate", "--root", root]);
  assert.equal(r.status, 0, r.stdout);
  rmSync(root, { recursive: true, force: true });
});

test("validate: a missing body section is flagged", () => {
  const noScope = validPrdr("0001", "a").replace("\n## Scope\nz\n", "\n");
  const root = tmpRepo({ "0001-a.md": noScope });
  const r = run(["validate", "--root", root]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /missing "## Scope" section/);
  rmSync(root, { recursive: true, force: true });
});

test("validate: missing metadata fields flagged (Status / Provenance / Container / PRD-goal)", () => {
  const root = tmpRepo({ "0001-a.md": "# PRDR 0001 — a\n\n- **Date:** 2026-06-27\n\n## Context\nx\n\n## Decision\ny\n\n## Scope\nz\n\n## Definition of done\nw\n" });
  const out = run(["validate", "--root", root]).stdout;
  for (const f of [/missing Status/, /missing Provenance/, /missing Container/, /missing PRD-goal/]) assert.match(out, f);
  rmSync(root, { recursive: true, force: true });
});

test("validate: numbering gap + asymmetric supersession flagged (shared validator)", () => {
  const gap = tmpRepo({ "0001-a.md": validPrdr("0001", "a"), "0003-c.md": validPrdr("0003", "c") });
  assert.match(run(["validate", "--root", gap]).stdout, /numbering gap: PRDR 0002/);
  const asym = tmpRepo({ "0001-a.md": validPrdr("0001", "a", "Superseded by PRDR-0002"), "0002-b.md": validPrdr("0002", "b") });
  assert.match(run(["validate", "--root", asym]).stdout, /asymmetric/i);
  for (const root of [gap, asym]) rmSync(root, { recursive: true, force: true });
});

// --- admit: the two-gate bound (FAFF-255) ---
const admit = (args) => run(["admit", "P1", ...args]);
const verdict = (args) => JSON.parse(admit(args).stdout);

test("admit: loop→loop with gates passing → admit (exit 0, pure — no --root needed)", () => {
  const r = admit(["--actor", "loop", "--supersedes-provenance", "loop"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).disposition, "admit");
});

test("admit: loop→human → propose-only (needs human ratification, loop never self-ratifies)", () => {
  const v = verdict(["--actor", "loop", "--supersedes-provenance", "human"]);
  assert.equal(v.disposition, "propose-only");
  assert.match(v.reasons.join(" "), /ratification/i);
});

test("admit: human→human → admit (human is the outermost encloser)", () => {
  assert.equal(verdict(["--actor", "human", "--supersedes-provenance", "human"]).disposition, "admit");
});

test("admit: inner-loop self-supersede → reject with by_level violation (recursive invariant)", () => {
  const v = verdict(["--actor", "loop", "--supersedes-provenance", "loop", "--self"]);
  assert.equal(v.disposition, "reject");
  assert.equal(v.authority.by_level, "violation");
});

test("admit: new-capability + 256 absent → reject (fail-safe: no gold-plating without the YAGNI judge)", () => {
  const v = verdict(["--actor", "loop", "--supersedes-provenance", "none", "--new-capability"]);
  assert.equal(v.disposition, "reject");
  assert.equal(v.upper.admit, false);
});

test("admit: like-for-like supersession + 256 absent → upper admits (fail-safe)", () => {
  assert.equal(verdict(["--actor", "loop", "--supersedes-provenance", "loop"]).upper.admit, true);
});

test("admit: drops-last-goal + 257 absent → reject (coverage; no silent abandonment)", () => {
  const v = verdict(["--actor", "loop", "--supersedes-provenance", "loop", "--drops-last-goal"]);
  assert.equal(v.disposition, "reject");
  assert.equal(v.lower.covered, false);
});

test("admit: thrash ratchet — lineage ≥ thrash_max breaches → reject; under it does not", () => {
  const breached = verdict(["--actor", "loop", "--supersedes-provenance", "loop", "--lineage-supersessions", "3"]);
  assert.equal(breached.ratchet.breached, true);
  assert.equal(breached.disposition, "reject");
  const ok = verdict(["--actor", "loop", "--supersedes-provenance", "loop", "--lineage-supersessions", "2"]);
  assert.equal(ok.ratchet.breached, false);
  assert.equal(ok.disposition, "admit");
  // --thrash-max override tightens the bound
  assert.equal(verdict(["--actor", "loop", "--supersedes-provenance", "loop", "--lineage-supersessions", "2", "--thrash-max", "2"]).ratchet.breached, true);
});

test("admit: folds in explicit --upper / --lower verdicts", () => {
  assert.equal(verdict(["--actor", "loop", "--supersedes-provenance", "loop", "--upper", '{"admit":false,"reason":"gold-plating"}']).disposition, "reject");
  assert.equal(verdict(["--actor", "loop", "--supersedes-provenance", "loop", "--lower", '{"covered":false,"uncovered_goals":["g3"]}']).disposition, "reject");
});

test("admit: a hard violation beats propose-only (loop→human + self → reject, not propose-only)", () => {
  assert.equal(verdict(["--actor", "loop", "--supersedes-provenance", "human", "--self"]).disposition, "reject");
});

test("admit: every produced verdict is contract-conformant (piped to `contract prdr-admission`)", () => {
  for (const args of [
    ["--actor", "loop", "--supersedes-provenance", "loop"],
    ["--actor", "loop", "--supersedes-provenance", "human"],
    ["--actor", "loop", "--supersedes-provenance", "loop", "--self"],
  ]) {
    const out = admit(args).stdout;
    const c = spawnSync(process.execPath, [BIN, "contract", "prdr-admission"], { input: out, encoding: "utf8" });
    assert.equal(c.status, 0, `produced verdict must be conformant: ${out}\n${c.stderr}`);
  }
});

test("admit: bad --actor / --supersedes-provenance / malformed --upper are usage errors (exit 2)", () => {
  assert.equal(admit(["--actor", "robot", "--supersedes-provenance", "loop"]).status, 2);
  assert.equal(admit(["--actor", "loop", "--supersedes-provenance", "sideways"]).status, 2);
  assert.equal(admit(["--actor", "loop", "--supersedes-provenance", "loop", "--upper", "notjson"]).status, 2);
});

test("admit: negative --thrash-max / --lineage-supersessions rejected (counts, not just integers)", () => {
  // a negative thrash_max would make `lineage >= thrashMax` true at lineage 0 → spurious breach.
  assert.equal(admit(["--actor", "loop", "--supersedes-provenance", "loop", "--thrash-max", "-1"]).status, 2);
  assert.equal(admit(["--actor", "loop", "--supersedes-provenance", "loop", "--lineage-supersessions", "-2"]).status, 2);
});

test("the real repo tree validates clean (or has no docs/prdr yet)", () => {
  const r = run(["validate"]);
  assert.equal(r.status, 0, r.stdout);
});

// --- FAFF-256: the upper (YAGNI) gate producer (`faff prdr yagni`) ---
const yagni = (args) => run(["yagni", ...args]);
const yagniJson = (args) => JSON.parse(yagni(args).stdout);

test("yagni: trace + methodology-admit + adversarial-survived → admit, emits 255's upper shape", () => {
  const v = yagniJson(["--prd-goal", "ship booking", "--prd-goals", '["ship booking","reduce no-shows"]',
    "--proposal", "admit", "--proposal-reason", "thin MVP", "--serves-goal", "--within-scope", "--challenge", "survived"]);
  assert.equal(v.admit, true);
  assert.equal(typeof v.reason, "string");
  assert.equal(v.trace_to_goal, true);
});

test("yagni: produced verdict is contract-conformant and feeds `prdr admit --upper` to an admit disposition", () => {
  const out = yagni(["--prd-goal", "ship booking", "--prd-goals", '["ship booking"]', "--proposal", "admit", "--challenge", "survived"]).stdout;
  const c = spawnSync(process.execPath, [BIN, "contract", "prdr-yagni"], { input: out, encoding: "utf8" });
  assert.equal(c.status, 0, `produced verdict must be conformant: ${out}\n${c.stderr}`);
  const upper = JSON.parse(out);
  const adm = spawnSync(process.execPath, [BIN, "prdr", "admit", "X", "--actor", "loop", "--supersedes-provenance", "loop",
    "--upper", JSON.stringify({ admit: upper.admit, reason: upper.reason })], { encoding: "utf8" });
  assert.equal(JSON.parse(adm.stdout).disposition, "admit");
});

test("yagni: no PRD-goal trace → reject at the door, no slot call needed", () => {
  const v = yagniJson(["--prd-goal", "gold-plate the dashboard", "--prd-goals", '["ship booking"]', "--proposal", "admit", "--challenge", "survived"]);
  assert.equal(v.admit, false);
  assert.equal(v.trace_to_goal, false);
  assert.match(v.reason, /no PRD-goal trace/);
});

test("yagni: disagreement → conservative reject (adversarial overturns the methodology proposal)", () => {
  const v = yagniJson(["--prd-goal", "ship booking", "--prd-goals", '["ship booking"]', "--proposal", "admit", "--challenge", "overturned", "--challenge-reason", "exceeds scope"]);
  assert.equal(v.admit, false);
  assert.match(v.reason, /conservative reject/);
});

test("yagni: Phase-2 inconclusive (no --challenge) → conservative reject, never a silent admit", () => {
  const v = yagniJson(["--prd-goal", "ship booking", "--prd-goals", '["ship booking"]', "--proposal", "admit"]);
  assert.equal(v.admit, false);
  assert.equal(v.challenge.ran, false);
});

test("yagni: grounding is advisory — its absence never blocks an otherwise-admittable PRDR", () => {
  const v = yagniJson(["--prd-goal", "ship booking", "--prd-goals", '["ship booking"]', "--proposal", "admit", "--challenge", "survived"]);
  assert.equal(v.grounding_present, false);
  assert.equal(v.admit, true);
});

test("yagni: bad --proposal / --challenge / malformed --prd-goals are usage errors (exit 2)", () => {
  assert.equal(yagni(["--prd-goal", "x", "--prd-goals", '["x"]', "--proposal", "maybe"]).status, 2);
  assert.equal(yagni(["--prd-goal", "x", "--prd-goals", '["x"]', "--challenge", "sideways"]).status, 2);
  assert.equal(yagni(["--prd-goal", "x", "--prd-goals", "notjson"]).status, 2);
});

// --- FAFF-257: the lower (coverage) gate + prd-satisfied roll-up ---
const coverage = (args) => run(["coverage", ...args]);
const coverageJson = (args) => JSON.parse(coverage(args).stdout);

test("coverage: every goal covered → covered (255's lower verdict), but conservative until DoDs verified", () => {
  const v = coverageJson(["--prd-goals", '["ship booking","reduce no-shows"]',
    "--live-prdrs", '[{"id":"0001","prd_goal":"ship booking"},{"id":"0002","prd_goal":"reduce no-shows"}]']);
  assert.equal(v.covered, true);
  assert.deepEqual(v.uncovered_goals, []);
  // no FAFF-34 verdicts supplied → unverified ⇒ not satisfied (the conservative default)
  assert.equal(v.satisfied, false);
  assert.match(v.reason, /unmet\/unverified/);
});

test("coverage: a goal with no live PRDR → uncovered (the lower violation, no silent abandonment)", () => {
  const v = coverageJson(["--prd-goals", '["ship booking","reduce no-shows"]',
    "--live-prdrs", '[{"id":"0001","prd_goal":"ship booking"}]']);
  assert.equal(v.covered, false);
  assert.ok(v.uncovered_goals.includes("reduce no-shows"));
});

test("coverage: a supersession dropping a goal's last live PRDR feeds `prdr admit --lower` → reject", () => {
  // prospective live set excludes the superseded PRDR; the goal loses its last cover.
  const v = coverageJson(["--prd-goals", '["ship booking","reduce no-shows"]',
    "--live-prdrs", '[{"id":"0001","prd_goal":"ship booking"}]']);
  const adm = spawnSync(process.execPath, [BIN, "prdr", "admit", "X", "--actor", "loop", "--supersedes-provenance", "loop",
    "--lower", JSON.stringify({ covered: v.covered, uncovered_goals: v.uncovered_goals })], { encoding: "utf8" });
  const out = JSON.parse(adm.stdout);
  assert.equal(out.lower.covered, false);
  assert.equal(out.disposition, "reject");
});

test("coverage: covered + every live PRDR DoD met → prd-satisfied:true (the no-gap roll-up)", () => {
  const v = coverageJson(["--prd-goals", '["g1","g2"]',
    "--live-prdrs", '[{"id":"0001","prd_goal":"g1"},{"id":"0002","prd_goal":"g2"}]',
    "--dod-verdicts", '{"0001":"met","0002":"met"}']);
  assert.equal(v.covered, true);
  assert.equal(v.completion.all_met, true);
  assert.equal(v.satisfied, true);
  assert.equal(v.reason, "");
});

test("coverage: conservative default — a single unverified DoD (FAFF-34 absent) blocks prd-satisfied", () => {
  const v = coverageJson(["--prd-goals", '["g1","g2"]',
    "--live-prdrs", '[{"id":"0001","prd_goal":"g1"},{"id":"0002","prd_goal":"g2"}]',
    "--dod-verdicts", '{"0001":"met"}']); // 0002 has no verdict ⇒ unverified ⇒ not met
  assert.equal(v.covered, true);
  assert.equal(v.satisfied, false);
  assert.ok(v.completion.unmet_or_unverified.includes("0002"));
});

test("coverage: produced verdict is contract-conformant (pipes to `faff contract prd-coverage`)", () => {
  const out = coverage(["--prd-goals", '["g1"]', "--live-prdrs", '[{"id":"0001","prd_goal":"g1","dod_verdict":"met"}]']).stdout;
  const c = spawnSync(process.execPath, [BIN, "contract", "prd-coverage"], { input: out, encoding: "utf8" });
  assert.equal(c.status, 0, `produced verdict must be conformant: ${out}\n${c.stderr}`);
});

test("coverage: additive/pure — an empty PRD (no goals) is vacuously covered + satisfied", () => {
  const v = coverageJson(["--prd-goals", "[]"]);
  assert.equal(v.covered, true);
  assert.equal(v.satisfied, true);
  assert.deepEqual(v.uncovered_goals, []);
});

test("coverage: malformed --prd-goals / --live-prdrs / --dod-verdicts are usage errors (exit 2)", () => {
  assert.equal(coverage(["--prd-goals", "notjson"]).status, 2);
  assert.equal(coverage(["--prd-goals", '["g"]', "--live-prdrs", "notjson"]).status, 2);
  assert.equal(coverage(["--prd-goals", '["g"]', "--dod-verdicts", "[1,2]"]).status, 2);
});

// --- FAFF-815: plural citation + the three-goal-set arbitration (over-scope vs under-citation, Q7 ground) ---
const D5 = '["g1","g2","g3","g4","g5"]';

test("856 new: --prd-goals '[\"g1\",\"g2\",\"g3\"]' writes all three into the plural PRD-goals field; list --json emits prd_goals", () => {
  const root = tmpRepo();
  const p = run(["new", "MVP", "--container", "shortener", "--prd-goals", '["g1","g2","g3"]', "--provenance", "loop", "--date", "2026-08-16", "--root", root]).stdout.trim();
  assert.match(readFileSync(p, "utf8"), /\*\*PRD-goals:\*\* \["g1","g2","g3"\]/);
  const listed = JSON.parse(run(["list", "--json", "--root", root]).stdout);
  assert.deepEqual(listed[0].prd_goals, ["g1", "g2", "g3"]);
  assert.equal(listed[0].prd_goal, "g1");   // primary retained
  assert.equal(run(["validate", "--root", root]).status, 0);
  rmSync(root, { recursive: true, force: true });
});

// FAFF-856 — the fix itself: a single --prd-goal whose own text contains a comma is no longer
// fragmented on write (the OLD bare comma-join bug this ticket closes). It stores/round-trips
// as exactly ONE goal, comma included.
test("856 new: --prd-goal with an internal comma writes ONE goal, not fragmented (the bug fix)", () => {
  const root = tmpRepo();
  const goal = "Codes survive an api container restart, proving the datastore is real.";
  const p = run(["new", "Persistence", "--container", "api", "--prd-goal", goal, "--provenance", "loop", "--date", "2026-08-18", "--root", root]).stdout.trim();
  assert.match(readFileSync(p, "utf8"), /\*\*PRD-goals:\*\* \["Codes survive an api container restart, proving the datastore is real\."\]/);
  const listed = JSON.parse(run(["list", "--json", "--root", root]).stdout);
  assert.deepEqual(listed[0].prd_goals, [goal]);
  assert.equal(listed[0].prd_goal, goal);
  const cov = JSON.parse(run(["coverage", "--prd-goals", JSON.stringify([goal]), "--root", root]).stdout);
  assert.equal(cov.covered, true, "the comma-bearing goal must be citable/coverable, not permanently uncovered");
  rmSync(root, { recursive: true, force: true });
});

// FAFF-856 — the `new --prd-goals` guard: malformed values exit 2, mirroring coverage/yagni/distance.
test("856 new --prd-goals guard: malformed JSON / non-array exits 2 with the pinned stderr, writes no record", () => {
  const root = tmpRepo();
  const r1 = run(["new", "T", "--container", "c", "--prd-goals", "not json", "--root", root]);
  assert.equal(r1.status, 2);
  assert.match(r1.stderr, /faff prdr new: --prd-goals is not valid JSON:/);
  const r2 = run(["new", "T", "--container", "c", "--prd-goals", '{"a":1}', "--root", root]);
  assert.equal(r2.status, 2);
  assert.match(r2.stderr, /faff prdr new: --prd-goals must be a JSON array of strings/);
  const r3 = run(["new", "T", "--container", "c", "--root", root]); // neither --prd-goal nor --prd-goals
  assert.equal(r3.status, 2);
  assert.match(r3.stderr, /--prd-goal or --prd-goals is required/);
  const listed = JSON.parse(run(["list", "--json", "--root", root]).stdout);
  assert.deepEqual(listed, []); // no record written on any of the three refusals
  rmSync(root, { recursive: true, force: true });
});

test("815 validate: a legacy single PRD-goal record still validates; a record with neither is flagged", () => {
  const legacy = `# PRDR 0001 — legacy\n\n- **Status:** Proposed\n- **Provenance:** loop\n- **Date:** 2026-08-16\n- **Container:** c\n- **PRD-goal:** only\n\n## Context\nx\n\n## Decision\ny\n\n## Scope\nz\n\n## Definition of done\nw\n`;
  const noGoal = `# PRDR 0001 — nogoal\n\n- **Status:** Proposed\n- **Provenance:** loop\n- **Date:** 2026-08-16\n- **Container:** c\n\n## Context\nx\n\n## Decision\ny\n\n## Scope\nz\n\n## Definition of done\nw\n`;
  const rOk = tmpRepo({ "0001-legacy.md": legacy });
  assert.equal(run(["validate", "--root", rOk]).status, 0);
  rmSync(rOk, { recursive: true, force: true });
  const rBad = tmpRepo({ "0001-nogoal.md": noGoal });
  assert.match(run(["validate", "--root", rBad]).stdout, /missing PRD-goal/);
  rmSync(rBad, { recursive: true, force: true });
});

test("815 AC (WHY): cite all five, DoD covers all five, survived → admit, trace, over_scope false", () => {
  const v = yagniJson(["--prd-goal", "g1,g2,g3,g4,g5", "--prd-goals", D5, "--proposal", "admit", "--challenge", "survived", "--dod-covers", D5]);
  assert.equal(v.admit, true);
  assert.equal(v.trace_to_goal, true);
  assert.equal(v.over_scope, false);
});

test("yagni: structured citations preserve a goal containing a comma through arbitration", () => {
  const cited = ["draft, approve", "publish"];
  const decide = (declared) => {
    const result = yagni(["--cited-goals", JSON.stringify(cited), "--prd-goals", JSON.stringify(declared),
      "--proposal", "admit", "--challenge", "survived", "--dod-covers", JSON.stringify(cited)]);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  };
  const matched = decide(cited);
  assert.deepEqual(matched.cited_goals, cited);
  assert.equal(matched.trace_to_goal, true);
  assert.equal(matched.admit, true);
  const split = decide(["draft", "approve", "publish"]);
  assert.equal(split.trace_to_goal, false);
  assert.equal(split.admit, false);
});

test("yagni: reject malformed or conflicting citation inputs before emitting a verdict", () => {
  for (const args of [
    ["--cited-goals", "invalid"],
    ["--cited-goals", "{}"],
    ["--cited-goals", '["ok", false]'],
    ["--cited-goals", '["ok", " "]'],
    ["--cited-goals", '["ok"]', "--prd-goal", "different"],
  ]) {
    const result = yagni(args);
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /--cited-goals/);
    assert.equal(result.stdout, "");
  }
  const wrongVerb = run(["list", "--cited-goals", '["ok"]']);
  assert.equal(wrongVerb.status, 2);
  assert.match(wrongVerb.stderr, /only valid for yagni/);
  assert.equal(yagniJson(["--cited-goals", "[]", "--prd-goals", '["ok"]']).trace_to_goal, false);
});

test("815 AC#1: under-citation + overturn(over-scope) → admit; cited_goals echoes the widened set", () => {
  const v = yagniJson(["--prd-goal", "g1", "--prd-goals", D5, "--proposal", "admit", "--challenge", "overturned", "--challenge-ground", "over-scope", "--dod-covers", D5]);
  assert.equal(v.admit, true);
  assert.deepEqual([...v.cited_goals].sort(), ["g1", "g2", "g3", "g4", "g5"]);
});

test("815 Q7: under-citation + overturn on a NON-scope ground (unserved) → conservative reject", () => {
  const v = yagniJson(["--prd-goal", "g1", "--prd-goals", D5, "--proposal", "admit", "--challenge", "overturned", "--challenge-ground", "unserved", "--dod-covers", D5]);
  assert.equal(v.admit, false);
  assert.equal(v.challenge.ground, "unserved");
});

test("815 AC#3: genuine over-scope (V⊄D) + survived → reject, over_scope true, names the extra goal", () => {
  const v = yagniJson(["--prd-goal", "g1", "--prd-goals", D5, "--proposal", "admit", "--challenge", "survived", "--dod-covers", '["g1","analytics dashboard"]']);
  assert.equal(v.admit, false);
  assert.equal(v.over_scope, true);
  assert.match(v.reason, /analytics dashboard/);
});

test("815 back-compat: --dod-covers omitted (V=∅) + overturn → reject for any ground", () => {
  const v = yagniJson(["--prd-goal", "g1", "--prd-goals", D5, "--proposal", "admit", "--challenge", "overturned", "--challenge-ground", "over-scope"]);
  assert.equal(v.admit, false);
  assert.deepEqual(v.dod_covers, []);
});

test("815: an over-scope-ground admit is contract-conformant and feeds `prdr admit --upper` → admit", () => {
  const out = yagni(["--prd-goal", "g1", "--prd-goals", D5, "--proposal", "admit", "--challenge", "overturned", "--challenge-ground", "over-scope", "--dod-covers", D5]).stdout;
  const c = spawnSync(process.execPath, [BIN, "contract", "prdr-yagni"], { input: out, encoding: "utf8" });
  assert.equal(c.status, 0, `${out}\n${c.stderr}`);
  const upper = JSON.parse(out);
  const adm = spawnSync(process.execPath, [BIN, "prdr", "admit", "X", "--actor", "loop", "--supersedes-provenance", "loop",
    "--upper", JSON.stringify({ admit: upper.admit, reason: upper.reason })], { encoding: "utf8" });
  assert.equal(JSON.parse(adm.stdout).disposition, "admit");
});

test("815: bad --challenge-ground / malformed --dod-covers are usage errors (exit 2)", () => {
  assert.equal(yagni(["--prd-goal", "g1", "--prd-goals", D5, "--challenge-ground", "sideways"]).status, 2);
  assert.equal(yagni(["--prd-goal", "g1", "--prd-goals", D5, "--dod-covers", "notjson"]).status, 2);
});

test("815 coverage (AC#2): the union of a PRDR's plural prd_goals flips covered:true", () => {
  const covered = coverageJson(["--prd-goals", D5, "--live-prdrs", '[{"id":"0001","prd_goals":["g1","g2","g3","g4","g5"]}]']);
  assert.equal(covered.covered, true);
  assert.deepEqual(covered.uncovered_goals, []);
  const legacy = coverageJson(["--prd-goals", D5, "--live-prdrs", '[{"id":"0001","prd_goal":"g1"}]']);
  assert.equal(legacy.covered, false);   // legacy single-goal still accepted, covers one
  assert.equal(legacy.uncovered_goals.length, 4);
});
