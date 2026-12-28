// ===========================================================================
// === region:factory — backends — FAFF-523: shared model/provider/auth backend ===
// config namespace. A top-level `backends:` map (name -> Backend record) that
// generalizes the top-level `engines:` map: every entry carries the same core
// fields (provider/model/host/api_key_env/reasoning_off/timeout) PLUS two new
// first-class dimensions — `auth: subscription-seat|api-key|none` and
// `egress: local|external` — so a consumer can be referenced by NAME from
// anywhere (a slot occupant, a dispatch.<lane>.model, a fallback chain), and a
// residency-sensitive consumer can fail closed rather than silently egress.
// `engines:` entries fold into this namespace at load (collision = hard
// error); `engine:<name>` keeps resolving against the MERGED namespace
// (config.js's resolveEngineForLane/validateEngineRef call into here).
// FAFF-481 (ADR-0092): `auth: subscription-seat` MAY carry an optional
// `seat_token_env` handle — the env var naming a HEADLESS seat token (the
// claude-box long-lived token / an openai-compatible seat). Absent, the seat
// still binds to the ambient interactive session (codex login / the Claude
// Code session — the 2026-07-16 ADR-0076 default). The handle is what lets a
// non-codex seat admit off the interactive harness; codex needs none (its
// login travels with the CLI). The value is an env var NAME, never the secret
// (ADR-0067).
// ===========================================================================

const { dig } = require("./shared-infra");

function present(v) { return v !== null && v !== undefined && v !== ""; }

// The full Backend field set a normalized entry carries (beyond `name`).
const BACKEND_RECORD_KEYS = [
  "provider", "model", "host", "bin_path", "auth", "api_key_env", "seat_token_env", "egress", "reasoning_off", "reasoning_effort", "reasoning_extra", "timeout", "first_byte_timeout",
  "telemetry", "operation_deadline_secs", "context_window",
];

// FAFF-1039: PURE — normalise an operator-declared token window to "positive integer, or absent".
// A non-positive, non-numeric, or unparseable value reads as absent (window-unbounded, today's
// behaviour) rather than erroring: a malformed knob must never break review dispatch, only fail to
// narrow it. Floors a fractional value rather than rejecting it, so `1.31072e5` is usable.
function positiveWindow(v) {
  if (!present(v)) return undefined;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined;
}

const AUTH_VALUES = ["subscription-seat", "api-key", "none"];
const EGRESS_VALUES = ["local", "external"];
// FAFF-873: the config-vocabulary set a per-backend reasoning_effort value must
// belong to — faff's own five-tier effort vocabulary (EFFORT_LEVELS_WITH_INHERIT minus the
// lane-only `inherit` sentinel, which is never a per-backend value). This is
// CONFIG-VOCABULARY validation only — never a model-capability check; a wire-legal
// token sent to a model that ignores it is a no-op, not an error.
const REASONING_EFFORT_VALUES = ["low", "medium", "high", "xhigh", "max"];
// FAFF-604: where this backend's SPEND can be read. `transcript-jsonl` is the
// Claude Code transcript path budget/economics have always walked;
// `exec-json-events` is the usage carried on a spawned child's own JSONL event
// stream; `none` says the spend is unobservable — the value that makes a dollar
// ceiling REFUSE rather than read the engine as free.
const TELEMETRY_VALUES = ["transcript-jsonl", "exec-json-events", "none"];

// PURE: derive `auth` when not explicitly set (explicit value always wins —
// callers only invoke this on an absent/unset raw auth). Mirrors the spec's
// deriveAuth procedure exactly: api_key_env present -> api-key; keyless
// anthropic -> subscription-seat (binds to the ambient interactive session,
// no handle field); keyless codex -> subscription-seat (FAFF-593: the ChatGPT
// seat travels with the codex CLI's own login state, not the harness); else none.
function deriveAuth(b) {
  if (present(b.api_key_env)) return "api-key";
  const provider = String(b.provider || "").toLowerCase();
  if (provider === "anthropic" || provider === "codex") return "subscription-seat";
  return "none";
}

// PURE: derive `telemetry` when not explicitly set (explicit value always wins —
// callers only invoke this on an absent/unset raw telemetry). Mirrors deriveAuth's
// shape: an anthropic backend's spend lands in the Claude Code transcript; a codex
// backend's lands on its own `codex exec --json` event stream; every other family
// has no spend source faff can read today, so it derives `none` — the honest
// default, which refuses a dollar ceiling rather than counting the engine as free.
function deriveTelemetry(b) {
  const provider = String(b.provider || "").toLowerCase();
  if (provider === "anthropic") return "transcript-jsonl";
  if (provider === "codex") return "exec-json-events";
  return "none";
}

// PURE: classify a host as local (loopback / RFC1918 / tailscale *.ts.net) or
// external (any public host) — mirrors the spec's deriveEgress procedure. A
// missing/unparsable host derives "external" — the conservative choice: an
// unknown host must never be silently treated as safe-local (the residency
// check runs BEFORE the host-presence check, so this is the value that
// governs a requires:local refusal for an as-yet-unrealizable backend too).
function deriveEgress(b) {
  const raw = String(b.host || "");
  if (!raw) return "external";
  let hostname = raw;
  try { hostname = new URL(raw).hostname; } catch { /* not a valid URL — fall through, test the raw string */ }
  if (/^(localhost|127\.0\.0\.1|::1|\[::1\])$/i.test(hostname)) return "local";
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname)) return "local";
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(hostname)) return "local";
  if (/^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(hostname)) return "local";
  // `.ts.net` (Tailscale MagicDNS) is classified `local` BY POLICY, not by
  // accident: a tailnet is a private overlay network, and `ts.net` itself is
  // a Tailscale-controlled, non-publicly-registrable suffix — an attacker
  // cannot stand up an arbitrary `evil.ts.net` the way they could register
  // an arbitrary public domain. This is an intended trust boundary, not a
  // residency leak; see checkRealizable's fresh re-derivation below for why
  // an EXPLICIT `egress: local` claim on a genuinely public host still can't
  // ride on this classification.
  if (/\.ts\.net$/i.test(hostname)) return "local";
  return "external";
}

// PURE: the three CONSTRAINT rules from the Backend record (spec §3) — each
// auth value ties to exactly one token source. Returns null | a named error.
function validateBackendConstraints(name, b) {
  if (!AUTH_VALUES.includes(b.auth)) {
    return `backends.${name}: invalid auth "${b.auth}" — legal set: ${AUTH_VALUES.join(" | ")}`;
  }
  if (!EGRESS_VALUES.includes(b.egress)) {
    return `backends.${name}: invalid egress "${b.egress}" — legal set: ${EGRESS_VALUES.join(" | ")}`;
  }
  if (b.auth === "api-key" && !present(b.api_key_env)) {
    return `backends.${name}: auth: api-key requires api_key_env`;
  }
  if (b.auth === "api-key" && present(b.seat_token_env)) {
    return `backends.${name}: auth: api-key must not carry seat_token_env (a metered key uses api_key_env; the seat handle is for auth: subscription-seat only, FAFF-481)`;
  }
  // FAFF-481 (ADR-0092): api_key_env stays the api-key mode's handle and is
  // never valid on a seat; seat_token_env is the subscription-seat's OPTIONAL
  // headless handle (absent ⇒ ambient session — codex login / the Claude Code
  // session). This reopens FAFF-523's "no handle field" deferral: a seat may
  // now carry a token handle, but only via seat_token_env, never api_key_env.
  if (b.auth === "subscription-seat" && present(b.api_key_env)) {
    return `backends.${name}: auth: subscription-seat must not carry api_key_env (a seat is not a metered key; use seat_token_env for a headless seat handle, FAFF-481)`;
  }
  if (b.auth === "none" && present(b.api_key_env)) {
    return `backends.${name}: auth: none must not carry api_key_env`;
  }
  if (b.auth === "none" && present(b.seat_token_env)) {
    return `backends.${name}: auth: none must not carry seat_token_env`;
  }
  // FAFF-604: telemetry is a CLOSED enum with family-capability constraints — a
  // backend may not CLAIM a spend source its family cannot physically serve
  // (only anthropic writes a Claude Code transcript; only codex emits an exec
  // event stream). `none` is legal everywhere: it is the safe universal claim.
  // Caught here, at normalize time, rather than at spend-read time — where the
  // symptom would be a silently missing contribution instead of a named fault.
  if (!TELEMETRY_VALUES.includes(b.telemetry)) {
    return `backends.${name}: invalid telemetry "${b.telemetry}" — legal set: ${TELEMETRY_VALUES.join(" | ")}`;
  }
  const provider = String(b.provider || "").toLowerCase();
  if (b.telemetry === "transcript-jsonl" && provider !== "anthropic") {
    return `backends.${name}: telemetry: transcript-jsonl requires provider anthropic (only the Claude Code transcript carries that spend); provider is "${b.provider}"`;
  }
  if (b.telemetry === "exec-json-events" && provider !== "codex") {
    return `backends.${name}: telemetry: exec-json-events requires provider codex (only a codex exec child emits that event stream); provider is "${b.provider}"`;
  }
  // FAFF-873: reasoning_effort is an OPTIONAL closed-enum scalar (sibling of the
  // auth/egress/telemetry checks above) — config-vocabulary validation only, never
  // a model-capability check. Absent is legal (the field is fully optional); a
  // config that also sets reasoning_off:true is legal too (precedence, not a
  // conflict — resolved at emit time in review-call.mjs, not validated here).
  if (present(b.reasoning_effort) && !REASONING_EFFORT_VALUES.includes(b.reasoning_effort)) {
    return `backends.${name}: invalid reasoning_effort "${b.reasoning_effort}" — legal set: ${REASONING_EFFORT_VALUES.join(" | ")}`;
  }
  return null;
}

// PURE: normalize one raw config-shaped record into a Backend. Applies
// auth/egress derivation (explicit value always wins) and validates the
// constraints. Deliberately does NOT require provider/model/host presence —
// an empty host makes a backend merely unrealizable (checkRealizable), not a
// normalize-time error; the engine-lane consumer enforces its own stricter
// presence requirement at its own boundary (config.js's validateEngineRef).
function normalizeBackend(name, raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { error: `backends.${name}: not a valid backend record` };
  }
  const b = { name };
  b.provider = present(raw.provider) ? String(raw.provider) : undefined;
  b.model = present(raw.model) ? String(raw.model) : undefined;
  b.host = present(raw.host) ? String(raw.host) : undefined;
  b.bin_path = present(raw.bin_path) ? String(raw.bin_path) : undefined;
  b.api_key_env = present(raw.api_key_env) ? String(raw.api_key_env) : undefined;
  b.seat_token_env = present(raw.seat_token_env) ? String(raw.seat_token_env) : undefined;
  b.reasoning_off = raw.reasoning_off === true ? true : undefined;
  b.reasoning_effort = present(raw.reasoning_effort) ? String(raw.reasoning_effort) : undefined;
  // FAFF-918: carry the per-backend reasoning_extra object through the refs path too. FAFF-914
  // added it to BACKEND_RECORD_KEYS but never copied it here, so a refs-resolved backend silently
  // dropped it and the passthrough only worked via the inline `backends:` array form. Object value
  // (validated downstream by mergeReasoningExtra's allowlist), so no String() coercion.
  b.reasoning_extra = present(raw.reasoning_extra) ? raw.reasoning_extra : undefined;
  b.timeout = present(raw.timeout) ? Number(raw.timeout) : undefined;
  b.first_byte_timeout = present(raw.first_byte_timeout) ? Number(raw.first_byte_timeout) : undefined;
  // FAFF-1039: the per-backend context window the review preflight sizes the shared prefix against.
  // THIS assignment is what actually copies the value on the refs path — the only gate that matters
  // here. BACKEND_RECORD_KEYS is NOT a second gate on this path: its sole consumer is the
  // `faff backends resolve --json` printer below, so it governs visibility, not survival. (Declaring
  // without copying is the silent-drop bug the FAFF-918 note above records: FAFF-914 declared
  // reasoning_extra and never copied it here, so a refs-resolved backend lost it.) Normalised at the
  // boundary, so every downstream reader sees a positive integer or nothing at all.
  b.context_window = positiveWindow(raw.context_window);
  // FAFF-877: the shared supervisor's TOTAL operation-budget override (seconds) — distinct
  // from `timeout` above (connection/request only). Resolved to a 3600s default downstream
  // in config.js's resolveEngineForLane, not here (normalize only carries the raw override).
  b.operation_deadline_secs = present(raw.operation_deadline_secs) ? Number(raw.operation_deadline_secs) : undefined;
  b.auth = present(raw.auth) ? String(raw.auth) : deriveAuth(b);
  b.telemetry = present(raw.telemetry) ? String(raw.telemetry) : deriveTelemetry(b);
  const egressExplicit = present(raw.egress);
  b.egress = egressExplicit ? String(raw.egress) : deriveEgress(b);
  b._egress_explicit = egressExplicit; // internal marker — the derived-egress config-check guard only

  const err = validateBackendConstraints(name, b);
  if (err) return { error: err };
  return { backend: b };
}

// FAFF-604: the engine backends this run's fleet can reach, resolved from the
// `engine:<name>` values on the dispatch.* lanes (the only place a config points a
// lane at a backend). Returns the resolved Backend records, so a caller can read
// each one's declared telemetry source.
//
// Lives HERE, in the factory region, because it is a fact about backends —
// governance (budget.js) may never require this module (ADR-0042's require-graph
// direction invariant), so the governance side is HANDED the resolved answer
// rather than reaching for it. The dispatch shell, which is exempt by design, is
// where the two regions meet for `budget check`.
function fleetEngineBackends(cfg) {
  const lanes = dig(cfg, "dispatch");
  if (!lanes || typeof lanes !== "object" || Array.isArray(lanes)) return [];
  const refs = [];
  const walk = (node) => {
    for (const v of Object.values(node)) {
      if (typeof v === "string" && v.startsWith("engine:")) {
        const n = v.slice("engine:".length).trim();
        if (n && !refs.includes(n)) refs.push(n);
      } else if (v && typeof v === "object" && !Array.isArray(v)) walk(v);
    }
  };
  walk(lanes);
  if (!refs.length) return [];
  const merged = mergeBackendsNamespace(cfg);
  if (merged.error) return [];
  return refs.map((n) => merged.backends[n]).filter(Boolean);
}

// The fleet engines whose spend is UNOBSERVABLE (`telemetry: none`) and which
// the budget block has not explicitly waived. This is the set that makes a
// dollar ceiling refuse: counting them as zero would report "under budget" on
// a figure that never saw their spend at all.
function unmeteredFleetEngines(cfg, allowUnmetered) {
  const allow = new Set(Array.isArray(allowUnmetered) ? allowUnmetered.map(String) : []);
  return fleetEngineBackends(cfg)
    .filter((b) => b.telemetry === "none" && !allow.has(b.name))
    .map((b) => b.name);
}


// PURE: fold the top-level `engines:` map into `backends:` at load (spec §4
// "Load-time merge + normalize"). A name present in BOTH is a hard error
// (ambiguous reference, never last-wins). Every entry — from either source —
// is normalized (derivation + constraint validation) so callers see one
// canonical shape regardless of which block it was declared under. Returns
// { backends: {name: Backend} } | { error }.
function mergeBackendsNamespace(cfg) {
  const backendsRaw = dig(cfg, "backends");
  const enginesRaw = dig(cfg, "engines");
  const backendsBlock = (backendsRaw && typeof backendsRaw === "object" && !Array.isArray(backendsRaw)) ? backendsRaw : {};
  const enginesBlock = (enginesRaw && typeof enginesRaw === "object" && !Array.isArray(enginesRaw)) ? enginesRaw : {};

  const collisions = Object.keys(enginesBlock).filter((k) => Object.prototype.hasOwnProperty.call(backendsBlock, k));
  if (collisions.length > 0) {
    return { error: `engines:/backends: name collision at merge — declared in BOTH blocks: ${collisions.join(", ")} (rename one; never last-wins)` };
  }

  const merged = {};
  for (const name of Object.keys(backendsBlock)) {
    const res = normalizeBackend(name, backendsBlock[name]);
    if (res.error) return { error: res.error };
    merged[name] = res.backend;
  }
  for (const name of Object.keys(enginesBlock)) {
    const res = normalizeBackend(name, enginesBlock[name]);
    if (res.error) return { error: res.error };
    merged[name] = res.backend;
  }
  return { backends: merged };
}

// PURE: resolve an ordered list of backend NAMES against the merged
// namespace, preserving order (index 0 = first-served, no "primary" —
// FAFF-261's flip). An unknown name hard-fails — fail loud, never a silent
// skip (spec §4 "Reference resolution").
function resolveBackendRefs(cfg, refs) {
  const merged = mergeBackendsNamespace(cfg);
  if (merged.error) return { error: merged.error };
  const chain = [];
  for (const name of refs) {
    const b = merged.backends[name];
    if (!b) {
      const configured = Object.keys(merged.backends);
      return { error: `unknown backend: ${name} — configured backends: ${configured.length ? configured.join(", ") : "(none)"}` };
    }
    chain.push(b);
  }
  return { chain };
}

// The single harness value the CLI passes today (spec §7 Assumptions: "the
// harness axis ... is fixed to the single value the CLI passes today"). The
// harness-varying half of the model x harness matrix (design/portable-
// runtime.md) lands with FAFF-395's `faff run` spine; v1 only needs enough of
// the matrix to gate `subscription-seat` to the interactive session it
// actually exists on.
// FAFF-483: harness identity now LIVES in harness.js (which owns the seam
// register). backends.js is a CONSUMER of harness identity, not its owner, so it
// requires and re-exports CURRENT_HARNESS unchanged — a pure move, no value or
// signature change, keeping this module's existing export name/position. harness.js
// requires only argv + shared-infra at load, so this introduces no load-time cycle.
const { CURRENT_HARNESS } = require("./harness");

// PURE: (harness, provider, auth) admission. The Anthropic subscription-seat
// only exists on the interactive/claude-code harness (the ambient session IS
// the seat); the codex seat travels with the codex CLI's own login state
// ($CODEX_HOME/auth.json), independent of the harness faff runs on, so it
// admits everywhere (FAFF-593). api-key and none are harness-agnostic
// direct-transport auth modes.
function portableMatrixAdmits(harness, provider, auth, seatTokenEnv) {
  if (auth === "subscription-seat") {
    if (String(provider || "").toLowerCase() === "codex") return true;
    // FAFF-481 (ADR-0092): a seat carrying a HEADLESS handle (seat_token_env)
    // authenticates from an env token, so it admits on ANY harness — the
    // amendment to ADR-0076's ambient-session-only binding. A handle-less seat
    // still binds to the interactive session (the ambient session IS the seat).
    if (present(seatTokenEnv)) return true;
    return harness === CURRENT_HARNESS;
  }
  if (auth === "api-key" || auth === "none") return true;
  return false;
}

// The documented `consumer.requires` vocabulary (spec §3): "local", alias
// "no-egress". A CLOSED enum — checkRealizable/backendsConfigCheckFindings
// must fail loud on anything else present-but-unrecognized (a typo like
// "locla"/"Local"/a trailing space must never silently disable the
// residency gate — see checkRealizable below).
const RESIDENCY_REQUIRED_VALUES = ["local", "no-egress"];

// PURE: run-start realizability — fail closed (spec §4 "Run-start
// realizability", the security surface). `consumer` is a BackendReferenceList
// shape: { refs: [name...], requires?: "local", deadline?: N }. Residency is
// checked per-ENTRY and absolute (any egressing ref in a requires:local chain
// refuses, before host/matrix realizability is even considered); host/matrix
// realizability is checked per-CHAIN (>=1 served ref admits; zero -> refuse).
function checkRealizable(cfg, consumer, harness) {
  const h = harness || CURRENT_HARNESS;
  const resolved = resolveBackendRefs(cfg, (consumer && consumer.refs) || []);
  if (resolved.error) return { refuse: true, reason: resolved.error };

  // consumer.requires is a CLOSED enum, validated fail-closed: a present but
  // unrecognized value must surface a hard/needs-human refusal, never a
  // silent skip of the residency gate (that would fail OPEN on a typo).
  const requiresRaw = consumer && consumer.requires;
  let residencyRequired = false;
  if (present(requiresRaw)) {
    if (RESIDENCY_REQUIRED_VALUES.includes(requiresRaw)) {
      residencyRequired = true;
    } else {
      return {
        refuse: true,
        needsHuman: true,
        reason: `unrecognized consumer.requires "${requiresRaw}" — legal set: ${RESIDENCY_REQUIRED_VALUES.join(" | ")}. A misspelled residency constraint is never silently skipped: fix the value or the residency gate would not engage.`,
      };
    }
  }

  let realizableCount = 0;
  for (const b of resolved.chain) {
    // Re-derive egress at CHECK time (spec §4's PROCEDURE literally calls
    // deriveEgress(b) here) instead of trusting the stored/normalized
    // b.egress. deriveEgress is purely host-based, so this closes the
    // "explicit egress: local lie on a public host slips through" gap: a
    // backend can set egress: local explicitly (and that explicit value
    // still wins for the STORED field / config-check guard / resolve
    // output), but the residency GATE never takes that claim on faith — it
    // re-checks the actual host every time.
    if (residencyRequired && deriveEgress(b) === "external") {
      return { refuse: true, reason: `residency-violation: ${b.name} egresses` };
    }
    // Host presence gates realizability for the HTTP families only: a codex
    // backend has no host by construction (FAFF-593) — its binary's existence
    // is a dispatch-time fact, not a config-time one, so realizability for
    // codex is matrix admission alone.
    if (String(b.provider || "").toLowerCase() !== "codex" && !present(b.host)) continue;
    if (!portableMatrixAdmits(h, b.provider, b.auth, b.seat_token_env)) continue;
    realizableCount++;
  }
  if (realizableCount === 0) return { refuse: true, reason: "chain-unrealizable" };
  return { ok: true };
}

// PURE: where a resolved Backend's token comes from — the DONE-listed
// "auth: api-key resolves to the named env var; auth: subscription-seat
// resolves to the ambient interactive session (no handle)" behaviour.
function resolveTokenSource(b) {
  if (b.auth === "api-key") return { source: "env", env: b.api_key_env || null };
  if (b.auth === "subscription-seat") {
    // FAFF-481 (ADR-0092): a seat with a headless handle resolves to that env
    // var (the claude-box token / an openai-compatible seat token); a
    // handle-less seat is the ambient session (codex login / the Claude Code
    // session), unchanged. Same {source:"env", env} shape as api-key so a
    // consumer reads one field regardless of which auth mode named the token.
    if (present(b.seat_token_env)) return { source: "env", env: b.seat_token_env };
    return { source: "ambient-session" };
  }
  return { source: "none" };
}

// PURE: `faff config check`'s derived-egress residency-soundness guard (spec
// DONE list). Scans the one reference-list consumer the spec names today
// (adversarial's refs:+requires:) for a requires:local chain
// that leans on a DERIVED (not explicit) egress:local classification — a
// convenience default is not the residency guarantee's asserted basis.
// Also surfaces a namespace-level merge error (e.g. a name collision) as a
// finding, so it is visible without invoking any specific consumer.
function backendsConfigCheckFindings(cfg) {
  const findings = [];
  const merged = mergeBackendsNamespace(cfg);
  if (merged.error) {
    const severity = /name collision/.test(merged.error) ? "error" : "warn";
    findings.push({ severity, surface: "backends", message: merged.error });
    return findings;
  }
  // FAFF-604: a `budget.allow_unmetered` entry naming a backend that no longer
  // exists is a DEAD waiver — it silently protects nothing, and the operator who
  // wrote it believes a ceiling is waived when it is not. A warn (not an error):
  // a renamed backend must not brick the config, but the stale name should be
  // visible in the one place a human actually reads config posture.
  const allowUnmetered = dig(cfg, "budget.allow_unmetered");
  if (Array.isArray(allowUnmetered)) {
    for (const raw of allowUnmetered) {
      const name = String(raw).trim();
      if (name === "" || merged.backends[name]) continue;
      findings.push({
        severity: "warn",
        surface: "budget.allow_unmetered",
        message: `budget.allow_unmetered names "${name}", which is not a configured backend — the waiver is dead (it protects nothing). Remove it, or fix the name to match a backends: entry.`,
      });
    }
  }
  const adv = dig(cfg, "adversarial");
  if (adv && typeof adv === "object" && !Array.isArray(adv) && present(adv.requires)) {
    // FAFF-870: the residency gate is a SINGLE global `adversarial.requires`, but
    // refs lists can now live per-consumer (`adversarial.<consumer>.refs`) as well
    // as in the shared `adversarial.refs`. Collect every refs list under the block
    // — the shared one plus each per-consumer sub-block (a plain object carrying a
    // `refs` array; this naturally skips the reserved scalar/array fields host /
    // timeout / refs / backends / fallbacks) — and check each name against the one
    // global `requires`. Without this, a per-consumer chain leaning on a derived
    // egress: local would be invisible to the config-check residency guard.
    const refsLists = [];
    if (Array.isArray(adv.refs)) refsLists.push({ surface: "adversarial.refs", names: adv.refs });
    for (const k of Object.keys(adv)) {
      const sub = adv[k];
      if (sub && typeof sub === "object" && !Array.isArray(sub) && Array.isArray(sub.refs)) {
        refsLists.push({ surface: `adversarial.${k}.refs`, names: sub.refs });
      }
    }
    if (refsLists.length > 0) {
      if (!RESIDENCY_REQUIRED_VALUES.includes(adv.requires)) {
        // Same fail-closed enum as checkRealizable: an unrecognized requires:
        // value must surface loudly here too — this is the config-check path a
        // human actually reads, and a silently-skipped residency gate is
        // exactly the failure a typo like "locla"/"Local" would otherwise hide.
        // Surfaced once, globally (the requires: value is global).
        findings.push({
          severity: "error",
          surface: "adversarial.requires",
          message: `adversarial.requires: unrecognized value "${adv.requires}" — legal set: ${RESIDENCY_REQUIRED_VALUES.join(" | ")}. Not silently skipped: fix the typo, or the residency gate never engages for this consumer.`,
        });
      } else {
        for (const list of refsLists) {
          for (const name of list.names) {
            const b = merged.backends[name];
            if (b && b.egress === "local" && !b._egress_explicit) {
              findings.push({
                severity: "warn",
                surface: `${list.surface}[${name}]`,
                message: `backend "${name}" is admitted into a requires: local chain on a DERIVED (not explicit) egress: local classification — set egress: local explicitly on backends.${name} so the residency guarantee is asserted against an explicit value, not a convenience default.`,
              });
            }
          }
        }
      }
    }
  }
  return findings;
}

const { parseArgs, usageError } = require("./argv");
const BACKENDS_SPEC = { flags: {
  "--json": { arity: 0 },
  "--refs": { arity: 1 }, "--requires": { arity: 1 }, "--harness": { arity: 1 }, "--root": { arity: 1 },
}, positionals: { min: 0, max: 1, name: "verb" } };

function cmdBackends(args) {
  const { findRoot } = require("./shared-infra");
  const { loadConfig } = require("./config");
  const { values, positionals, errors } = parseArgs(args, BACKENDS_SPEC);
  if (errors.length) return usageError(errors, "usage: faff backends <resolve|realizable> --refs a,b,c [--requires local] [--harness NAME] [--json] [--root DIR]");
  const sub = positionals[0];
  const json = !!values["--json"];
  const get = (f) => (values[f] === undefined ? null : values[f]);
  const root = get("--root") || findRoot();
  const [cfg] = loadConfig(root);

  if (sub === "resolve") {
    const refsArg = get("--refs");
    const refs = refsArg ? refsArg.split(",").map((s) => s.trim()).filter(Boolean) : [];
    const res = resolveBackendRefs(cfg, refs);
    if (res.error) { process.stderr.write(`faff backends resolve: ${res.error}\n`); return 2; }
    console.log(JSON.stringify(res.chain.map((b) => {
      const out = {};
      for (const k of BACKEND_RECORD_KEYS) if (b[k] !== undefined) out[k] = b[k];
      out.name = b.name;
      return out;
    })));
    return 0;
  }

  if (sub === "realizable") {
    const refsArg = get("--refs");
    const refs = refsArg ? refsArg.split(",").map((s) => s.trim()).filter(Boolean) : [];
    const requires = get("--requires") || undefined;
    const harness = get("--harness") || undefined;
    const res = checkRealizable(cfg, { refs, requires }, harness);
    if (json) { console.log(JSON.stringify(res)); }
    else if (res.ok) { console.log("ok: realizable"); }
    else { console.log(`refuse: ${res.reason}`); }
    return res.ok ? 0 : 1;
  }

  process.stderr.write("usage: faff backends <resolve|realizable> --refs a,b,c [--requires local] [--harness NAME] [--json] [--root DIR]\n");
  return 2;
}

module.exports = {
  AUTH_VALUES, BACKEND_RECORD_KEYS, CURRENT_HARNESS, EGRESS_VALUES, REASONING_EFFORT_VALUES, RESIDENCY_REQUIRED_VALUES,
  TELEMETRY_VALUES,
  backendsConfigCheckFindings, checkRealizable, cmdBackends,
  deriveAuth, deriveEgress, deriveTelemetry, fleetEngineBackends, mergeBackendsNamespace, normalizeBackend,
  unmeteredFleetEngines,
  portableMatrixAdmits, resolveBackendRefs, resolveTokenSource, validateBackendConstraints,
};
