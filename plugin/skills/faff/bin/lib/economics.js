// ===========================================================================
// === region:factory — economics — FAFF-357: per-run unit economics (cost-per-shipped-issue). ===
// A PURE, read-only reporting subcommand (parity with `runcheck` / `budget
// check`): no tracker, no network, no LLM. It COMPOSES data faff already
// produces — the run ledger's terminal outcomes, `budget check`'s
// transcript-summed this-run tokens, and the per-subagent transcript files —
// into cost-per-shipped-issue + cost-per-attempt. It builds NO new meter and
// touches NO producer (the ledger writer, `budget check`, and the events log
// stay byte-unchanged); it only attributes and renders an existing reading.
// Lives in `factory` — a reporting CONSUMER of the governance budget helpers
// (measureTokens / attemptsFromLedger / …), not part of the extractable
// flight-recorder layer. beep-boop's `## Reporting` step renders the JSON.
// ===========================================================================

// Canonical terminal-bucket render order (superset of the ledger's outcome
// vocabulary); economics emits one BucketLine per NON-EMPTY bucket in this
// order, with any unknown outcome value appended (sorted) so a future bucket
// still surfaces rather than vanishing.

const fs = require("node:fs");
const path = require("node:path");
const { nativeResponseId, readMeteredTranscript, BUDGET_NON_ATTEMPT_OUTCOMES, PRICE_PER_MTOK, TOKEN_CLASS_FROM_USAGE, TOKEN_DELTA_CLASSES, attemptsFromLedger, byModelClassTotal, ownedChildTranscriptFiles, classCountsFromUsage, closedSessionsSpend, currentOpenSpan, economicsPriceForModel, envelopeFrom, envelopeFromLedger, measureRunSpend, readGovernanceConfig, resolveEconomicsPriceMap, sessionOwnedTranscriptFiles, sumTranscriptFile, transcriptBaseDir } = require("./budget");
const { unmeteredFleetEngines } = require("./backends");
const { EFFORT_LEVELS } = require("./events");
const { dig, findRoot, latestRunDir, readLedger } = require("./shared-infra");

const ECONOMICS_BUCKET_ORDER = ["shipped", "pr-open", "parked", "errored", "routed-out", "unreached-budget", "claimed-by-peer"];

// Best-effort per-issue attribution match: pull the FIRST tracker-key token
// ([A-Z]+-\d+) from a subagent's meta.json `description` ("Build FAFF-49 via
// faff-graft") and keep it ONLY when it names an issue the ledger recorded an
// outcome for. Returns the issue id, or null (no id, or foreign/stale id) — a
// clean, expected skip. Pure (string + ledger map).
function economicsAttributeIssue(desc, outcomes) {
  if (typeof desc !== "string") return null;
  const m = desc.match(/[A-Z]+-\d+/);
  if (!m) return null;
  const issue = m[0];
  if (!outcomes || !Object.prototype.hasOwnProperty.call(outcomes, issue)) return null;
  return issue;
}

// PURE UnitEconomics core — no I/O. Given the ledger, the already-baselined
// this-run token spend + its source label, the price, the run-start baseline
// (for the inflation warning), and the best-effort per_issue list, derive the
// full UnitEconomics record. The caller does ALL I/O (token measurement +
// meta.json scan) and hands the results in; this function only divides and
// tallies, so it is identical run-to-run. Run-level
// figures NEVER depend on per_issue (best-effort) — they render identically
// whether or not attribution succeeded.
// FAFF-427: `pricing`/`map_cost`/`map_warnings` are OPTIONAL additive opts — a
// caller that never passes them (every pre-existing call) gets `pricing:"flat"`
// and the exact byte-for-byte
// `cost_total` this function always computed, so nothing already depending on
// this core's shape changes. `cmdEconomics` (the only production caller) passes
// them once it has resolved the run's pricing source and, under map pricing,
// computed the per-model walk's blended cost (`map_cost`) + any unpriced-model
// names (`map_warnings`) — see below. Reconciling the two cost figures ADR-0048
// deferred means this is now the SAME rule `budget.cost` prices from.
function computeUnitEconomics(ledger, opts) {
  const { tokens_total, tokens_source, price_per_mtok, tokens_at_start, per_issue, pricing, map_cost, map_warnings } = opts;
  // FAFF-933: resumed-run (multi-epoch) inputs. `has_closed_spans` is the PRESENCE
  // gate — true when the ledger carries >=1 closed prior-epoch span — and is
  // deliberately NOT `closed_span_total > 0` (a magnitude): a degraded or
  // zero-delta prior epoch is still a dropped epoch and must still warn. Every
  // input defaults to the single-session value, so an existing caller that passes
  // none of them is byte-for-byte unchanged (no new warning, old warning intact).
  const hasClosedSpans = opts.has_closed_spans === true;
  // The MAGNITUDE of the folded prior-epoch spend. It deliberately gates nothing —
  // every warning below keys off `has_closed_spans` instead — but it is reported on
  // a resumed run so the reader can see how much of `tokens_total` came from
  // earlier epochs rather than having to infer that the composition happened.
  const closedSpanTotal = Number.isFinite(opts.closed_span_total) ? opts.closed_span_total : 0;
  const closedSpanCount = Number.isFinite(opts.closed_span_count) ? opts.closed_span_count : 0;
  const epochScopedAxes = opts.epoch_scoped_axes === true;
  // FAFF-933: the `effort` axis is NOT epoch-scoped and must not be described as if
  // it were. Its substrate is `events.jsonl`, which is RUN-scoped — a resume keeps
  // appending to the same file — so its rows already span every epoch, while its
  // reconciliation target is this epoch's transcript. That is the opposite problem
  // from the transcript-derived axes, so it gets its own truthful warning instead of
  // being folded into theirs. (Measured: on a 2-epoch fixture the effort axis reports
  // events_token_total 600 against a top_line_total of 100 — coverage_pct 600.)
  const effortAxisCrossEpoch = opts.effort_axis_cross_epoch === true;
  const estimateEpochScoped = opts.estimate_epoch_scoped === true;
  const degradedCloseSources = Array.isArray(opts.degraded_close_sources) ? opts.degraded_close_sources : [];
  const price = Number.isFinite(price_per_mtok) && price_per_mtok > 0 ? price_per_mtok : 0;
  const total = Number.isFinite(tokens_total) ? tokens_total : 0;
  const resolvedPricing = pricing === "map" ? "map" : "flat";
  // flat: byte-for-byte the original rule. map: the caller's already-computed
  // per-model walk cost (null when it couldn't price anything, e.g. no records).
  const cost_total = resolvedPricing === "map"
    ? ((typeof map_cost === "number" && Number.isFinite(map_cost)) ? map_cost : null)
    : (price > 0 ? (total / 1_000_000) * price : null);

  const outcomes = (ledger && ledger.outcomes && typeof ledger.outcomes === "object") ? ledger.outcomes : {};
  const counts = new Map();
  for (const k of Object.keys(outcomes)) counts.set(outcomes[k], (counts.get(outcomes[k]) || 0) + 1);
  const ordered = ECONOMICS_BUCKET_ORDER.filter((b) => counts.has(b))
    .concat([...counts.keys()].filter((b) => !ECONOMICS_BUCKET_ORDER.includes(b)).sort());
  const buckets = ordered.map((b) => ({ bucket: b, count: counts.get(b) }));

  const shipped_count = counts.get("shipped") || 0;
  // attempt_count: dispatched builds — every recorded outcome EXCEPT the
  // never-dispatched ones (parity with attemptsFromLedger's exclusion set),
  // computed over outcomes directly so an empty/prep-only ledger yields 0 (no
  // admitted fallback — a run that made no build dispatch has no attempts).
  let attempt_count = 0;
  for (const k of Object.keys(outcomes)) if (!BUDGET_NON_ATTEMPT_OUTCOMES.has(outcomes[k])) attempt_count++;

  // FAFF-427: `cost_each` keys off `cost_total != null` rather than `price > 0` —
  // in flat mode the two conditions are IDENTICAL (cost_total is null exactly
  // when price<=0), so this is byte-for-byte unchanged for every existing caller;
  // it additionally lets a map-priced (price==0) total propagate correctly.
  const unitCost = (denom) => denom > 0 ? {
    denom,
    tokens_each: Math.round(total / denom),
    cost_each: cost_total != null ? cost_total / denom : null,
  } : null;

  const warnings = [];
  // Inflation warning is a transcript-path concern only (the estimate path never
  // uses the tokens_at_start baseline, so a 0 there is not an inflation risk).
  // FAFF-933: ALSO suppressed once a closed span exists. On a resumed run the
  // total is an explicit composition of measured spans (or, on the estimate path,
  // a knowingly epoch-scoped estimate) rather than the naive whole-session sum
  // this warning describes — leaving it firing would train readers to ignore it
  // on exactly the runs whose totals are now correct. The residual resumed-run
  // signals are the three presence-gated warnings below.
  if (tokens_source === "transcript" && tokens_at_start === 0 && total > 0 && !hasClosedSpans) {
    warnings.push("tokens_at_start=0 — run total may be inflated by prior-session history");
  }
  // FAFF-933: the residual epoch-scoped surfaces. Each gates on PRESENCE
  // (`has_closed_spans`), never on magnitude — a silently epoch-scoped figure is
  // the exact defect this ticket exists to close, so the drop is always named.
  if (epochScopedAxes) {
    warnings.push(`resumed run: per-day/mcp/phase and per-issue breakdowns cover the resuming epoch only (${closedSpanCount} prior epoch(s) not reconciled); top-line and per-model/class span all epochs`);
  }
  if (effortAxisCrossEpoch) {
    warnings.push(`resumed run: the --by effort axis reads the run-scoped events.jsonl, so its rows already span all ${closedSpanCount + 1} epoch(s) while its reconciliation target covers the resuming epoch only — coverage_pct is not meaningful on a resumed run; the top-line and per-model/class figures span all epochs`);
  }
  if (estimateEpochScoped) {
    warnings.push(`resumed run on the estimate fallback: this figure covers the resuming epoch only — ${closedSpanCount} prior epoch(s) with recorded spend cannot be reconciled into a per-attempt estimate (run \`faff budget check\` for the cross-epoch total)`);
  }
  if (degradedCloseSources.length) {
    warnings.push(`resumed run: ${degradedCloseSources.length} folded prior-epoch span(s) were measured with a degraded basis (close_source != transcript: ${degradedCloseSources.join(", ")}); the run-scoped figure may under-count those epochs`);
  }
  if (Array.isArray(map_warnings)) for (const w of map_warnings) warnings.push(w);

  // FAFF-933: the resumed-run composition is named on the blob, but ONLY when a
  // prior epoch exists — a single-session run emits neither key, so its output
  // stays byte-for-byte identical (the parity invariant this change inherits).
  const epochFields = hasClosedSpans
    ? { closed_span_total: closedSpanTotal, closed_span_count: closedSpanCount }
    : null;
  return {
    run_id: (ledger && typeof ledger.run_id === "string" && ledger.run_id) || opts.run_id || null,
    tokens_total: total,
    ...(epochFields || {}),
    tokens_source,
    price_per_mtok: price,
    pricing: resolvedPricing,
    cost_total,
    buckets,
    shipped_count,
    attempt_count,
    cost_per_shipped: unitCost(shipped_count),
    cost_per_attempt: unitCost(attempt_count),
    per_issue: Array.isArray(per_issue) ? per_issue : [],
    zero_ship: shipped_count === 0 && total > 0,
    warnings,
  };
}

// Best-effort per-issue attribution (I/O). For every child agent-*.jsonl this
// run OWNS (childOwningSession === sid — the FAFF-229 ownership gate), read its
// sibling agent-*.meta.json, match its `description` to a ledger issue, and sum
// that transcript's tokens onto the issue (accumulating across retries). Skips
// silently on a missing/unparseable meta, a description carrying no issue id, or
// a foreign/stale id. Returns the IssueCost list (empty when nothing matched —
// an expected, non-fatal fallback; run-level figures never depend on it).
function attributePerIssueCosts(base, sid, ledger, price, runStartMs) {
  const outcomes = (ledger && ledger.outcomes && typeof ledger.outcomes === "object") ? ledger.outcomes : {};
  const meter = ledger?.transcript_meter;
  const byIssue = new Map();
  for (const f of ownedChildTranscriptFiles(base, sid, meter ? runStartMs : null, meter)) {
    let meta;
    try { meta = JSON.parse(fs.readFileSync(f.replace(/\.jsonl$/, ".meta.json"), "utf8")); } catch { continue; }
    const issue = economicsAttributeIssue(meta && meta.description, outcomes);
    if (!issue) continue;
    byIssue.set(issue, (byIssue.get(issue) || 0) + sumTranscriptFile(f, ledger.transcript_meter));
  }
  return [...byIssue.keys()].map((issue) => ({
    issue,
    bucket: outcomes[issue],
    tokens: byIssue.get(issue),
    cost: price > 0 ? (byIssue.get(issue) / 1_000_000) * price : null,
  }));
}

// ===========================================================================
// === region:factory — economics breakdown — FAFF-410: `--by class|model|mcp|day`. ===
// Additive to FAFF-357 economics: the SAME transcript walk measureTokens sums,
// PIVOTED into per-class / per-model / per-day / per-MCP-tool buckets and priced
// per-model × per-class. No `--by` flag → economics is byte-for-byte unchanged.
//
// Reuse, not a second census: the record set is EXACTLY measureTokens' selected
// files (sessionOwnedTranscriptFiles) and the usage rule is sumTranscriptFile's
// (rec.message.usage ?? rec.usage, ANY record type), so `--by class` reconciles
// to the top-line total by construction. `--by mcp` reuses FAFF-409's MEASURED
// per-tool cache-read attribution (lifted from scripts/token-breakdown.mjs) —
// never a global amplification factor.
//
// NON-LEAK INVARIANT (FAFF-407 §5): emits ONLY counts, sizes, names, model-ids
// and derived costs — never transcript payload content. Payloads are read solely
// to measure serialized size.
// ===========================================================================

const BY_AXES = ["class", "model", "mcp", "day", "effort", "phase", "requests"];

// FAFF-415: the effort axis is rendered in fixed severity order (with a trailing
// "(none)" bucket for token-bearing dispatches that carried no effort tag), so the
// table reads low→max regardless of which levels a run actually used. The closed
// membership set `EFFORT_LEVELS` lives in the events (governance) region — its
// canonical home — and this factory region reads it across the allowed factory→
// governance edge (FAFF-359 region direction; governance must never reference back).
const EFFORT_ORDER = ["low", "medium", "high", "xhigh", "max"];
const EFFORT_NONE_KEY = "(none)";

// FAFF-427: `PRICE_PER_MTOK` / `economicsPriceForModel` / `resolveEconomicsPriceMap`
// MOVED to `budget.js` (governance) — `budget.cost` is now the GOVERNOR that
// consults this map (the reconciliation ADR-0048 deferred), and governance must
// never be reached-back-into from factory (FAFF-359 region direction), so the
// map lives where it is authoritative and this factory module imports it. Kept
// as destructured bindings above (not re-declared here) so this file's own
// `--by` breakdown code below, and every existing caller of these three names,
// is byte-for-byte unchanged;
// `module.exports` at the bottom re-exports them under their original names.

// Usage / model / day selectors — the SAME record rule as sumTranscriptFileByClass
// (rec.message.usage ?? rec.usage, any record type), so the pivot selects exactly
// the records the top-line sum does.
function economicsUsageOf(rec) {
  if (rec && rec.message && rec.message.usage && typeof rec.message.usage === "object") return rec.message.usage;
  if (rec && rec.usage && typeof rec.usage === "object") return rec.usage;
  return null;
}
function economicsDayOf(rec) {
  const ts = rec && rec.timestamp;
  if (typeof ts !== "string") return "unknown";
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(ts);
  return m ? m[1] : "unknown";
}

// The cost of a class-count bucket priced at one model, or null when the model is
// unpriced (distinct from $0). `counts` carries the four TOKEN_DELTA_CLASSES.
function economicsRowCost(counts, model, priceMap) {
  const price = economicsPriceForModel(model, priceMap);
  if (!price) return null;
  let c = 0;
  for (const cls of TOKEN_DELTA_CLASSES) c += ((counts[cls] || 0) / 1e6) * price[cls];
  return c;
}

// ---- FAFF-409 MEASURED per-tool MCP cache-read attribution (lifted verbatim in
// substance from scripts/token-breakdown.mjs; kept self-contained so faff stays a
// zero-dep single file and never depends on the retirable spike script). Payload
// is read for SIZE ONLY — the light record retains block sizes/ids/flags, never
// payload text. ----
const ECON_B2T = 4;                                  // bytes -> approx tokens (~chars/4)
const economicsTokFromChars = (chars) => Math.round((chars || 0) / ECON_B2T);
function econBlockSizeChars(block) {
  if (!block || typeof block !== "object") return 0;
  if (block.type === "tool_result") {
    const c = block.content;
    try { return typeof c === "string" ? c.length : JSON.stringify(c ?? "").length; } catch { return 0; }
  }
  if (block.type === "text") return typeof block.text === "string" ? block.text.length : 0;
  if (block.type === "thinking") return typeof block.thinking === "string" ? block.thinking.length : 0;
  try { return JSON.stringify(block).length; } catch { return 0; }
}
function econIsCompactBoundary(rec) {
  if (!rec || typeof rec !== "object") return false;
  if (rec.isCompactSummary === true) return true;
  return typeof rec.subtype === "string" && rec.subtype === "compact_boundary";
}
// File ownership is collector metadata. Never serialize host paths into reports.
const transcriptSources = new WeakMap();
function econToLightRecord(rec, idx) {
  const sessionId = (rec && typeof rec.sessionId === "string" && rec.sessionId) || "unknown-session";
  const isSidechain = !!(rec && rec.isSidechain);
  const u = economicsUsageOf(rec);
  const cacheRead = u && typeof u.cache_read_input_tokens === "number" && Number.isFinite(u.cache_read_input_tokens)
    ? u.cache_read_input_tokens : 0;
  const blocks = [];
  const content = rec && rec.message && rec.message.content;
  if (Array.isArray(content)) {
    for (const block of content) {
      if (!block || typeof block !== "object") continue;
      const size_tok = economicsTokFromChars(econBlockSizeChars(block));
      const tool_use_id = block.type === "tool_result" && typeof block.tool_use_id === "string" ? block.tool_use_id : null;
      blocks.push({ size_tok, tool_use_id, mcp_tool: null });
    }
  }
  return {
    idx,
    lineage: JSON.stringify([sessionId, transcriptSources.get(rec) ?? null, rec?.parent_tool_use_id ?? null, isSidechain]),
    uuid: (rec && typeof rec.uuid === "string" && rec.uuid) || null,
    parentUuid: (rec && typeof rec.parentUuid === "string" && rec.parentUuid) || null,
    timestamp: (rec && typeof rec.timestamp === "string" && rec.timestamp) || null,
    billed: u !== null,
    cacheRead,
    isBoundary: econIsCompactBoundary(rec),
    blocks,
  };
}
function econOrderLineage(recs) {
  const byUuid = new Map();
  for (const r of recs) if (r.uuid) byUuid.set(r.uuid, r);
  const childOf = new Map();
  const roots = [];
  for (const r of recs) {
    if (r.parentUuid && byUuid.has(r.parentUuid) && r.parentUuid !== r.uuid) {
      if (!childOf.has(r.parentUuid)) childOf.set(r.parentUuid, []);
      childOf.get(r.parentUuid).push(r);
    } else { roots.push(r); }
  }
  const cmp = (a, b) => {
    if (a.timestamp && b.timestamp && a.timestamp !== b.timestamp) return a.timestamp < b.timestamp ? -1 : 1;
    return a.idx - b.idx;
  };
  const ordered = [];
  const seen = new Set();
  const visit = (r) => {
    if (seen.has(r)) return;
    seen.add(r);
    ordered.push(r);
    const kids = (childOf.get(r.uuid) || []).slice().sort(cmp);
    for (const k of kids) visit(k);
  };
  roots.sort(cmp);
  for (const r of roots) visit(r);
  for (const r of recs) if (!seen.has(r)) ordered.push(r);
  return ordered;
}
// Attribute billed cache_read across resident blocks pro-rata by size, PER LINEAGE,
// clearing the resident prefix at a detected compaction boundary. `perTool` collects
// each MCP tool_result block's share → the MEASURED per-tool cache-amplification,
// reconciling to the billed cache_read total by construction.
function econAttributeCacheRead(lightRecords) {
  const byLineage = new Map();
  for (const r of lightRecords) {
    if (!byLineage.has(r.lineage)) byLineage.set(r.lineage, []);
    byLineage.get(r.lineage).push(r);
  }
  const perTool = new Map();
  let billed = 0, mcpShare = 0, nonmcpShare = 0, unattributed = 0;
  for (const recs of byLineage.values()) {
    const ordered = econOrderLineage(recs);
    let resident = [];
    let residentWeight = 0;
    for (const rec of ordered) {
      if (rec.isBoundary) { resident = []; residentWeight = 0; }
      if (rec.billed && rec.cacheRead > 0) {
        const cr = rec.cacheRead;
        billed += cr;
        if (residentWeight > 0) {
          for (const b of resident) {
            const share = cr * (b.size_tok / residentWeight);
            if (b.mcp_tool) { mcpShare += share; perTool.set(b.mcp_tool, (perTool.get(b.mcp_tool) || 0) + share); }
            else { nonmcpShare += share; }
          }
        } else { unattributed += cr; }
      }
      for (const b of rec.blocks) if (b.size_tok > 0) { resident.push(b); residentWeight += b.size_tok; }
    }
  }
  const unattributedInt = Math.round(unattributed);
  const mcpShareInt = Math.round(mcpShare);
  const nonmcpShareInt = billed - unattributedInt - mcpShareInt;
  const perToolInt = new Map();
  for (const [k, v] of perTool) perToolInt.set(k, Math.round(v));
  return {
    perTool: perToolInt,
    cache_read_total_billed: billed,
    cache_read_attributed: mcpShareInt + nonmcpShareInt,
    unattributed: unattributedInt,
    mcp_share_tok: mcpShareInt,
    nonmcp_share_tok: nonmcpShareInt,
    reconciles: (mcpShareInt + nonmcpShareInt + unattributedInt) === billed,
  };
}

// PURE breakdown core — no I/O. Pivots pre-parsed transcript records into the
// requested axis' buckets, prices per-model × per-class, and reconciles to the
// top-line total (`topLineTotal`, the raw measureTokens sum over the SAME files;
// null for the estimate path).
function economicsBreakdown(records, axis, priceMap, topLineTotal, engineSpend = null, closedSpendByModel = null) {
  const grandTotal = { total: 0 };
  const byClass = { input: 0, output: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0 };
  const byModel = new Map();               // model -> {input,output,cache_write_5m,cache_write_1h,cache_read,total}
  const byDay = new Map();                 // day -> Map(model -> {classes,total})
  const modelTokens = new Map();           // model -> total tokens (dominant-model resolution)
  const mkc = () => ({ input: 0, output: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0, total: 0 });

  for (const rec of records) {
    const u = economicsUsageOf(rec);
    if (!u) continue;
    const model = (rec.message && typeof rec.message.model === "string" && rec.message.model) || "unknown";
    const day = economicsDayOf(rec);
    if (!byModel.has(model)) byModel.set(model, mkc());
    const mb = byModel.get(model);
    if (!byDay.has(day)) byDay.set(day, new Map());
    const dm = byDay.get(day);
    if (!dm.has(model)) dm.set(model, mkc());
    const db = dm.get(model);
    // FAFF-964: the ONE per-usage extractor (shared with budget.js) reads the flat
    // classes AND the nested ephemeral cache-write split, routing any unknown-TTL
    // residual to cache_write_1h. No second read loop.
    const counts = classCountsFromUsage(u);
    for (const cls of TOKEN_DELTA_CLASSES) {
      const v = counts[cls];
      grandTotal.total += v;
      byClass[cls] += v;
      mb[cls] += v; mb.total += v;
      db[cls] += v; db.total += v;
      modelTokens.set(model, (modelTokens.get(model) || 0) + v);
    }
  }

  // dominant model = the most-token-bearing model (ties → model-id ascending),
  // ignoring the "unknown" bucket unless it is the only model present.
  const dominant = [...modelTokens.entries()].filter(([m]) => m !== "unknown")
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0]
    || [...modelTokens.keys()][0] || null;

  const mkRow = (key, counts, model) => ({
    key,
    input: counts.input, output: counts.output, cache_write_5m: counts.cache_write_5m, cache_write_1h: counts.cache_write_1h, cache_read: counts.cache_read,
    total: counts.total,
    cost: economicsRowCost(counts, model, priceMap),
  });

  let rows = [];
  let pricedAtModel = null;

  // FAFF-640: engineFolded is now computed for EVERY axis (the axis === "model"
  // gate is dropped) — class and day must reconcile against the same combined
  // population the top line and the model axis already do. `engineByModel` is
  // shared by the class/model folds below; `engineSpend.by_day` (FAFF-640,
  // additive on the reader) is read directly by the day fold.
  const engineByModel = engineSpend && engineSpend.by_model instanceof Map ? engineSpend.by_model : null;
  const engineFolded = engineByModel
    ? [...engineByModel.values()].reduce((s, c) => s + c.input + c.output + c.cache_write_5m + c.cache_write_1h + c.cache_read, 0)
    : 0;

  // FAFF-933: the resumed-run (multi-epoch) census — Σ per-model deltas over the
  // ledger's CLOSED prior-epoch spans, keyed by model exactly like `engineByModel`.
  // It folds into the `class` and `model` axes ONLY: those two retain enough
  // granularity to stay reconciled to the new top line, while `day`/`mcp`/`effort`/
  // `phase` have no per-day/per-tool granularity in a closed span and instead carry
  // the presence-gated coverage warning `computeUnitEconomics` emits. Null/empty on a
  // single-session run, so every existing breakdown is byte-for-byte unchanged.
  const closedByModel = closedSpendByModel instanceof Map && closedSpendByModel.size > 0 ? closedSpendByModel : null;
  const foldsClosedSpans = closedByModel != null && (axis === "class" || axis === "model");
  const closedFolded = foldsClosedSpans
    ? [...closedByModel.values()].reduce((s, c) => s + (Number(c.input) || 0) + (Number(c.output) || 0)
      + (Number(c.cache_write_5m) || 0) + (Number(c.cache_write_1h) || 0) + (Number(c.cache_read) || 0), 0)
    : 0;
  // The extra per-model censuses the `class` axis prices alongside the transcript
  // half. Each is priced at ITS OWN model (never the transcript's dominant model),
  // the same anti-cross-engine-pricing guarantee FAFF-640 established.
  const extraByModelCensuses = [];
  if (engineFolded > 0 && engineByModel) extraByModelCensuses.push(engineByModel);
  if (foldsClosedSpans) extraByModelCensuses.push(closedByModel);
  // FAFF-933: the census basis names EVERY source that contributed, so a mixed-fleet
  // resumed run cannot report "transcript+engine-spend" while silently also carrying
  // folded prior epochs — the same never-unnamed rule this ticket applies to the
  // surfaces that cannot span. Both absent yields the bare "transcript", and an
  // engine-only run yields the pre-existing "transcript+engine-spend", so every
  // previously-emitted value is unchanged.
  const censusBasis = ["transcript"]
    .concat(engineFolded > 0 ? ["engine-spend"] : [])
    .concat(closedFolded > 0 ? ["closed-spans"] : [])
    .join("+");

  if (axis === "class") {
    // one row per class, fixed order; priced at the run's dominant model, named.
    // "unknown" (no model field on any record) is not a pricing basis — surface it
    // as null so priced_at_model never misleads (its cost is already null).
    pricedAtModel = dominant && dominant !== "unknown" ? dominant : null;
    const price = pricedAtModel ? economicsPriceForModel(pricedAtModel, priceMap) : null;
    rows = TOKEN_DELTA_CLASSES.map((cls) => {
      const transcriptCount = byClass[cls];
      const transcriptCost = price ? (transcriptCount / 1e6) * price[cls] : null;
      let total = transcriptCount;
      let cost = transcriptCost;
      if (extraByModelCensuses.length) {
        // FAFF-640: never price one engine's tokens at another engine's (or the
        // transcript's dominant model's) rate — sum each extra census PER ITS OWN
        // model, priced independently, then add to the transcript half. `cost`
        // becomes null (never a confident understatement) when either half
        // carries tokens it cannot price.
        // FAFF-933: the closed prior-epoch span census rides the SAME loop — this
        // IS the model->class projection the `class` axis needs (it has no model
        // rows), summing each token class across all models.
        let extraCount = 0, extraCost = 0, extraUnpriced = false;
        for (const census of extraByModelCensuses) {
          for (const [model, counts] of census) {
            const v = Number(counts[cls]) || 0;
            extraCount += v;
            if (v > 0) {
              const extraPrice = economicsPriceForModel(model, priceMap);
              if (extraPrice) extraCost += (v / 1e6) * extraPrice[cls];
              else extraUnpriced = true;
            }
          }
        }
        total = transcriptCount + extraCount;
        cost = (transcriptCost == null || extraUnpriced) ? null : transcriptCost + extraCost;
      }
      const one = { input: 0, output: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0, total };
      one[cls] = total;
      const row = { key: cls, ...one, cost };
      // FAFF-640 (spec revision): a folded class row is genuinely an aggregate of
      // both censuses, so it carries the same per-row vocabulary the model axis
      // uses. A transcript-only run (engineFolded === 0) carries no `source` key
      // at all — the byte-identical guarantee.
      // FAFF-933: a closed-span fold names itself the same way, so a resumed run's
      // row says it aggregates prior epochs rather than claiming one session — and
      // a run carrying BOTH censuses names both rather than only the engine half.
      if (engineFolded > 0 || closedFolded > 0) row.source = censusBasis;
      return row;
    });
  } else if (axis === "model") {
    // FAFF-604: on a MIXED-fleet run every model row names where its tokens were
    // read, so the breakdown can be read without inferring which lane a model
    // belonged to. On a transcript-only run the field is omitted entirely — the
    // byte-identical guarantee is about exactly this: an unchanged run must emit
    // unchanged JSON, down to the absent key.
    const engineRows = engineByModel && engineByModel.size > 0
      ? [...engineByModel.entries()].map(([model, counts]) => {
        const b = { ...counts, total: counts.input + counts.output + counts.cache_write_5m + counts.cache_write_1h + counts.cache_read };
        return { ...mkRow(model, b, model), source: "exec-json-events" };
      })
      : [];
    // FAFF-933: the closed prior-epoch spans fold ROW-FOR-ROW by model (the model
    // axis IS keyed by model, so no projection is needed) — accumulated onto the
    // open-span walk's row for that model, or creating a new row for a model that
    // only appears in an earlier epoch (otherwise that epoch's whole model would
    // vanish from the breakdown while counting in the top line).
    const closedMerged = new Map();
    if (foldsClosedSpans) {
      for (const [model, counts] of closedByModel) {
        const acc = closedMerged.get(model) || mkc();
        for (const cls of TOKEN_DELTA_CLASSES) {
          const v = Number(counts[cls]) || 0;
          acc[cls] += v;
          acc.total += v;
        }
        closedMerged.set(model, acc);
      }
    }
    const transcriptModels = new Map(byModel);
    for (const [model, acc] of closedMerged) {
      const b = transcriptModels.get(model);
      if (b) {
        for (const cls of TOKEN_DELTA_CLASSES) b[cls] += acc[cls];
        b.total += acc.total;
      } else {
        transcriptModels.set(model, acc);
      }
    }
    // FAFF-933: a row that ABSORBED closed-span deltas is no longer pure transcript,
    // so its per-row source names the composition. Stamping `transcript-jsonl` on a
    // merged row would misattribute ledger-derived tokens to the transcript census —
    // the per-row source column exists precisely so provenance need not be inferred.
    // A model seen ONLY in an earlier epoch is `closed-spans` alone. With neither
    // engine rows nor a closed-span fold, no per-row source is emitted at all (the
    // byte-identical guarantee for a single-session, transcript-only run).
    const rowSource = (model) => {
      const merged = closedMerged.has(model);
      const fromTranscript = byModel.has(model);
      if (merged && fromTranscript) return "transcript-jsonl+closed-spans";
      if (merged) return "closed-spans";
      return "transcript-jsonl";
    };
    const stampRowSource = engineRows.length > 0 || foldsClosedSpans;
    rows = [...transcriptModels.entries()].map(([model, b]) => (stampRowSource
      ? { ...mkRow(model, b, model), source: rowSource(model) }
      : mkRow(model, b, model)));
    rows = rows.concat(engineRows).sort((a, b) => b.total - a.total || (a.key < b.key ? -1 : 1));
  } else if (axis === "day") {
    // FAFF-640: merge the engine half's by_day (day -> model -> counts, additive
    // on readEngineSpend) into the transcript-built byDay BEFORE rendering rows,
    // so the existing per-model pricing loop below prices each engine row at its
    // own model with no new pricing code — same anti-cross-engine-pricing
    // guarantee as the class axis, for free. A day present only in engine spend
    // creates its own row here. `byDay` is local to this call, so mutating it in
    // place is contained to this axis branch.
    if (engineFolded > 0 && engineSpend && engineSpend.by_day instanceof Map) {
      for (const [day, dm] of engineSpend.by_day) {
        if (!byDay.has(day)) byDay.set(day, new Map());
        const targetDm = byDay.get(day);
        for (const [model, counts] of dm) {
          if (!targetDm.has(model)) targetDm.set(model, mkc());
          const tb = targetDm.get(model);
          for (const cls of TOKEN_DELTA_CLASSES) {
            const v = counts[cls] || 0;
            tb[cls] += v;
            tb.total += v;
          }
        }
      }
    }
    rows = [...byDay.entries()].map(([day, dm]) => {
      const agg = mkc();
      let cost = 0, anyPriced = false;
      for (const [model, b] of dm) {
        for (const cls of TOKEN_DELTA_CLASSES) agg[cls] += b[cls];
        agg.total += b.total;
        const c = economicsRowCost(b, model, priceMap);
        if (c != null) { cost += c; anyPriced = true; }
      }
      const row = { key: day, input: agg.input, output: agg.output, cache_write_5m: agg.cache_write_5m, cache_write_1h: agg.cache_write_1h, cache_read: agg.cache_read, total: agg.total, cost: anyPriced ? cost : null };
      // FAFF-640 (spec revision): same per-row source stamp as the class axis —
      // every emitted day row is an aggregate once the run has any engine spend.
      if (engineFolded > 0) row.source = "transcript+engine-spend";
      return row;
    }).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  }

  const grand = rows.reduce((s, r) => s + r.total, 0);
  // FAFF-604/FAFF-640: every axis' reconciliation target now includes the engine
  // half (the axis === "model" gate is gone) — an axis that reconciles against
  // the top line must measure the same population the top line does.
  // FAFF-933: `closedFolded` is non-zero only on the two axes that actually folded
  // the closed spans (class/model), so each axis still reconciles against exactly
  // the population IT measured. On a resumed run the class/model target therefore
  // tracks the epoch-spanning top line, while day/mcp/effort/phase keep reconciling
  // to their own resuming-epoch population and carry the coverage warning instead —
  // which is precisely the promise `docs/guide/cli.md` now makes.
  const target = (typeof topLineTotal === "number") ? topLineTotal + engineFolded + closedFolded : null;
  const reconciliation = {
    grand_total: grand,
    top_line_total: target,
    reconciles: (target != null) ? grand === target : false,
  };
  // `source` names the axis' census basis: a model-axis breakdown that folded in
  // engine spend drew on both, and says so rather than claiming transcript alone.
  const out = { axis, source: censusBasis, rows, reconciliation };
  if (axis === "class") out.priced_at_model = pricedAtModel;
  return out;
}

// PURE MCP breakdown core — call_count / request_bytes / response_bytes census
// (exact) + FAFF-409 MEASURED per-tool cache-read attribution. Priced at the run's
// dominant model. Ordering: call_count desc, ties tool-name asc. NON-LEAK: only
// counts, byte-sizes, tool names and derived costs — never payload content.
function economicsMcpBreakdown(records, priceMap, dominant) {
  const idToTool = new Map();
  const mcpTools = new Map();          // bare name -> { call_count, request_bytes, response_bytes }
  const pendingResults = [];
  const light = [];
  let idx = 0;
  for (const rec of records) {
    light.push(econToLightRecord(rec, idx++));
    const content = rec && rec.message && rec.message.content;
    if (!Array.isArray(content)) continue;
    for (const block of content) {
      if (!block || typeof block !== "object") continue;
      if (block.type === "tool_use" && typeof block.name === "string" && block.name.startsWith("mcp__")) {
        const bare = block.name.replace(/^mcp__/, "");
        if (typeof block.id === "string") idToTool.set(block.id, bare);
        const t = mcpTools.get(bare) || { call_count: 0, request_bytes: 0, response_bytes: 0 };
        t.call_count += 1;
        try { t.request_bytes += JSON.stringify(block.input ?? {}).length; } catch { /* size only */ }
        mcpTools.set(bare, t);
      } else if (block.type === "tool_result") {
        let size = 0;
        try { size = typeof block.content === "string" ? block.content.length : JSON.stringify(block.content ?? "").length; } catch { size = 0; }
        pendingResults.push({ id: block.tool_use_id, size });
      }
    }
  }
  for (const { id, size } of pendingResults) {
    const bare = idToTool.get(id);
    if (!bare) continue;
    const t = mcpTools.get(bare);
    if (t) t.response_bytes += size;
  }
  // resolve each light tool_result block's mcp_tool, then MEASURED attribution
  for (const r of light) for (const b of r.blocks) if (b.tool_use_id) b.mcp_tool = idToTool.get(b.tool_use_id) || null;
  const attr = econAttributeCacheRead(light);
  const pricedAtModel = dominant && dominant !== "unknown" ? dominant : null;
  const price = pricedAtModel ? economicsPriceForModel(pricedAtModel, priceMap) : null;
  const rows = [...mcpTools.entries()].map(([tool, t]) => {
    const request_tok = economicsTokFromChars(t.request_bytes);
    const response_tok = economicsTokFromChars(t.response_bytes);
    const cache_read_measured_tok = attr.perTool.get(tool) || 0;
    const amplification_ratio = response_tok > 0 ? Number((cache_read_measured_tok / response_tok).toFixed(2)) : 0;
    const cost = price
      ? Number((((request_tok + response_tok) * price.input + cache_read_measured_tok * price.cache_read) / 1e6).toFixed(6))
      : null;
    return { tool, call_count: t.call_count, request_bytes: t.request_bytes, response_bytes: t.response_bytes,
      request_tok, response_tok, cache_read_measured_tok, amplification_ratio, cost };
  }).sort((a, b) => b.call_count - a.call_count || (a.tool < b.tool ? -1 : a.tool > b.tool ? 1 : 0));
  return {
    axis: "mcp",
    source: "transcript",
    priced_at_model: pricedAtModel,
    rows,
    reconciliation: {
      basis: "measured (FAFF-409 per-tool cache-read attribution)",
      cache_read_total_billed: attr.cache_read_total_billed,
      cache_read_attributed: attr.cache_read_attributed,
      mcp_share_tok: attr.mcp_share_tok,
      nonmcp_share_tok: attr.nonmcp_share_tok,
      unattributed: attr.unattributed,
      mcp_share_pct: attr.cache_read_total_billed > 0
        ? Number((100 * attr.mcp_share_tok / attr.cache_read_total_billed).toFixed(3)) : 0,
      reconciles: attr.reconciles,
    },
  };
}

// The run's dominant model over the SAME record set (token-bearing, ties asc).
function economicsDominantModel(records) {
  const modelTokens = new Map();
  for (const rec of records) {
    const u = economicsUsageOf(rec);
    if (!u) continue;
    const model = (rec.message && typeof rec.message.model === "string" && rec.message.model) || "unknown";
    // FAFF-964: the ONE per-usage extractor (shared with budget.js); counts every
    // cache-write class including the TTL split, so dominant-model ranking is not
    // skewed by dropped cache-creation tokens.
    const counts = classCountsFromUsage(u);
    let sum = 0;
    for (const cls of TOKEN_DELTA_CLASSES) sum += counts[cls];
    modelTokens.set(model, (modelTokens.get(model) || 0) + sum);
  }
  return [...modelTokens.entries()].filter(([m]) => m !== "unknown")
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0]
    || [...modelTokens.keys()][0] || null;
}

// PURE effort-breakdown core — FAFF-415. Effort is a REQUEST-TIME setting the
// transcript never records, so this axis (uniquely) pivots the run's events.jsonl,
// not the transcript walk: it buckets dispatch events by their data.effort tag and
// sums the FAFF-408 four-class token delta each carries. `events` is the parsed
// events.jsonl record array; `dominant` is the run's dominant model from the
// transcript (events carry no model), used to price each bucket — so the cost is an
// ESTIMATE (a single inferred rate card, not per-record). `topLineTotal` is the raw
// transcript sum; effort generally does NOT cover the whole run (only tagged
// windows), so we report coverage_pct rather than forcing a false reconciliation.
// NON-LEAK: emits only counts, token totals, effort-labels, model-id and derived cost.
function economicsEffortBreakdown(events, priceMap, dominant, topLineTotal, malformedLines, engineSpend = null) {
  const mk = () => ({ count: 0, input: 0, output: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0, total: 0 });
  const buckets = new Map();     // effort-label (or "(none)") -> event-lane counts (priced at dominant)
  let eventsTokenTotal = 0;
  for (const ev of events) {
    const data = ev && ev.data && typeof ev.data === "object" && !Array.isArray(ev.data) ? ev.data : null;
    if (!data) continue;
    const effort = typeof data.effort === "string" && EFFORT_LEVELS.has(data.effort) ? data.effort : null;
    const tok = data.tokens && typeof data.tokens === "object" && !Array.isArray(data.tokens) ? data.tokens : null;
    // A dispatch counts toward a bucket if it is effort-tagged; an untagged but
    // token-bearing dispatch rolls into "(none)" so coverage stays honest. An
    // untagged, token-less event is not a dispatch measurement — skip it.
    const hasTokens = tok && TOKEN_DELTA_CLASSES.some((c) => Number.isFinite(tok[c]));
    if (!effort && !hasTokens) continue;
    const key = effort || EFFORT_NONE_KEY;
    if (!buckets.has(key)) buckets.set(key, mk());
    const b = buckets.get(key);
    b.count += 1;
    if (hasTokens) {
      for (const cls of TOKEN_DELTA_CLASSES) {
        const v = tok[cls];
        if (Number.isFinite(v)) { b[cls] += v; b.total += v; eventsTokenTotal += v; }
      }
      // FAFF-964 back-compat: a legacy persisted event carries a bare `cache_write`
      // (pre-TTL-split); route it to cache_write_1h so an old run's effort tokens are
      // not silently dropped from the bucket total / coverage reconciliation.
      if (Number.isFinite(tok.cache_write)) {
        b.cache_write_1h += tok.cache_write; b.total += tok.cache_write; eventsTokenTotal += tok.cache_write;
      }
    }
  }
  const pricedAtModel = dominant && dominant !== "unknown" ? dominant : null;
  // FAFF-705: the effort axis becomes two-source like the model axis — events.jsonl for
  // Agent-lane dispatches (priced at the dominant transcript model) and engine-spend.jsonl
  // for engine-lane calls (each cell priced at ITS OWN model, carried in the reader's joint
  // by_model_effort key). GATED on engineSpend.records > 0 so a run with no engine spend is
  // byte-for-byte today's output — same rows, same source:"events", same reconciliation.
  const folding = !!(engineSpend && engineSpend.records > 0 && engineSpend.by_model_effort instanceof Map);
  const engineByEffort = new Map();   // effort -> { classes, total, cost }
  let engineFolded = 0;
  if (folding) {
    for (const [meKey, cell] of engineSpend.by_model_effort) {
      const idx = meKey.lastIndexOf(" ");          // key is "<model> <effort>"; effort is the last token
      const model = idx >= 0 ? meKey.slice(0, idx) : "unknown";
      let eff = idx >= 0 ? meKey.slice(idx + 1) : EFFORT_NONE_KEY;
      if (!EFFORT_LEVELS.has(eff)) eff = EFFORT_NONE_KEY;   // incl. the reader's literal "(none)"
      if (!engineByEffort.has(eff)) engineByEffort.set(eff, { input: 0, output: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0, total: 0, cost: null });
      const g = engineByEffort.get(eff);
      for (const cls of TOKEN_DELTA_CLASSES) {
        const v = Number.isFinite(cell[cls]) ? cell[cls] : 0;
        g[cls] += v; g.total += v; engineFolded += v;
      }
      const cc = economicsRowCost(cell, model, priceMap);   // priced at this cell's own model
      if (cc != null) g.cost = (g.cost || 0) + cc;
    }
  }
  // Fixed severity order, then "(none)" last; only buckets that actually occur (either source).
  const order = [...EFFORT_ORDER, EFFORT_NONE_KEY];
  const rows = order.filter((k) => buckets.has(k) || engineByEffort.has(k)).map((k) => {
    const b = buckets.get(k) || mk();
    const g = engineByEffort.get(k) || null;
    let cost;
    if (folding) {
      // events portion at dominant + engine portion at each cell's own model; null only
      // when NEITHER portion is priceable (never a confident $0 for an unpriced run).
      const ec = (b.count > 0 || b.total > 0) ? economicsRowCost(b, pricedAtModel, priceMap) : null;
      const gc = g ? g.cost : null;
      cost = (ec == null && gc == null) ? null : (ec || 0) + (gc || 0);
    } else {
      cost = economicsRowCost(b, pricedAtModel, priceMap);
    }
    const g0 = g || { input: 0, output: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0, total: 0 };
    return {
      key: k, count: b.count,
      input: b.input + g0.input, output: b.output + g0.output,
      cache_write_5m: b.cache_write_5m + g0.cache_write_5m, cache_write_1h: b.cache_write_1h + g0.cache_write_1h, cache_read: b.cache_read + g0.cache_read,
      total: b.total + g0.total, cost,
    };
  });
  const topLine = (typeof topLineTotal === "number") ? topLineTotal : null;
  const reconciliation = folding
    ? {
      // Two-source coverage: engine tokens count toward BOTH the attributed total and the
      // target (they are run-scoped engine spend, outside the transcript top-line — mirroring
      // the model axis' engineFolded target adjustment, economics.js model-axis fold).
      events_token_total: eventsTokenTotal,
      engine_token_total: engineFolded,
      top_line_total: topLine != null ? topLine + engineFolded : null,
      coverage_pct: (topLine != null && (topLine + engineFolded) > 0)
        ? Number((100 * (eventsTokenTotal + engineFolded) / (topLine + engineFolded)).toFixed(3)) : null,
      reconciles: topLine != null ? (eventsTokenTotal + engineFolded) === (topLine + engineFolded) : null,
      malformed_lines: malformedLines || 0,
    }
    : {
      events_token_total: eventsTokenTotal,
      top_line_total: topLine,
      // null (not false) when there is no top-line to check against — matching
      // coverage_pct's "unknown", never conflating "couldn't check" with "checked
      // and differs". malformed_lines surfaces parse-skipped events so a low
      // coverage_pct is attributable to a corrupt log, not silently to untagged work.
      coverage_pct: (topLine && topLine > 0) ? Number((100 * eventsTokenTotal / topLine).toFixed(3)) : null,
      reconciles: topLine != null ? eventsTokenTotal === topLine : null,
      malformed_lines: malformedLines || 0,
    };
  return {
    axis: "effort",
    source: folding ? "events+engine-spend" : "events",
    priced_at_model: pricedAtModel,
    cost_basis: "estimate",     // events priced at one inferred model; engine cells at their own
    rows,
    reconciliation,
  };
}

// ===========================================================================
// === FAFF-500: `--by phase` — explore(child) / synthesis(parent) / build split. ==
// The one JOIN axis: unlike the transcript-only axes (class/model/day/mcp) and the
// events-only axis (effort), phase needs BOTH the per-file transcript census AND the
// events.jsonl windows. The explore-vs-synthesis boundary maps onto the parent/child
// transcript boundary faff already tracks (FAFF-229): files[0] is the parent
// orchestrator session (frontier SYNTHESIS), files[1:] are owned agent-*.jsonl
// children (a prep-window child is the cheap EXPLORE lane). The phase a record belongs
// to is inferred by which events.jsonl window its `timestamp` falls inside. Read-only
// (FAFF-359): imports from budget.js/events.js, mutates no producer, adds no event type.
// Reconcile-by-construction: buckets pivot the SAME record set + usage rule the flat
// measureTokens top-line sums, so ALL four buckets (incl. `unattributed`) sum to it.
// Undercount-not-misattribute: a record in no usable window → `unattributed`, never
// guessed. NON-LEAK (FAFF-407 §5): emits only counts, four-class ints, turns,
// tool_calls, phase-labels, model-id and derived cost — never transcript/event payload.
// ===========================================================================

// Fixed render order for the phase buckets; a bucket surfaces only when it occurs.
const PHASE_BUCKET_KEYS = ["prep-explore", "prep-synthesis", "build", "unattributed"];

// PURE core — pair events.jsonl start/end records into phase windows, per issue, by
// `seq` (authoritative; `ts` is best-effort). prep = prep-start→prep-done; build =
// build-start→issue-outcome. A start with no matching end, or a boundary lacking a
// usable `ts`, yields a window flagged UNUSABLE (its records fall to `unattributed`) —
// never dropped silently. Windows carry `ts` bounds because the transcript `timestamp`
// (reliable) is bracketed against the event `ts` (best-effort) at attribution time.
function phaseWindowsFromEvents(events) {
  const START = { "prep-start": "prep", "build-start": "build" };
  const END = { "prep-done": "prep", "issue-outcome": "build" };
  const sorted = [...events].sort((a, b) => {
    const sa = a && Number.isInteger(a.seq) ? a.seq : 0;
    const sb = b && Number.isInteger(b.seq) ? b.seq : 0;
    return sa - sb;
  });
  const windows = [];
  const pending = new Map();   // "<phase>::<issue>" -> { start_seq, start_ts }
  for (const ev of sorted) {
    if (!ev || typeof ev !== "object") continue;
    const type = ev.type;
    const issue = typeof ev.issue === "string" && ev.issue ? ev.issue : null;
    if (issue == null) continue;   // windows are issue-scoped by construction
    const ts = typeof ev.ts === "string" && ev.ts ? ev.ts : null;
    const seq = Number.isInteger(ev.seq) ? ev.seq : null;
    if (START[type]) {
      pending.set(`${START[type]}::${issue}`, { start_seq: seq, start_ts: ts });
    } else if (END[type]) {
      const phase = END[type];
      const key = `${phase}::${issue}`;
      const open = pending.get(key);
      if (!open) continue;         // an end with no matching start pairs nothing
      pending.delete(key);
      windows.push({ phase, issue, start_seq: open.start_seq, end_seq: seq, start_ts: open.start_ts, end_ts: ts });
    }
  }
  // Starts never closed → emitted UNUSABLE (end_ts null), so their records land in
  // `unattributed` rather than being silently attributed to an unbounded window.
  for (const [key, open] of pending) {
    const idx = key.indexOf("::");
    windows.push({ phase: key.slice(0, idx), issue: key.slice(idx + 2), start_seq: open.start_seq, end_seq: null, start_ts: open.start_ts, end_ts: null });
  }
  return windows;
}

// A window is USABLE for bracketing only when BOTH its ts bounds are present.
function phaseWindowUsable(w) {
  return w != null && typeof w.start_ts === "string" && typeof w.end_ts === "string";
}

// Select the window that owns a record's `timestamp` (inclusive string compare — ISO-8601
// sorts lexically, the same rule econOrderLineage uses). Interleaved precedence: innermost
// = latest `start_seq` still containing the ts; ties → build over prep (the terminal phase).
function selectPhaseWindow(usableWindows, ts) {
  if (typeof ts !== "string") return null;
  let best = null;
  for (const w of usableWindows) {
    if (ts < w.start_ts || ts > w.end_ts) continue;
    if (best == null) { best = w; continue; }
    const ws = Number.isInteger(w.start_seq) ? w.start_seq : -Infinity;
    const bs = Number.isInteger(best.start_seq) ? best.start_seq : -Infinity;
    if (ws > bs) best = w;
    else if (ws === bs && w.phase === "build" && best.phase !== "build") best = w;
  }
  return best;
}

// The legacy phase breakdown counts assistant transcript rows in its turns field. Assistant records carry `type:"assistant"` or
// `message.role:"assistant"`; the common transcript shape omits both but carries
// `message.usage` (only assistant messages do), so a usage-bearing untyped record
// counts too. A tool_result (user) record — no usage, no assistant marker — is not a turn.
function econIsAssistantTurn(rec) {
  if (!rec || typeof rec !== "object" || !rec.message || typeof rec.message !== "object") return false;
  if (rec.type === "assistant" || rec.message.role === "assistant") return true;
  if (rec.type === undefined && rec.message.role === undefined && economicsUsageOf(rec) !== null) return true;
  return false;
}

// PURE core — bucket each record by (window-phase × file-identity) into the four phase
// buckets, four-class + turns + tool_calls, priced per row at the run's dominant model.
// `topLineTotal` is the raw measureTokens sum over the SAME files, so the buckets
// reconcile to it by construction (incl. `unattributed`).
function economicsPhaseBreakdown(fileRecords, windows, priceMap, dominant, topLineTotal, eventsMalformed, meter) {
  const mk = () => ({ input: 0, output: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0, total: 0, turns: 0, tool_calls: 0 });
  const buckets = new Map(PHASE_BUCKET_KEYS.map((k) => [k, mk()]));
  const usable = (windows || []).filter(phaseWindowUsable);
  for (const f of fileRecords) {
    const isMain = !!f.is_main;
    const responses = new Set();
    for (const r of f.records) {
      const ts = r && typeof r.timestamp === "string" ? r.timestamp : null;
      const w = selectPhaseWindow(usable, ts);
      const key = w == null ? "unattributed"
        : w.phase === "build" ? "build"
        : isMain ? "prep-synthesis"
        : "prep-explore";
      const b = buckets.get(key);
      const u = economicsUsageOf(r);
      if (u) {
        // FAFF-964: the ONE per-usage extractor (shared with budget.js), so the phase
        // buckets carry the TTL-split cache-write classes and reconcile to the top line.
        const counts = classCountsFromUsage(u);
        for (const cls of TOKEN_DELTA_CLASSES) { b[cls] += counts[cls]; b.total += counts[cls]; }
      }
      if (econIsAssistantTurn(r)) {
        const id = nativeResponseId(r, meter);
        if (!id || !responses.has(id)) b.turns += 1;
        if (id) responses.add(id);
      }
      const content = r && r.message && r.message.content;
      if (Array.isArray(content)) for (const block of content) if (block && block.type === "tool_use") b.tool_calls += 1;
    }
  }
  const pricedAtModel = dominant && dominant !== "unknown" ? dominant : null;
  const rows = PHASE_BUCKET_KEYS
    .filter((k) => { const b = buckets.get(k); return b.total > 0 || b.turns > 0 || b.tool_calls > 0; })
    .map((k) => {
      const b = buckets.get(k);
      return { key: k, input: b.input, output: b.output, cache_write_5m: b.cache_write_5m, cache_write_1h: b.cache_write_1h, cache_read: b.cache_read,
        total: b.total, turns: b.turns, tool_calls: b.tool_calls, cost: economicsRowCost(b, pricedAtModel, priceMap) };
    });
  const grandTotal = PHASE_BUCKET_KEYS.reduce((s, k) => s + buckets.get(k).total, 0);
  const unattributedTotal = buckets.get("unattributed").total;
  const topLine = (typeof topLineTotal === "number") ? topLineTotal : null;
  return {
    axis: "phase",
    turn_basis: "assistant-transcript-rows",
    source: "transcript",
    priced_at_model: pricedAtModel,
    cost_basis: "estimate",     // every row priced at one inferred dominant model
    rows,
    reconciliation: {
      grand_total: grandTotal,
      top_line_total: topLine,
      // reconciles even when windows are incomplete: the gap moves to `unattributed`,
      // the four-bucket sum stays exact. coverage_pct is the attributed share.
      reconciles: topLine != null ? grandTotal === topLine : false,
      coverage_pct: (topLine && topLine > 0) ? Number((100 * (grandTotal - unattributedTotal) / topLine).toFixed(3)) : null,
      windows_found: usable.length,
      events_malformed: eventsMalformed || 0,
    },
  };
}

// I/O reader — read the run's events.jsonl (FAFF-35 lane), one record per line.
// Returns { events, malformed }: a malformed line is skipped BUT counted, so the
// effort axis can surface it (a silently-dropped event would make coverage_pct read
// low without any signal that a parse failure — not just untagged windows — caused
// the gap). Absent/empty file ⇒ { events: [], malformed: 0 }.
function readRunEvents(runDir) {
  const p = path.join(runDir, "events.jsonl");
  if (!fs.existsSync(p)) return { events: [], malformed: 0 };
  let raw;
  try { raw = fs.readFileSync(p, "utf8"); } catch { return { events: [], malformed: 0 }; }
  const events = [];
  let malformed = 0;
  for (const line of raw.split("\n")) {
    const s = line.trim();
    if (!s) continue;
    try { events.push(JSON.parse(s)); } catch { malformed++; }
  }
  return { events, malformed };
}

// I/O reader — read the run's session-owned transcript records (the SAME file set
// measureTokens sums), parse each line into a record, and return them for the pure
// core. Degrades to source:"estimate" (empty records) exactly as measureTokens does.
function readRunTranscriptRecords(cwd, env, runStartMs, meter) {
  const byFile = readRunTranscriptRecordsByFile(cwd, env, runStartMs, meter);
  return { records: byFile.files.flatMap(f => f.records), source: byFile.source };
}

function readRunTranscriptRecordsByFile(cwd, env, runStartMs, meter) {
  const files = sessionOwnedTranscriptFiles(transcriptBaseDir(cwd, env), env.CLAUDE_CODE_SESSION_ID, runStartMs, meter);
  if (!files) return { files: [], source: "estimate" };
  const grouped = files.map((file, i) => {
    const records = readMeteredTranscript(file, meter);
    for (const record of records) {
      if (record && typeof record === "object") transcriptSources.set(record, file);
    }
    return { file, is_main: i === 0, records };
  });
  return { files: grouped, source: "transcript" };
}

// Render a breakdown as a skimmable text table (the human default for `--by`).
function renderEconomicsBreakdown(bd) {
  const M = (n) => (n / 1e6).toFixed(2) + "M";
  const usd = (n) => (n == null ? "—" : "$" + n.toFixed(4));
  const lines = [];
  if (bd.source === "estimate") {
    const why = bd.axis === "effort" ? "no events.jsonl for this run" : "no resolvable session transcript";
    lines.push(`# economics --by ${bd.axis}: ${why} — source:estimate, no breakdown`);
    return lines.join("\n");
  }
  if (bd.axis === "effort") {
    const rc = bd.reconciliation;
    const cov = rc.coverage_pct == null ? "n/a" : `${rc.coverage_pct}%`;
    lines.push(`# economics --by effort — from events.jsonl (request-time dispatch tags, FAFF-415)`);
    lines.push(`  cost priced at ${bd.priced_at_model || "—"} (ESTIMATE — events carry no model)  ·  coverage of top-line: ${cov}`);
    lines.push(`  ${"effort".padEnd(10)} ${"dispatches".padStart(10)} ${"input".padStart(9)} ${"output".padStart(9)} ${"cache_wr".padStart(9)} ${"cache_rd".padStart(9)} ${"total".padStart(9)} ${"cost".padStart(10)}`);
    for (const r of bd.rows) {
      lines.push(`  ${String(r.key).padEnd(10)} ${String(r.count).padStart(10)} ${M(r.input).padStart(9)} ${M(r.output).padStart(9)} ${M((r.cache_write_5m || 0) + (r.cache_write_1h || 0)).padStart(9)} ${M(r.cache_read).padStart(9)} ${M(r.total).padStart(9)} ${usd(r.cost).padStart(10)}`);
    }
    const mal = rc.malformed_lines ? `  malformed_lines=${rc.malformed_lines}` : "";
    lines.push(`  events_token_total=${rc.events_token_total}  top_line_total=${rc.top_line_total}  reconciles=${rc.reconciles}${mal}`);
    return lines.join("\n");
  }
  if (bd.axis === "phase") {
    // FAFF-500: explore(child) / synthesis(parent) / build split via events.jsonl windows.
    // Adds turns/tool_calls columns (the mechanism mediator) over the effort table shape.
    const rc = bd.reconciliation;
    const cov = rc.coverage_pct == null ? "n/a" : `${rc.coverage_pct}%`;
    lines.push(`# economics --by phase — explore(child)/synthesis(parent)/build split via events.jsonl windows (FAFF-500)`);
    lines.push(`  cost priced at ${bd.priced_at_model || "—"} (ESTIMATE — one dominant model)  ·  coverage of top-line: ${cov}  ·  windows_found=${rc.windows_found}`);
    lines.push(`  ${"phase".padEnd(15)} ${"asst_rows".padStart(9)} ${"tools".padStart(7)} ${"input".padStart(9)} ${"output".padStart(9)} ${"cache_wr".padStart(9)} ${"cache_rd".padStart(9)} ${"total".padStart(9)} ${"cost".padStart(10)}`);
    for (const r of bd.rows) {
      lines.push(`  ${String(r.key).padEnd(15)} ${String(r.turns).padStart(9)} ${String(r.tool_calls).padStart(7)} ${M(r.input).padStart(9)} ${M(r.output).padStart(9)} ${M((r.cache_write_5m || 0) + (r.cache_write_1h || 0)).padStart(9)} ${M(r.cache_read).padStart(9)} ${M(r.total).padStart(9)} ${usd(r.cost).padStart(10)}`);
    }
    const mal = rc.events_malformed ? `  events_malformed=${rc.events_malformed}` : "";
    lines.push(`  grand_total=${rc.grand_total}  top_line_total=${rc.top_line_total}  reconciles=${rc.reconciles}${mal}`);
    return lines.join("\n");
  }
  if (bd.axis === "mcp") {
    const rc = bd.reconciliation;
    lines.push(`# economics --by mcp — MEASURED per-tool cache-read attribution (FAFF-409)`);
    lines.push(`  billed cache_read=${M(rc.cache_read_total_billed)}  attributed=${M(rc.cache_read_attributed)}  unattributed=${M(rc.unattributed)}  reconciles=${rc.reconciles}`);
    lines.push(`  MCP share of cache_read: ${rc.mcp_share_pct}%  ·  cost priced at ${bd.priced_at_model || "—"}  (~tokens = bytes/4)`);
    lines.push(`  ${"tool".padEnd(34)} ${"calls".padStart(6)} ${"req~".padStart(9)} ${"resp~".padStart(9)} ${"cache_read~".padStart(11)} ${"amp".padStart(6)} ${"cost".padStart(10)}`);
    for (const r of bd.rows) {
      lines.push(`  ${r.tool.slice(0, 34).padEnd(34)} ${String(r.call_count).padStart(6)} ${String(r.request_tok).padStart(9)} ${String(r.response_tok).padStart(9)} ${String(r.cache_read_measured_tok).padStart(11)} ${("×" + r.amplification_ratio).padStart(6)} ${usd(r.cost).padStart(10)}`);
    }
    return lines.join("\n");
  }
  const rc = bd.reconciliation;
  // FAFF-640: on a mixed-fleet class breakdown, `priced_at_model` still names only
  // the transcript half's dominant model (unchanged meaning) — so the header notes
  // that the engine half is priced separately, per its own model, rather than let
  // the single model name imply it covers the whole row.
  const extraSources = bd.axis === "class" && typeof bd.source === "string" ? bd.source.split("+").slice(1) : [];
  const engineNote = [
    extraSources.includes("engine-spend") ? " · engine spend priced per engine model" : "",
    extraSources.includes("closed-spans") ? " · prior-epoch spans priced per their own model" : "",
  ].join("");
  const at = bd.axis === "class" && bd.priced_at_model ? `  (priced at ${bd.priced_at_model}${engineNote})` : "";
  lines.push(`# economics --by ${bd.axis}${at}`);
  // FAFF-641 (spec-review objection 2): the basis sentence and the abbreviation
  // legend are gated INDEPENDENTLY, by their own predicates — the basis sentence
  // on bd.source (the axis-level census), the legend on has_source (the same
  // predicate the column uses) — so a mixed census that labels no rows prints an
  // honest basis sentence and no orphaned legend key. Both are data-gated, never
  // bd.axis === "model": a class/day breakdown that starts carrying row sources
  // (FAFF-640) renders the column too, with no further change here.
  const hasSource = bd.rows.some((r) => typeof r.source === "string");
  if (bd.source !== "transcript") {
    const legend = hasSource ? `  (source column: transcript-jsonl=transcript, exec-json-events=engine, transcript+engine-spend=mixed)` : "";
    lines.push(`  spend census: ${bd.source}${legend}`);
  }
  const srcHead = hasSource ? ` ${"source".padEnd(10)}` : "";
  lines.push(`  ${"key".padEnd(22)} ${"input".padStart(9)} ${"output".padStart(9)} ${"cache_wr".padStart(9)} ${"cache_rd".padStart(9)} ${"total".padStart(9)} ${"cost".padStart(10)}${srcHead}`);
  for (const r of bd.rows) {
    const srcCell = hasSource ? ` ${abbreviateSpendSource(r.source).slice(0, 10).padEnd(10)}` : "";
    lines.push(`  ${String(r.key).slice(0, 22).padEnd(22)} ${M(r.input).padStart(9)} ${M(r.output).padStart(9)} ${M((r.cache_write_5m || 0) + (r.cache_write_1h || 0)).padStart(9)} ${M(r.cache_read).padStart(9)} ${M(r.total).padStart(9)} ${usd(r.cost).padStart(10)}${srcCell}`);
  }
  lines.push(`  reconciles=${rc.reconciles}  (grand_total=${rc.grand_total}  top_line_total=${rc.top_line_total})`);
  return lines.join("\n");
}

// FAFF-641: display abbreviation for a row's spend source — a lookup with a
// passthrough default, never a validated enum. An unrecognised source string
// must still reach the reader (truncated to the column width by the caller),
// never render blank or get dropped — the failure this ticket exists to fix.
function abbreviateSpendSource(s) {
  if (typeof s !== "string") return "—";
  if (s === "transcript-jsonl") return "transcript";
  if (s === "exec-json-events") return "engine";
  if (s === "transcript+engine-spend") return "mixed";
  return s;
}

const { parseArgs, usageError } = require("./argv");
const ECONOMICS_SPEC = { flags: {
  "--json": { arity: 0 },
  "--root": { arity: 1 }, "--run-dir": { arity: 1 }, "--session-id": { arity: 1 },
  "--details": { arity: 0 }, "--refresh": { arity: 0 }, "--by": { arity: 1 }, // enum validated by the handler against BY_AXES (fail-loud, exit 2)
} };

function cmdEconomics(args) {
  if (args.length === 1 && args[0] === "--record-claude-result") return require("./run-sdk-turns").recordClaudeResult();
  const { values, errors } = parseArgs(args, ECONOMICS_SPEC);
  if (errors.length) return usageError(errors, "usage: faff economics [--by model|class|issue|mcp] [--run-dir DIR] [--session-id ID] [--json] [--root DIR]");
  const get = (f) => (values[f] === undefined ? null : values[f]);
  const root = get("--root") || findRoot();
  // FAFF-488: an optional `--session-id` selects which session's transcript is
  // metered, overriding $CLAUDE_CODE_SESSION_ID in the EFFECTIVE env handed to the
  // measure functions below (never process.env itself, never written into any
  // event/ledger field) — a selector, not a payload; non-leak by construction.
  // Absent ⇒ effectiveEnv IS process.env, byte-for-byte today's resolution.
  // FAFF-933: `effectiveEnv` is no longer resolved here — the FAFF-560 precedence
  // it now follows needs the ledger (for the open span's own session_id), so it is
  // resolved below, immediately after the ledger is read. Same posture either way:
  // a selector overlaid only onto the throwaway env handed to the measure
  // functions, never process.env, never any event/ledger field.
  const sessionIdFlag = get("--session-id");

  // FAFF-410: optional `--by <axis>` breakdown. Fail-loud on an unrecognised axis
  // (mirrors validateModelLane) — never a silent default.
  const byAxis = get("--by");
  if (byAxis != null && !BY_AXES.includes(byAxis)) {
    process.stderr.write(`faff economics: --by '${byAxis}' is not one of {${BY_AXES.join(", ")}}\n`);
    return 2;
  }

  if (get("--details") && byAxis !== "requests") return usageError([{code:"usage",detail:"--details requires --by requests"}], "faff economics --by requests --details");
  if (get("--refresh") && byAxis !== "requests") return usageError([{code:"usage",detail:"--refresh requires --by requests"}], "faff economics --by requests --refresh");
  if (byAxis === "requests" && sessionIdFlag && !get("--refresh")) return usageError([{code:"usage",detail:"--session-id requires --refresh for request metrics"}], "faff economics --by requests --refresh");

  // Resolve the run dir (explicit --run-dir, else $FAFF_RUN_DIR, else latest) —
  // the same resolution `budget check` uses.
  let runDir = get("--run-dir") || process.env.FAFF_RUN_DIR || null;
  if (runDir && byAxis === "requests" && !fs.existsSync(path.join(runDir, "run-ledger.json")) && fs.existsSync(path.join(runDir, "prep-request-metrics.json"))) {
    if (get("--refresh")) { process.stderr.write("faff economics: standalone prep receipts close at disposition\n"); return 2; }
    try {
      const receipt = JSON.parse(fs.readFileSync(path.join(runDir, "prep-request-metrics.json"), "utf8"));
      if (receipt.kind !== "standalone-prep-attach") throw Error("invalid prep receipt");
      if (!get("--details")) delete receipt.records;
      console.log(JSON.stringify(receipt));
      return 0;
    } catch { process.stderr.write("faff economics: unreadable prep request metrics\n"); return 2; }
  }
  if (runDir && !fs.existsSync(path.join(runDir, "run-ledger.json"))) {
    if (byAxis === "requests") { process.stderr.write("faff economics: run ledger missing\n"); return 2; }
    runDir = null;
  }
  if (!runDir) runDir = latestRunDir(root);
  if (!runDir) { process.stderr.write("faff economics: no run dir (pass --run-dir DIR)\n"); return 2; }

  let ledger;
  try { ledger = readLedger(runDir); }
  catch { process.stderr.write(`faff economics: cannot read ${path.join(runDir, "run-ledger.json")}\n`); return 2; }

  if (byAxis === "requests") {
    const { captureRunRequests, requestReport } = require("./run-request-store");
    if (get("--refresh") && !captureRunRequests(runDir, root, sessionIdFlag, true)) return 2;
    try { console.log(JSON.stringify(requestReport(runDir, ledger, !!get("--details")))); }
    catch { process.stderr.write("faff economics: unreadable request metrics\n"); return 2; }
    return 0;
  }

  const { econ, effortRun, engineSpend, measuredSource, effectiveEnv, runStartMs, measuredTotal, priceMap, closedSpend } =
    economicsCore(runDir, ledger, { root, sessionIdFlag, baseEnv: process.env, byAxis });

  // No `--by` → today's behaviour, byte-for-byte (always-JSON UnitEconomics blob).
  if (byAxis == null) {
    console.log(JSON.stringify(econ));
    return 0;
  }

  // `--by <axis>`: pivot the SAME transcript record set into the requested axis'
  // buckets. topLineTotal is the RAW measureTokens sum over the same files (never
  // baseline-subtracted), so `--by class` reconciles by construction.
  let bd;
  if (byAxis === "effort") {
    // FAFF-415: the effort axis reads events.jsonl (the only place request-time
    // effort is recorded), independent of whether the live transcript is resolvable.
    // The dominant model + top-line come from the transcript when available (used to
    // price + report coverage), else null.
    const { events, malformed } = effortRun;
    // FAFF-705: fold engine-spend into the effort axis too. An engine-only run (no events.jsonl
    // but codex effort-tagged spend) still folds — so keep the estimate short-circuit ONLY when
    // there are neither events NOR engine-spend records (byte-identical to today's empty case).
    if (events.length === 0 && !(engineSpend && engineSpend.records > 0)) {
      bd = { axis: "effort", source: "estimate", rows: [],
        reconciliation: { events_token_total: 0, top_line_total: null, coverage_pct: null, reconciles: null, malformed_lines: malformed } };
    } else {
      let dominant = null, topLine = null;
      if (measuredSource === "transcript") {
        const { records } = readRunTranscriptRecords(root, effectiveEnv, runStartMs, ledger.transcript_meter);
        dominant = economicsDominantModel(records);
        topLine = measuredTotal;
      }
      bd = economicsEffortBreakdown(events, priceMap, dominant, topLine, malformed, engineSpend);
    }
  } else if (measuredSource !== "transcript") {
    bd = { axis: byAxis, source: "estimate", rows: [],
      reconciliation: { grand_total: 0, top_line_total: null, reconciles: false } };
  } else if (byAxis === "phase") {
    // FAFF-500: the JOIN axis — per-file transcript census (to tell parent synthesis
    // from explore child) crossed with events.jsonl windows (to tell prep from build).
    // Reuses measuredTotal as the reconciliation top-line, so it reconciles by
    // construction over the SAME record population the flat measure summed. Reads
    // `effectiveEnv` (not process.env) so a `--session-id` override selects the SAME
    // session the top-line measured against — otherwise the census and the top-line
    // could diverge under --session-id and break reconciliation (FAFF-488 parity).
    const { files } = readRunTranscriptRecordsByFile(root, effectiveEnv, runStartMs, ledger.transcript_meter);
    const { events, malformed } = readRunEvents(runDir);
    const windows = phaseWindowsFromEvents(events);
    const flat = [];
    for (const f of files) for (const r of f.records) flat.push(r);
    const dominant = economicsDominantModel(flat);
    bd = economicsPhaseBreakdown(files, windows, priceMap, dominant, measuredTotal, malformed, ledger.transcript_meter);
  } else {
    const { records } = readRunTranscriptRecords(root, effectiveEnv, runStartMs, ledger.transcript_meter);
    if (byAxis === "mcp") {
      bd = economicsMcpBreakdown(records, priceMap, economicsDominantModel(records));
    } else {
      // FAFF-933: `closedSpend.byModel` rides through so the class/model axes can
      // fold the prior epochs and stay reconciled to the epoch-spanning top line.
      // The breakdown itself decides which axes fold — day/mcp/effort/phase never do.
      bd = economicsBreakdown(records, byAxis, priceMap, measuredTotal, engineSpend, closedSpend.byModel);
    }
  }

  if (args.includes("--json")) {
    console.log(JSON.stringify({ ...econ, breakdown: bd }));
    return 0;
  }
  console.log(renderEconomicsBreakdown(bd));
  return 0;
}


// FAFF-1435: the whole-run economics computation, moved verbatim out of cmdEconomics so
// `faff run summary` reads the same figure in-process. `baseEnv` is the env the measure
// functions see (cmdEconomics passes process.env, byte-for-byte its old behaviour); `byAxis`
// only decides which epoch-scoping warnings apply. Returns the UnitEconomics blob `faff
// economics --json` prints plus the intermediates the `--by` breakdowns read.
function economicsCore(runDir, ledger, { root, sessionIdFlag = null, baseEnv = process.env, byAxis = null }) {
  // FAFF-933: a run resumed across epochs is ONE run made of several sessions,
  // each with its own transcript. FAFF-527 records every prior epoch in the
  // ledger as a CLOSED span carrying its measured per-model delta, and
  // `budget check` already sums Σ closed spans + the current open span.
  // Economics was deliberately left out of that mechanism (FAFF-560 scoped it to
  // `budget check`: "A later slice may unify them; not this one") and so reported
  // only the resuming epoch, silently dropping every earlier one. This is that
  // later slice: it consumes the SAME already-on-disk accumulation via the SAME
  // pure helpers, rather than computing epoch spend a second, drift-prone way.
  const budgetSessions = (ledger.budget && Array.isArray(ledger.budget.sessions) && ledger.budget.sessions.length)
    ? ledger.budget.sessions : null;
  // FAFF-560 precedence, mirrored exactly: --session-id flag (FAFF-488 explicit
  // override — always wins) > the open span's OWN session_id (a resumed run's
  // current owning session; the mint-time field is stale the instant a resume has
  // happened, and the open span's baseline was measured against ITS OWN sid, so
  // the subtraction below must compare the same transcript) > the persisted
  // mint-time measure_session_id > ambient. All four absent ⇒ effectiveEnv IS
  // process.env, byte-for-byte today's ambient resolution.
  const openSpanSessionId = budgetSessions ? ((currentOpenSpan(budgetSessions) || {}).session_id || null) : null;
  const measureSessionId = sessionIdFlag || openSpanSessionId || (ledger.budget && ledger.budget.measure_session_id) || null;
  const effectiveEnv = measureSessionId ? { ...baseEnv, CLAUDE_CODE_SESSION_ID: measureSessionId } : baseEnv;

  const closedSpend = budgetSessions ? closedSessionsSpend(budgetSessions) : { total: 0, byModel: new Map() };
  // PRESENCE, not magnitude. A closed span whose measured delta is 0 (a degraded
  // or genuinely-zero prior epoch) adds nothing to the top line but is still a
  // dropped epoch on the surfaces that cannot span — so every coverage warning
  // gates on this, never on `closedSpend.total > 0`.
  const closedSpans = budgetSessions ? budgetSessions.filter((s) => s && s.closed_delta_by_model_class != null) : [];
  const hasClosedSpans = closedSpans.length > 0;
  // Provenance thread: a span closed with a non-transcript basis may be under- or
  // zero-counted. Its delta is still the best available measure and is still
  // folded, but the figure's basis is NAMED rather than quietly trusted. A span
  // missing `close_source` reads as non-transcript — the safe direction.
  const degradedCloseSources = closedSpans
    .filter((s) => s.close_source !== "transcript")
    .map((s) => s.session_id || s.close_source || "unknown");

  const cfg = readGovernanceConfig(root);
  // Same price source budget check reads: a ledger-recorded envelope if present,
  // else fresh from config. No ceiling flags — economics reports, never gates.
  const ledgerEnv = (ledger.budget && typeof ledger.budget === "object" && ledger.budget.envelope) || null;
  const env = ledgerEnv ? envelopeFromLedger(ledgerEnv, { until: null, max_attempts: null }, cfg) : envelopeFrom(cfg, {});
  const price = env.price_per_mtok > 0 ? env.price_per_mtok : 0;
  // FAFF-427: resolved once, used both by the top-line (below) and by `--by`.
  const priceMap = resolveEconomicsPriceMap(cfg);

  const ownerStart = ledger.owner && ledger.owner.started_at ? Date.parse(ledger.owner.started_at) : null;
  const runStartMs = Number.isFinite(ownerStart) ? ownerStart : null;
  let tokensAtStart = (ledger.budget && typeof ledger.budget.tokens_at_start === "number") ? ledger.budget.tokens_at_start : 0;
  // FAFF-933: the per-model baseline is resolved here (it was read inline at the
  // map-pricing block) so the open-span rebaseline below can move BOTH the scalar
  // and the per-model baseline together — they must describe the same instant.
  let tokensAtStartByModel = (ledger.budget && ledger.budget.tokens_at_start_by_model_class
    && typeof ledger.budget.tokens_at_start_by_model_class === "object" && !Array.isArray(ledger.budget.tokens_at_start_by_model_class))
    ? ledger.budget.tokens_at_start_by_model_class : null;
  // FAFF-933 (mirror budget.js): on a resumed run the OPEN span's baseline replaces
  // the mint baseline as the current-span subtraction basis — it was measured at the
  // resume instant against the resuming session's sid, which is the session
  // `effectiveEnv` now meters. Guarded by the same plain-object check budget.js uses;
  // on failure the mint baseline stands (no worse than today). Absent a sessions
  // array this is a no-op, so single-session runs keep today's math exactly.
  if (budgetSessions) {
    const open = currentOpenSpan(budgetSessions);
    if (open && open.baseline_by_model_class && typeof open.baseline_by_model_class === "object" && !Array.isArray(open.baseline_by_model_class)) {
      tokensAtStartByModel = open.baseline_by_model_class;
      tokensAtStart = byModelClassTotal(open.baseline_by_model_class);
    }
  }

  // Reuse budget check's EXACT token path — but via the per-model resolver
  // (FAFF-427), the ONE walk that also carries what map pricing needs. Its
  // `totals` is the same scalar `measureTokens` returns (sum over `by_model`, by
  // construction), so this is not an extra census — it is the single walk, and the
  // no-`--by` common path now reads the transcript exactly once (the top-line no
  // longer needs a separate `readRunTranscriptRecords`). The scalar total is still
  // baselined at run start, the same figure budget gates on.
  // FAFF-604: the SAME combining call `budget check` makes — one owner of the
  // two-source union, so the two top lines can never drift into independent folds.
  const runSpend = measureRunSpend({ cwd: root, env: effectiveEnv, runStartMs, runDir, meter: ledger.transcript_meter, unmeteredEngines: unmeteredFleetEngines(cfg, env.allow_unmetered) });
  const measured = runSpend.transcript;
  const measuredSource = measured.source;
  const measuredTotal = measuredSource === "transcript"
    ? (measured.totals.input + measured.totals.output + measured.totals.cache_write_5m + measured.totals.cache_write_1h + measured.totals.cache_read)
    : null;
  let tokensTotal, tokensSource;
  // FAFF-933: `estimateEpochScoped` names the one path that CANNOT span epochs.
  let estimateEpochScoped = false;
  // FAFF-933: the THIS-EPOCH transcript delta, kept separately from the run-scoped
  // `tokensTotal` because two downstream consumers must stay epoch-scoped — the
  // `spend_sources` figure that names what the transcript census itself measured,
  // and the numerator of the pro-rate `scale` below (a run-scoped numerator over an
  // epoch-scoped denominator would exceed 1 and inflate every model's priced delta).
  let transcriptPortion;
  if (measuredSource === "transcript") {
    // THE FIX: this-epoch delta + Σ closed prior-epoch spans = the run-scoped
    // total, the same figure `budget check` reports. Zero when no sessions array
    // is present, so a single-session run is byte-for-byte today's total.
    transcriptPortion = Math.max(0, measuredTotal - tokensAtStart);
    tokensTotal = transcriptPortion + closedSpend.total;
    tokensSource = "transcript";
  } else {
    const estPer = Number(dig(cfg, "budget.est_tokens_per_attempt")) || 200000;
    tokensTotal = attemptsFromLedger(ledger) * estPer;
    tokensSource = "estimate";
    transcriptPortion = tokensTotal;   // unchanged on this path (no transcript census to scope)
    // The estimate path replaces the total entirely with attempts x est_per, so
    // `closedSpend.total` is deliberately NOT added — a measured token sum and a
    // per-attempt estimate are different units, and mixing them is incoherent.
    // But closed spans can still EXIST (the resuming epoch's transcript is gone,
    // the prior epochs' durable ledger deltas are not), so the drop is NAMED
    // rather than silent: this flag drives the coverage warning below.
    estimateEpochScoped = hasClosedSpans;
  }

  // FAFF-604 — the second spend source. Engine-spend records are run-scoped, so
  // they are added raw (no run-start baseline) exactly as `budget check` adds
  // them, keeping the two top lines reconciled. `tokens_source` keeps its exact
  // prior meaning — the TRANSCRIPT-side measurement basis — so the estimate-mode
  // sanity gate downstream is untouched; measured engine spend counts either way.
  const engineSpend = runSpend.engine_spend;
  const engineSpendTotal = engineSpend.totals.input + engineSpend.totals.output
    + engineSpend.totals.cache_write_5m + engineSpend.totals.cache_write_1h + engineSpend.totals.cache_read;
  tokensTotal += engineSpendTotal;

  // Per-issue attribution is transcript-only (the estimate path has no
  // transcripts to sum) and best-effort — an empty list is a clean fallback.
  let perIssue = [];
  if (tokensSource === "transcript") {
    const sid = effectiveEnv.CLAUDE_CODE_SESSION_ID;
    if (sid) perIssue = attributePerIssueCosts(transcriptBaseDir(root, effectiveEnv), sid, ledger, price, runStartMs);
  }

  // FAFF-427: under map pricing, the top-line cost is THIS RUN's per-model spend
  // priced from the same map + rate source `budget.cost` uses — so `cost_total`
  // stays consistent with `tokens_total` (both baselined at run start) and with
  // `budget check`'s `spent.cost`, closing ADR-0048's "two cost figures coexist"
  // deferral (the divergence was a RATE difference — flat scalar vs the map — not a
  // population one; both now use the map). The per-model this-run delta subtracts a
  // real per-model baseline (`tokens_at_start_by_model_class`, written at a
  // lights-out mint) when present, else pro-rates the whole-session per-model
  // buckets by the scalar this-run fraction — the SAME degrade `cmdBudget` applies.
  // At `tokens_at_start = 0` (the common single-session case) the fraction is 1, so
  // the top-line equals the sum of `--by model`'s priced rows. A model absent from
  // the resolved map is kept as `cost:null` (economics' REPORTING convention — NOT
  // the governor's costliest-rate overcount) and named in a warning rather than
  // silently dropped from the dollar figure.
  let mapCost = null;
  // The closed prior-epoch spans' share of mapCost, priced on its own so spend_sources can label it.
  let closedMapCost = null;
  const mapWarnings = [];
  // FAFF-604: engine-spend models price from the SAME map, on measured per-record
  // sums (no baseline, no pro-rate). Priced outside the transcript-gated block so
  // a codex lane's cost is still reported when the transcript side degraded to an
  // estimate — those tokens were measured, whatever the transcript could resolve.
  let engineMapCost = null;
  if (env.pricing === "map" && engineSpend.records > 0) {
    let priced = 0, anyPriced = false;
    const unpricedEngine = [];
    for (const [model, counts] of engineSpend.by_model) {
      const rate = economicsPriceForModel(model, priceMap);
      if (!rate) { if (TOKEN_DELTA_CLASSES.some((cls) => (counts[cls] || 0) > 0)) unpricedEngine.push(model); continue; }
      for (const cls of TOKEN_DELTA_CLASSES) priced += ((counts[cls] || 0) / 1e6) * rate[cls];
      anyPriced = true;
    }
    if (anyPriced) engineMapCost = priced;
    if (unpricedEngine.length) {
      mapWarnings.push(`engine-spend model(s) absent from the price map, excluded from cost (never silently free): ${unpricedEngine.join(", ")}`);
    }
    // A priced engine half with an UNPRICEABLE transcript half is a PARTIAL cost.
    // Before the seam this state reported cost_total: null — an honest unknown.
    // Reporting the engine portion alone without saying so would swap that for a
    // confident understatement, which is the same never-silently-zero failure in a
    // different costume. `budget check` warns in the identical state; so does this.
    if (anyPriced && measuredSource !== "transcript") {
      mapWarnings.push("cost covers the MEASURED engine-spend portion only — the transcript half is not meterable from estimates (no per-model data to price against the ADR-0048 map); resolve a transcript so per-model token spend can be measured");
    }
  }
  if (engineSpend.malformed > 0) {
    mapWarnings.push(`${engineSpend.malformed} malformed line(s) skipped in engine-spend.jsonl — engine spend may be under-reported`);
  }
  if (env.pricing === "map" && measuredSource === "transcript") {
    // FAFF-933: resolved once above (and rebaselined to the open span on a resumed
    // run) rather than re-read from the mint field here — otherwise the cost would
    // subtract the mint baseline while the token total subtracted the resume one.
    const baseByModel = tokensAtStartByModel;
    // FAFF-604: the pro-rate scale is the TRANSCRIPT portion over the transcript
    // measurement — engine spend is measured per-record and never pro-rated, so
    // folding it into this ratio would inflate every transcript model's delta.
    const scale = measuredTotal > 0 ? transcriptPortion / measuredTotal : 0;
    // FAFF-933 (mirror budget.js:1052-1058): build the per-model this-epoch delta
    // FIRST, then fold the closed prior-epoch spans into it, and price the union —
    // so `cost_total` spans epochs exactly as `tokens_total` now does. Pricing
    // after the fold (rather than pricing two halves separately) is what keeps a
    // model that appears in BOTH an earlier epoch and this one priced once, at its
    // own rate, with no second pricing path to drift from.
    const deltaByModel = new Map();
    for (const [model, counts] of measured.by_model) {
      const delta = {};
      if (baseByModel) {
        const base = baseByModel[model] || {};
        for (const cls of TOKEN_DELTA_CLASSES) delta[cls] = Math.max(0, (counts[cls] || 0) - (Number(base[cls]) || 0));
      } else {
        for (const cls of TOKEN_DELTA_CLASSES) delta[cls] = (counts[cls] || 0) * scale;
      }
      deltaByModel.set(model, delta);
    }
    // A closed-span model absent from this epoch's walk gets its own entry —
    // otherwise that epoch's whole model would count in the token total yet
    // contribute nothing to the dollar figure.
    for (const [model, counts] of closedSpend.byModel) {
      const existing = deltaByModel.get(model) || { input: 0, output: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0 };
      for (const cls of TOKEN_DELTA_CLASSES) existing[cls] = (Number(existing[cls]) || 0) + (Number(counts[cls]) || 0);
      deltaByModel.set(model, existing);
    }
    let priced = 0, anyPriced = false;
    const unpriced = [];
    for (const [model, delta] of deltaByModel) {
      const rate = economicsPriceForModel(model, priceMap);
      if (!rate) { if (TOKEN_DELTA_CLASSES.some((cls) => delta[cls] > 0)) unpriced.push(model); continue; }
      for (const cls of TOKEN_DELTA_CLASSES) priced += (delta[cls] / 1e6) * rate[cls];
      anyPriced = true;
    }
    if (anyPriced) mapCost = priced;
    else if (tokensTotal === 0) mapCost = 0; // nothing spent this run → $0, not "unknown"
    if (closedSpend.byModel.size) {
      let closedPriced = 0, closedUnpriced = false;
      for (const [model, counts] of closedSpend.byModel) {
        const rate = economicsPriceForModel(model, priceMap);
        if (!rate) { if (TOKEN_DELTA_CLASSES.some((cls) => (Number(counts[cls]) || 0) > 0)) closedUnpriced = true; continue; }
        for (const cls of TOKEN_DELTA_CLASSES) closedPriced += ((Number(counts[cls]) || 0) / 1e6) * rate[cls];
      }
      closedMapCost = closedUnpriced ? null : closedPriced;
    }
    if (unpriced.length) {
      mapWarnings.push(`top-line excludes unpriced model(s) from cost (reported as cost:null, never silently free): ${unpriced.join(", ")}`);
    }
  }
  // FAFF-446 — budget.price_per_mtok is REMOVED; economics reports, never gates,
  // so this is warn-and-ignore too (same posture as `budget check`, for the same
  // reason: a hard failure on a reporting-only read has no upside and would just
  // break a --by breakdown for an operator who hasn't migrated yet).
  if (env.price_per_mtok_removed != null) {
    mapWarnings.push(`budget.price_per_mtok ('${env.price_per_mtok_removed}') is removed (FAFF-446) — ignored; economics prices from the ADR-0048 map. Unset budget.price_per_mtok in .faff/config.yaml (set budget.price_per_mtok_by_model to override specific models).`);
  }

  // FAFF-604: the engine half of the priced total. Summed here so `cost_total`
  // covers BOTH sources; null + null stays null (nothing priceable), and a
  // priced engine half alone still reports rather than reading as free.
  const combinedMapCost = (mapCost == null && engineMapCost == null) ? null
    : (mapCost || 0) + (engineMapCost || 0);

  // FAFF-933: the fine `--by` axes and `per_issue` cannot span epochs — a closed
  // span retains per-model x per-class deltas only, with no per-day/per-tool/
  // per-issue granularity. Where a surface cannot span, the epoch-scoping is NAMED
  // (never silently dropped), gated on the PRESENCE of a prior epoch.
  // `effort` is deliberately NOT in this list — see computeUnitEconomics' own note: its
  // events.jsonl substrate is run-scoped, so it already spans epochs and gets the
  // separate, truthful warning below rather than a claim the data contradicts.
  const epochScopedAxes = hasClosedSpans && tokensSource === "transcript"
    && (["day", "mcp", "phase"].includes(byAxis) || perIssue.length > 0);
  // Read once here and reused by the effort branch below, so the warning only fires
  // when that branch will actually build an event-sourced breakdown over a measured top line.
  const effortRun = byAxis === "effort" ? readRunEvents(runDir) : null;
  const effortHasRows = effortRun != null && (effortRun.events.length > 0 || engineSpend.records > 0);
  const effortAxisCrossEpoch = hasClosedSpans && tokensSource === "transcript" && effortHasRows;
  const econ = computeUnitEconomics(ledger, {
    tokens_total: tokensTotal, tokens_source: tokensSource, price_per_mtok: price,
    tokens_at_start: tokensAtStart, per_issue: perIssue, run_id: path.basename(runDir),
    pricing: env.pricing, map_cost: combinedMapCost, map_warnings: mapWarnings,
    closed_span_total: closedSpend.total, has_closed_spans: hasClosedSpans,
    closed_span_count: closedSpans.length, epoch_scoped_axes: epochScopedAxes,
    effort_axis_cross_epoch: effortAxisCrossEpoch,
    estimate_epoch_scoped: estimateEpochScoped, degraded_close_sources: degradedCloseSources,
  });

  // FAFF-604 — additive metering-provenance labels, so a mixed-fleet run reports
  // honestly about WHERE its numbers came from. Both are omitted on a
  // single-source transcript run with a fully metered fleet, so unchanged runs
  // emit byte-identical JSON.
  if (engineSpend.records > 0) {
    const spendSources = [];
    if (tokensSource === "transcript") {
      const transcriptCost = (mapCost == null || !hasClosedSpans) ? mapCost
        : (closedMapCost == null ? null : mapCost - closedMapCost);
      spendSources.push({ source: "transcript-jsonl", tokens: transcriptPortion, cost: transcriptCost });
      if (hasClosedSpans) spendSources.push({ source: "closed-spans", tokens: closedSpend.total, cost: closedMapCost });
    }
    spendSources.push({
      source: "exec-json-events", tokens: engineSpendTotal, cost: engineMapCost,
      records: engineSpend.records, engines: engineSpend.engines,
    });
    econ.spend_sources = spendSources;
  }
  const unmetered = runSpend.unmetered_engines;
  const unmeteredAll = unmeteredFleetEngines(cfg, []);
  if (unmeteredAll.length) {
    econ.unmetered_engines = unmeteredAll.map((name) => ({ engine: name, waived: !unmetered.includes(name) }));
    econ.warnings.push(`engine(s) with telemetry: none in the fleet — ${unmeteredAll.join(", ")}; their spend is unobservable and is NOT counted in the figures above`);
  }

  if (fs.existsSync(path.join(runDir, "run-request-metrics.json"))) {
    try {
      const { requests, turns, status, source } = require("./run-request-store").requestReport(runDir, ledger);
      econ.request_metrics = { requests, turns, status, source };
    } catch { econ.warnings.push("unreadable request metrics"); }
  }

  return { econ, effortRun, engineSpend, measuredSource, effectiveEnv, runStartMs, measuredTotal, priceMap, closedSpend };
}

// FAFF-1435: the object `faff economics --json` prints for a run dir, computed in-process.
// Throws when the run ledger cannot be read (the CLI turns that into its exit-2 message).
function economicsForRun(runDir, { root, sessionId = null, env = process.env } = {}) {
  const ledger = readLedger(runDir);
  return economicsCore(runDir, ledger, { root: root || findRoot(), sessionIdFlag: sessionId, baseEnv: env, byAxis: null }).econ;
}

module.exports = { BY_AXES, ECONOMICS_BUCKET_ORDER, ECON_B2T, EFFORT_NONE_KEY, EFFORT_ORDER, PRICE_PER_MTOK, attributePerIssueCosts, cmdEconomics, computeUnitEconomics, economicsForRun, econAttributeCacheRead, econBlockSizeChars, econIsCompactBoundary, econOrderLineage, econToLightRecord, economicsAttributeIssue, economicsBreakdown, economicsDayOf, economicsDominantModel, economicsEffortBreakdown, economicsMcpBreakdown, economicsPhaseBreakdown, economicsPriceForModel, economicsRowCost, economicsTokFromChars, economicsUsageOf, phaseWindowUsable, phaseWindowsFromEvents, readRunEvents, readRunTranscriptRecords, readRunTranscriptRecordsByFile, renderEconomicsBreakdown, resolveEconomicsPriceMap, selectPhaseWindow };
