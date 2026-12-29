// ===========================================================================
// === region:factory — quality — FAFF-418: per-run quality/outcome telemetry (the mirror of economics). ===
// The quality half of the cost/quality loop. economics answers "what did this run
// cost?"; quality answers "how well did it go?" — park rate, rework rate, and the
// distribution of which gate caught a defect. PURE, read-only (parity with economics /
// budget check / runcheck): no tracker, no network, no LLM. It COMPOSES data faff
// already produces — the run ledger's terminal outcomes (authoritative) and the FAFF-35
// events.jsonl issue-outcome events' FAFF-418 gate/rework tags — into a QualityReport.
//
// PAIRS WITH economics BY CONSTRUCTION (ADR-0051): quality and economics are separate
// commands sharing the same run ledger, run_id, and the EXACT shipped/attempt
// denominators (ECONOMICS_BUCKET_ORDER + BUDGET_NON_ATTEMPT_OUTCOMES), so a `$/quality`
// read = economics.cost_per_shipped beside quality.park_rate on one run, and the two can
// never drift on how many builds a run attempted. No cost is duplicated into quality.
//
// NON-LEAK (parity with economics): outcome-names, gate-names, counts and rates only —
// never any finding, spec, or transcript payload.
// ===========================================================================

// Fixed render order for the gate-catch distribution (kept in step with the
// QUALITY_GATE_CATCHES validator vocab in the governance region).

const fs = require("node:fs");
const path = require("node:path");
const { BUDGET_NON_ATTEMPT_OUTCOMES } = require("./budget");
const { ECONOMICS_BUCKET_ORDER, readRunEvents } = require("./economics");
const { findRoot, latestRunDir, readLedger } = require("./shared-infra");

const QUALITY_GATE_ORDER = ["structural", "adversarial", "holdout", "ci"];

// PURE QualityReport core — no I/O. Given the run ledger (authoritative terminal
// outcomes) and the parsed events.jsonl record array (gate/rework detail), derive the
// full QualityReport. Run-level RATES (park_rate, rework_rate) use attempt_count
// (dispatched builds — the same exclusion economics' cost_per_attempt uses) as the
// denominator so the two reconcile; mean_turns averages over tagged_attempts (the
// population the report names). A 0 denominator yields null (never 0/0). gate_catch +
// rework derive from issue-outcome events and degrade cleanly to []/null when no
// events.jsonl exists.
function computeQualityReport(ledger, events, opts) {
  opts = opts || {};
  const outcomes = (ledger && ledger.outcomes && typeof ledger.outcomes === "object") ? ledger.outcomes : {};
  const evs = Array.isArray(events) ? events : [];

  // Outcome buckets — ledger-authoritative, ECONOMICS_BUCKET_ORDER (shared with
  // economics so both agree on bucket ordering + which outcomes exist).
  const counts = new Map();
  for (const k of Object.keys(outcomes)) counts.set(outcomes[k], (counts.get(outcomes[k]) || 0) + 1);
  const ordered = ECONOMICS_BUCKET_ORDER.filter((b) => counts.has(b))
    .concat([...counts.keys()].filter((b) => !ECONOMICS_BUCKET_ORDER.includes(b)).sort());
  const buckets = ordered.map((b) => ({ bucket: b, count: counts.get(b) }));

  const shipped_count = counts.get("shipped") || 0;
  const parked_count = counts.get("parked") || 0;
  // attempt_count: dispatched builds — every recorded outcome EXCEPT the never-dispatched
  // ones (identical to economics' derivation, BUDGET_NON_ATTEMPT_OUTCOMES).
  let attempt_count = 0;
  for (const k of Object.keys(outcomes)) if (!BUDGET_NON_ATTEMPT_OUTCOMES.has(outcomes[k])) attempt_count++;
  const rate = (num) => attempt_count > 0 ? Number((num / attempt_count).toFixed(4)) : null;

  // Latest issue-outcome event per issue carries the FAFF-418 gate/rework tags.
  const latestByIssue = new Map();
  for (const ev of evs) {
    if (!ev || ev.type !== "issue-outcome" || ev.issue === undefined || ev.issue === null || ev.issue === "") continue;
    const prev = latestByIssue.get(ev.issue);
    // seq is the authoritative monotonic order; keep the highest-seq event for the
    // issue. Strictly greater: on a (malformed) reused seq the FIRST encountered
    // wins, so selection stays seq-deterministic rather than order-dependent.
    if (!prev || (Number.isInteger(ev.seq) && (!Number.isInteger(prev.seq) || ev.seq > prev.seq))) {
      latestByIssue.set(ev.issue, ev);
    }
  }
  const hasEvents = evs.length > 0;

  // gate-catch distribution — count issue-outcome events carrying a valid data.gate,
  // EXCLUDING issues the ledger says shipped: gate_catch is "which gate caught a
  // non-shipped build" (a caught-then-shipped build's gate tag stays visible in
  // per_issue, and its rework still counts in the rework rollup).
  const gateCounts = new Map();
  for (const ev of latestByIssue.values()) {
    if (outcomes[ev.issue] === "shipped") continue;
    const g = ev.data && typeof ev.data === "object" ? ev.data.gate : undefined;
    if (typeof g === "string" && QUALITY_GATE_ORDER.includes(g)) gateCounts.set(g, (gateCounts.get(g) || 0) + 1);
  }
  const gateOrdered = QUALITY_GATE_ORDER.filter((g) => gateCounts.has(g))
    .concat([...gateCounts.keys()].filter((g) => !QUALITY_GATE_ORDER.includes(g)).sort());
  const gate_catch = gateOrdered.map((g) => ({ gate: g, count: gateCounts.get(g) }));

  // rework rollup — over issue-outcome events carrying a data.rework_turns integer.
  let total_turns = 0, reworked_attempts = 0, tagged_attempts = 0;
  for (const ev of latestByIssue.values()) {
    const rt = ev.data && typeof ev.data === "object" ? ev.data.rework_turns : undefined;
    if (!Number.isInteger(rt) || rt < 0) continue;
    tagged_attempts++;
    total_turns += rt;
    if (rt > 0) reworked_attempts++;
  }
  const rework = hasEvents ? {
    total_turns,
    reworked_attempts,
    tagged_attempts,
    // rework_rate is over attempt_count (matching park_rate) so run-level rates
    // share one denominator; null when no build was dispatched. Its numerator is
    // event-derived, so when tags don't cover every attempt it is a LOWER BOUND —
    // the coverage warning below makes that explicit rather than silent.
    rework_rate: rate(reworked_attempts),
    // mean_turns is over tagged_attempts — the population whose size the report
    // states — so mean_turns * tagged_attempts reconstructs total_turns exactly;
    // null when no attempt carried a rework tag (never diluted by untagged builds).
    mean_turns: tagged_attempts > 0 ? Number((total_turns / tagged_attempts).toFixed(4)) : null,
  } : { total_turns: null, reworked_attempts: null, tagged_attempts: 0, rework_rate: null, mean_turns: null };

  // per_issue — ledger-authoritative outcome, enriched with the event's gate/rework.
  const per_issue = Object.keys(outcomes).sort().map((issue) => {
    const row = { issue, outcome: outcomes[issue] };
    const ev = latestByIssue.get(issue);
    const d = ev && ev.data && typeof ev.data === "object" ? ev.data : null;
    if (d && typeof d.gate === "string" && QUALITY_GATE_ORDER.includes(d.gate)) row.gate = d.gate;
    if (d && Number.isInteger(d.rework_turns) && d.rework_turns >= 0) row.rework_turns = d.rework_turns;
    return row;
  });

  const warnings = [];
  if (shipped_count === 0 && attempt_count > 0) warnings.push("zero shipped across " + attempt_count + " attempt(s)");
  // Coverage honesty: rework tags are event-derived while attempt_count is
  // ledger-derived; when tags don't cover every attempt, rework_rate understates.
  if (hasEvents && attempt_count > 0 && tagged_attempts < attempt_count) {
    warnings.push(`rework tags cover ${tagged_attempts} of ${attempt_count} attempt(s) — rework_rate is a lower bound`);
  }

  return {
    run_id: (ledger && typeof ledger.run_id === "string" && ledger.run_id) || opts.run_id || null,
    outcomes: buckets,
    shipped_count,
    attempt_count,
    parked_count,
    park_rate: rate(parked_count),
    rework,
    gate_catch,
    per_issue,
    source: hasEvents ? "ledger+events" : "ledger",
    warnings,
  };
}

// Render a QualityReport as a skimmable text table (the human default; --json emits
// the object). Rates print as percentages; null (no dispatched builds / no events)
// prints as an em dash so "couldn't compute" is never mistaken for 0%.
function renderQualityReport(q) {
  const pct = (r) => (r == null ? "—" : (r * 100).toFixed(1) + "%");
  const lines = [];
  lines.push(`# quality ${q.run_id || ""}  (source: ${q.source})`);
  lines.push(`  shipped=${q.shipped_count}  attempts=${q.attempt_count}  parked=${q.parked_count}  park_rate=${pct(q.park_rate)}`);
  const rw = q.rework;
  if (rw.total_turns == null) {
    lines.push(`  rework: — (no events.jsonl for this run)`);
  } else {
    lines.push(`  rework: turns=${rw.total_turns}  reworked=${rw.reworked_attempts}/${rw.tagged_attempts}  rework_rate=${pct(rw.rework_rate)}  mean_turns=${rw.mean_turns == null ? "—" : rw.mean_turns}`);
  }
  lines.push(`  outcomes: ${q.outcomes.length ? q.outcomes.map((b) => `${b.bucket}=${b.count}`).join("  ") : "(none)"}`);
  lines.push(`  gate-catch: ${q.gate_catch.length ? q.gate_catch.map((g) => `${g.gate}=${g.count}`).join("  ") : "(none)"}`);
  for (const w of q.warnings) lines.push(`  ! ${w}`);
  return lines.join("\n");
}

const { parseArgs, usageError } = require("./argv");
const QUALITY_SPEC = { flags: { "--json": { arity: 0 }, "--root": { arity: 1 }, "--run-dir": { arity: 1 } } };

function cmdQuality(args) {
  const { values, errors } = parseArgs(args, QUALITY_SPEC);
  if (errors.length) return usageError(errors, "usage: faff quality [--run-dir DIR] [--root DIR] [--json]");
  const get = (f) => (values[f] === undefined ? null : values[f]);
  const root = get("--root") || findRoot();

  // Resolve the run dir exactly as economics/budget check do.
  let runDir = get("--run-dir") || process.env.FAFF_RUN_DIR || null;
  if (runDir && !fs.existsSync(path.join(runDir, "run-ledger.json"))) runDir = null;
  if (!runDir) runDir = latestRunDir(root);
  if (!runDir) { process.stderr.write("faff quality: no run dir (pass --run-dir DIR)\n"); return 2; }

  let ledger;
  try { ledger = readLedger(runDir); }
  catch { process.stderr.write(`faff quality: cannot read ${path.join(runDir, "run-ledger.json")}\n`); return 2; }

  const { events } = readRunEvents(runDir);
  const q = computeQualityReport(ledger, events, { run_id: path.basename(runDir) });

  if (values["--json"]) { console.log(JSON.stringify(q)); return 0; }
  console.log(renderQualityReport(q));
  return 0;
}

module.exports = { QUALITY_GATE_ORDER, cmdQuality, computeQualityReport, renderQualityReport };
