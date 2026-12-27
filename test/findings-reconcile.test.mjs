// FAFF-569 — resolved-elsewhere correlation (the deterministic half of tidy's
// finding-ticket diagnostic).
//
// Integration smoke over the real CLI seam: `faff findings-reconcile` reads the
// agent-fetched { finding_tickets, fix_corpus } on stdin and emits candidates.
// The pure correlation + anchor-grammar cases are the first block below, one test
// per case, and call the module directly (the purity case reads its source). The
// spawned tests prove the real binary wiring (dispatch + stdin read + exit codes)
// end-to-end, including the spec's known-incident smoke (FAFF-551 vs its merged
// 3-way split).

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { correlate, extractAnchor, validateInput } from "../plugin/skills/faff/bin/lib/findings-reconcile.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const faffBin = path.join(repoRoot, "plugin", "skills", "faff", "bin", "faff");
const modulePath = path.join(repoRoot, "plugin", "skills", "faff", "bin", "lib", "findings-reconcile.js");

function faff(args, stdin) {
  const r = spawnSync("node", [faffBin, ...args], { cwd: repoRoot, encoding: "utf8", input: stdin });
  return { stdout: r.stdout, stderr: r.stderr, code: r.status };
}

const LOG = ".faff/logs/2026-07-18/225751-beep-boop-findings.md";

// --- anchor grammar ---
test("anchor: extracts log path + finding id (case-insensitive)", () => {
  const a = extractAnchor(`Full writeup: ${LOG} (Finding F3) in the SUT repo.`);
  assert.ok(a);
  assert.equal(a.log_path, LOG);
  assert.equal(a.finding_id, "F3");
});
test("anchor: log path with no finding id -> finding_id null", () => {
  const a = extractAnchor(`see ${LOG} for details`);
  assert.ok(a);
  assert.equal(a.log_path, LOG);
  assert.equal(a.finding_id, null);
});
test("anchor: no findings-log path -> null (not anchor-identifiable)", () => {
  assert.equal(extractAnchor("an ordinary bug description with no log citation"), null);
});
test("anchor: backtick-quoted path is captured without the backticks", () => {
  const a = extractAnchor(`writeup: \`${LOG}\` (finding F1)`);
  assert.ok(a);
  assert.equal(a.log_path, LOG);
});

// --- the known-incident smoke (spec scenario 1): FAFF-551 vs the 3-way split ---
const ft551 = { id: "FAFF-551", status: "Todo", symptom_text: `git-only orchestrator gap. Full writeup: ${LOG} (finding F2).` };
const split = [
  { ref: "FAFF-556", merged: true, source_ticket: "FAFF-556", anchors: [], cited_ticket_ids: ["FAFF-551"], text: "Split of FAFF-551 (slice 1 of 3)" },
  { ref: "FAFF-557", merged: true, source_ticket: "FAFF-557", anchors: [], cited_ticket_ids: ["FAFF-551"], text: "Split of FAFF-551 (slice 2 of 3)" },
  { ref: "FAFF-559", merged: true, source_ticket: "FAFF-559", anchors: [], cited_ticket_ids: ["FAFF-551"], text: "Split of FAFF-551 (slice 3 of 3)" },
];
test("known incident: one strong candidate carrying all three merged fixes", () => {
  const c = correlate([ft551], split);
  assert.equal(c.length, 1);
  assert.equal(c[0].finding, "FAFF-551");
  assert.equal(c[0].strength, "strong");
  assert.equal(c[0].evidence.length, 3);
  assert.ok(c[0].evidence.every((e) => e.kind === "tracker-relation" && e.merged));
});

// --- anchor co-reference (log-path + finding-id tighten) ---
const fxAnchor = { ref: "FAFF-900", merged: true, source_ticket: "FAFF-900", anchors: [LOG], cited_ticket_ids: [], text: "resolves finding F2 from the run log" };
test("anchor-coref: shared log path + matching finding id in fix text -> strong", () => {
  const c = correlate([ft551], [fxAnchor]);
  assert.equal(c.length, 1);
  assert.equal(c[0].evidence[0].kind, "anchor-coref");
  assert.equal(c[0].strength, "strong");
});
test("anchor-coref: shared log path but a DIFFERENT finding id in play -> no match when ids conflict", () => {
  const fx = { ...fxAnchor, text: "resolves finding F9 only" };
  const c = correlate([ft551], [fx]);
  assert.equal(c.length, 0);
});
test("anchor-coref: finding with log path but NO id matches on path alone", () => {
  const ft = { id: "FAFF-800", status: "Backlog", symptom_text: `see ${LOG}` };
  const c = correlate([ft], [{ ...fxAnchor, text: "" }]);
  assert.equal(c.length, 1);
  assert.equal(c[0].evidence[0].kind, "anchor-coref");
});

// --- self-reference guard (spec scenario 2) ---
test("self-reference: a fix under the finding's own number is never evidence", () => {
  const ft = { id: "FAFF-552", status: "Todo", symptom_text: `writeup ${LOG} (finding F3)` };
  const own = { ref: "PR#440", merged: true, source_ticket: "FAFF-552", anchors: [LOG], cited_ticket_ids: ["FAFF-552"], text: "fix(FAFF-552) finding F3" };
  assert.equal(correlate([ft], [own]).length, 0);
});
test("self-reference: fx.ref equal to the finding id is likewise excluded", () => {
  const ft = { id: "FAFF-552", status: "Todo", symptom_text: "no anchor" };
  const own = { ref: "FAFF-552", merged: true, source_ticket: null, anchors: [], cited_ticket_ids: ["FAFF-552"], text: "" };
  assert.equal(correlate([ft], [own]).length, 0);
});

// --- unmerged-fix downgrade ---
test("unmerged fix citing the finding -> surfaced but weak, never strong", () => {
  const c = correlate([ft551], [{ ...split[0], merged: false }]);
  assert.equal(c.length, 1);
  assert.equal(c[0].strength, "weak");
});
test("one merged among unmerged evidence -> strong (any merged deterministic evidence suffices)", () => {
  const c = correlate([ft551], [{ ...split[0], merged: false }, split[1]]);
  assert.equal(c.length, 1);
  assert.equal(c[0].strength, "strong");
});

// --- terminal filter ---
test("terminal finding (Done) is never a candidate", () => {
  const ft = { ...ft551, status: "Done" };
  assert.equal(correlate([ft], split).length, 0);
});
test("terminal filter is name-based + case-insensitive (Cancelled, Duplicate)", () => {
  assert.equal(correlate([{ ...ft551, status: "cancelled" }, { ...ft551, id: "FAFF-802", status: "Duplicate" }], split).length, 0);
});
test("unrecognised status stays non-terminal (fail toward surfacing)", () => {
  const ft = { ...ft551, status: "Weird Custom State" };
  assert.equal(correlate([ft], split).length, 1);
});

// --- supplied-anchor precedence + explicit null ---
test("a supplied anchor object is honoured over grammar extraction", () => {
  const ft = { id: "FAFF-803", status: "Todo", anchor: { log_path: LOG, finding_id: null }, symptom_text: "no path here" };
  const c = correlate([ft], [{ ...fxAnchor, cited_ticket_ids: [] }]);
  assert.equal(c.length, 1);
});
test("anchor explicitly null -> symptom-only ticket, no anchor correlation", () => {
  const ft = { id: "FAFF-804", status: "Todo", anchor: null, symptom_text: `see ${LOG}` };
  const c = correlate([ft], [{ ...fxAnchor, cited_ticket_ids: [] }]);
  assert.equal(c.length, 0);
});

// --- evidence ordering + multi-fix collapse ---
test("evidence orders anchor-coref before tracker-relation", () => {
  const ft = { id: "FAFF-805", status: "Todo", symptom_text: `see ${LOG} (finding F2)` };
  const both = { ref: "FAFF-901", merged: true, source_ticket: "FAFF-901", anchors: [LOG], cited_ticket_ids: ["FAFF-805"], text: "finding F2" };
  const c = correlate([ft], [both]);
  assert.equal(c.length, 1);
  assert.equal(c[0].evidence[0].kind, "anchor-coref");
  assert.equal(c[0].evidence[1].kind, "tracker-relation");
});
test("multiple fixes collapse into ONE candidate per finding", () => {
  const c = correlate([ft551], split);
  assert.equal(c.length, 1);
});

// --- input validation (exit-2 class) ---
test("validate: non-object input rejected", () => {
  assert.ok(validateInput([1, 2]).length > 0);
});
test("validate: missing arrays rejected", () => {
  assert.equal(validateInput({}).length, 2);
});
test("validate: ft without id / fx without ref+merged rejected", () => {
  assert.ok(validateInput({ finding_tickets: [{}], fix_corpus: [{ ref: "", merged: "yes" }] }).length >= 3);
});
test("validate: minimal well-formed input passes", () => {
  assert.equal(validateInput({ finding_tickets: [{ id: "A-1", status: "Todo" }], fix_corpus: [{ ref: "A-2", merged: true }] }).length, 0);
});
test("validate: a supplied anchor with a regex-metachar finding_id is refused (never a RegExp crash)", () => {
  assert.equal(validateInput({ finding_tickets: [{ id: "A-1", status: "Todo", anchor: { log_path: LOG, finding_id: "F(3" } }], fix_corpus: [] }).length, 1);
});
test("validate: a malformed anchor object (no log_path) is refused", () => {
  assert.equal(validateInput({ finding_tickets: [{ id: "A-1", status: "Todo", anchor: { finding_id: "F3" } }], fix_corpus: [] }).length, 1);
});
test("validate: a well-shaped supplied anchor + explicit null both pass", () => {
  assert.equal(validateInput({ finding_tickets: [{ id: "A-1", status: "Todo", anchor: { log_path: LOG, finding_id: "F3" } }, { id: "A-2", status: "Todo", anchor: null }], fix_corpus: [] }).length, 0);
});
test("validate: a non-string status is refused (spec types it status: string)", () => {
  assert.equal(validateInput({ finding_tickets: [{ id: "A-1", status: 123 }], fix_corpus: [] }).length, 1);
});
test("extractAnchor: two successive calls on the same text both match (stateless regex)", () => {
  const t = `see ${LOG} here`;
  const a = extractAnchor(t);
  const b = extractAnchor(t);
  assert.ok(a);
  assert.ok(b);
  assert.equal(a.log_path, LOG);
  assert.equal(b.log_path, LOG);
});

// --- purity: no tracker/network access anywhere in this module ---
test("purity: module never requires an http/https/net module", () => {
  const src = fs.readFileSync(modulePath, "utf8");
  assert.doesNotMatch(src, /require\(["'](?:http|https|net)["']\)/);
});

test("known incident: FAFF-551 vs merged 3-way split -> one strong candidate citing all three (spec smoke)", () => {
  const input = JSON.stringify({
    finding_tickets: [
      { id: "FAFF-551", status: "Todo", title: "git-only orchestrator gap", symptom_text: `Full writeup: ${LOG} (finding F2).` },
    ],
    fix_corpus: [
      { ref: "FAFF-556", merged: true, source_ticket: "FAFF-556", anchors: [], cited_ticket_ids: ["FAFF-551"], text: "Split of FAFF-551 (slice 1 of 3)" },
      { ref: "FAFF-557", merged: true, source_ticket: "FAFF-557", anchors: [], cited_ticket_ids: ["FAFF-551"], text: "Split of FAFF-551 (slice 2 of 3)" },
      { ref: "FAFF-559", merged: true, source_ticket: "FAFF-559", anchors: [], cited_ticket_ids: ["FAFF-551"], text: "Split of FAFF-551 (slice 3 of 3)" },
    ],
  });
  const r = faff(["findings-reconcile", "--stdin"], input);
  assert.equal(r.code, 0);
  const out = JSON.parse(r.stdout);
  assert.equal(out.candidates.length, 1);
  const c = out.candidates[0];
  assert.equal(c.finding, "FAFF-551");
  assert.equal(c.strength, "strong");
  assert.equal(c.evidence.length, 3);
  assert.deepEqual(c.evidence.map((e) => e.fix_ref).sort(), ["FAFF-556", "FAFF-557", "FAFF-559"]);
  assert.ok(c.evidence.every((e) => e.merged === true));
});

test("self-reference guard: a finding whose only merged PR is its own is NOT surfaced (spec scenario 2)", () => {
  const input = JSON.stringify({
    finding_tickets: [{ id: "FAFF-552", status: "Todo", symptom_text: `writeup ${LOG} (finding F3)` }],
    fix_corpus: [{ ref: "PR#440", merged: true, source_ticket: "FAFF-552", anchors: [LOG], cited_ticket_ids: ["FAFF-552"], text: "fix(FAFF-552): finding F3" }],
  });
  const r = faff(["findings-reconcile", "--stdin"], input);
  assert.equal(r.code, 0);
  assert.deepEqual(JSON.parse(r.stdout), { candidates: [] });
});

test("unmerged fix citing the finding -> weak, never strong", () => {
  const input = JSON.stringify({
    finding_tickets: [{ id: "FAFF-800", status: "Backlog", symptom_text: "no anchor here" }],
    fix_corpus: [{ ref: "FAFF-801", merged: false, source_ticket: "FAFF-801", anchors: [], cited_ticket_ids: ["FAFF-800"], text: "" }],
  });
  const r = faff(["findings-reconcile", "--stdin"], input);
  assert.equal(r.code, 0);
  const out = JSON.parse(r.stdout);
  assert.equal(out.candidates.length, 1);
  assert.equal(out.candidates[0].strength, "weak");
});

test("terminal finding (Done) never surfaces, judged from the supplied live status", () => {
  const input = JSON.stringify({
    finding_tickets: [{ id: "FAFF-802", status: "Done", symptom_text: `see ${LOG}` }],
    fix_corpus: [{ ref: "FAFF-803", merged: true, source_ticket: "FAFF-803", anchors: [LOG], cited_ticket_ids: ["FAFF-802"], text: "" }],
  });
  const r = faff(["findings-reconcile", "--stdin"], input);
  assert.equal(r.code, 0);
  assert.deepEqual(JSON.parse(r.stdout), { candidates: [] });
});

test("anchor co-reference alone (no citation) surfaces a strong candidate", () => {
  const input = JSON.stringify({
    finding_tickets: [{ id: "FAFF-804", status: "Todo", symptom_text: `Full writeup: ${LOG} (finding F1).` }],
    fix_corpus: [{ ref: "FAFF-805", merged: true, source_ticket: "FAFF-805", anchors: [LOG], cited_ticket_ids: [], text: "resolves finding F1" }],
  });
  const r = faff(["findings-reconcile", "--stdin"], input);
  assert.equal(r.code, 0);
  const out = JSON.parse(r.stdout);
  assert.equal(out.candidates.length, 1);
  assert.equal(out.candidates[0].evidence[0].kind, "anchor-coref");
});

test("malformed stdin -> exit 2, no stdout verdict (loud, never a silent empty result)", () => {
  const r = faff(["findings-reconcile", "--stdin"], "{ not valid json");
  assert.equal(r.code, 2);
  assert.equal(r.stdout.trim(), "");
  assert.match(r.stderr, /not valid JSON/);
});

test("well-formed JSON with missing arrays -> exit 2 naming the faults", () => {
  const r = faff(["findings-reconcile", "--stdin"], JSON.stringify({ finding_tickets: "nope" }));
  assert.equal(r.code, 2);
  assert.match(r.stderr, /finding_tickets is not an array/);
  assert.match(r.stderr, /fix_corpus is not an array/);
});
