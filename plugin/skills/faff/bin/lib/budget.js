// ===========================================================================
// === region:governance — budget — FAFF-36: run cost / compute budgeting. ===
//
// `faff budget check` is a PURE CLI (parity with `faff next` / `faff eligible`):
// reads the run-ledger + config + the run's local transcripts and emits a
// BudgetState JSON. NO tracker call, NO network. It generalises beep-boop's
// `--until` / `--max` flags into one BudgetEnvelope across four dimensions
// (until · max_attempts · tokens · cost) with three at-ceiling outcomes
// (stop | narrow | escalate, default stop).
//
// The contract FAFF-38/FAFF-225 consume is the ceiling + outcome; HOW spend is
// accounted is a swappable producer behind it (the issue's slot framing). The
// default accounting producer is the transcript-sum implemented here.
//
// Layering, deliberately split so the judgement-free core is unit-testable
// without disk:
//   - envelopeFrom(config, flags)      → resolve BudgetEnvelope (flags override config)
//   - computeBudgetState(env, spent, tokens_source) → pure BudgetState (no I/O)
//   - measureTokens(...)               → transcript-sum accounting (the only I/O)
//   - cmdBudget(args)                  → wires ledger + config + transcripts → JSON
//
// FAFF-364: a malformed `until` (config `budget.until` or `--until`) is never a
// vacuous ceiling that silently never breaches — `BudgetEnvelope.until_invalid`
// (additive) names the raw offending value (parseHHMM-rejected) while
// `ceilings.until` stays null; `computeBudgetState` ignores `until_invalid`
// entirely. `cmdBudget` surfaces it as `BudgetState.warnings` (additive, present
// only when non-empty) — `breached` can never contain "until" for it, and the
// exit code stays 0 (a hard failure here would fail-open the whole budget signal
// for `sentryReadBudget`/`run-done --budget`, which degrade any non-zero child
// exit to the unbreached default). The `lights-out` L4 preflight is the loud,
// gating counterpart — it refuses to mint a run carrying malformed `until` at all.
//
// FAFF-425: `BudgetState.outcome` gains an `"indeterminate"` member (plus
// additive `indeterminate?:bool` + `reason?:string`) for a DIFFERENT failure
// class than FAFF-364's malformed-until warning: the run's own ledger being
// unreadable (present-but-corrupt, or an explicitly-named run whose ledger is
// gone) rather than a bad config value. That is an own-FAULT, never a legitimate
// unbreached reading — it surfaces via `resolveLedgerOrFault` as a distinct exit
// 3, never silently coerced to `outcome:"none"`. A legitimately empty surface
// (no run requested, none found) is unaffected and stays `outcome:"none"` at
// exit 0, byte-for-byte as before.
// ===========================================================================

// Governance-region config read: resolves ONLY the governance keys (`budget.*`,
// `sentry.*`) via shared-infra readBaseConfigStrict (FAFF-577) + dig — never the factory's
// loadConfig/DEFAULTS/resolveAppetite (appetite/L4 ledger semantics are factory-
// flavoured; routing governance reads through them was the one governance→factory
// edge, severed here). Filename resolution mirrors loadConfig for the paths these
// reads exercise: accept ONLY `.faffrc.yaml`; absent → {} (same missing-file
// behaviour); for a linked git worktree lacking its per-checkout copy, fall back to
// the MAIN checkout's config (the worktree seam, replicated locally so budget/sentry
// resolve identically pre/post carve). Legacy-name (`.faffrc.yml` / `.faffrc`)
// detection remains the factory config command's concern — a governance read simply
// does not see a legacy-named file. Defaults stay applied locally at each consumer
// (envelopeFrom's fallbacks, est_tokens_per_attempt, SENTRY_THRESHOLD_DEFAULTS) —
// no default value changes.

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { CANONICAL_CONFIG, dig, findConfig, findRoot, homeDir, readBaseConfigStrict, readLedger, resolveLedgerOrFault } = require("./shared-infra");
const { isLedgerSchemaError, mutateLedgerUnderLock } = require("./heartbeat");
const { parseArgs, usageError } = require("./argv");
// budget check / baseline always emit JSON; --json is accepted-and-ignored for CLI-convention
// parity (live callers — sentry.js, lights-out.js — pass `budget check --json`).
const BUDGET_CHECK_SPEC = { flags: {
  "--selftest": { arity: 0 }, "--json": { arity: 0 },
  "--root": { arity: 1 }, "--run-dir": { arity: 1 }, "--session-id": { arity: 1 },
  "--until": { arity: 1 }, "--max": { arity: 1 }, "--now": { arity: 1 }, "--now-ms": { arity: 1 },
}, positionals: { min: 0, max: 1, name: "verb" } };
const BUDGET_BASELINE_SPEC = { flags: {
  "--json": { arity: 0 },
  "--root": { arity: 1 }, "--run-dir": { arity: 1 }, "--session-id": { arity: 1 },
}, positionals: { min: 0, max: 1, name: "verb" } };
const BUDGET_USAGE = "usage: faff budget check|baseline [--run-dir DIR] [--root DIR] [--session-id ID] [--until HH:MM] [--max N] [--now-ms MS | --now ISO] [--json]";

function readGovernanceConfig(root) {
  // Governance config read (budget.* / sentry.* only). Resolution — canonical name,
  // legacy-name refusal, linked-worktree fallback — is the shared resolver's
  // (findConfig): a governance ceiling must never silently vanish because the rc
  // file is mis-named, so the legacy error is as LOUD here as in the config command.
  let rc;
  try { rc = findConfig(root); } catch (e) {
    if (e.message === "legacy-config-name") {
      const names = e.legacy.join(", ");
      process.stderr.write(
        "faff: legacy config filename found (" + names + "). faff uses only `" + CANONICAL_CONFIG +
        "` — rename it to `" + CANONICAL_CONFIG + "`. (Loud error, never a silent default — " +
        "a governance ceiling must not disappear on a filename mistake.)\n");
      // FAFF-627: was process.exit(2) — killed any importer (test runners, future
      // lib consumers) outright. Rethrow the original error (e.legacy intact) so
      // the entrypoint's dispatch boundary owns the exit, mirroring the
      // base-parse-error throw immediately below.
      throw e;
    }
    throw e;
  }
  if (rc === null) return {};
  // FAFF-577: malformed CONTENT is the same stakes as the mis-named file above — a
  // governance ceiling must not silently resolve from defaults. The shared chokepoint
  // (readBaseConfigStrict) writes the one-line warning to stderr BEFORE any throw and
  // honours the FAFF_CONFIG_BASE_LENIENT hatch; on strict failure this THROWS
  // "base-parse-error" (never process.exit) so `faff sentry check` can catch it and
  // degrade loud instead of fault-capping the poller. The governance-flavoured line
  // below fires on the way out; the CLI entries exit 2 via the dispatch boundary.
  try {
    return readBaseConfigStrict(rc);
  } catch (e) {
    if (e && e.message === "base-parse-error") {
      process.stderr.write(
        "faff: governance config unusable — a governance ceiling must not disappear on a malformed file. " +
        "(Loud error, never a silent default.)\n");
    }
    throw e;
  }
}
// FAFF-594: "park-until-window-reset" is the global 5h-window disposition — on
// a budget.window breach, park the run with a recorded resume_at instead of
// stopping/narrowing/escalating. Unknown at_ceiling values still coerce to
// "stop" in envelopeFrom below; this Set is the sole closed vocabulary.
const AT_CEILING_OUTCOMES = new Set(["stop", "narrow", "escalate", "park-until-window-reset"]);
const BUDGET_TOKEN_USAGE_KEYS = [
  "input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens",
];
// FAFF-408: the token-delta CLASSES (pivot-friendly names) and their mapping onto
// the raw transcript usage keys above. `sumTranscriptFileByClass` splits by these;
// the sum of the classes equals `sumTranscriptFile` on the same file (parity).
// FAFF-964: `cache_write` split by TTL into `cache_write_5m` (5-minute write, 1.25x
// input) and `cache_write_1h` (1-hour write, 2x input). The two ephemeral counts are
// nested under `usage.cache_creation` and are read by `classCountsFromUsage` (below),
// not by a flat `TOKEN_CLASS_FROM_USAGE` lookup — so that map keeps only the three
// flat classes; the two cache-write classes are computed by the helper.
const TOKEN_DELTA_CLASSES = ["input", "output", "cache_write_5m", "cache_write_1h", "cache_read"];
const TOKEN_CLASS_FROM_USAGE = {
  input: "input_tokens",
  output: "output_tokens",
  cache_read: "cache_read_input_tokens",
};

// FAFF-964: the fail-safe TTL for a cache-creation write whose TTL is unknown — an
// older/foreign transcript reporting only the flat aggregate, or a codex engine-spend
// record (codex carries no TTL split). The un-split residual routes entirely to the
// 1-hour rate (2x) for BOTH the governor and the reporting surface: one pricing
// source, no divergence. This honours ADR-0059's overcount-never-undercount posture
// (over-pricing an unknown write is the safe direction; under-counting a real 1h
// write is the failure to avoid) and matches eval/tokenomics.mjs's observed-default
// routing. `routeUnknownTtlWrite` is the ONE residual splitter shared by the usage
// extractor and the two persisted-record read sites (engine spend, events).
const UNKNOWN_TTL_WRITE_CLASS = "cache_write_1h";
function routeUnknownTtlWrite(residual) {
  const n = Number.isFinite(residual) && residual > 0 ? residual : 0;
  return UNKNOWN_TTL_WRITE_CLASS === "cache_write_5m"
    ? { cache_write_5m: n, cache_write_1h: 0 }
    : { cache_write_5m: 0, cache_write_1h: n };
}

// FAFF-964: the ONE per-usage class extractor. Both the budget.js transcript read
// loop and all three economics per-usage read loops delegate here, so there is a
// single token-attribution path (the FAFF-229/408 guard-rail). The three flat
// classes read via TOKEN_CLASS_FROM_USAGE unchanged; the two cache-write classes
// read the ephemeral sub-fields under `usage.cache_creation`, clamp the un-split
// residual, and route it via `routeUnknownTtlWrite`. Parity: for any record,
// cache_write_5m + cache_write_1h == max(ephem_5m + ephem_1h, aggregate).
function classCountsFromUsage(usage) {
  const u = usage && typeof usage === "object" ? usage : {};
  const finite = (v) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  const counts = { input: 0, output: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0 };
  for (const cls of ["input", "output", "cache_read"]) {
    counts[cls] = finite(u[TOKEN_CLASS_FROM_USAGE[cls]]);
  }
  const cc = u.cache_creation && typeof u.cache_creation === "object" ? u.cache_creation : {};
  const ephem5m = finite(cc.ephemeral_5m_input_tokens);
  const ephem1h = finite(cc.ephemeral_1h_input_tokens);
  const aggregate = finite(u.cache_creation_input_tokens);
  const residual = Math.max(0, aggregate - ephem5m - ephem1h);
  const routed = routeUnknownTtlWrite(residual);
  counts.cache_write_5m = ephem5m + routed.cache_write_5m;
  counts.cache_write_1h = ephem1h + routed.cache_write_1h;
  return counts;
}

// FAFF-427: per-model x per-class USD pricing — MOVED here from economics.js
// (factory). budget.js (governance) is the region that GOVERNS spend (the
// budget.cost ceiling), so the price map lives where it is consulted for real,
// never imported back from factory (FAFF-359 region direction: governance must
// never reference factory). `economics.js` re-imports these three symbols from
// here and re-exports them under its own module.exports, so existing callers
// (including its own extensive --selftest table) are untouched.
//
// Per-model × per-class USD price per 1M tokens. Built-in default (seeded from
// the FAFF-407 reference). An optional `budget.price_per_mtok_by_model` config
// map is consulted FIRST (per-model; see resolveEconomicsPriceMap). A model
// absent from BOTH prices to null (cost:null, kept distinct from $0). A dated
// model-id suffix (-YYYYMMDD) is stripped before lookup, exactly as the reference.
//
// PRICE_TABLE_AS_OF marks when these defaults were last confirmed against the
// vendor's published pricing (FAFF-579). It is a freshness anchor, not a
// correctness gate — `budgetSelftest`'s freshness nudge below warns (never
// fails) once it ages past STALENESS_THRESHOLD_DAYS. The config override
// (`budget.price_per_mtok_by_model`, via resolveEconomicsPriceMap) supersedes
// these defaults regardless of how stale this anchor gets — reconfirm and bump
// this date, or set the override, when the nudge fires.
const PRICE_TABLE_AS_OF = "2026-12-29";
const PRICE_PER_MTOK = {
  // Current generation (FAFF-1199). Cache reads for these models are priced BELOW
  // the legacy 0.1x-input rule: 0.05x for opus-5-5 / sonnet-5-5, 0.025x for
  // fable-5-1 / fable-5-2 (so $0.20 / $0.10 / $0.25 / $0.20, not a naive 0.1x); cache
  // writes are unchanged at 1.25x (5m) / 2x (1h). Rates from Anthropic's published
  // pricing page, reconfirmed 2026-12-29. haiku-5-5 is the up-to-100k-token-prompt
  // tier; prompts over 100k cost more ($0.50 / $2.50) and are not modelled.
  "claude-opus-5-6": { input: 4, output: 20, cache_write_5m: 5, cache_write_1h: 8, cache_read: 0.2 },
  "claude-opus-5-5": { input: 4, output: 20, cache_write_5m: 5, cache_write_1h: 8, cache_read: 0.2 },
  "claude-sonnet-5-6": { input: 2, output: 10, cache_write_5m: 2.5, cache_write_1h: 4, cache_read: 0.1 },
  "claude-sonnet-5-5": { input: 2, output: 10, cache_write_5m: 2.5, cache_write_1h: 4, cache_read: 0.1 },
  "claude-fable-5-2": { input: 8, output: 40, cache_write_5m: 10, cache_write_1h: 16, cache_read: 0.2 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cache_write_5m: 0.125, cache_write_1h: 0.2, cache_read: 0.01 },
  "claude-fable-5-1": { input: 10, output: 50, cache_write_5m: 12.5, cache_write_1h: 20, cache_read: 0.25 },
  "claude-fable-5": { input: 10, output: 50, cache_write_5m: 12.5, cache_write_1h: 20, cache_read: 1.0 },
  "claude-opus-4-8": { input: 5, output: 25, cache_write_5m: 6.25, cache_write_1h: 10, cache_read: 0.5 },
  "claude-opus-4-7": { input: 5, output: 25, cache_write_5m: 6.25, cache_write_1h: 10, cache_read: 0.5 },
  "claude-opus-4-6": { input: 5, output: 25, cache_write_5m: 6.25, cache_write_1h: 10, cache_read: 0.5 },
  "claude-opus-4-5": { input: 5, output: 25, cache_write_5m: 6.25, cache_write_1h: 10, cache_read: 0.5 },
  "claude-opus-5": { input: 5, output: 25, cache_write_5m: 6.25, cache_write_1h: 10, cache_read: 0.5 },
  "claude-sonnet-5": { input: 2, output: 10, cache_write_5m: 2.5, cache_write_1h: 4, cache_read: 0.2 },
  "claude-sonnet-4-6": { input: 3, output: 15, cache_write_5m: 3.75, cache_write_1h: 6, cache_read: 0.3 },
  "claude-sonnet-4-5": { input: 3, output: 15, cache_write_5m: 3.75, cache_write_1h: 6, cache_read: 0.3 },
  "claude-haiku-4-5": { input: 1, output: 5, cache_write_5m: 1.25, cache_write_1h: 2, cache_read: 0.1 },
  // OpenAI (Codex engine spend), from developers.openai.com/api/docs/pricing, read
  // 2026-12-29. Standard tier, prompts up to 272k tokens; longer prompts cost about
  // 2x input and 1.5x output and are not modelled. OpenAI bills no cache writes
  // here, so both write classes stay 0.
  "gpt-5.3-codex": { input: 1.75, output: 14, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0.175 },
  "gpt-6.3-astra": { input: 8, output: 40, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0.4 },
  "gpt-6.2-sol": { input: 2, output: 10, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0.1 },
  "gpt-6.1-terra": { input: 1, output: 5, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0.05 },
  "gpt-6-luna": { input: 0.1, output: 0.5, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0.01 },
  "gpt-5.6-sol": { input: 5, output: 30, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0.5 },
  "gpt-5.6-terra": { input: 2, output: 12, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0.2 },
  "gpt-5.6-luna": { input: 0.2, output: 1.2, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0.02 },
  "gpt-5.5": { input: 5, output: 30, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0.5 },
  "gpt-5.4": { input: 2.5, output: 15, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0.25 },
  "gpt-5.2": { input: 1.75, output: 14, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0.175 },
  "gpt-5.1": { input: 1.25, output: 10, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0.125 },
};

// FAFF-579 item E: non-failing price-table freshness nudge. Guideline threshold —
// past this many days since PRICE_TABLE_AS_OF, the defaults are worth reconfirming.
const STALENESS_THRESHOLD_DAYS = 180;

// PURE: is the price table's freshness anchor stale relative to `now` (an injected
// epoch-ms — NEVER Date.now() read internally, so callers stay deterministic)?
// Returns { stale, days_old, message }; `message` is a `[warn]`-style advisory notice
// when stale, else null. This never fails anything itself — the caller (budgetSelftest,
// or a future live invocation) decides whether/how to surface it, always non-blocking.
function priceFreshnessNudge(now) {
  const days_old = Math.floor((now - Date.parse(PRICE_TABLE_AS_OF)) / (24 * 3600 * 1000));
  const stale = days_old > STALENESS_THRESHOLD_DAYS;
  const message = stale
    ? `price table PRICE_TABLE_AS_OF is ${days_old}d old — reconfirm defaults or set budget.price_per_mtok_by_model`
    : null;
  return { stale, days_old, message };
}

// Resolve a model's per-class price row, or null when unknown in BOTH the config
// override and the built-in map (caller renders cost:null). A missing class within
// a resolved row defaults to 0 (a partial price → $0 for that class).
function economicsPriceForModel(model, priceMap) {
  const m = priceMap || PRICE_PER_MTOK;
  const row = m[model] || m[String(model).replace(/-\d{8}$/, "")];
  if (!row || typeof row !== "object") return null;
  return {
    input: Number(row.input) || 0,
    output: Number(row.output) || 0,
    cache_write_5m: Number(row.cache_write_5m) || 0,
    cache_write_1h: Number(row.cache_write_1h) || 0,
    cache_read: Number(row.cache_read) || 0,
  };
}

// Merge an optional `budget.price_per_mtok_by_model` config map OVER the built-in
// defaults (config wins per-model). Pure; returns the built-in map unchanged when
// no valid override is present.
function resolveEconomicsPriceMap(cfg) {
  const override = dig(cfg, "budget.price_per_mtok_by_model");
  if (!override || typeof override !== "object" || Array.isArray(override)) return PRICE_PER_MTOK;
  const merged = { ...PRICE_PER_MTOK };
  for (const [model, row] of Object.entries(override)) {
    if (row && typeof row === "object" && !Array.isArray(row)) merged[model] = row;
  }
  return merged;
}

// FAFF-427 — the fail-safe "unpriced model" rate: per class, the MAX rate present
// across every row of the resolved price map. A model the map doesn't know about
// is priced at this conservative row (never at $0) so a pricing gap can only make
// the GOVERNOR breach early, never silently pass unmetered (fail toward breaching,
// never toward silence — the same posture as FAFF-364's vacuous-ceiling refusal).
// This is deliberately the GOVERNOR's rule only; `economics` (a reporting, not a
// governing, surface) keeps its existing cost:null-for-unpriced convention.
function conservativePriceRow(priceMap) {
  const row = { input: 0, output: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0 };
  for (const r of Object.values(priceMap || {})) {
    if (!r || typeof r !== "object") continue;
    for (const cls of TOKEN_DELTA_CLASSES) {
      const v = Number(r[cls]) || 0;
      if (v > row[cls]) row[cls] = v;
    }
  }
  return row;
}

// FAFF-427 — price a per-model token-delta map against the resolved price map.
// Pure. A model present in the map prices at its own row; a model ABSENT from
// the map prices at `conservativePriceRow` (the costliest known rate per class)
// and is named in the returned `unpriced_models` list so the caller can warn.
// Returns { cost, unpriced_models }.
function priceModelClassSums(byModel, priceMap) {
  const conservative = conservativePriceRow(priceMap);
  let cost = 0;
  const unpriced = [];
  for (const [model, counts] of (byModel instanceof Map ? byModel.entries() : Object.entries(byModel || {}))) {
    const known = economicsPriceForModel(model, priceMap);
    if (!known) unpriced.push(model);
    const rate = known || conservative;
    for (const cls of TOKEN_DELTA_CLASSES) {
      const tok = (counts && counts[cls]) || 0;
      cost += (tok / 1_000_000) * rate[cls];
    }
  }
  return { cost, unpriced_models: unpriced };
}

// FAFF-364 — the ONE `HH:MM` parser: hour 0-23, two-digit minute 0-59, `\d{1,2}`
// hour, `trim()`'d. Returns `{h, min}` on a well-formed value, `null` on anything
// else (never throws) — `untilToEpoch` and `resolve_until` (envelopeFrom /
// envelopeFromLedger) both delegate here so a malformed `until` is classified
// identically wherever it is read.
function parseHHMM(value) {
  if (value == null) return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(value).trim());
  if (!m) return null;
  const h = Number(m[1]), min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return { h, min };
}

// `--until HH:MM` → an absolute epoch-ms: the first HH:MM, in this process's local
// timezone, strictly after `nowMs` (mirrors beep-boop's `--until` semantic: `--until 06:00`
// at 23:00 means 06:00 tomorrow). FAFF-1444: `nowMs` is the ANCHOR the launch rule applies
// to — the check's clock only on the no-run surface; for a run with no recorded UTC offset
// (a ledger minted before FAFF-1444) it is the run origin. A run's deadline is never
// resolved against the check's own clock, which rolled a passed HH:MM to tomorrow on every
// check so `until` could never breach.
// Returns null on a malformed value (treated as no ceiling — never throws). Defensive:
// unreachable from real callers since FAFF-364 (resolve_until already rejected a
// malformed value before it can reach here), kept so a direct call stays safe.
function untilToEpoch(hhmm, nowMs) {
  const parsed = parseHHMM(hhmm);
  if (!parsed) return null;
  const { h, min } = parsed;
  const now = new Date(nowMs);
  const target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, min, 0, 0);
  let t = target.getTime();
  if (t <= nowMs) t += 24 * 60 * 60 * 1000; // past → next-day same time
  return t;
}

// FAFF-1444 — the same launch rule in a FIXED UTC offset (minutes; UTC+1 is 60), pure
// arithmetic on UTC fields so the result never depends on the checking box's timezone.
// The first HH:MM wall-clock in `offsetMin` strictly after `anchorMs`; null on a malformed
// HH:MM.
function untilToEpochAtOffset(hhmm, anchorMs, offsetMin) {
  const parsed = parseHHMM(hhmm);
  if (!parsed) return null;
  const offMs = offsetMin * 60 * 1000;
  const wall = new Date(anchorMs + offMs); // the anchor as wall-clock, read through UTC fields
  let t = Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate(), parsed.h, parsed.min, 0, 0) - offMs;
  if (t <= anchorMs) t += 24 * 60 * 60 * 1000;
  return t;
}

// FAFF-1444 — the run origin: the earliest parseable `started_at` across
// `owner_history[*]` and `owner`, with that entry's recorded `utc_offset_min` (null when
// absent, non-integer, or outside ±14h). A resume pushes the prior owner onto
// `owner_history`, so the origin is the instant the run was first minted and never moves.
// Null when no entry carries a parseable `started_at`. Pure.
function runOrigin(ledger) {
  const src = ledger && typeof ledger === "object" ? ledger : {};
  const entries = (Array.isArray(src.owner_history) ? src.owner_history : []).concat([src.owner]);
  let best = null;
  for (const o of entries) {
    if (!o || typeof o !== "object") continue;
    const ms = Date.parse(o.started_at);
    if (!Number.isFinite(ms)) continue;
    const off = o.utc_offset_min;
    const offsetMin = Number.isInteger(off) && off >= -840 && off <= 840 ? off : null;
    if (best == null || ms < best.ms) best = { ms, offset_min: offsetMin };
  }
  return best;
}

// FAFF-1444 — `{ utc_offset_min }`: the UTC offset (minutes) of this process's timezone at
// `iso`, spread into every ledger owner beside `started_at` so `until` resolves in the minting
// timezone wherever it is checked. `{}` when `iso` is unparseable, so no owner ever carries a
// non-integer offset.
function utcOffsetField(iso) {
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? { utc_offset_min: 0 - new Date(ms).getTimezoneOffset() } : {};
}

// FAFF-1444 — cross-box clock skew tolerated before a future run start counts as corrupt.
const ORIGIN_SKEW_MS = 5 * 60 * 1000;

// FAFF-1444 — the `until` deadline for one check. Returns { epoch, until_at, warnings }.
// `epoch`/`until_at` are null when no ceiling is set. No run (`runDir` null, the
// legitimately-empty surface) keeps the clock-relative deadline: nothing to govern. A run
// anchors at its origin, in the origin's recorded offset; a missing, unparseable or
// future origin fails toward breaching (`epoch = nowMs`, `until_at` null, a warning).
function resolveUntilDeadline(until, runDir, ledger, nowMs) {
  if (until == null) return { epoch: null, until_at: null, warnings: [] };
  const iso = (t) => (t == null ? null : new Date(t).toISOString());
  if (runDir == null) {
    const t = untilToEpoch(until, nowMs);
    return { epoch: t, until_at: iso(t), warnings: [] };
  }
  const origin = runOrigin(ledger);
  let reason = null;
  if (origin == null) reason = "owner.started_at missing or unparseable";
  else if (origin.ms > nowMs + ORIGIN_SKEW_MS) reason = "run start is in the future";
  if (reason != null) {
    return { epoch: nowMs, until_at: null, warnings: [`budget.until has no usable run-start anchor (${reason}) — until treated as reached`] };
  }
  if (origin.offset_min != null) {
    const t = untilToEpochAtOffset(until, origin.ms, origin.offset_min);
    return { epoch: t, until_at: iso(t), warnings: [] };
  }
  const t = untilToEpoch(until, origin.ms);
  return { epoch: t, until_at: iso(t), warnings: ["budget.until resolved in this box's timezone (the run records no UTC offset)"] };
}

// FAFF-364 — resolve a raw `until` value (already flag-over-config selected) into
// its ceiling + invalid-flag pair: null raw → no ceiling, no error; a well-formed
// HH:MM → the ceiling (stringified), no error; anything else (garbage, `""`) →
// no ceiling AND `until_invalid` names the raw value so it surfaces instead of
// silently vanishing. `--until ""` takes this malformed branch (flagged garbage
// is loud, not treated as "unset").
function resolveUntil(raw) {
  if (raw == null) return { until: null, until_invalid: null };
  if (parseHHMM(raw)) return { until: String(raw), until_invalid: null };
  return { until: null, until_invalid: String(raw) };
}

// Resolve the BudgetEnvelope from config (the `budget:` block) + CLI flag overrides.
// Flags (--until / --max) override config (parity with beep-boop's existing flags).
// An unset dimension is `null` (unbounded).
//
// FAFF-427: `budget.cost` is parsed UNCONDITIONALLY — it never waits on a flat
// price to mean something, because the per-model x per-class price map (above)
// always prices it by default.
//
// FAFF-446: `budget.price_per_mtok` is REMOVED — it can no longer be freshly
// configured, so `pricing` is always `"map"` and `price_per_mtok` is always `0`
// from THIS function (a legacy-recorded ledger may still carry a `"flat"`
// pricing + a >0 price — see `envelopeFromLedger` below, untouched by this
// change: reinterpreting an already-minted ledger's recorded price is OUT OF
// SCOPE, so an in-flight L4 run's dollar ceiling never silently changes
// mid-run). A `.faffrc.yaml` that still sets `budget.price_per_mtok > 0` is
// named on `price_per_mtok_removed` (mirrors `until_invalid`'s shape) rather
// than thrown from here — this function is called from selftest tables and
// several production sites with genuinely different fail-open exposure, so
// each caller picks its own posture: `cmdBudget`/`economics` degrade to a
// warning (a hard exit there would fail-open the whole budget signal, masking
// a real breach — the same reasoning FAFF-364 established for `until_invalid`),
// while `lights-out`'s mint-time preflight hard-refuses (refusing a mint
// carries no fail-open risk). `price_per_mtok: 0` (the historical no-op
// sentinel) or absent never sets `price_per_mtok_removed` — only a value that
// would actually have activated flat pricing does.
// Returns { ceilings: {until,max_attempts,tokens,cost}, at_ceiling, price_per_mtok_removed, price_per_mtok, pricing }.
function envelopeFrom(cfg, flags) {
  const b = (cfg && typeof cfg === "object" && cfg.budget && typeof cfg.budget === "object") ? cfg.budget : {};
  const num = (v) => { if (v == null || v === "") return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
  // Flag-over-config precedence UNCHANGED: --until wins over budget.until when present.
  const rawUntil = (flags && flags.until != null) ? flags.until : (b.until != null ? String(b.until) : null);
  const { until, until_invalid } = resolveUntil(rawUntil); // FAFF-364: malformed → null ceiling + loud flag
  const maxAttempts = (flags && flags.max_attempts != null) ? num(flags.max_attempts) : num(b.max_attempts);
  const tokens = num(b.tokens);
  const rawPrice = num(b.price_per_mtok);
  const price_per_mtok_removed = (rawPrice != null && rawPrice > 0) ? String(b.price_per_mtok) : null;
  // FAFF-427: cost is no longer gated on price>0 — the map prices it by default.
  const cost = num(b.cost);
  const pricing = "map"; // FAFF-446: flat pricing can no longer be freshly configured
  let atCeiling = b.at_ceiling != null ? String(b.at_ceiling).trim().toLowerCase() : "stop";
  if (!AT_CEILING_OUTCOMES.has(atCeiling)) atCeiling = "stop"; // unknown coerces to the safe default
  // FAFF-594: budget.window is an ADDITIVE, opt-in dimension — a global 5h
  // (for now) rolling token-draw ceiling, independent of budget.tokens (the
  // existing all-run backstop). Well-formed (both hours and tokens positive
  // finite numbers) -> {hours, tokens}; absent OR malformed -> null (inert,
  // never a hidden vacuous ceiling — mirrors until_invalid's fail-open-on-
  // malformed posture: a bad window block simply resolves to no window
  // dimension, exactly as an absent one does).
  const w = (b.window && typeof b.window === "object") ? b.window : null;
  const winHours = w ? num(w.hours) : null;
  const winTokens = w ? num(w.tokens) : null;
  const window = (winHours != null && winHours > 0 && winTokens != null && winTokens > 0)
    ? { hours: winHours, tokens: winTokens } : null;
  // FAFF-604: `budget.allow_unmetered` waives the dollar-mode refusal for named
  // backends whose spend is unobservable (`telemetry: none`). It lives on the
  // BUDGET block, not the backend record, deliberately: accepting unmetered spend
  // under a ceiling is a policy owned by whoever set the ceiling — a per-backend
  // flag would let an engine definition quietly waive someone else's. A waived
  // engine is still NAMED in every output; it is opted out of the refusal, never
  // out of visibility.
  const allowRaw = b.allow_unmetered;
  const allow_unmetered = Array.isArray(allowRaw)
    ? allowRaw.map((v) => String(v).trim()).filter((v) => v !== "")
    : (allowRaw != null && String(allowRaw).trim() !== "" ? [String(allowRaw).trim()] : []);
  return {
    ceilings: { until, max_attempts: maxAttempts, tokens, cost },
    until_invalid,
    price_per_mtok_removed,
    at_ceiling: atCeiling,
    price_per_mtok: 0,
    pricing,
    window,
    allow_unmetered,
  };
}

// PURE BudgetState core — no I/O. Given the resolved envelope, the measured spend
// across dimensions, and the token source label, compute which ceilings are
// breached and the resulting outcome. `breached ≠ ∅` is the terminating signal.
// `spent` = { elapsed_ms, until_epoch, attempts, tokens, cost }. A dimension with
// a null ceiling is unbounded and can never breach.
function computeBudgetState(env, spent, tokensSource) {
  const c = env.ceilings;
  const breached = [];
  // until: breach when the wall clock has reached/passed the resolved until-epoch.
  if (c.until != null && spent.until_epoch != null && spent.now_epoch != null && spent.now_epoch >= spent.until_epoch) {
    breached.push("until");
  }
  if (c.max_attempts != null && spent.attempts >= c.max_attempts) breached.push("max_attempts");
  if (c.tokens != null && spent.tokens >= c.tokens) breached.push("tokens");
  if (c.cost != null && spent.cost != null && spent.cost >= c.cost) breached.push("cost");
  // FAFF-594: the global 5h window is a SEPARATE dimension from `tokens` (the
  // all-run backstop) — `env.window` is null unless budget.window is configured
  // (additive, inert-when-absent). `spent.window_tokens` is the draw ACCUMULATED
  // WITHIN the current window (the caller — cmdBudget — resolves that against the
  // persisted anchor; this pure core never reads/writes the ledger).
  if (env.window != null && spent.window_tokens != null && spent.window_tokens >= env.window.tokens) {
    breached.push("window");
  }
  const outcome = breached.length ? env.at_ceiling : "none";
  // resume_at is populated ONLY when the breach outcome is park-until-window-reset —
  // every other outcome (stop/narrow/escalate/none) carries no resume_at, unchanged.
  const resume_at = (outcome === "park-until-window-reset" && spent.window_reset_epoch != null)
    ? new Date(spent.window_reset_epoch).toISOString() : null;
  return {
    spent: {
      elapsed_ms: spent.elapsed_ms ?? null,
      attempts: spent.attempts ?? 0,
      tokens: spent.tokens ?? 0,
      cost: spent.cost ?? null,
    },
    tokens_source: tokensSource,
    breached,
    outcome,
    resume_at,
  };
}

// Encode a cwd to its ~/.claude/projects/<encoded> directory name: '/' and '.' → '-'.
// (Claude Code's transcript project-dir convention — pinned against real on-disk dirs,
// FAFF-502; hyphens and alphanumerics are preserved verbatim.) Honours $CLAUDE_CONFIG_DIR.
function transcriptBaseDir(cwd, env) {
  const home = homeDir(env);
  const configDir = env.CLAUDE_CONFIG_DIR || path.join(home, ".claude");
  const encoded = String(cwd).replace(/[/.]/g, "-");
  return path.join(configDir, "projects", encoded);
}

// FAFF-427: the ONE per-file read/parse loop, extended to ALSO bucket by model —
// `sumTranscriptFileByClass` (below) derives its by-class totals from THIS
// function's `by_class` accumulator, so the two can never drift (by_class is
// exactly the sum over `by_model`, by construction — parity, not a second scan).
// Each line is a JSON record; assistant messages carry message.usage. Malformed
// lines are skipped (a partial/in-flight transcript must never crash the budget
// check). Model id defaults to "unknown" when a record carries no message.model
// (mirrors economics.js's existing per-model pivot rule).
// Run baselines, closed spans and event checkpoints must keep their original units.
const NATIVE_RESPONSE_METER = "native-response-v1";

// Claude Code can split one response into several assistant rows, each with the
// response's cumulative usage. Bill it at the first row with its latest usage.
// Keep every content block and lineage edge for the economics attribution axes.
function nativeResponseId(row, meter) {
  const msg = row?.message;
  if (meter !== NATIVE_RESPONSE_METER || (row?.type !== "assistant" && msg?.role !== "assistant")) return null;
  return typeof msg?.id === "string" && msg.id.startsWith("msg_") ? msg.id : null;
}

function readMeteredTranscript(file, meter, usageOnly = false) {
  const records = [];
  const responses = new Map();
  let text;
  try { text = fs.readFileSync(file, "utf8"); } catch { return records; }
  for (const line of text.split("\n")) {
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    const msg = row?.message;
    const usage = msg?.usage || row?.usage;
    if (usageOnly && (!usage || typeof usage !== "object")) continue;
    const id = nativeResponseId(row, meter);
    if (id && usage && responses.has(id)) {
      responses.get(id).message.usage = usage;
      if (usageOnly) continue;
      delete msg.usage;
      delete row.usage;
    }
    const record = usageOnly ? { message: { model: msg?.model, usage } } : row;
    if (id && usage && !responses.has(id)) responses.set(id, record);
    records.push(record);
  }
  return records;
}

function sumTranscriptFileByModelClass(file, meter) {
  const by_class = { input: 0, output: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0 };
  const by_model = new Map();
  for (const rec of readMeteredTranscript(file, meter, true)) {
    const usage = rec.message.usage;
    const model = (typeof rec.message.model === "string" && rec.message.model) || "unknown";
    if (!by_model.has(model)) by_model.set(model, { input: 0, output: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0 });
    const mb = by_model.get(model);
    const counts = classCountsFromUsage(usage);
    for (const cls of TOKEN_DELTA_CLASSES) { by_class[cls] += counts[cls]; mb[cls] += counts[cls]; }
  }
  return { by_model, by_class };
}

// Sum usage tokens across a single transcript .jsonl file, SPLIT BY CLASS. Each
// line is a JSON record; assistant messages carry message.usage. Malformed lines
// are skipped (a partial/in-flight transcript must never crash the budget check).
// FAFF-408: this is the single read/parse loop; `sumTranscriptFile` derives its
// scalar total by summing the four classes, so there is exactly ONE token
// attribution path (never a divergent private recount — the FAFF-229 guard-rail).
// FAFF-427: now a thin derivation over `sumTranscriptFileByModelClass` — same
// parse, byte-identical totals (parity-tested), never a second loop.
function sumTranscriptFileByClass(file, meter) {
  return sumTranscriptFileByModelClass(file, meter).by_class;
}

// Scalar total for a single transcript file — the sum of the four classes on the
// same file (parity holds by construction, since the class keys are exactly
// BUDGET_TOKEN_USAGE_KEYS mapped 1:1).
function sumTranscriptFile(file, meter) {
  const c = sumTranscriptFileByClass(file, meter);
  return c.input + c.output + c.cache_write_5m + c.cache_write_1h + c.cache_read;
}

// The owning session of a child agent-*.jsonl transcript: the top-level
// `sessionId` on its first parseable record, which Claude Code stamps equal to
// the parent orchestrator's session id (the `<sessionId>.jsonl` filename stem).
// That field — not the file's mtime — is the reliable "which run owns this
// child" signal (FAFF-229). Returns the id, or null when no record carries a
// non-empty string sessionId (malformed/partial/legacy → unattributable, which
// the caller excludes — undercount-not-overcount). Reads only up to the first
// parseable record that carries a sessionId; pure (local read, no network).
function childOwningSession(file) {
  let text;
  try { text = fs.readFileSync(file, "utf8"); } catch { return null; }
  for (const line of text.split("\n")) {
    const s = line.trim();
    if (!s) continue;
    let rec;
    try { rec = JSON.parse(s); } catch { continue; }
    if (rec && typeof rec.sessionId === "string" && rec.sessionId) return rec.sessionId;
  }
  return null;
}

// Measure this-run token spend SPLIT BY CLASS: the orchestrator transcript (keyed
// off $CLAUDE_CODE_SESSION_ID — NEVER mtime-newest, which can be a different
// session) + every child agent-*.jsonl whose own records carry that same session
// id (subagent grafts dominate run spend and live in separate files, not sidechain
// entries). Returns { tokens, source }: source 'transcript' with the four-class
// object when the session file was read, 'estimate' with tokens:null when no
// transcript is available (caller supplies the estimate).
// FAFF-408: this is the ONE attribution loop — `measureTokens` (the scalar total)
// derives from it, so the by-class deltas and the budget total share a single
// child-attribution gate and can never drift (the FAFF-229 over-count guard-rail).
// The ordered set of transcript files a run OWNS: its `<sid>.jsonl` orchestrator
// transcript first, then every child `agent-*.jsonl` whose own first-record
// sessionId === sid (the FAFF-229 attribution gate; mtime is a cheap pre-filter
// only, NEVER the gate). Returns null — the estimate-degrade signal — when the
// transcript is unavailable (no sid, dir missing, session file absent). This is
// the SINGLE file-selection resolver: `measureTokensByClass` (the budget/economics
// scalar total) and the FAFF-410 `--by` breakdown both walk it, so the breakdown
// reconciles to the top-line total by construction — never a divergent census.
function sessionOwnedTranscriptFiles(base, sid, runStartMs, meter) {
  const sessionFile = sid ? path.join(base, `${sid}.jsonl`) : null;
  if (!sessionFile || !fs.existsSync(sessionFile)) return null;
  return [sessionFile, ...ownedChildTranscriptFiles(base, sid, runStartMs, meter)];
}

function ownedChildTranscriptFiles(base, sid, runStartMs, meter) {
  const native = meter === NATIVE_RESPONSE_METER;
  const dirs = [base];
  if (native && typeof sid === "string" && path.basename(sid) === sid && sid !== "." && sid !== "..") {
    const projectAgents = path.join(base, "subagents");
    try {
      if (fs.lstatSync(projectAgents).isDirectory()) dirs.unshift(projectAgents);
    } catch { /* Layout absent. */ }
    const sessionDir = path.join(base, sid);
    const agentsDir = path.join(sessionDir, "subagents");
    try {
      if (fs.lstatSync(sessionDir).isDirectory() && fs.lstatSync(agentsDir).isDirectory()) dirs.unshift(agentsDir);
    } catch { /* Older Claude versions use the flat layout. */ }
  }

  const files = [];
  const names = new Set();
  const inodes = new Map();
  for (const dir of dirs) {
    let entries;
    try { entries = fs.readdirSync(dir); } catch { continue; }
    for (const name of entries) {
      if (!/^agent-.*\.jsonl$/.test(name) || names.has(name)) continue;
      const file = path.join(dir, name);
      let stat;
      try { stat = native ? fs.lstatSync(file) : fs.statSync(file); } catch { continue; }
      if (!stat.isFile() || (runStartMs != null && stat.mtimeMs < runStartMs)) continue;
      const inode = `${stat.dev}:${stat.ino}`;
      if (native && inodes.has(inode)) {
        // An alias can sort before the transcript with the issue-description sidecar.
        const index = inodes.get(inode);
        const sidecar = f => f.replace(/\.jsonl$/, ".meta.json");
        if (!fs.existsSync(sidecar(files[index])) && fs.existsSync(sidecar(file))) files[index] = file;
        names.add(name);
        continue;
      }
      if (childOwningSession(file) !== sid) continue;
      files.push(file);
      if (native) {
        names.add(name); // Prefer the canonical nested copy when both layouts expose the same agent.
        inodes.set(inode, files.length - 1);
      }
    }
  }
  return files;
}

function measureTokensByClass(opts) {
  const { cwd, env, runStartMs } = opts;
  const sid = env.CLAUDE_CODE_SESSION_ID;
  const base = transcriptBaseDir(cwd, env);
  const files = sessionOwnedTranscriptFiles(base, sid, runStartMs, opts.meter);
  // Transcript unavailable (no session id, dir missing, or session file absent —
  // e.g. CLAUDE_CODE_SKIP_PROMPT_HISTORY) → estimate fallback (caller computes).
  if (!files) return { tokens: null, source: "estimate" };
  const acc = { input: 0, output: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0 };
  for (const f of files) {
    const c = sumTranscriptFileByClass(f, opts.meter);
    for (const cls of TOKEN_DELTA_CLASSES) acc[cls] += c[cls];
  }
  return { tokens: acc, source: "transcript" };
}

// FAFF-427: the SAME file-selection resolver + per-file parse as
// `measureTokensByClass` above, additionally bucketed by model — the input the
// `budget.cost` map-pricing rule needs. `totals` is exactly the sum over
// `by_model` (parity by construction, same underlying `sumTranscriptFileByModelClass`
// call per file); a caller wanting only the scalar/by-class figure keeps using
// `measureTokens`/`measureTokensByClass` unchanged — this is an ADDITIVE sibling,
// not a replacement, so neither of those two call sites' behaviour changes.
// Returns `{ by_model: Map<model,{classes}>, totals:{classes}, source:"transcript" }`
// or `{ source: "estimate" }` (mirrors measureTokensByClass's estimate shape).
function measureTokensByModelClass(opts) {
  const { cwd, env, runStartMs } = opts;
  const sid = env.CLAUDE_CODE_SESSION_ID;
  const base = transcriptBaseDir(cwd, env);
  const files = sessionOwnedTranscriptFiles(base, sid, runStartMs, opts.meter);
  if (!files) return { source: "estimate" };
  const totals = { input: 0, output: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0 };
  const by_model = new Map();
  for (const f of files) {
    const { by_model: fm, by_class: fc } = sumTranscriptFileByModelClass(f, opts.meter);
    for (const cls of TOKEN_DELTA_CLASSES) totals[cls] += fc[cls];
    for (const [model, counts] of fm) {
      if (!by_model.has(model)) by_model.set(model, { input: 0, output: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0 });
      const mb = by_model.get(model);
      for (const cls of TOKEN_DELTA_CLASSES) mb[cls] += counts[cls];
    }
  }
  return { by_model, totals, source: "transcript" };
}

// ---------------------------------------------------------------------------
// FAFF-604 — the SECOND spend source: a run-owned `engine-spend.jsonl`.
//
// A spawned engine (codex) writes no Claude Code transcript, so its spend can
// never be found by the walk above. The call boundary — the only place that
// knows both the usage and the run — appends one record per completed call to
// this run-scoped file, and the combining measurer below unions the two sources.
// The transcript walk above is UNTOUCHED by this: the seam is a layer over it,
// never an edit inside it, so a transcript-only run measures byte-for-byte as
// it did before.
//
// Records are run-scoped by construction (they live in the run dir), so unlike
// the whole-session transcript they need NO run-start baseline subtraction.
// ---------------------------------------------------------------------------
const ENGINE_SPEND_FILENAME = "engine-spend.jsonl";

function engineSpendPath(runDir) { return path.join(runDir, ENGINE_SPEND_FILENAME); }

// Append one SpendRecord. Throws on a write fault — the CALLER decides the
// posture (the codex sink warns and leaves the dispatch's exit code alone:
// metering must never break a producer dispatch).
function appendEngineSpend(runDir, record) {
  fs.mkdirSync(runDir, { recursive: true });
  fs.appendFileSync(engineSpendPath(runDir), `${JSON.stringify(record)}\n`, "utf8");
}

// Read + total a run's engine-spend records. Malformed lines are SKIPPED, not
// fatal — the same posture the transcript loop takes, and for the same reason:
// a partial write from an in-flight append must never crash a budget check.
// `malformed` carries the skipped count so economics can name it rather than
// silently under-report. A missing file is the common case: zeros, no error.
function readEngineSpend(runDir) {
  const totals = { input: 0, output: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0 };
  const by_model = new Map();
  // FAFF-705: a JOINT model×effort aggregation the `economics --by effort` fold reads.
  // Keyed "<model> <effort>" (effort "(none)" when a record carries no effort field), so
  // the fold can bucket by effort AND price each cell at its own model. Additive — every
  // existing consumer (measureRunSpend) ignores it, and by_model/totals/records/engines
  // stay byte-for-byte unchanged.
  const by_model_effort = new Map();
  // FAFF-640: day -> model -> counts, NEW and additive — mirrors the transcript's
  // `byDay` shape (economicsBreakdown) so the day axis' existing per-model pricing
  // loop prices engine rows at their own model with no new pricing code. Day key is
  // the leading YYYY-MM-DD of rec.ts (same rule as economicsDayOf), else "unknown".
  // Every pre-existing key/value above is untouched by this addition.
  const by_day = new Map();
  const engines = new Set();
  let records = 0, malformed = 0;
  if (!runDir) return { totals, by_model, by_model_effort, by_day, engines: [], records, malformed };
  let text;
  try { text = fs.readFileSync(engineSpendPath(runDir), "utf8"); }
  catch { return { totals, by_model, by_model_effort, by_day, engines: [], records, malformed }; }
  for (const line of text.split("\n")) {
    const s = line.trim();
    if (!s) continue;
    let rec;
    try { rec = JSON.parse(s); } catch { malformed++; continue; }
    if (!rec || typeof rec !== "object") { malformed++; continue; }
    const model = (typeof rec.model === "string" && rec.model) || "unknown";
    if (!by_model.has(model)) by_model.set(model, { input: 0, output: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0 });
    const mb = by_model.get(model);
    const effort = (typeof rec.effort === "string" && rec.effort) || "(none)";
    const meKey = `${model} ${effort}`;
    if (!by_model_effort.has(meKey)) by_model_effort.set(meKey, { input: 0, output: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0 });
    const meb = by_model_effort.get(meKey);
    const tsMatch = typeof rec.ts === "string" && /^(\d{4}-\d{2}-\d{2})/.exec(rec.ts);
    const day = tsMatch ? tsMatch[1] : "unknown";
    if (!by_day.has(day)) by_day.set(day, new Map());
    const dm = by_day.get(day);
    if (!dm.has(model)) dm.set(model, { input: 0, output: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0 });
    const db = dm.get(model);
    for (const cls of TOKEN_DELTA_CLASSES) {
      const v = rec[cls];
      if (typeof v === "number" && Number.isFinite(v)) { totals[cls] += v; mb[cls] += v; meb[cls] += v; db[cls] += v; }
    }
    // FAFF-964 back-compat: a legacy engine-spend record persisted before the TTL
    // split carries a bare `cache_write` (codex reports no TTL split). Route it via
    // routeUnknownTtlWrite (→ cache_write_1h) so already-persisted codex spend is
    // never silently dropped on re-read (the ADR-0059 undercount this must avoid).
    if (typeof rec.cache_write === "number" && Number.isFinite(rec.cache_write)) {
      const routed = routeUnknownTtlWrite(rec.cache_write);
      for (const cls of ["cache_write_5m", "cache_write_1h"]) {
        const v = routed[cls];
        if (v) { totals[cls] += v; mb[cls] += v; meb[cls] += v; db[cls] += v; }
      }
    }
    if (typeof rec.engine === "string" && rec.engine) engines.add(rec.engine);
    records++;
  }
  return { totals, by_model, by_model_effort, by_day, engines: [...engines], records, malformed };
}

// FAFF-604 — the combining layer. Measures BOTH sources and reports which
// contributed, without touching either one's reader. `totals`/`by_model` are the
// raw union (whole-session transcript + run-scoped engine spend); a caller that
// baselines (cmdBudget subtracts run-start from the transcript half) folds the
// two parts itself from `transcript`/`engine_spend` — the engine half needs no
// baseline, being run-scoped already. `tokens_source` keeps its exact prior
// meaning: the TRANSCRIPT-side measurement basis, unchanged for every consumer
// that reads it today.
function measureRunSpend(opts) {
  const { cwd, env, runStartMs, runDir, unmeteredEngines } = opts;
  const transcript = measureTokensByModelClass({ cwd, env, runStartMs, meter: opts.meter });
  const engine_spend = readEngineSpend(runDir);
  const totals = { input: 0, output: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0 };
  const by_model = new Map();
  const fold = (src) => {
    if (!src) return;
    for (const cls of TOKEN_DELTA_CLASSES) totals[cls] += (src.totals ? src.totals[cls] : 0) || 0;
    const m = src.by_model instanceof Map ? src.by_model : new Map();
    for (const [model, counts] of m) {
      if (!by_model.has(model)) by_model.set(model, { input: 0, output: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0 });
      const mb = by_model.get(model);
      for (const cls of TOKEN_DELTA_CLASSES) mb[cls] += counts[cls] || 0;
    }
  };
  if (transcript.source === "transcript") fold(transcript);
  fold(engine_spend);
  const sumOf = (t) => t.input + t.output + t.cache_write_5m + t.cache_write_1h + t.cache_read;
  const sources = [];
  if (transcript.source === "transcript") {
    sources.push({ source: "transcript-jsonl", tokens: sumOf(transcript.totals) });
  }
  if (engine_spend.records > 0) {
    sources.push({ source: "exec-json-events", tokens: sumOf(engine_spend.totals), records: engine_spend.records, engines: engine_spend.engines });
  }
  return {
    transcript,
    engine_spend,
    totals,
    by_model,
    tokens_source: transcript.source,
    sources,
    // Handed in by the caller, never resolved here: which engines are unmetered is
    // a fact about BACKENDS (the factory region), and governance may not require
    // that module (ADR-0042). Absent ⇒ empty, so a caller with nothing to declare
    // measures exactly as it did before the seam.
    unmetered_engines: Array.isArray(unmeteredEngines) ? unmeteredEngines : [],
  };
}

// Scalar this-run total: the sum of the four classes measureTokensByClass returns
// (same session file + same child-attribution gate). Returns { total, source }:
// 'transcript' + summed total, or 'estimate' + null (caller supplies the estimate).
function measureTokens(opts) {
  const m = measureTokensByClass(opts);
  if (m.source !== "transcript") return { total: null, source: "estimate" };
  const t = m.tokens;
  return { total: t.input + t.output + t.cache_write_5m + t.cache_write_1h + t.cache_read, source: "transcript" };
}

// FAFF-527 — budget session-accumulation (shape (a)). A resumed run's ledger carries
// `budget.sessions[]`: each SessionSpan is baselined (`baseline_by_model_class`) at its
// open, and closed into a measured `closed_delta_by_model_class` at the next re-entry.
// Total spend = Σ closed deltas + the current (open) span's live delta. These helpers
// are PURE (operate on the plain JSON shapes, no fs) so `budget check` and the resume
// close-out both sum identically. Absent a `sessions` array every caller keeps the
// single-session math byte-for-byte (the closed sum is 0, the baseline unchanged).

// Close one span: per-model, per-class max(0, measured − baseline). `measuredByModel`
// may be a Map (measureTokensByModelClass.by_model) or a plain object; baseline is the
// stored plain object. The union of models across both sides is closed (a model that
// only appears at close still counts; one that vanished contributes 0).
function closeSpanDeltaByModel(baselineByModel, measuredByModel) {
  const base = baselineByModel && typeof baselineByModel === "object" && !Array.isArray(baselineByModel) ? baselineByModel : {};
  const meas = measuredByModel instanceof Map ? Object.fromEntries(measuredByModel)
    : (measuredByModel && typeof measuredByModel === "object" ? measuredByModel : {});
  const out = {};
  for (const model of new Set([...Object.keys(base), ...Object.keys(meas)])) {
    const b = base[model] || {}; const m = meas[model] || {}; const d = {};
    for (const cls of TOKEN_DELTA_CLASSES) d[cls] = Math.max(0, (Number(m[cls]) || 0) - (Number(b[cls]) || 0));
    out[model] = d;
  }
  return out;
}

// Sum the CLOSED spans' recorded per-model deltas → { total, byModel:Map }. An open
// span (closed_delta_by_model_class == null) contributes nothing — its spend is the
// live current-span delta `budget check` computes separately.
function closedSessionsSpend(sessions) {
  const byModel = new Map();
  let total = 0;
  for (const span of (Array.isArray(sessions) ? sessions : [])) {
    const cd = span && span.closed_delta_by_model_class;
    if (!cd || typeof cd !== "object" || Array.isArray(cd)) continue;
    for (const [model, counts] of Object.entries(cd)) {
      if (!byModel.has(model)) byModel.set(model, { input: 0, output: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0 });
      const mb = byModel.get(model);
      for (const cls of TOKEN_DELTA_CLASSES) { const n = Number(counts[cls]) || 0; mb[cls] += n; total += n; }
    }
  }
  return { total, byModel };
}

// The current (open) span is the LAST span whose closed_delta_by_model_class is null
// (a re-entry appends a new open span after closing the prior one). null ⇒ none open.
function currentOpenSpan(sessions) {
  if (!Array.isArray(sessions)) return null;
  for (let i = sessions.length - 1; i >= 0; i--) {
    if (sessions[i] && sessions[i].closed_delta_by_model_class == null) return sessions[i];
  }
  return null;
}

// Scalar total across models+classes of a plain `{model:{classes}}` map (the open
// span's baseline total — the current-span subtraction baseline).
function byModelClassTotal(byModel) {
  if (!byModel || typeof byModel !== "object" || Array.isArray(byModel)) return 0;
  let t = 0;
  for (const counts of Object.values(byModel)) for (const cls of TOKEN_DELTA_CLASSES) t += Number(counts[cls]) || 0;
  return t;
}

// Count build attempts from the ledger: every issue with a recorded terminal
// outcome that represents a dispatched build (launch-counted, parity with
// beep-boop's --max which "counts every build-queue dispatch regardless of
// outcome"). routed-out / unreached-budget never got a graft invocation, so they
// don't count. Falls back to the admitted count when outcomes are absent.
// FAFF-594: "parked-window" (a global 5h budget.window breach) never got a
// graft invocation either — the same non-attempt shape as "unreached-budget".
const BUDGET_NON_ATTEMPT_OUTCOMES = new Set(["routed-out", "unreached-budget", "parked-window"]);
function attemptsFromLedger(ledger) {
  const outcomes = (ledger && ledger.outcomes && typeof ledger.outcomes === "object") ? ledger.outcomes : {};
  const keys = Object.keys(outcomes);
  if (keys.length) return keys.filter((k) => !BUDGET_NON_ATTEMPT_OUTCOMES.has(outcomes[k])).length;
  return Array.isArray(ledger && ledger.admitted) ? ledger.admitted.length : 0;
}

// Hermetic, TEST-ONLY clock seam for `budget check` (FAFF-302) — the structural
// twin of `resolveSentryNow` (FAFF-301). Resolves the instant the time-based
// fields (spent.elapsed_ms, the resolved --until wall-clock) are computed against,
// so a test can pin `now` and stop flaking on the time of day the suite runs at.
// Precedence: --now-ms > --now <ISO> > Date.now() (the unchanged production
// default; no production caller passes a flag). An injected-but-unparseable value
// is a HARD ERROR (never a silent Date.now() fall-through), mirroring `sentry check`
// and `park-history --now`.
//
// Deliberately EXPLICIT-FLAG-ONLY — no ambient/env form. The only override is a
// per-invocation flag a caller types; there is no inherited `$FAFF_NOW_MS` a child
// process could carry into a parent's invocation, so an isolated build subagent has
// no ambient channel into budget's clock. (Budget breaches are config-and-ledger
// driven regardless — a clock value can never relax max_attempts/tokens/cost.)
function resolveBudgetNow(get) {
  const nowMsArg = get("--now-ms");
  if (nowMsArg != null) {
    const n = Number(nowMsArg);
    if (!Number.isFinite(n)) return { error: `--now-ms '${nowMsArg}' is not a finite epoch-millis value` };
    return { now_ms: n };
  }
  const nowArg = get("--now");
  if (nowArg != null) {
    const n = Date.parse(nowArg);
    if (Number.isNaN(n)) return { error: `--now '${nowArg}' is not a parseable ISO-8601 timestamp` };
    return { now_ms: n };
  }
  return { now_ms: Date.now() }; // unchanged production default
}

// `resolveUnmetered` is injected by the dispatch shell (bin/faff), which is exempt
// from the region lint and is therefore where governance and factory legitimately
// meet. Defaulting it to "nothing unmetered" keeps every other caller — the
// selftest, a direct require — working unchanged, and fails in the safe direction:
// a missing resolver can only UNDER-report the refusal, never invent one.
function cmdBudget(args, { resolveUnmetered = () => [] } = {}) {
  if (args.includes("--selftest")) return budgetSelftest();
  const sub = args.find((a) => !a.startsWith("-"));
  if (sub === "baseline") return cmdBudgetBaseline(args);
  if (sub !== "check") { process.stderr.write(BUDGET_USAGE + "\n"); return 2; }

  const parsedCheck = parseArgs(args, BUDGET_CHECK_SPEC);
  if (parsedCheck.errors.length) return usageError(parsedCheck.errors, BUDGET_USAGE);
  const get = (f) => (parsedCheck.values[f] === undefined ? null : parsedCheck.values[f]);
  const flags = { until: get("--until"), max_attempts: get("--max") };
  const root = get("--root") || findRoot();
  // FAFF-488: an optional `--session-id` selects which session's transcript is
  // metered, overriding $CLAUDE_CODE_SESSION_ID in the EFFECTIVE env handed to the
  // measure functions below (never process.env itself, never written into any
  // event/ledger field) — a selector, not a payload; non-leak by construction.
  // Absent ⇒ effectiveEnv IS process.env, byte-for-byte today's resolution.
  const sessionIdFlag = get("--session-id");

  // --now-ms/--now is a usage error (exit 2) — resolved BEFORE ledger evaluation,
  // same as before FAFF-425 (distinct from the ledger-fault exit 3 below).
  const nowRes = resolveBudgetNow(get); // hermetic test-only clock seam (FAFF-302)
  if (nowRes.error) { process.stderr.write(`faff budget check: ${nowRes.error}\n`); return 2; }
  const nowMs = nowRes.now_ms;

  // FAFF-425: the run's own inability to read its ledger is a distinct, loud
  // "indeterminate" fault (exit 3) — never silently coerced into the all-clear/
  // unbreached JSON a swallowed exception used to produce here. A legitimately
  // empty surface (no run requested, none found) is NOT a fault and keeps the
  // unchanged byte-for-byte all-clear path below.
  const resolved = resolveLedgerOrFault(get, root);
  if (resolved.fault) {
    console.log(JSON.stringify({
      spent: { elapsed_ms: null, attempts: 0, tokens: 0, cost: null },
      tokens_source: null,
      breached: [],
      outcome: "indeterminate",
      indeterminate: true,
      reason: resolved.fault,
    }));
    return 3;
  }
  const runDir = resolved.empty ? null : resolved.runDir;
  const ledger = resolved.empty ? {} : resolved.ledger;
  const { state, stderr } = budgetCheckCompose({ root, runDir, ledger, flags, sessionIdFlag, nowMs, baseEnv: process.env, resolveUnmetered });
  for (const line of stderr) process.stderr.write(`${line}\n`);
  console.log(JSON.stringify(state));
  return 0;
}


// FAFF-1435: the `budget check` composition, moved verbatim out of cmdBudget so `faff run
// summary` reads the same BudgetState in-process. Returns the state plus the stderr lines the
// CLI writes. `baseEnv` is what the measure functions see (cmdBudget passes process.env);
// `persistWindow: false` skips the window-anchor ledger write for a read-only caller.
function budgetCheckCompose({ root, runDir, ledger, flags, sessionIdFlag = null, nowMs, baseEnv = process.env, resolveUnmetered = () => [], persistWindow = true }) {
  const stderr = [];

  // FAFF-560: the metered session is resolved here (after the ledger is known) so the
  // persisted "owning" session can be folded into the precedence: --session-id flag
  // (FAFF-488 explicit override — always wins) > the FAFF-527 open span's OWN session_id
  // (a resumed run's per-span accounting has already captured the CURRENT owning session
  // at resume time — the mint-time measure_session_id below is stale the instant a resume
  // has happened, since mint never rewrites it; the open span's baseline_by_model_class was
  // measured against ITS OWN session_id, so effectiveEnv must match THAT session, not the
  // original mint's, or the current-span subtraction below compares two different
  // transcripts) > persisted ledger.budget.measure_session_id (the session lights-out mint
  // recorded as owning this run's spend — authoritative only for a run that has never been
  // resumed) > ambient CLAUDE_CODE_SESSION_ID (today's unchanged fallback). Overlaid only
  // onto the throwaway effectiveEnv handed to the measure functions below — never
  // process.env, never any event/ledger field — identical non-leak posture to the FAFF-488
  // flag mechanism. No flag + no open span + no persisted field (or ledger.budget absent)
  // ⇒ measureSessionId is null ⇒ effectiveEnv === process.env, byte-for-byte today's
  // ambient resolution.
  const budgetSessionsForSid = (ledger.budget && Array.isArray(ledger.budget.sessions) && ledger.budget.sessions.length)
    ? ledger.budget.sessions : null;
  const openSpanSessionId = budgetSessionsForSid ? ((currentOpenSpan(budgetSessionsForSid) || {}).session_id || null) : null;
  const measureSessionId = sessionIdFlag || openSpanSessionId || (ledger.budget && ledger.budget.measure_session_id) || null;
  const effectiveEnv = measureSessionId ? { ...baseEnv, CLAUDE_CODE_SESSION_ID: measureSessionId } : baseEnv;

  const cfg = readGovernanceConfig(root);
  // A ledger may carry a pre-resolved envelope (recorded at run start by the
  // orchestrator); CLI flags still override. Else resolve fresh from config+flags.
  const ledgerEnv = (ledger.budget && typeof ledger.budget === "object" && ledger.budget.envelope) || null;
  const env = ledgerEnv ? envelopeFromLedger(ledgerEnv, flags, cfg) : envelopeFrom(cfg, flags);

  const ownerStart = ledger.owner && ledger.owner.started_at ? Date.parse(ledger.owner.started_at) : null;
  const runStartMs = Number.isFinite(ownerStart) ? ownerStart : null;
  // FAFF-558: resolve the per-model baseline FIRST, then derive the scalar
  // UNCONDITIONALLY from it when the scalar field is absent — the L4 mint only
  // ever wrote the per-model map (tokens_at_start_by_model_class), so a scalar
  // that defaults to a bare 0 loses the baseline entirely and lets the whole
  // (possibly post-compaction) session sum false-trip a budget.tokens ceiling.
  // byModelClassTotal(null) === 0, so both-absent stays byte-for-byte today's
  // default; an explicit scalar (legacy or otherwise) is still honoured verbatim.
  let tokensAtStartByModel = (ledger.budget && ledger.budget.tokens_at_start_by_model_class
    && typeof ledger.budget.tokens_at_start_by_model_class === "object" && !Array.isArray(ledger.budget.tokens_at_start_by_model_class))
    ? ledger.budget.tokens_at_start_by_model_class : null;
  let tokensAtStart = (ledger.budget && typeof ledger.budget.tokens_at_start === "number")
    ? ledger.budget.tokens_at_start
    : byModelClassTotal(tokensAtStartByModel);

  // FAFF-527: a resumed run's ledger carries budget.sessions[]. Spend = Σ closed-span
  // deltas + the current (open) span's live delta. The open span's baseline REPLACES the
  // mint tokens_at_start_by_model_class as the current-span subtraction baseline (it was
  // measured at the resume instant with the resuming session's sid — the FAFF-427 window
  // rule), and the closed sum is added below. Absent a sessions array ⇒ closedSpend is 0
  // and the baseline is unchanged, so single-session runs are byte-for-byte today's math.
  const budgetSessions = (ledger.budget && Array.isArray(ledger.budget.sessions) && ledger.budget.sessions.length)
    ? ledger.budget.sessions : null;
  const closedSpend = budgetSessions ? closedSessionsSpend(budgetSessions) : { total: 0, byModel: new Map() };
  if (budgetSessions) {
    const open = currentOpenSpan(budgetSessions);
    if (open && open.baseline_by_model_class && typeof open.baseline_by_model_class === "object" && !Array.isArray(open.baseline_by_model_class)) {
      tokensAtStartByModel = open.baseline_by_model_class;
      tokensAtStart = byModelClassTotal(open.baseline_by_model_class);
    }
  }

  // Token accounting (the only I/O) — ONE walk via the per-model resolver
  // (FAFF-427): `measureTokensByModelClass` carries the SAME scalar total
  // `measureTokens` would (its `totals` is the sum over `by_model`, by
  // construction), so this is not a second walk — it is the one walk, now also
  // carrying what map-pricing needs. Estimate fallback when the transcript is gone.
  // FAFF-604: ONE combining call — `measureRunSpend` owns the union of the two
  // spend sources, so budget and economics can never drift into two independent
  // folds of the same data (the "one measurement, all ceilings" principle applied
  // to the seam itself, not just to the ceilings downstream of it). Its
  // `transcript` half is exactly what `measureTokensByModelClass` returned before,
  // so the baselining below is untouched; the run-scoped `engine_spend` half needs
  // no baseline and is folded in after.
  const runSpend = measureRunSpend({ cwd: root, env: effectiveEnv, runStartMs, runDir, meter: ledger.transcript_meter, unmeteredEngines: resolveUnmetered(cfg, env.allow_unmetered) });
  const measuredFull = runSpend.transcript;
  let tokens, tokensSource;
  let tokensByModelDelta = null;   // per-model this-run delta, only populated on the transcript path
  const costWarnings = [];         // accumulated unconditionally; the single costConfigured gate is at the flush point
  const costConfigured = env.ceilings.cost != null;
  if (measuredFull.source === "transcript") {
    const wholeSessionTotal = measuredFull.totals.input + measuredFull.totals.output
      + measuredFull.totals.cache_write_5m + measuredFull.totals.cache_write_1h + measuredFull.totals.cache_read;
    tokens = Math.max(0, wholeSessionTotal - tokensAtStart); // this-run delta, baselined at run start
    tokensSource = "transcript";

    // FAFF-427: per-model delta for map pricing. A real per-model baseline
    // (`tokens_at_start_by_model_class`, written at mint) subtracts cleanly; a
    // pre-change ledger carrying none pro-rates the whole-session per-model
    // buckets by the scalar this-run fraction and warns — deterministic,
    // proportional, transitional (see ADR 0059).
    tokensByModelDelta = new Map();
    if (tokensAtStartByModel) {
      for (const [model, counts] of measuredFull.by_model) {
        const base = tokensAtStartByModel[model] || {};
        const delta = {};
        for (const cls of TOKEN_DELTA_CLASSES) delta[cls] = Math.max(0, (counts[cls] || 0) - (Number(base[cls]) || 0));
        tokensByModelDelta.set(model, delta);
      }
    } else {
      const scale = wholeSessionTotal > 0 ? tokens / wholeSessionTotal : 0;
      for (const [model, counts] of measuredFull.by_model) {
        const delta = {};
        for (const cls of TOKEN_DELTA_CLASSES) delta[cls] = (counts[cls] || 0) * scale;
        tokensByModelDelta.set(model, delta);
      }
      if (wholeSessionTotal > 0) costWarnings.push("cost pro-rated (no per-model baseline — tokens_at_start_by_model_class absent from this run's ledger)");
    }
    // FAFF-527: fold prior CLOSED spans' per-model deltas into the map-pricing delta so
    // cost sums Σ closed + current-span (the token total below adds closedSpend.total too).
    for (const [model, counts] of closedSpend.byModel) {
      const existing = tokensByModelDelta.get(model) || { input: 0, output: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0 };
      for (const cls of TOKEN_DELTA_CLASSES) existing[cls] = (Number(existing[cls]) || 0) + (Number(counts[cls]) || 0);
      tokensByModelDelta.set(model, existing);
    }
  } else {
    const attemptsForEst = attemptsFromLedger(ledger);
    const estPer = Number(dig(cfg, "budget.est_tokens_per_attempt")) || 200000;
    tokens = attemptsForEst * estPer;
    tokensSource = "estimate";
  }
  // FAFF-527: add the closed session spans' spend to the current-span delta. Zero when
  // no sessions array is present (byte-for-byte the single-session total). Never
  // undercounts: an unknowable prior span is closed as `degraded`, never at zero.
  tokens += closedSpend.total;

  // FAFF-604 — the second source. Engine-spend records are RUN-SCOPED (they live
  // in this run's dir), so unlike the whole-session transcript they take no
  // run-start baseline subtraction: every record in the file IS this run's spend.
  // Folding here — after the transcript delta, before `cumulativeForWindow` —
  // is what makes a mixed-fleet figure one combined total for every ceiling
  // (tokens, cost, and window alike) with no edit to the window governor.
  // Counts in estimate mode too: these tokens were MEASURED off the child's own
  // event stream, whatever the transcript side could or couldn't resolve.
  const engineSpend = runSpend.engine_spend;
  const engineSpendTotal = engineSpend.totals.input + engineSpend.totals.output
    + engineSpend.totals.cache_write_5m + engineSpend.totals.cache_write_1h + engineSpend.totals.cache_read;
  tokens += engineSpendTotal;
  if (engineSpend.records > 0 && tokensByModelDelta) {
    for (const [model, counts] of engineSpend.by_model) {
      const existing = tokensByModelDelta.get(model) || { input: 0, output: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0 };
      for (const cls of TOKEN_DELTA_CLASSES) existing[cls] = (Number(existing[cls]) || 0) + (Number(counts[cls]) || 0);
      tokensByModelDelta.set(model, existing);
    }
  }
  if (engineSpend.malformed > 0) {
    costWarnings.push(`${engineSpend.malformed} malformed line(s) skipped in ${ENGINE_SPEND_FILENAME} — engine spend may be under-reported`);
  }

  // FAFF-604 — the dollar-mode refusal, check-side. An engine whose spend is
  // unobservable and unwaived must never be counted as free: report cost as null
  // (unknowable) rather than a number computed as if it spent nothing. The exit
  // code is deliberately UNCHANGED — sentryReadBudget / run-done --budget read any
  // non-zero exit as unbreached, so refusing via the exit code would fail the whole
  // budget signal OPEN, masking a real breach (the FAFF-364 reasoning). The hard
  // refusal lives at the lights-out mint, where refusing carries no such risk.
  const unmeteredEngines = runSpend.unmetered_engines;
  // FAFF-594: `tokens` at this point is a CROSS-RESUME-SAFE cumulative-since-run-start
  // figure — Σ closed-span deltas (FAFF-527) + the current open span's live delta,
  // baselined at run start. The window governor reuses THIS figure (not a raw
  // whole-session transcript total) as its own draw baseline: a raw single-session
  // total resets near-zero across a `lights-out --resume` re-entry (new
  // $CLAUDE_CODE_SESSION_ID, new transcript file), which would silently zero out an
  // open window's accumulated draw on every resume — the same over-count/under-count
  // class FAFF-527's session-accumulation machinery exists to prevent for this exact
  // dimension. Reusing `tokens` inherits that fix for free (adversarial review
  // finding, FAFF-594). Correct in estimate mode too: `tokens` there is already this
  // run's total estimated draw across all attempts, resume-agnostic by construction
  // (attempts are counted from the ledger, not a transcript file).
  const cumulativeForWindow = tokens;

  const attempts = attemptsFromLedger(ledger);

  // FAFF-427: `budget.cost` prices from the SAME map + rate source the `economics`
  // top-line uses. Each branch accumulates its diagnostic into `costWarnings`
  // UNCONDITIONALLY; the single `costConfigured` gate lives at the flush point below
  // (so an unconfigured cost dimension stays silent — a clean envelope's JSON must
  // not sprout warnings nobody asked for — without every branch re-deriving that
  // guard, the one place a future branch would forget it).
  let cost;
  // Gated on `costConfigured` to match the mint-side gate (which arms only when
  // budget.cost is set): with no dollar ceiling armed there is nothing to refuse,
  // and blanking the informational cost figure would degrade a run that never
  // asked for a ceiling. The engine is still NAMED in that state — see the
  // unconditional `unmetered_engines` label at the output tail.
  if (costConfigured && unmeteredEngines.length) {
    // FAFF-604: an unobservable engine in the fleet makes the dollar figure a
    // lie, not a lower bound worth printing — cost is unknowable, never a number
    // that reads as "under budget" because an engine's spend was invisible.
    cost = null;
    costWarnings.push(`cost not meterable: engine(s) with telemetry: none in the fleet — ${unmeteredEngines.join(", ")}; their spend is unobservable and is NOT counted as zero. Remedy: use budget.window instead of budget.cost, or waive explicitly with budget.allow_unmetered: [${unmeteredEngines.join(", ")}]`);
  } else if (env.pricing === "flat") {
    cost = env.price_per_mtok > 0 ? (tokens / 1_000_000) * env.price_per_mtok : null;
    if (env.price_per_mtok > 0) {
      costWarnings.push("budget.price_per_mtok is deprecated — unset it (or set budget.price_per_mtok_by_model to override specific models) to price per-model x per-class from the ADR-0048 map");
    }
  } else if (tokensSource === "estimate") {
    // FAFF-604: the transcript half is unpriceable from estimates (unchanged), but
    // engine-spend records were MEASURED off the child's own event stream — they
    // price normally. So an estimate-mode run with codex spend reports the measured
    // portion rather than a bare null, and still warns that the transcript
    // remainder is missing from the figure.
    const engineOnly = engineSpend.records > 0
      ? priceModelClassSums(engineSpend.by_model, resolveEconomicsPriceMap(cfg))
      : null;
    cost = engineOnly ? engineOnly.cost : null;
    costWarnings.push(engineOnly
      ? "cost covers the MEASURED engine-spend portion only — the transcript half is not meterable from estimates (no per-model data to price against the ADR-0048 map); resolve a transcript so per-model token spend can be measured"
      : "cost ceiling not meterable from estimates (no per-model data to price against the ADR-0048 map) — resolve a transcript so per-model token spend can be measured");
    if (engineOnly && engineOnly.unpriced_models.length) {
      costWarnings.push(`unpriced model(s) priced at the costliest known rate (fail-safe overcount): ${engineOnly.unpriced_models.join(", ")}`);
    }
  } else {
    const priceMap = resolveEconomicsPriceMap(cfg);
    const priced = priceModelClassSums(tokensByModelDelta, priceMap);
    cost = priced.cost;
    if (priced.unpriced_models.length) {
      costWarnings.push(`unpriced model(s) priced at the costliest known rate (fail-safe overcount): ${priced.unpriced_models.join(", ")}`);
    }
  }
  // FAFF-1444: anchored at the run origin, never the check's clock (see resolveUntilDeadline).
  const untilDeadline = resolveUntilDeadline(env.ceilings.until, runDir, ledger, nowMs);
  const untilEpoch = untilDeadline.epoch;

  // FAFF-594: resolve + roll the global 5h window state. `runDir == null` (no
  // live run) degrades to "never breaches" — there is nowhere to persist a
  // window anchor, so the dimension is simply inert for that invocation
  // (identical posture to the estimate-source / no-transcript degrade below).
  // ADR: the window anchors at the FIRST DRAW recorded within it — a check
  // that observes zero whole-session draw does not open a window (windowTokens
  // stays null, so the breach check in computeBudgetState never fires); a
  // subsequent check that DOES observe draw opens fresh, anchored at THAT
  // instant. Once open, the anchor/reset/baseline are read-only for the
  // remainder of the window (only mutated on open/re-open) — no per-check lock
  // write is needed to merely accumulate draw against an already-open window.
  let windowWrite = null;
  let windowTokens = null;
  let windowResetEpoch = null;
  if (env.window != null && runDir != null) {
    const winMs = env.window.hours * 3600 * 1000;
    const existingWindow = (ledger.budget && ledger.budget.window && typeof ledger.budget.window === "object")
      ? ledger.budget.window : null;
    const expired = existingWindow != null && Number.isFinite(existingWindow.reset_epoch) && nowMs >= existingWindow.reset_epoch;
    if (existingWindow == null || expired) {
      if (cumulativeForWindow > 0) {
        const anchorEpoch = nowMs;
        const resetEpoch = anchorEpoch + winMs;
        const tokensAtAnchor = cumulativeForWindow;
        if (persistWindow) try {
          windowWrite = mutateLedgerUnderLock(runDir, (fresh) => {
            // FAFF-594 (adversarial review finding): `fresh` is the re-read-UNDER-THE-LOCK
            // ledger — the up-to-date base that correctly carries any concurrent mutation
            // (heartbeat, outcome recording, another session's budget write) that landed
            // between this function's initial `resolveLedgerOrFault` read and lock
            // acquisition. Falling back to the stale outer-scope `ledger` on a genuinely
            // missing ledger (`fresh` null — deleted mid-run) would silently resurrect a
            // gone file's stale content; `{}` mint-from-scratch is the safe direction
            // (mirrors `mutateLedgerUnderLock`'s own "absent -> mint-from-scratch" contract).
            const base = fresh || {};
            return { ...base, budget: { ...(base.budget || {}), window: { anchor_epoch: anchorEpoch, reset_epoch: resetEpoch, tokens_at_anchor: tokensAtAnchor } } };
          });
        } catch { /* best-effort persistence (ENOENT / a busy lock / a corrupt-ledger throw) — degrades to re-anchoring fresh next check; the CLI's fail-open-on-write posture (never hard-fail `budget check` over a ledger-write fault, matching the until_invalid/price_per_mtok_removed handling above) */ }
        windowTokens = 0; // just anchored — no draw accumulated yet within the fresh window
        windowResetEpoch = resetEpoch;
      }
      // else: no draw observed yet — no window in effect this invocation.
    } else {
      windowTokens = Math.max(0, cumulativeForWindow - existingWindow.tokens_at_anchor);
      windowResetEpoch = existingWindow.reset_epoch;
    }
  }

  const state = computeBudgetState(env, {
    now_epoch: nowMs,
    until_epoch: untilEpoch,
    elapsed_ms: runStartMs != null ? nowMs - runStartMs : null,
    attempts,
    tokens,
    cost,
    window_tokens: windowTokens,
    window_reset_epoch: windowResetEpoch,
  }, tokensSource);
  if (windowWrite && windowWrite.written) {
    state.ledger_sha256_before = windowWrite.before_sha256;
    state.ledger_sha256_after = windowWrite.after_sha256;
  }
  // FAFF-1444: the deadline this check compared against — present only when an until
  // ceiling is set, so a run without one prints byte-identical JSON.
  if (env.ceilings.until != null) state.spent.until_at = untilDeadline.until_at;

  // FAFF-364 — a malformed until (config or --until) degrades to a WARNING, never a
  // hard failure: sentryReadBudget/run-done --budget treat any non-zero exit as the
  // unbreached default, so exiting non-zero here would fail-OPEN the whole budget
  // signal and mask a real live tokens/cost breach. `breached` can never contain
  // "until" for a malformed value (computeBudgetState never saw a ceiling for it).
  // Additive: `warnings` is present ONLY when non-empty, so a clean envelope's JSON
  // stays byte-identical to before this change (and to before FAFF-427: no cost
  // ceiling configured ⇒ no cost warnings, ever).
  const warnings = [];
  if (env.until_invalid != null) {
    const msg = `budget.until '${env.until_invalid}' is not a valid HH:MM — until ceiling ignored`;
    warnings.push(msg);
    stderr.push(`faff budget check: ${msg}`);
  }
  // FAFF-1444 — an unusable run-start anchor (treated as reached) or a pre-fix ledger with
  // no recorded offset. Warnings, never a non-zero exit, for the same reason as above.
  for (const msg of untilDeadline.warnings) {
    warnings.push(msg);
    stderr.push(`faff budget check: ${msg}`);
  }
  // FAFF-446 — budget.price_per_mtok is REMOVED; a `.faffrc.yaml` that still sets it
  // > 0 is ignored (cost prices from the ADR-0048 map regardless) and named here,
  // unconditionally (not gated on costConfigured — this is about stale config, not
  // specifically the cost dimension). Never a non-zero exit: sentryReadBudget/
  // run-done --budget treat any non-zero child exit as the unbreached default, so a
  // hard failure here would fail-OPEN the whole budget signal (the same FAFF-364
  // until_invalid reasoning immediately above).
  if (env.price_per_mtok_removed != null) {
    const msg = `budget.price_per_mtok ('${env.price_per_mtok_removed}') is removed (FAFF-446) — ignored; cost prices from the ADR-0048 map. Unset budget.price_per_mtok in .faff/config.yaml (set budget.price_per_mtok_by_model to override specific models).`;
    warnings.push(msg);
    stderr.push(`faff budget check: ${msg}`);
  }
  // FAFF-428 — at L4 only, an estimate-only token figure is a metering DEGRADE, not
  // merely a fallback: the preflight's own meter sample can go stale mid-run (env
  // change across resume, deleted history) even when the run started measurable, so
  // this is the persistent net. Rides the existing warnings[] mechanism — NEVER a new
  // exit code: sentryReadBudget / run-done --budget treat any non-zero child exit as
  // the unbreached default (fail-open), so signalling here via the exit code would
  // MASK a real breach instead of revealing a broken meter (the exact inversion of
  // intent). No ledger, no `level` field, or `level != "L4"` → byte-for-byte
  // unchanged (L1-L3 estimate-fallback is an unwarned, ordinary count-idiom).
  if (tokensSource === "estimate" && ledger.level === "L4") {
    const msg = "L4 budget metering degraded: transcripts unreadable — token figure is attempts x est_tokens_per_attempt (may under-report ~10x)";
    warnings.push(msg);
    stderr.push(`faff budget check: ${msg}`);
  }
  // Single cost-warning gate (FAFF-427): only surface cost diagnostics when a cost
  // ceiling is actually configured — the one place the "stay silent when
  // unconfigured" invariant lives, rather than repeated at every push site.
  if (costConfigured) for (const w of costWarnings) warnings.push(w);
  // FAFF-604: an unmetered engine is named whether or not a cost ceiling is armed —
  // it is a metering-honesty fact about the run, not a cost diagnostic. A waived
  // engine (budget.allow_unmetered) is opted out of the REFUSAL, never out of this
  // visibility, so it still appears in `unmetered_engines` below.
  if (unmeteredEngines.length && !costConfigured) {
    warnings.push(`engine(s) with telemetry: none in the fleet — ${unmeteredEngines.join(", ")}; their spend is unobservable and is not counted in any figure here`);
  }
  if (warnings.length) state.warnings = warnings;

  // FAFF-604 — additive metering-provenance labels. Both are OMITTED when the run
  // is single-source pure-transcript with a fully metered fleet, so an unchanged
  // run's JSON stays byte-identical to before this change.
  const spendSources = [];
  if (tokensSource === "transcript") spendSources.push({ source: "transcript-jsonl", tokens: Math.max(0, tokens - engineSpendTotal) });
  if (engineSpend.records > 0) {
    spendSources.push({ source: "exec-json-events", tokens: engineSpendTotal, records: engineSpend.records, engines: engineSpend.engines });
  }
  if (engineSpend.records > 0) state.spend_sources = spendSources;
  const allUnmetered = resolveUnmetered(cfg, []);
  if (allUnmetered.length) {
    state.unmetered_engines = allUnmetered.map((name) => ({
      engine: name,
      waived: !unmeteredEngines.includes(name),
    }));
  }

  return { state, stderr };
}

// FAFF-1435: the BudgetState `faff budget check --json` prints for a run dir, computed in-process.
// Read-only by default: the window anchor is persisted only when a caller passes persistWindow:true
// A persisted window also returns its writer hash pair. Every stderr line the CLI would echo is also in
// state.warnings. Throws when the run ledger cannot be read.
function budgetCheckForRun(runDir, { root, sessionId = null, env = process.env, nowMs = Date.now(), resolveUnmetered = () => [], persistWindow = false } = {}) {
  const ledger = readLedger(runDir);
  return budgetCheckCompose({ root: root || findRoot(), runDir, ledger, flags: { until: null, max_attempts: null }, sessionIdFlag: sessionId, nowMs, baseEnv: env, resolveUnmetered, persistWindow }).state;
}

// FAFF-558/FAFF-552: `faff budget baseline` — the deterministic, write-once
// counterpart to the prose baseline hand-write beep-boop used to do at run start.
// Snapshots the run-start per-model token baseline (tokens_at_start_by_model_class)
// + its derived scalar (tokens_at_start) AND persists the run's owning measuring
// session (measure_session_id, FAFF-552) into the ledger EXACTLY ONCE per run — a
// re-invocation after the baseline is already set is a no-op BY CONSTRUCTION
// (compaction safety: a post-compaction re-snapshot would measure against the
// enlarged transcript and silently zero out real accumulated spend).
//
// FAFF-552: measure_session_id is the field an L3/prose-minted run (the exact
// git-only beep-boop scenario that reported the over-count) previously never
// recorded — the L4 mint wrote it (lights-out.js) but this prose-mint path did
// not, so `check`'s owning-session precedence had nothing to prefer over a drifted
// ambient session after a mid-run compaction. Persisting it here closes that gap;
// the write-once guard now keys on it (retaining the per-model-map guard so a
// legacy/mint baseline is never clobbered).
//
// Never a fault exit for a legitimate "nothing to write" outcome (already-set,
// estimate-degraded) — only a genuinely unresolvable run-dir is a usage error
// (exit 2), mirroring `check`'s own usage-vs-fault split.
function cmdBudgetBaseline(args) {
  const parsed = parseArgs(args, BUDGET_BASELINE_SPEC);
  if (parsed.errors.length) return usageError(parsed.errors, "usage: faff budget baseline --run-dir DIR [--root DIR] [--session-id ID] [--json]");
  const get = (f) => (parsed.values[f] === undefined ? null : parsed.values[f]);
  const root = get("--root") || findRoot();
  const sessionIdFlag = get("--session-id");
  // FAFF-552: the EFFECTIVE measuring session persisted as this run's owning
  // session — the --session-id flag, else the ambient CLAUDE_CODE_SESSION_ID
  // (the write-side twin of `check`'s read-side precedence, minus the ledger
  // field this very write populates). Overlaid only onto the throwaway
  // effectiveEnv handed to the measure walk below — never process.env — the
  // identical non-leak posture to `check`. null (neither flag nor ambient) is
  // stored verbatim and read back identically to absent (both falsy → `check`
  // falls through to ambient), matching the L4 mint's own `|| null`.
  const session = sessionIdFlag || process.env.CLAUDE_CODE_SESSION_ID || null;
  const effectiveEnv = session ? { ...process.env, CLAUDE_CODE_SESSION_ID: session } : process.env;

  // Step 1-2: resolve the ledger identically to `check`. Any fault (explicit run
  // named but ledger absent/unreadable) OR a genuinely empty surface (no run-dir
  // resolvable at all) is a usage error here — `baseline` always needs a run to
  // snapshot into, unlike `check`'s legitimate all-clear-on-empty default.
  const resolved = resolveLedgerOrFault(get, root);
  if (resolved.fault || resolved.empty) {
    process.stderr.write("usage: faff budget baseline --run-dir DIR [--root DIR] [--session-id ID] [--json]\n");
    return 2;
  }
  const runDir = resolved.runDir;
  const ledger = resolved.ledger;

  // Step 3: run-start instant, same resolution as `check`.
  const ownerStart = ledger.owner && ledger.owner.started_at ? Date.parse(ledger.owner.started_at) : null;
  const runStartMs = Number.isFinite(ownerStart) ? ownerStart : null;

  // Step 4 (cheap early check): the step-1/2 copy already tells us whether the
  // baseline is set — skip the expensive transcript walk below when it plainly
  // already is, without a second read. This is an OPTIMISATION, not the
  // authoritative guard (the copy can be stale) — the real, load-bearing
  // write-once decision is made at step 8 INSIDE the locked critical section
  // (FAFF-575: mutateLedgerUnderLock), where the check and the write are one
  // serialised span, so two concurrent `budget baseline` invocations sharing the
  // same owner epoch cannot both pass the check.
  if (baselineAlreadyWritten(ledger.budget)) {
    console.log(JSON.stringify({ baseline_written: false, reason: "already-set" }));
    return 0;
  }

  // Step 5-6: the one transcript walk (shared with `check`/mint). No resolvable
  // transcript ⇒ estimate-degraded: FAFF-552 STILL records the owning session
  // with a zero baseline (below) so a later `check` prefers the persisted session
  // over a drifted ambient — the field must be present even when the baseline
  // can't yet be measured. The run meters; never a crash, never a non-zero exit
  // a caller could misread as a breach.
  const measured = measureTokensByModelClass({ cwd: root, env: effectiveEnv, runStartMs, meter: ledger.transcript_meter });
  const degraded = measured.source !== "transcript";

  // Step 7: on a transcript walk, derive the per-model map + its scalar total
  // (byModelClassTotal is the SAME helper the read-side derivation uses — one
  // total, never forked); estimate-degraded records a zero baseline ({}/0).
  const byModel = degraded ? {} : Object.fromEntries(measured.by_model);
  const scalar = degraded ? 0 : byModelClassTotal(byModel);

  // Step 8 (FAFF-575): the ONE authoritative write-once check + merge, both against
  // the SAME fresh read taken INSIDE the locked critical section (mutateLedgerUnderLock)
  // — the whole read-check-merge-write is serialised against every other ledger writer,
  // so a concurrent `budget baseline` sharing the same owner epoch is caught by the
  // write-once check under the lock (the old fenced idiom's residual TOCTOU window is
  // structurally gone), and a concurrent owner/heartbeat/outcome write is preserved
  // because the merge derives from the under-lock read. A missing ledger at lock time
  // throws loudly (readLedger's genuine-I/O-failure posture, preserved below) rather
  // than silently writing a near-empty one. No owner fence is armed here — the lock
  // serialises the write, and the mutation derives from the fresh read, so a resumed
  // run's ledger can no longer be clobbered by a stale pre-built object.
  let already = false;
  let writeRes;
  try {
    writeRes = mutateLedgerUnderLock(runDir, (fresh) => {
      if (!fresh) { const e = new Error(`run-ledger.json missing in ${runDir}`); e.code = "ENOENT"; throw e; }
      if (baselineAlreadyWritten(fresh.budget)) { already = true; return null; }
      fresh.budget = { ...(fresh.budget || {}), measure_session_id: session, tokens_at_start_by_model_class: byModel, tokens_at_start: scalar };
      return fresh;
    });
  } catch (e) {
    // Metering must never crash a run: a busy lock is a legitimate "nothing written
    // this attempt" outcome (exit 0) — the next `budget check` reads the un-baselined
    // state per FAFF-552's degrade rules. Never falls back to an unlocked write.
    if (e && e.code === "LEDGER_LOCKED") {
      process.stderr.write(`faff budget baseline: ${e.message} — baseline not written this attempt\n`);
      console.log(JSON.stringify({ baseline_written: false, reason: "ledger-locked" }));
      return 0;
    }
    if (isLedgerSchemaError(e)) {
      process.stderr.write(`faff budget baseline: ${e.message} — baseline not written\n`);
      return 1;
    }
    throw e;
  }
  if (already) {
    console.log(JSON.stringify({ baseline_written: false, reason: "already-set" }));
    return 0;
  }

  // Step 9. FAFF-679: the before/after ledger digest pair (Class A of the gateway's
  // mid-bracket write rule) — what this locked write saw and what it left.
  console.log(JSON.stringify({
    baseline_written: true, reason: degraded ? "estimate-degraded" : "fresh", measure_session_id: session, tokens_at_start: scalar,
    ledger_sha256_before: writeRes.before_sha256, ledger_sha256_after: writeRes.after_sha256,
  }));
  return 0;
}

// FAFF-552 write-once guard for `budget baseline`: the baseline is "already
// written" once EITHER measure_session_id is pinned (a non-empty string — the
// field a stray re-invocation must never reset) OR a per-model baseline map is
// present (a legacy/mint ledger written before measure_session_id existed, or an
// estimate-degraded zero snapshot — never clobbered). A `null` measure_session_id
// (estimate-degraded with no resolvable session) reads as absent, so the paired
// {} per-model map is what makes even that snapshot write-once.
function baselineAlreadyWritten(budget) {
  if (!budget) return false;
  if (typeof budget.measure_session_id === "string" && budget.measure_session_id) return true;
  return isPlainObject(budget.tokens_at_start_by_model_class);
}

// Plain-object test shared by the write-once guard's two check sites (step 4's
// cheap early check and step 8's authoritative one) — never true for null,
// an array, or a non-object.
function isPlainObject(v) {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

// When the ledger carries a pre-resolved envelope, honour it but let live CLI
// flags override the until/max dimensions (config supplies price/at_ceiling
// fallbacks the recorded envelope may predate).
function envelopeFromLedger(rec, flags, cfg) {
  const fresh = envelopeFrom(cfg, flags);
  const num = (v) => { if (v == null || v === "") return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
  const recCeil = (rec.ceilings && typeof rec.ceilings === "object") ? rec.ceilings : {};
  let atCeiling = rec.at_ceiling != null ? String(rec.at_ceiling).trim().toLowerCase() : fresh.at_ceiling;
  if (!AT_CEILING_OUTCOMES.has(atCeiling)) atCeiling = "stop";
  // FAFF-364: flags.until still wins over the recorded ceiling; either source is
  // reclassified through resolveUntil so a legacy ledger carrying malformed garbage
  // directly in ceilings.until (minted before this validation existed) surfaces
  // until_invalid on read too. Defence-in-depth: when NOT overridden by a flag and
  // re-derivation finds nothing wrong with ceilings.until (typically because it is
  // null), a record that ALREADY carries an explicit until_invalid is honoured
  // rather than silently dropped — a ledger shape this envelope's own mint path
  // never produces today (cmdLightsOut refuses to mint whenever until_invalid is
  // set), but the read path must not assume it is the only writer forever.
  const usingFlag = !!(flags && flags.until != null);
  const rawUntil = usingFlag ? flags.until : (recCeil.until ?? null);
  const derived = resolveUntil(rawUntil);
  const until = derived.until;
  const until_invalid = !usingFlag && derived.until_invalid == null && rec.until_invalid != null
    ? String(rec.until_invalid)
    : derived.until_invalid;
  const price_per_mtok = num(rec.price_per_mtok) || fresh.price_per_mtok || 0;
  // FAFF-427: honour a recorded `pricing` field when present (post-change ledgers);
  // else derive it from the resolved price — a pre-change ledger (minted before this
  // field existed) never carries `pricing`, so it degrades to the same rule
  // `envelopeFrom` applies: an explicit priced flat scalar means "flat", anything
  // else means "map" (the ADR-0048 map prices it by default).
  const pricing = (rec.pricing === "flat" || rec.pricing === "map") ? rec.pricing : (price_per_mtok > 0 ? "flat" : "map");
  return {
    ceilings: {
      until,
      max_attempts: flags && flags.max_attempts != null ? num(flags.max_attempts) : (num(recCeil.max_attempts)),
      tokens: num(recCeil.tokens),
      cost: num(recCeil.cost),
    },
    until_invalid,
    // FAFF-446: the RECORDED price/pricing above are untouched (a legacy ledger's
    // own baked-in flat pricing must never silently reinterpret mid-run), but the
    // LIVE config may separately still set the removed key — forward `fresh`'s
    // signal so `cmdBudget`'s one call site warns regardless of which resolve path
    // fired.
    price_per_mtok_removed: fresh.price_per_mtok_removed,
    at_ceiling: atCeiling,
    price_per_mtok,
    pricing,
    // FAFF-594: a pre-FAFF-594 recorded envelope never carries `window` — fall back
    // to the freshly-resolved live config, same pattern as at_ceiling above (a
    // recorded envelope predating this dimension must not silently disable it).
    // FAFF-594 (adversarial review finding): re-validate a recorded `window` exactly
    // as envelopeFrom validates a fresh one — never trust a raw recorded shape
    // verbatim (matches the pattern the sibling ceilings above already follow via
    // `num()`). A corrupted/hand-edited record carrying a non-positive hours/tokens
    // degrades to `fresh.window` (byte-for-byte the same "malformed -> inert, never a
    // hidden vacuous ceiling" rule envelopeFrom applies) rather than passing through
    // and silently always-breaching.
    window: (() => {
      const rw = (rec.window && typeof rec.window === "object") ? rec.window : null;
      const rh = rw ? num(rw.hours) : null;
      const rt = rw ? num(rw.tokens) : null;
      return (rh != null && rh > 0 && rt != null && rt > 0) ? { hours: rh, tokens: rt } : fresh.window;
    })(),
    // FAFF-604: the unmetered waiver is LIVE CONFIG POLICY, not a minted ceiling —
    // it is always read from `fresh`, never from the record. A minted ledger
    // predates any waiver the operator adds later, and forgetting this field here
    // would make the waiver silently inert on every real run (beep-boop writes a
    // recorded envelope at run start, so the ledger path is the normal path) —
    // which does not merely ignore the waiver: it forces `cost: null`, and a null
    // cost makes computeBudgetState skip the cost dimension entirely, so the
    // operator loses the dollar ceiling they were trying to keep.
    allow_unmetered: fresh.allow_unmetered,
  };
}

// Selftest — drives the pure cores (envelopeFrom · untilToEpoch · computeBudgetState
// · attemptsFromLedger) over in-memory cases; no filesystem, no tracker. Mirrors the
// next selftest shape: per-case ok/FAIL + a RESULT line, non-zero on any fail.
// `now` (default Date.now()) is ONLY consulted by the price-freshness nudge below — a
// live `faff budget --selftest` can surface a genuinely-current staleness warning
// without making the rest of this deterministic suite time-dependent; every other
// date-sensitive case here still pins its own fixed NOW (FAFF-579 item E).
function budgetSelftest(now = Date.now()) {
  let fail = 0;
  let checks = 0;
  // `checks` counts what actually ran — the printed total used to be a hardcoded
  // literal, which drifted every time a row was added (FAFF-604 review finding).
  const ok = (name, cond) => { checks++; if (!cond) { fail++; console.log(`FAIL ${name}`); } else console.log(`ok   ${name}`); };
  const NOW = Date.parse("2026-06-23T12:00:00Z");

  // --- envelopeFrom: config + flag override ---
  const e1 = envelopeFrom({ budget: { max_attempts: 3, at_ceiling: "escalate" } }, {});
  ok("envelope reads config max_attempts", e1.ceilings.max_attempts === 3 && e1.at_ceiling === "escalate");
  const e2 = envelopeFrom({ budget: { max_attempts: 3 } }, { max_attempts: "9" });
  ok("flag --max overrides config", e2.ceilings.max_attempts === 9);
  const e3 = envelopeFrom({}, {});
  ok("unset dims are null + default stop", e3.ceilings.max_attempts === null && e3.ceilings.tokens === null && e3.at_ceiling === "stop");
  const e4 = envelopeFrom({ budget: { at_ceiling: "bogus" } }, {});
  ok("unknown at_ceiling coerces to stop", e4.at_ceiling === "stop");
  // FAFF-427: `budget.cost` is UNCONDITIONAL — the map prices it by default.
  // FAFF-446: `price_per_mtok: 0` stays a harmless no-op — it never triggers the
  // removed-knob signal (it was always behaviourally identical to absent).
  const e5 = envelopeFrom({ budget: { cost: 5, price_per_mtok: 0 } }, {});
  ok("no explicit price → cost still SET, pricing:map (the dollar ceiling now needs no flat scalar); price_per_mtok:0 is a no-op, not `removed`",
    e5.ceilings.cost === 5 && e5.pricing === "map" && e5.price_per_mtok_removed === null);
  // FAFF-446: `budget.price_per_mtok` is REMOVED — a config that still sets it > 0
  // no longer activates flat pricing (pricing stays "map", price_per_mtok stays 0);
  // it is ignored and named on `price_per_mtok_removed` instead.
  const e6 = envelopeFrom({ budget: { cost: 5, price_per_mtok: 3 } }, {});
  ok("explicit price>0 in FRESH config is REMOVED → ignored, pricing stays map, named on price_per_mtok_removed",
    e6.ceilings.cost === 5 && e6.price_per_mtok === 0 && e6.pricing === "map" && e6.price_per_mtok_removed === "3");
  const e7 = envelopeFrom({ budget: {} }, {});
  ok("no budget.cost at all → ceilings.cost null regardless of pricing", e7.ceilings.cost === null && e7.pricing === "map");

  // --- untilToEpoch: next-day-if-past ---
  // `until` is a local wall-clock time, so these rows anchor on local noon to hold in every zone.
  const LOCAL_NOON = new Date(2026, 5, 23, 12, 0, 0, 0).getTime();
  const future = untilToEpoch("13:00", LOCAL_NOON);
  ok("until future same-day", future > LOCAL_NOON && future - LOCAL_NOON < 2 * 3600 * 1000);
  const past = untilToEpoch("11:00", LOCAL_NOON);
  ok("until past rolls to next day", past > LOCAL_NOON && past - LOCAL_NOON > 22 * 3600 * 1000);
  ok("until malformed → null", untilToEpoch("nope", NOW) === null && untilToEpoch("25:00", NOW) === null);

  // --- FAFF-364: parseHHMM accept/reject table (the one shared parser) ---
  ok("parseHHMM '7:30' ok", (() => { const p = parseHHMM("7:30"); return p && p.h === 7 && p.min === 30; })());
  ok("parseHHMM '07:05' ok", (() => { const p = parseHHMM("07:05"); return p && p.h === 7 && p.min === 5; })());
  ok("parseHHMM ' 23:59 ' trims and ok", (() => { const p = parseHHMM(" 23:59 "); return p && p.h === 23 && p.min === 59; })());
  ok("parseHHMM '07:5' rejected (minute must be two digits)", parseHHMM("07:5") === null);
  ok("parseHHMM '24:00' rejected (hour out of range)", parseHHMM("24:00") === null);
  ok("parseHHMM '07:60' rejected (minute out of range)", parseHHMM("07:60") === null);
  ok("parseHHMM 'always' rejected", parseHHMM("always") === null);
  ok("parseHHMM '' rejected", parseHHMM("") === null);
  ok("parseHHMM null → null", parseHHMM(null) === null);

  // --- FAFF-364: a malformed until resolves to a null ceiling + until_invalid ---
  // (the L4 spend/time-governor consequence — spendTimeCeilingSet lives in the
  // factory/lights-out region and is exercised there, in lightsOutSelftest, per
  // the governance→factory direction invariant this region must not cross).
  const eBadUntil = envelopeFrom({}, { until: "garbage" });
  ok("malformed --until → ceilings.until null, until_invalid names the raw value",
    eBadUntil.ceilings.until === null && eBadUntil.until_invalid === "garbage");
  const eGoodUntil = envelopeFrom({}, { until: "06:00" });
  ok("well-formed --until → ceilings.until set, until_invalid null",
    eGoodUntil.ceilings.until === "06:00" && eGoodUntil.until_invalid === null);
  const eEmptyUntil = envelopeFrom({}, { until: "" });
  ok("--until '' takes the malformed branch (flagged garbage is loud)",
    eEmptyUntil.ceilings.until === null && eEmptyUntil.until_invalid === "");

  // --- computeBudgetState: per-dimension breach + outcome ---
  const env3 = envelopeFrom({ budget: { max_attempts: 3, at_ceiling: "stop" } }, {});
  const s1 = computeBudgetState(env3, { now_epoch: NOW, attempts: 3, tokens: 0 }, "transcript");
  ok("max_attempts breached at ceiling → stop", s1.breached.length === 1 && s1.breached[0] === "max_attempts" && s1.outcome === "stop");
  const s2 = computeBudgetState(env3, { now_epoch: NOW, attempts: 2, tokens: 0 }, "transcript");
  ok("below ceiling → not breached, outcome none", s2.breached.length === 0 && s2.outcome === "none");
  const envTok = envelopeFrom({ budget: { tokens: 100000, at_ceiling: "escalate" } }, {});
  const s3 = computeBudgetState(envTok, { now_epoch: NOW, attempts: 0, tokens: 150000 }, "transcript");
  ok("tokens breached → escalate, source transcript", s3.breached[0] === "tokens" && s3.outcome === "escalate" && s3.tokens_source === "transcript");
  const s3e = computeBudgetState(envTok, { now_epoch: NOW, attempts: 0, tokens: 150000 }, "estimate");
  ok("estimate source preserved", s3e.tokens_source === "estimate");
  const envUntil = envelopeFrom({ budget: { until: "11:00" } }, {});
  const s4 = computeBudgetState(envUntil, { now_epoch: NOW, until_epoch: NOW - 1000, attempts: 0, tokens: 0 }, "transcript");
  ok("until breached when now >= until-epoch", s4.breached[0] === "until" && s4.outcome === "stop");
  const s4b = computeBudgetState(envUntil, { now_epoch: NOW, until_epoch: NOW + 1000, attempts: 0, tokens: 0 }, "transcript");
  ok("until not breached when now < until-epoch", s4b.breached.length === 0);
  const envCost = envelopeFrom({ budget: { cost: 4 } }, {}); // FAFF-446: breach math is price-source agnostic
  const s5 = computeBudgetState(envCost, { now_epoch: NOW, attempts: 0, tokens: 0, cost: 5 }, "transcript");
  ok("cost breached → stop", s5.breached[0] === "cost");
  const envMulti = envelopeFrom({ budget: { max_attempts: 1, tokens: 10, at_ceiling: "stop" } }, {});
  const s6 = computeBudgetState(envMulti, { now_epoch: NOW, attempts: 5, tokens: 99 }, "transcript");
  ok("multiple dims breach together", s6.breached.includes("max_attempts") && s6.breached.includes("tokens"));

  // --- FAFF-502: transcriptBaseDir cwd encoding pins Claude Code's projects-dir convention ---
  // Encoder maps EXACTLY '/' and '.' → '-'; hyphens and alphanumerics are preserved verbatim.
  // Slash-only encoding (the bug) computed `-…-.faff-…` for a dotted worktree cwd while the real
  // on-disk dir is `-…--faff-…`, so existsSync failed → every metering consumer false-degraded to
  // estimate. These assertions lock the pinned classes so a re-degrade fails a fixture, not silently.
  const encEnv = { HOME: "/Users/x" };
  // Dotted worktree cwd → the `.faff` segment collapses to `--faff` (the double-dash the bug missed).
  ok("transcriptBaseDir encodes dotted worktree cwd with '.' → '-' (--faff)",
    transcriptBaseDir("/Users/x/.faff/worktrees/repo/branch", encEnv)
      === path.join("/Users/x/.claude", "projects", "-Users-x--faff-worktrees-repo-branch"));
  // No-dot main-checkout cwd stays byte-identical to the pre-fix output (slash-only regime).
  ok("transcriptBaseDir encodes no-dot main-checkout cwd unchanged (main-checkout parity)",
    transcriptBaseDir("/Users/x/workspace/repo", encEnv)
      === path.join("/Users/x/.claude", "projects", "-Users-x-workspace-repo"));
  // Captured-real-dir pin: a genuine ~/.claude/projects dir name from this machine's live corpus.
  // Source cwd → on-disk dir name, verbatim. Documents the pinned character class ('/' and '.' → '-',
  // hyphens/alphanumerics preserved) — a future Claude Code convention change is caught HERE.
  const realCwd = "/Users/shftwst/.faff/worktrees/faff/faff-16-architecture-decision-records-adrs-durable-cross-slice";
  const realDir = "-Users-shftwst--faff-worktrees-faff-faff-16-architecture-decision-records-adrs-durable-cross-slice";
  ok("transcriptBaseDir reproduces a captured real ~/.claude/projects dir name (encoder pin)",
    transcriptBaseDir(realCwd, { HOME: "/Users/shftwst" })
      === path.join("/Users/shftwst/.claude", "projects", realDir));

  // --- attemptsFromLedger: dispatched outcomes count, routed-out/unreached don't ---
  ok("attempts excludes routed-out/unreached", attemptsFromLedger({
    admitted: ["A", "B", "C", "D"],
    outcomes: { A: "shipped", B: "parked", C: "routed-out", D: "unreached-budget" },
  }) === 2);
  ok("attempts falls back to admitted when no outcomes", attemptsFromLedger({ admitted: ["A", "B"], outcomes: {} }) === 2);

  // --- childOwningSession: attribution helper (FAFF-229) — pure, tmpdir only ---
  const cd = fs.mkdtempSync(path.join(os.tmpdir(), "faff-budget-self-"));
  const wj = (name, lines) => { const p = path.join(cd, name); fs.writeFileSync(p, lines.join("\n")); return p; };
  try {
    const owned = wj("agent-mine.jsonl", [JSON.stringify({ sessionId: "sid-1", message: { usage: { input_tokens: 1 } } })]);
    ok("childOwningSession reads first-record sessionId", childOwningSession(owned) === "sid-1");
    const skip = wj("agent-skip.jsonl", ["", "not json", JSON.stringify({ noSession: true }), JSON.stringify({ sessionId: "sid-2" })]);
    ok("childOwningSession skips blank/unparseable/no-sessionId lines", childOwningSession(skip) === "sid-2");
    const none = wj("agent-none.jsonl", [JSON.stringify({ message: { usage: { input_tokens: 9 } } }), JSON.stringify({ sessionId: "" })]);
    ok("childOwningSession → null when no record carries a non-empty sessionId", childOwningSession(none) === null);
    ok("childOwningSession → null on unreadable file (no crash)", childOwningSession(path.join(cd, "does-not-exist.jsonl")) === null);
  } finally { fs.rmSync(cd, { recursive: true, force: true }); }

  // --- resolveBudgetNow: hermetic clock seam (FAFF-302) — twin of resolveSentryNow ---
  const mkGet = (m) => (f) => (f in m ? m[f] : null);
  ok("resolveBudgetNow defaults to Date.now() when no flag", (() => {
    const before = Date.now(); const r = resolveBudgetNow(mkGet({})); const after = Date.now();
    return !r.error && r.now_ms >= before && r.now_ms <= after;
  })());
  ok("resolveBudgetNow --now-ms pins the epoch", resolveBudgetNow(mkGet({ "--now-ms": "1750000000000" })).now_ms === 1750000000000);
  ok("resolveBudgetNow --now-ms > --now precedence", resolveBudgetNow(mkGet({ "--now-ms": "1750000000000", "--now": "2026-06-23T15:00:00Z" })).now_ms === 1750000000000);
  ok("resolveBudgetNow --now ISO resolves", resolveBudgetNow(mkGet({ "--now": "2026-06-23T15:00:00Z" })).now_ms === Date.parse("2026-06-23T15:00:00Z"));
  ok("resolveBudgetNow unparseable --now-ms → error (no silent fall-through)", !!resolveBudgetNow(mkGet({ "--now-ms": "nope" })).error);
  ok("resolveBudgetNow unparseable --now → error", !!resolveBudgetNow(mkGet({ "--now": "not-a-date" })).error);

  // --- resolveLedgerOrFault: own-fault ≠ legitimately empty (FAFF-425) — guards
  // over-firing: a run genuinely absent must NOT be classed as a fault, and a run
  // present-but-unreadable (or explicitly named and gone) must NEVER be silently
  // coerced into that same empty/all-clear reading. ---
  const lfRoot = fs.mkdtempSync(path.join(os.tmpdir(), "faff-budget-ledgerfault-"));
  try {
    // legitimately empty: nothing requested, no runs at all under root.
    const lfEmpty = resolveLedgerOrFault(mkGet({}), lfRoot);
    ok("resolveLedgerOrFault: no run requested + none found → empty, not a fault", lfEmpty.empty === true && !lfEmpty.fault);

    // explicit --run-dir named but its ledger is absent → own-fault, NEVER falls
    // back to latestRunDir (the "quietly blind" failure this closes).
    const lfMissing = path.join(lfRoot, "does-not-exist");
    const lfMissingRes = resolveLedgerOrFault(mkGet({ "--run-dir": lfMissing }), lfRoot);
    ok("resolveLedgerOrFault: explicit --run-dir with absent ledger → fault (no fallback)",
      !!lfMissingRes.fault && !lfMissingRes.empty && /explicit run named but its ledger is absent/.test(lfMissingRes.fault));

    // present-but-corrupt ledger → own-fault, names the path + parse error.
    const lfCorrupt = path.join(lfRoot, ".faff", "runs", "run-corrupt");
    fs.mkdirSync(lfCorrupt, { recursive: true });
    fs.writeFileSync(path.join(lfCorrupt, "run-ledger.json"), "{ not json");
    const lfCorruptRes = resolveLedgerOrFault(mkGet({ "--run-dir": lfCorrupt }), lfRoot);
    ok("resolveLedgerOrFault: present-but-corrupt ledger → fault, names the run dir",
      !!lfCorruptRes.fault && lfCorruptRes.runDir === lfCorrupt && /ledger unreadable/.test(lfCorruptRes.fault));

    // a clean, readable ledger at the latest run → the happy path, distinct from fault/empty.
    const lfGoodDir = path.join(lfRoot, ".faff", "runs", "run-good");
    fs.mkdirSync(lfGoodDir, { recursive: true });
    fs.writeFileSync(path.join(lfGoodDir, "run-ledger.json"), JSON.stringify({ run_id: "run-good" }));
    fs.rmSync(lfCorrupt, { recursive: true, force: true }); // remove the corrupt dir so latestRunDir picks the clean one
    const lfGoodRes = resolveLedgerOrFault(mkGet({}), lfRoot);
    ok("resolveLedgerOrFault: readable latest ledger → happy path, not fault/empty",
      !lfGoodRes.fault && !lfGoodRes.empty && lfGoodRes.ledger.run_id === "run-good");
  } finally { fs.rmSync(lfRoot, { recursive: true, force: true }); }

  // --- FAFF-427: moved price-map primitives (from economics.js) live here now ---
  ok("PRICE_PER_MTOK seeds the shipped models", PRICE_PER_MTOK["claude-opus-4-8"].input === 5);
  ok("economicsPriceForModel known model", (() => { const p = economicsPriceForModel("claude-sonnet-4-6", PRICE_PER_MTOK); return p.input === 3 && p.cache_read === 0.3; })());
  ok("economicsPriceForModel dated-suffix strip", JSON.stringify(economicsPriceForModel("claude-opus-4-8-20260101", PRICE_PER_MTOK)) === JSON.stringify(economicsPriceForModel("claude-opus-4-8", PRICE_PER_MTOK)));
  ok("economicsPriceForModel unknown model → null", economicsPriceForModel("mystery-model", PRICE_PER_MTOK) === null);
  // --- FAFF-1199: current-generation rows priced at the confirmed published rates ---
  ok("economicsPriceForModel claude-opus-5-5 → 4/20/5/8/0.2", (() => { const p = economicsPriceForModel("claude-opus-5-5", PRICE_PER_MTOK); return p.input === 4 && p.output === 20 && p.cache_write_5m === 5 && p.cache_write_1h === 8 && p.cache_read === 0.2; })());
  ok("economicsPriceForModel claude-sonnet-5-5 → 2/10/2.5/4/0.1", (() => { const p = economicsPriceForModel("claude-sonnet-5-5", PRICE_PER_MTOK); return p.input === 2 && p.output === 10 && p.cache_write_5m === 2.5 && p.cache_write_1h === 4 && p.cache_read === 0.1; })());
  ok("economicsPriceForModel claude-fable-5-1 → 10/50/12.5/20/0.25", (() => { const p = economicsPriceForModel("claude-fable-5-1", PRICE_PER_MTOK); return p.input === 10 && p.output === 50 && p.cache_write_5m === 12.5 && p.cache_write_1h === 20 && p.cache_read === 0.25; })());
  const pm427 = resolveEconomicsPriceMap({ budget: { price_per_mtok_by_model: { "claude-opus-4-8": { input: 99, output: 99, cache_write_5m: 99, cache_write_1h: 99, cache_read: 99 } } } });
  ok("resolveEconomicsPriceMap: config override wins per-model, built-ins retained", pm427["claude-opus-4-8"].input === 99 && pm427["claude-sonnet-4-6"].input === 3);
  ok("resolveEconomicsPriceMap: no override → built-in map (identity)", resolveEconomicsPriceMap({}) === PRICE_PER_MTOK);

  // --- FAFF-579 item E: price-table freshness nudge — non-failing, `now`-injected ---
  const freshAtAnchor = priceFreshnessNudge(Date.parse(PRICE_TABLE_AS_OF));
  ok("priceFreshnessNudge: at the anchor date itself → not stale, no message", freshAtAnchor.stale === false && freshAtAnchor.message === null);
  const staleWell = Date.parse(PRICE_TABLE_AS_OF) + (STALENESS_THRESHOLD_DAYS + 1) * 24 * 3600 * 1000;
  const stalePastThreshold = priceFreshnessNudge(staleWell);
  ok("priceFreshnessNudge: more than the threshold past the anchor → stale, warn message present",
    stalePastThreshold.stale === true && typeof stalePastThreshold.message === "string" && stalePastThreshold.message.includes("PRICE_TABLE_AS_OF"));
  // Surface (never fail on) the LIVE freshness state for this run's injected `now` —
  // a real `faff budget --selftest` invocation gets a genuinely current advisory.
  const liveNudge = priceFreshnessNudge(now);
  if (liveNudge.stale) console.log(`[warn] ${liveNudge.message}`);
  ok("priceFreshnessNudge never fails the selftest regardless of live staleness", true);

  // --- FAFF-427: conservativePriceRow / priceModelClassSums (fail-safe unpriced pricing) ---
  const consRow = conservativePriceRow(PRICE_PER_MTOK);
  ok("conservativePriceRow: max per-class rate across the map", consRow.input === 10 && consRow.output === 50 && consRow.cache_write_5m === 12.5 && consRow.cache_write_1h === 20 && consRow.cache_read === 1.0);
  const priced1 = priceModelClassSums(new Map([["claude-sonnet-4-6", { input: 1_000_000, output: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0 }]]), PRICE_PER_MTOK);
  ok("priceModelClassSums: known model priced at its own rate, no unpriced", Math.abs(priced1.cost - 3) < 1e-9 && priced1.unpriced_models.length === 0);
  const priced2 = priceModelClassSums(new Map([["totally-unknown-model", { input: 1_000_000, output: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0 }]]), PRICE_PER_MTOK);
  ok("priceModelClassSums: unknown model priced at the CONSERVATIVE (costliest) rate, named as unpriced", Math.abs(priced2.cost - 10) < 1e-9 && priced2.unpriced_models[0] === "totally-unknown-model");
  const priced3 = priceModelClassSums({}, PRICE_PER_MTOK);
  ok("priceModelClassSums: empty by-model map → cost 0, no unpriced", priced3.cost === 0 && priced3.unpriced_models.length === 0);

  // --- FAFF-964: TTL-split cache-write pricing (5m 1.25x, 1h 2x; residual → 1h) ---
  ok("PRICE_PER_MTOK opus carries both cache-write rates (5m 6.25, 1h 10)",
    PRICE_PER_MTOK["claude-opus-4-8"].cache_write_5m === 6.25 && PRICE_PER_MTOK["claude-opus-4-8"].cache_write_1h === 10);
  ok("economicsPriceForModel returns both cache-write rates",
    (() => { const p = economicsPriceForModel("claude-opus-4-8", PRICE_PER_MTOK); return p.cache_write_5m === 6.25 && p.cache_write_1h === 10; })());
  // A 1h write is priced at 2x input ($10 / MTok for opus), a 5m write at 1.25x ($6.25).
  const price1h = priceModelClassSums(new Map([["claude-opus-4-8", { input: 0, output: 0, cache_write_5m: 0, cache_write_1h: 1_000_000, cache_read: 0 }]]), PRICE_PER_MTOK);
  ok("priceModelClassSums: 1h write priced at 2x input ($10), not 1.25x", Math.abs(price1h.cost - 10) < 1e-9);
  const price5m = priceModelClassSums(new Map([["claude-opus-4-8", { input: 0, output: 0, cache_write_5m: 1_000_000, cache_write_1h: 0, cache_read: 0 }]]), PRICE_PER_MTOK);
  ok("priceModelClassSums: 5m write priced at 1.25x input ($6.25)", Math.abs(price5m.cost - 6.25) < 1e-9);
  // classCountsFromUsage: mixed ephemeral split, residual zero, parity holds.
  const ccMixed = classCountsFromUsage({ input_tokens: 3, output_tokens: 1, cache_read_input_tokens: 9, cache_creation_input_tokens: 300, cache_creation: { ephemeral_5m_input_tokens: 100, ephemeral_1h_input_tokens: 200 } });
  ok("classCountsFromUsage: reads ephemeral split (5m 100, 1h 200), residual 0",
    ccMixed.cache_write_5m === 100 && ccMixed.cache_write_1h === 200);
  ok("classCountsFromUsage: parity — cache_write_5m + cache_write_1h == max(ephem sum, aggregate)",
    ccMixed.cache_write_5m + ccMixed.cache_write_1h === Math.max(300, 300));
  // Aggregate-only usage (no ephemeral sub-fields) → whole aggregate routes to 1h.
  const ccAgg = classCountsFromUsage({ input_tokens: 0, cache_creation_input_tokens: 300 });
  ok("classCountsFromUsage: aggregate-only routes whole aggregate → cache_write_1h (residual policy)",
    ccAgg.cache_write_5m === 0 && ccAgg.cache_write_1h === 300);
  const priceAgg = priceModelClassSums(new Map([["claude-opus-4-8", ccAgg]]), PRICE_PER_MTOK);
  ok("aggregate-only opus write priced at 2x via residual → 1h (300 tok → 300/1e6 * $10)", Math.abs(priceAgg.cost - (300 / 1_000_000) * 10) < 1e-9);
  // Partial sub-field: only 1h reported, aggregate larger → residual → 1h; parity holds.
  const ccPartial = classCountsFromUsage({ cache_creation_input_tokens: 500, cache_creation: { ephemeral_1h_input_tokens: 200 } });
  ok("classCountsFromUsage: partial sub-field + residual both land in 1h (parity)",
    ccPartial.cache_write_5m === 0 && ccPartial.cache_write_1h === 500);
  // Sub-fields exceed aggregate (malformed): sub-fields win, residual clamps to 0.
  const ccMalformed = classCountsFromUsage({ cache_creation_input_tokens: 100, cache_creation: { ephemeral_5m_input_tokens: 80, ephemeral_1h_input_tokens: 90 } });
  ok("classCountsFromUsage: sub-fields-exceed-aggregate → sub-fields win, residual clamped 0",
    ccMalformed.cache_write_5m === 80 && ccMalformed.cache_write_1h === 90);
  // Non-finite / absent → all zero, no throw.
  const ccEmpty = classCountsFromUsage({ input_tokens: "x", cache_creation_input_tokens: NaN });
  ok("classCountsFromUsage: non-finite coerced to 0, no throw",
    ccEmpty.input === 0 && ccEmpty.cache_write_5m === 0 && ccEmpty.cache_write_1h === 0);
  // routeUnknownTtlWrite: residual → 1h; negatives/non-finite clamp to 0.
  ok("routeUnknownTtlWrite: residual routes entirely to 1h",
    routeUnknownTtlWrite(50).cache_write_1h === 50 && routeUnknownTtlWrite(50).cache_write_5m === 0);
  ok("routeUnknownTtlWrite: negative/non-finite → 0",
    routeUnknownTtlWrite(-5).cache_write_1h === 0 && routeUnknownTtlWrite(NaN).cache_write_1h === 0);
  // readEngineSpend back-compat: a legacy bare-`cache_write` record is routed to 1h, never dropped.
  const bcd = fs.mkdtempSync(path.join(os.tmpdir(), "faff-budget-backcompat-"));
  try {
    appendEngineSpend(bcd, { ts: "t", engine: "seat", model: "gpt-5-codex", input: 10, output: 5, cache_read: 2, cache_write: 40 });
    const bc = readEngineSpend(bcd);
    ok("readEngineSpend: legacy bare cache_write routed to cache_write_1h (no dropped spend)",
      bc.totals.cache_write_1h === 40 && bc.totals.cache_write_5m === 0 && bc.by_model.get("gpt-5-codex").cache_write_1h === 40);
  } finally { fs.rmSync(bcd, { recursive: true, force: true }); }
  // Transcript parity across mixed TTL records: class sum == scalar total (FAFF-229/408 invariant).
  const ptd = fs.mkdtempSync(path.join(os.tmpdir(), "faff-budget-parity-"));
  try {
    const pf = path.join(ptd, "mix.jsonl");
    fs.writeFileSync(pf, [
      JSON.stringify({ message: { model: "claude-opus-4-8", usage: { input_tokens: 100, output_tokens: 10, cache_read_input_tokens: 1000, cache_creation_input_tokens: 300, cache_creation: { ephemeral_5m_input_tokens: 100, ephemeral_1h_input_tokens: 200 } } } }),
      JSON.stringify({ message: { model: "claude-sonnet-4-6", usage: { input_tokens: 50, cache_creation_input_tokens: 80 } } }),  // aggregate-only → 1h
    ].join("\n"));
    const bc2 = sumTranscriptFileByClass(pf);
    ok("FAFF-964 parity: mixed + aggregate-only transcript, class sum == scalar total",
      bc2.input + bc2.output + bc2.cache_write_5m + bc2.cache_write_1h + bc2.cache_read === sumTranscriptFile(pf));
    ok("FAFF-964: aggregate-only record's whole aggregate lands in cache_write_1h (80), mixed 5m 100 / 1h 200",
      bc2.cache_write_5m === 100 && bc2.cache_write_1h === 280);
  } finally { fs.rmSync(ptd, { recursive: true, force: true }); }

  // --- FAFF-427: sumTranscriptFileByModelClass — parity with sumTranscriptFileByClass ---
  const smcd = fs.mkdtempSync(path.join(os.tmpdir(), "faff-budget-modelclass-"));
  try {
    const mf = path.join(smcd, "mixed.jsonl");
    fs.writeFileSync(mf, [
      JSON.stringify({ message: { model: "claude-opus-4-8", usage: { input_tokens: 100, output_tokens: 10, cache_creation_input_tokens: 5, cache_read_input_tokens: 1000 } } }),
      JSON.stringify({ message: { model: "claude-sonnet-4-6", usage: { input_tokens: 50, output_tokens: 5 } } }),
      JSON.stringify({ usage: { input_tokens: 7 } }),   // no message.model at all → "unknown" bucket
      "not json — skipped",
    ].join("\n"));
    const byModelClass = sumTranscriptFileByModelClass(mf);
    const byClassDirect = sumTranscriptFileByClass(mf);
    ok("sumTranscriptFileByClass delegates to sumTranscriptFileByModelClass (byte-identical totals)",
      JSON.stringify(byModelClass.by_class) === JSON.stringify(byClassDirect));
    ok("sumTranscriptFileByModelClass: by_class equals the sum over by_model (parity)", (() => {
      const summed = { input: 0, output: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0 };
      for (const counts of byModelClass.by_model.values()) for (const cls of TOKEN_DELTA_CLASSES) summed[cls] += counts[cls];
      return JSON.stringify(summed) === JSON.stringify(byModelClass.by_class);
    })());
    ok("sumTranscriptFileByModelClass: buckets by model id, defaults to 'unknown'",
      byModelClass.by_model.has("claude-opus-4-8") && byModelClass.by_model.has("claude-sonnet-4-6") && byModelClass.by_model.has("unknown")
      && byModelClass.by_model.get("unknown").input === 7);
    ok("sumTranscriptFileByModelClass: unreadable file → empty accumulators, no throw",
      (() => { const r = sumTranscriptFileByModelClass(path.join(smcd, "nope.jsonl")); return r.by_class.input === 0 && r.by_model.size === 0; })());
  } finally { fs.rmSync(smcd, { recursive: true, force: true }); }

  // --- FAFF-427: envelopeFromLedger derives `pricing` for a pre-change ledger ---
  const elNoPricing = envelopeFromLedger({ ceilings: { cost: 5, tokens: null, until: null, max_attempts: null }, at_ceiling: "stop", price_per_mtok: 0 }, {}, {});
  ok("envelopeFromLedger: legacy record (no `pricing` field), price_per_mtok=0 → derives pricing:map", elNoPricing.pricing === "map");
  const elNoPricingFlat = envelopeFromLedger({ ceilings: { cost: 5, tokens: null, until: null, max_attempts: null }, at_ceiling: "stop", price_per_mtok: 7 }, {}, {});
  ok("envelopeFromLedger: legacy record, price_per_mtok>0 → derives pricing:flat", elNoPricingFlat.pricing === "flat" && elNoPricingFlat.price_per_mtok === 7);
  const elWithPricing = envelopeFromLedger({ ceilings: { cost: 5, tokens: null, until: null, max_attempts: null }, at_ceiling: "stop", price_per_mtok: 0, pricing: "map" }, {}, {});
  ok("envelopeFromLedger: a recorded `pricing` field is honoured verbatim", elWithPricing.pricing === "map");

  // --- FAFF-604: the engine-spend source + the telemetry seam ------------------
  const esd = fs.mkdtempSync(path.join(os.tmpdir(), "faff-budget-enginespend-"));
  try {
    const empty = readEngineSpend(esd);
    ok("readEngineSpend: no file → zeros, never an error (the common transcript-only case)",
      empty.records === 0 && empty.totals.input === 0 && empty.malformed === 0);
    ok("readEngineSpend: a null run dir → zeros, never a throw", readEngineSpend(null).records === 0);

    appendEngineSpend(esd, { ts: "t", engine: "seat", provider: "codex", model: "gpt-5-codex", source: "exec-json-events", input: 100, output: 50, cache_read: 10, cache_write: 0 });
    appendEngineSpend(esd, { ts: "t", engine: "seat", provider: "codex", model: "gpt-5-codex", source: "exec-json-events", input: 5, output: 5, cache_read: 0, cache_write: 0 });
    const two = readEngineSpend(esd);
    ok("appendEngineSpend/readEngineSpend: records accumulate per class and per model",
      two.records === 2 && two.totals.input === 105 && two.totals.output === 55 && two.totals.cache_read === 10
      && two.by_model.get("gpt-5-codex").input === 105);
    ok("readEngineSpend: the engine names are carried for labelling", two.engines.length === 1 && two.engines[0] === "seat");
    // FAFF-705: the additive joint by_model_effort aggregation. The two effort-less records
    // above fold under the "(none)" effort key; by_model/totals stay byte-for-byte unchanged.
    ok("readEngineSpend: by_model_effort folds effort-less records under (none)",
      two.by_model_effort instanceof Map && two.by_model_effort.get("gpt-5-codex (none)").input === 105
      && two.by_model.get("gpt-5-codex").input === 105);
    const esd2 = fs.mkdtempSync(path.join(os.tmpdir(), "faff-budget-effort-"));
    try {
      appendEngineSpend(esd2, { ts: "t", engine: "seat", provider: "codex", model: "gpt-5-codex", source: "exec-json-events", effort: "high", input: 100, output: 0, cache_read: 0, cache_write: 0 });
      appendEngineSpend(esd2, { ts: "t", engine: "seat", provider: "codex", model: "gpt-5-codex", source: "exec-json-events", effort: "medium", input: 40, output: 0, cache_read: 0, cache_write: 0 });
      const e = readEngineSpend(esd2);
      ok("readEngineSpend: by_model_effort keys carry model AND effort, priced-per-cell ready",
        e.by_model_effort.get("gpt-5-codex high").input === 100
        && e.by_model_effort.get("gpt-5-codex medium").input === 40
        && e.by_model.get("gpt-5-codex").input === 140);
    } finally { fs.rmSync(esd2, { recursive: true, force: true }); }

    fs.appendFileSync(engineSpendPath(esd), "{not json\n", "utf8");
    const withBad = readEngineSpend(esd);
    ok("readEngineSpend: a malformed line is SKIPPED and counted, never fatal (partial-write safety)",
      withBad.records === 2 && withBad.malformed === 1 && withBad.totals.input === 105);

    // FAFF-640: by_day — additive, day-then-model nesting. The two records above
    // carry ts:"t" (unparseable), so both land in "unknown"; totals reconcile.
    ok("readEngineSpend: by_day is present and reconciles to by_model/totals for a ts-less run",
      withBad.by_day instanceof Map && withBad.by_day.has("unknown")
      && withBad.by_day.get("unknown").get("gpt-5-codex").input === 105
      && withBad.by_day.get("unknown").get("gpt-5-codex").output === 55);
  } finally { fs.rmSync(esd, { recursive: true, force: true }); }

  // FAFF-640: readEngineSpend by_day with real timestamps — a day present only in
  // engine spend gets its own row, and by_day totals equal by_model equals totals
  // (the CONSTRAINT in the spec's record shape).
  const esdDay = fs.mkdtempSync(path.join(os.tmpdir(), "faff-budget-enginespend-day-"));
  try {
    appendEngineSpend(esdDay, { ts: "2026-08-01T10:00:00.000Z", engine: "seat", model: "gpt-5-codex", input: 30, output: 10, cache_read: 0, cache_write: 0 });
    appendEngineSpend(esdDay, { ts: "2026-08-02T09:00:00.000Z", engine: "seat", model: "gpt-5-codex", input: 7, output: 3, cache_read: 0, cache_write: 0 });
    appendEngineSpend(esdDay, { ts: "not-a-timestamp", engine: "seat", model: "claude-opus-4-8", input: 1, output: 1, cache_read: 0, cache_write: 0 });
    const byDayResult = readEngineSpend(esdDay);
    ok("readEngineSpend: distinct YYYY-MM-DD prefixes bucket into their own day rows",
      byDayResult.by_day.get("2026-08-01").get("gpt-5-codex").input === 30
      && byDayResult.by_day.get("2026-08-02").get("gpt-5-codex").input === 7);
    ok("readEngineSpend: a missing/unparseable ts lands in \"unknown\", still counted",
      byDayResult.by_day.get("unknown").get("claude-opus-4-8").input === 1);
    const sumByDay = { input: 0, output: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0 };
    for (const dm of byDayResult.by_day.values()) {
      for (const counts of dm.values()) for (const cls of TOKEN_DELTA_CLASSES) sumByDay[cls] += counts[cls];
    }
    const sumByModel = { input: 0, output: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0 };
    for (const counts of byDayResult.by_model.values()) for (const cls of TOKEN_DELTA_CLASSES) sumByModel[cls] += counts[cls];
    ok("readEngineSpend: by_day totals equal by_model totals equal totals (CONSTRAINT)",
      TOKEN_DELTA_CLASSES.every((cls) => sumByDay[cls] === sumByModel[cls] && sumByModel[cls] === byDayResult.totals[cls]));
  } finally { fs.rmSync(esdDay, { recursive: true, force: true }); }

  // measureRunSpend — the combining layer itself
  {
    const mrd = fs.mkdtempSync(path.join(os.tmpdir(), "faff-budget-mrs-"));
    try {
      appendEngineSpend(mrd, { engine: "seat", model: "gpt-5-codex", input: 60, output: 40, cache_read: 0, cache_write: 0 });
      // No session id → the transcript half degrades to estimate; the engine half
      // still measures, which is the whole point of the union.
      const m = measureRunSpend({ cwd: mrd, env: {}, runStartMs: null, runDir: mrd, unmeteredEngines: [] });
      ok("measureRunSpend: unions both sources into totals/by_model",
        m.totals.input === 60 && m.totals.output === 40 && m.by_model.get("gpt-5-codex").input === 60);
      ok("measureRunSpend: tokens_source keeps its TRANSCRIPT-side meaning",
        m.tokens_source === "estimate");
      ok("measureRunSpend: sources label names only the sources that contributed",
        m.sources.length === 1 && m.sources[0].source === "exec-json-events" && m.sources[0].tokens === 100);
      ok("measureRunSpend: a fully metered fleet reports no unmetered engines",
        m.unmetered_engines.length === 0);
      const mLocal = measureRunSpend({ cwd: mrd, env: {}, runStartMs: null, runDir: mrd, unmeteredEngines: ["lan"] });
      ok("measureRunSpend: the caller-supplied unmetered list is carried through verbatim",
        mLocal.unmetered_engines.join(",") === "lan");
      ok("measureRunSpend: an absent unmetered list degrades to empty, never a throw",
        measureRunSpend({ cwd: mrd, env: {}, runStartMs: null, runDir: mrd }).unmetered_engines.length === 0);
    } finally { fs.rmSync(mrd, { recursive: true, force: true }); }
  }

  // envelope — the waiver list
  ok("envelopeFrom: budget.allow_unmetered parses to a name list",
    envelopeFrom({ budget: { cost: 25, allow_unmetered: ["lan", "other"] } }, {}).allow_unmetered.join(",") === "lan,other");
  ok("envelopeFrom: absent allow_unmetered → empty list (never a vacuous waiver)",
    envelopeFrom({ budget: { cost: 25 } }, {}).allow_unmetered.length === 0);
  ok("envelopeFrom: a scalar allow_unmetered is accepted as a one-name list",
    envelopeFrom({ budget: { allow_unmetered: "lan" } }, {}).allow_unmetered.join(",") === "lan");

  console.log(`\nRESULT: ${fail ? "FAIL" : "PASS"} (${checks} checks, ${fail} failed)`);
  return fail ? 1 : 0;
}


module.exports = { NATIVE_RESPONSE_METER, nativeResponseId, readMeteredTranscript, AT_CEILING_OUTCOMES, BUDGET_NON_ATTEMPT_OUTCOMES, BUDGET_TOKEN_USAGE_KEYS, ENGINE_SPEND_FILENAME, PRICE_PER_MTOK, TOKEN_CLASS_FROM_USAGE, TOKEN_DELTA_CLASSES, UNKNOWN_TTL_WRITE_CLASS, appendEngineSpend, attemptsFromLedger, budgetCheckForRun, budgetSelftest, byModelClassTotal, childOwningSession, classCountsFromUsage, closeSpanDeltaByModel, closedSessionsSpend, cmdBudget, cmdBudgetBaseline, computeBudgetState, conservativePriceRow, currentOpenSpan, economicsPriceForModel, engineSpendPath, envelopeFrom, envelopeFromLedger, measureRunSpend, measureTokens, measureTokensByClass, measureTokensByModelClass, parseHHMM, priceModelClassSums, readEngineSpend, readGovernanceConfig, resolveBudgetNow, resolveEconomicsPriceMap, resolveUntil, resolveUntilDeadline, routeUnknownTtlWrite, runOrigin, ownedChildTranscriptFiles, sessionOwnedTranscriptFiles, sumTranscriptFile, sumTranscriptFileByClass, sumTranscriptFileByModelClass, transcriptBaseDir, untilToEpoch, untilToEpochAtOffset, utcOffsetField };
