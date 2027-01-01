// ===========================================================================
// === region:governance — profiles — FAFF-362: profile vocabulary tables (delivery profile = faff's dialect) ===
//
// The governance profile separates generic machinery from delivery vocabulary:
// the three governance engines (runcheck / events / sentry) are already generic
// MACHINERY — a completeness check, an envelope validator, a set of derailment
// predicates. What ties them to faff is not structure but the CLOSED WORD-LISTS
// they compare against (terminal states, event types, sentry trigger/outcome
// strings). This module single-sources every one of those word-lists into ONE
// `DELIVERY_PROFILE` constant the three engines read via a threaded, DEFAULTED
// `profile` parameter — never three separate lists, never a literal reappearing
// inside a predicate body.
//
// Byte-identical invariant: DELIVERY_PROFILE *is* today's exact vocabulary. Every
// existing runcheck/events/sentry selftest + external test file passes UNCHANGED
// when no override is set (the default path). A `SECOND_PROFILE` synthetic
// fixture (disjoint vocabulary, test-only) proves the engines actually READ the
// profile rather than staying hardcoded — see `profilesSelftest` below.
//
// FAFF-447: `sentry.thresholds` gains a fifth key, `estimate_metering_exposure_
// secs` — the run-elapsed window (seconds) an L4 run may spend on estimate-only
// budget metering before sentry's `budget-metering-degraded` predicate trips.
// Additive to the closed threshold vocabulary (`PROFILE_SENTRY_THRESHOLD_KEYS`),
// so every profile (DELIVERY_PROFILE, SECOND_PROFILE, and any future override
// file) must declare it — `validateProfileShape` enforces this like every other
// threshold key, never a silently-optional fifth.
//
// Profiles are pure closed-vocab DATA — the design-doc guard: a leaf is a string,
// a finite number, an array of strings, or a flat object of those; no functions,
// no regexes, no conditional/nested-policy shape. `validateProfileShape` is the
// mechanical enforcement of that guard, checked against the ONE declared Profile
// record shape below (not a fully generic recursive JSON-shape check — the
// profile has one fixed schema, and anything deeper/other than it is refused).
//
// Override + no-silent-fallback: `activeProfile(env)` resolves `$FAFF_GOVERNANCE_
// PROFILE` (unset -> DELIVERY_PROFILE) and THROWS a `GovernanceProfileError` on a
// missing/malformed/shape-invalid override file — never a silent revert to
// delivery. bin/faff's main() dispatch catches that one error type and converts
// it to a loud stderr line + exit 2, uniformly for every governance command (see
// the try/catch around `handler(rest)` in bin/faff) — a misconfigured dialect
// must never masquerade as faff's.
// ===========================================================================

const fs = require("node:fs");
const { RUN_HEARTBEAT_STALE_SECS_DEFAULT } = require("./shared-infra");

// The delivery profile (profile #1) — today's exact literals, byte-for-byte.
// terminal_states (6, runcheck's outcome vocabulary) and ledger_outcomes (7,
// events' — adds "claimed-by-peer") are DELIBERATELY two distinct keys, not one
// unified list: unifying them would change what runcheck or events accepts,
// which is a behaviour change masquerading as cleanup (see the spec's design
// decision). issue_scoped_types / outcome_required_types are membership LISTS
// (data), replacing what used to be inline `type === "issue-outcome"`-shaped
// conditionals in events.js — the closed-vocab guard in data form.
//
// NOTE: EFFORT_LEVELS and QUALITY_GATE_CATCHES (events.js) are separate, later
// vocabularies (FAFF-415/418 reasoning-effort + quality-gate tags) — not part of
// the "terminal states / event types / sentry thresholds" this ticket rehomes,
// so they deliberately stay put, mirroring the ticket's budget/economics
// out-of-scope carve.
const DELIVERY_PROFILE = {
  // FAFF-594: "parked-window" is the terminal state for an admitted issue whose
  // remainder was held by a global 5h budget.window breach (at_ceiling:
  // park-until-window-reset) — parallel to "unreached-budget" (the dollar/
  // attempts/until backstops' non-dispatch terminal), so runcheck's dangling
  // check (admitted issue with no terminal outcome) does not flag it.
  terminal_states: ["shipped", "pr-open", "parked", "errored", "routed-out", "unreached-budget", "superseded", "parked-window"],
  event_phases: ["run", "tidy", "prep", "build", "plot"],
  event_types: [
    "run-start", "run-end", "tidy-done", "issue-admitted", "prep-start", "prep-done",
    "build-start", "issue-outcome", "discovered-scope-filed", "budget-checkpoint", "park",
    "sentry-checkpoint",
    "corrective-authored", "corrective-consumed",
    "containment-check",
    // FAFF-539: the `faff self-intake --record` verdict binding — the same detective
    // recording parity as containment-check, for the outward-self-intake gate.
    "self-intake-check",
    // FAFF-527: one run-scoped event per L4 re-entry (epoch, prior_state, skipped_shipped,
    // rebuilt_coarse) — continues the SAME run_id's seq stream, never a second run-start.
    "run-resume",
    // FAFF-896: one run-scoped event per same-session release of an unworked resume claim —
    // the resumecheck Stop hook stamps owner.status running→aborted-resumable at a no-work
    // turn-exit and appends this (data.{released_from,to,reason}). Run-scoped like run-resume
    // (NOT issue-scoped, carries no ledger outcome), so it stays out of issue_scoped_types /
    // outcome_required_types / sentry.progress.forward_types (parity with run-resume).
    "run-claim-abandoned",
    // FAFF-993: one run-scoped event per git-only Unpark (data.{issue,cause_class,via,ledger_cleared,
    // ledger_note,cited_input_ref,prev_fingerprint,new_fingerprint}). The autonomous seam appends it to
    // its OWN run's events.jsonl; the interactive seam records the same fields to its prep log instead.
    // Run-scoped like run-resume (NOT issue-scoped, carries no ledger outcome), so it stays out of
    // issue_scoped_types / outcome_required_types / sentry.progress.forward_types (parity with run-resume).
    "park-reconsidered",
    // FAFF-564: one run-scoped event per run-ledger.json write (data.ledger_sha256 =
    // SHA-256 of the post-write ledger bytes, always CLI-computed) — how the mutable
    // ledger's history joins the events tamper-evidence chain. Emitted by
    // atomicWriteLedger's fold (every CLI-side writer) and the prose-layer note rule.
    "ledger-write",
    // FAFF-700: the dispatch-CLAIM event — one per subagent-cluster fan-out, emitted
    // BEFORE the children run. Deliberately NOT in issue_scoped_types (a fan-out is
    // run-scoped, not tied to one issue — the audit's own reader clusters span the
    // whole run). `faff audit` recomputes it from the child agent-*.jsonl transcripts
    // this run owns, so a "we isolated N children" claim is checkable, not taken on
    // faith (the FAFF-694 opaque-fan-out finding this closes).
    "agent-dispatch",
    // FAFF-386: the andon's OWN additive vocabulary member — a sentry trip, emitted
    // by the orchestrator the checkpoint it first observes `faff sentry check`
    // returning `tripped:true` (`data` carries the sentry `verdicts` + `intervention`,
    // FAFF-386 spec §3). Distinct from the existing `sentry-checkpoint` (emitted on
    // EVERY consult, tripped or not) — this one exists so `faff andon pump` can
    // classify a trip without re-deriving it from a second source. NOT issue-scoped
    // (a trip is run-scoped, mirroring `sentry-checkpoint`).
    "sentry-trip",
    // FAFF-819: emitted by `faff bundle publish` when a DISTRIBUTING bundle_store occupant's
    // backing store is unreachable — advisory only (the run continues locally; see
    // publishBundle's own doc comment). Never emitted by the default local occupant, which
    // never returns store_unavailable. Not issue-scoped: a run-close boundary publish has no
    // single issue; the boundary identity travels in `data` instead.
    "bundle-store-unavailable",
    // FAFF-821: the decision-capture observation — one per replayed decision-kernel consult
    // (next/eligible/tier/run-done/queue-state/regions), recording the normalised inputs the
    // kernel saw, the action the harness actually took, and a computed coverage class. Read-only
    // instrumentation, gated off by default (capture.decision_kernel); see decision-capture.js.
    "decision-capture",
    // FAFF-956: the decision-capture action marker — the orchestrator's actual downstream
    // action, joined to a base decision-capture record by correlation id. Issue-scoped like
    // the base record (a run-level marker supplies the `__run__` sentinel). See
    // decision-capture.js's `action` verb.
    "decision-capture-action",
    // FAFF-1213: the run-level runner-identity evidence record — which GitHub identity
    // (runner-credential vs ambient human) faff's gh calls acted under, recorded in the
    // hash-chained events.jsonl so mintIssueAnchor freezes it into the committed, head-sha-
    // pinned anchor Gate 1 (FAFF-1182) trusts. Run-scoped (no issue), so NOT in
    // issue_scoped_types / outcome_required_types.
    "runner-identity",
    // FAFF-1277: appended by `faff evidence write review-verdict --terminal-only` before it writes a
    // review-verdict.json whose earlier rounds were not recorded, so a file edit alone cannot hide
    // the missing history. Issue-scoped (data.{issue,writer}).
    "evidence-terminal-only",
    // FAFF-1476: appended by `faff evidence write human-only-acs` after it writes human-only-acs.json,
    // carrying the SHA-256 of the exact bytes written. Issue-scoped (data.{issue,sha256}).
    "human-only-acs-stamp",
    // FAFF-1510: appended by `faff review-acceptance record` (FAFF-1500) after it writes review-acceptance.json,
    // carrying the SHA-256 of the exact bytes written. Issue-scoped (data.{issue,sha256}).
    "review-acceptance-stamp",
    // FAFF-1620: appended by the ratification writer (FAFF-1624) after it writes ac-exception-ratification.json,
    // carrying the SHA-256 of the exact bytes written. Issue-scoped (data.{issue,sha256}).
    "ac-exception-ratification-stamp",
  ],
  issue_scoped_types: [
    "issue-admitted", "prep-start", "prep-done", "build-start", "issue-outcome", "park",
    "corrective-authored", "corrective-consumed", "containment-check", "self-intake-check",
    // FAFF-821: a decision-capture record is about one work item — `issue` is required.
    "decision-capture",
    // FAFF-956: the action marker is about the same work item as its base record; a
    // run-level marker supplies the `__run__` sentinel so `issue` is always present.
    "decision-capture-action",
    "evidence-terminal-only",
    "human-only-acs-stamp",
    "review-acceptance-stamp",
    "ac-exception-ratification-stamp",
  ],
  outcome_required_types: ["issue-outcome"],
  ledger_outcomes: ["shipped", "pr-open", "parked", "errored", "routed-out", "unreached-budget", "claimed-by-peer", "superseded", "parked-window"],
  // FAFF-1347: the anchor-scope classifier's two single-sourced lists. `run_subject_sentinels`
  // is the set of literal `issue` values a run-level subject writes (the `__run__` sentinel);
  // `run_level_decision_kernels` is the set of `data.kernel` names that legitimately carry that
  // sentinel (so an unattributable row cannot spoof run-scope by claiming the sentinel string).
  // OPTIONAL top-level keys (NOT in PROFILE_TOP_ARRAY_KEYS): an override profile that predates
  // them still validates, and the classifier reads DELIVERY_PROFILE's value for an omitted key.
  run_subject_sentinels: ["__run__"],
  run_level_decision_kernels: ["queue-state", "run-start", "run-done", "run-outward"],
  sentry: {
    // stall_window_secs REFERENCES runcheck's RUN_HEARTBEAT_STALE_SECS_DEFAULT
    // (now sourced from shared-infra to break the require cycle) rather than
    // restating 900 — one source for the number, byte-identical.
    thresholds: {
      thrash_n: 3,
      failure_k: 3,
      stall_window_secs: RUN_HEARTBEAT_STALE_SECS_DEFAULT,
      run_elapsed_ceiling_secs: 14400,
      // FAFF-447: exposure window (run-elapsed seconds) an L4 run may spend on
      // estimate-only budget metering before `budget-metering-degraded` trips.
      estimate_metering_exposure_secs: 1800,
    },
    thrash: { start_type: "build-start", ship_type: "issue-outcome", ship_outcome: "shipped" },
    failure: { park_type: "park", outcome_type: "issue-outcome", errored_outcome: "errored" },
    // FAFF-847: the forward-progress-bearing event types `evalHeartbeatProgressMismatch`
    // (sentry.js) treats as genuine run movement — distinct from supervision-cadence
    // types ("sentry-checkpoint", "sentry-trip") that fire on every consult regardless
    // of progress and would defeat the signal if counted. Profile-driven, mirroring
    // sentry.thrash / sentry.failure, so the predicate embeds no literal event-type string.
    progress: {
      forward_types: [
        "build-start", "issue-outcome", "corrective-authored", "corrective-consumed",
        "ledger-write", "park", "issue-admitted",
      ],
    },
  },
};

// A synthetic, TEST-ONLY second profile with vocabulary DISJOINT from delivery's
// — the dialect-independence proof. A delivery fixture (type "build-start",
// outcome "shipped") must be REJECTED under this profile; this profile's own
// fixtures must be ACCEPTED; sentry's thrash predicate must trip at ITS thrash_n
// (5), not delivery's (3). See profilesSelftest / test/profiles.test.mjs.
const SECOND_PROFILE = {
  terminal_states: ["done", "open", "dropped"],
  event_phases: ["job"],
  event_types: ["job-start", "job-end", "job-outcome"],
  issue_scoped_types: ["job-start", "job-end", "job-outcome"],
  outcome_required_types: ["job-outcome"],
  ledger_outcomes: ["done", "open", "dropped", "aborted"],
  sentry: {
    thresholds: { thrash_n: 5, failure_k: 5, stall_window_secs: 600, run_elapsed_ceiling_secs: 7200, estimate_metering_exposure_secs: 300 },
    thrash: { start_type: "job-start", ship_type: "job-outcome", ship_outcome: "done" },
    failure: { park_type: "job-outcome", outcome_type: "job-outcome", errored_outcome: "aborted" },
    // FAFF-847: SECOND_PROFILE's own disjoint forward-progress set — the
    // dialect-independence proof extends to sentry.progress the same way it already
    // does for thrash/failure.
    progress: { forward_types: ["job-start", "job-outcome"] },
  },
};

function isFiniteNum(v) { return typeof v === "number" && Number.isFinite(v); }
function isArrOfStrings(v) { return Array.isArray(v) && v.every((x) => typeof x === "string"); }

// The one declared Profile record shape (§3 of the spec) — a FIXED schema, not a
// generic recursive JSON-shape check. Each field has a known expected primitive
// position; anything else there (an object where a number/string was wanted, an
// array containing non-strings, an unknown key) is the conditional/nested-policy
// smell the design-doc guard refuses. Returns an array of violation strings
// naming the offending leaf path (empty ⇒ shape-valid).
const PROFILE_TOP_ARRAY_KEYS = [
  "terminal_states", "event_phases", "event_types",
  "issue_scoped_types", "outcome_required_types", "ledger_outcomes",
];
// FAFF-1347: optional array-of-strings top-level keys. Unlike PROFILE_TOP_ARRAY_KEYS (every
// member REQUIRED — a missing one is a `missing required key` violation), these are checked ONLY
// when present, and must then be an array of strings. This is what lets an override profile that
// predates the keys validate clean (and `activeProfile` return it) rather than every governance
// command exiting 2 on a key the profile never heard of — while the anchor-scope classifier reads
// DELIVERY_PROFILE's value for the omitted key.
const PROFILE_TOP_OPTIONAL_ARRAY_KEYS = ["run_subject_sentinels", "run_level_decision_kernels"];
const PROFILE_SENTRY_THRESHOLD_KEYS = ["thrash_n", "failure_k", "stall_window_secs", "run_elapsed_ceiling_secs", "estimate_metering_exposure_secs"];
const PROFILE_SENTRY_THRASH_KEYS = ["start_type", "ship_type", "ship_outcome"];
const PROFILE_SENTRY_FAILURE_KEYS = ["park_type", "outcome_type", "errored_outcome"];
// FAFF-847: sentry.progress's one key — the forward-progress-bearing event-type list
// evalHeartbeatProgressMismatch reads (array-of-strings, mirroring the other
// PROFILE_TOP_ARRAY_KEYS shape, not the string-leaf shape of thrash/failure).
const PROFILE_SENTRY_PROGRESS_KEYS = ["forward_types"];

function validateProfileShape(p) {
  if (p === null || typeof p !== "object" || Array.isArray(p)) return ["profile must be a JSON object"];
  const v = [];
  const allowedTop = new Set([...PROFILE_TOP_ARRAY_KEYS, ...PROFILE_TOP_OPTIONAL_ARRAY_KEYS, "sentry"]);
  for (const k of Object.keys(p)) {
    if (!allowedTop.has(k)) v.push(`unknown top-level key '${k}' (closed vocabulary — not a declared profile field)`);
  }
  for (const k of PROFILE_TOP_ARRAY_KEYS) {
    if (!(k in p)) { v.push(`missing required key: ${k}`); continue; }
    if (!isArrOfStrings(p[k])) v.push(`${k}: must be an array of strings`);
  }
  // FAFF-1347: optional keys — checked only when present (an absent one is accepted).
  for (const k of PROFILE_TOP_OPTIONAL_ARRAY_KEYS) {
    if (k in p && !isArrOfStrings(p[k])) v.push(`${k}: must be an array of strings`);
  }
  if (!("sentry" in p)) { v.push("missing required key: sentry"); return v; }
  const s = p.sentry;
  if (s === null || typeof s !== "object" || Array.isArray(s)) { v.push("sentry: must be a flat object"); return v; }
  const allowedSentry = new Set(["thresholds", "thrash", "failure", "progress"]);
  for (const k of Object.keys(s)) if (!allowedSentry.has(k)) v.push(`unknown key: sentry.${k}`);

  const thresholds = s.thresholds;
  if (!("thresholds" in s)) v.push("missing required key: sentry.thresholds");
  else if (thresholds === null || typeof thresholds !== "object" || Array.isArray(thresholds)) v.push("sentry.thresholds: must be a flat object");
  else {
    for (const k of Object.keys(thresholds)) if (!PROFILE_SENTRY_THRESHOLD_KEYS.includes(k)) v.push(`unknown key: sentry.thresholds.${k}`);
    for (const k of PROFILE_SENTRY_THRESHOLD_KEYS) {
      if (!(k in thresholds)) v.push(`missing required key: sentry.thresholds.${k}`);
      else if (!isFiniteNum(thresholds[k])) v.push(`sentry.thresholds.${k}: must be a finite number`);
    }
  }

  const thrash = s.thrash;
  if (!("thrash" in s)) v.push("missing required key: sentry.thrash");
  else if (thrash === null || typeof thrash !== "object" || Array.isArray(thrash)) v.push("sentry.thrash: must be a flat object");
  else {
    for (const k of Object.keys(thrash)) if (!PROFILE_SENTRY_THRASH_KEYS.includes(k)) v.push(`unknown key: sentry.thrash.${k}`);
    for (const k of PROFILE_SENTRY_THRASH_KEYS) {
      if (!(k in thrash)) v.push(`missing required key: sentry.thrash.${k}`);
      else if (typeof thrash[k] !== "string") v.push(`sentry.thrash.${k}: must be a string`);
    }
  }

  const failure = s.failure;
  if (!("failure" in s)) v.push("missing required key: sentry.failure");
  else if (failure === null || typeof failure !== "object" || Array.isArray(failure)) v.push("sentry.failure: must be a flat object");
  else {
    for (const k of Object.keys(failure)) if (!PROFILE_SENTRY_FAILURE_KEYS.includes(k)) v.push(`unknown key: sentry.failure.${k}`);
    for (const k of PROFILE_SENTRY_FAILURE_KEYS) {
      if (!(k in failure)) v.push(`missing required key: sentry.failure.${k}`);
      else if (typeof failure[k] !== "string") v.push(`sentry.failure.${k}: must be a string`);
    }
  }

  // FAFF-847: sentry.progress — an array-of-strings leaf (forward_types), unlike
  // thrash/failure's string leaves, mirroring PROFILE_TOP_ARRAY_KEYS' shape check.
  const progress = s.progress;
  if (!("progress" in s)) v.push("missing required key: sentry.progress");
  else if (progress === null || typeof progress !== "object" || Array.isArray(progress)) v.push("sentry.progress: must be a flat object");
  else {
    for (const k of Object.keys(progress)) if (!PROFILE_SENTRY_PROGRESS_KEYS.includes(k)) v.push(`unknown key: sentry.progress.${k}`);
    for (const k of PROFILE_SENTRY_PROGRESS_KEYS) {
      if (!(k in progress)) v.push(`missing required key: sentry.progress.${k}`);
      else if (!isArrOfStrings(progress[k])) v.push(`sentry.progress.${k}: must be an array of strings`);
    }
  }
  return v;
}

// The one marker bin/faff's main() dispatch recognises to convert a bad-override
// resolution into a loud, uniform exit 2 — never a silent fallback to delivery,
// and never a bare process.exit() call buried inside a pure function (which would
// abort the WHOLE process mid in-memory --selftest run). See bin/faff's
// try/catch around `handler(rest)`.
class GovernanceProfileError extends Error {
  constructor(message) {
    super(message);
    this.name = "GovernanceProfileError";
    this.faffGovernanceProfileError = true;
  }
}

// Resolve the active profile for THIS process invocation. Unset/empty override
// -> DELIVERY_PROFILE (the byte-identical default). A set override is read +
// JSON-parsed + shape-validated; any failure THROWS (caught at the CLI dispatch
// boundary, never swallowed here) — no silent revert to delivery on a bad
// override. Deliberately NOT memoized: env is a parameter (tests drive it with
// synthetic envs in the same process), so caching across calls would leak state
// between test cases — the extra file-read cost is negligible next to a
// governance CLI invocation's own I/O.
function activeProfile(env = process.env) {
  const override = env.FAFF_GOVERNANCE_PROFILE;
  if (!override) return DELIVERY_PROFILE;
  let raw;
  try {
    raw = fs.readFileSync(override, "utf8");
  } catch (e) {
    throw new GovernanceProfileError(`$FAFF_GOVERNANCE_PROFILE override '${override}' is unreadable: ${e.message}`);
  }
  let obj;
  try {
    obj = JSON.parse(raw);
  } catch (e) {
    throw new GovernanceProfileError(`$FAFF_GOVERNANCE_PROFILE override '${override}' is not valid JSON: ${e.message}`);
  }
  const violations = validateProfileShape(obj);
  if (violations.length) {
    throw new GovernanceProfileError(
      `$FAFF_GOVERNANCE_PROFILE override '${override}' failed shape validation:\n` +
      violations.map((x) => `  - ${x}`).join("\n"));
  }
  return obj;
}

const { parseArgs, usageError } = require("./argv");
const PROFILES_SPEC = { flags: { "--selftest": { arity: 0 }, "--json": { arity: 0 }, "--file": { arity: 1 } }, positionals: { min: 0, max: 1, name: "verb" } };
// FAFF-628 — declared grammar. `validate` treats --file as optional (defaults to the active
// profile), so neither sub-verb declares an unconditional required flag.
const PROFILES_SURFACE = {
  kind: "subcommand_dispatch",
  spec: PROFILES_SPEC,
  subcommands: {
    list: { required_flags: [] },
    validate: { required_flags: [] },
  },
};

function cmdProfiles(args) {
  if (args.includes("--selftest")) return profilesSelftest();
  const { values, positionals, errors } = parseArgs(args, PROFILES_SPEC);
  if (errors.length) return usageError(errors, "usage: faff profiles <list|validate> [--file FILE] [--json]");
  const sub = positionals[0];
  const asJson = !!values["--json"];

  if (sub === "list") {
    const profile = activeProfile(); // may throw GovernanceProfileError -> caught by main()
    console.log(asJson ? JSON.stringify(profile) : JSON.stringify(profile, null, 2));
    return 0;
  }

  if (sub === "validate") {
    const fileArg = values["--file"];
    let obj;
    if (fileArg !== undefined) {
      let raw;
      try { raw = fs.readFileSync(fileArg, "utf8"); }
      catch (e) { process.stderr.write(`faff profiles validate: cannot read --file: ${e.message}\n`); return 2; }
      try { obj = JSON.parse(raw); }
      catch { process.stderr.write("faff profiles validate: malformed profile input (invalid JSON)\n"); return 2; }
    } else {
      obj = activeProfile(); // no --file -> validate the active profile; a bad override throws (exit 2 at main())
    }
    const violations = validateProfileShape(obj);
    if (violations.length) {
      for (const x of violations) process.stderr.write(`- ${x}\n`);
      return 1;
    }
    console.log("OK — governance profile valid (shape-conformant).");
    return 0;
  }

  process.stderr.write("faff profiles: expected one of list | validate [--file F] (or --selftest)\n");
  return 2;
}

// In-memory selftest: the shape validator, PLUS the dialect-independence
// behavioural proof — each engine's pure core driven directly under both
// DELIVERY_PROFILE and SECOND_PROFILE (mirrors the profile/events/sentry
// --selftest style). runcheck/events/sentry are required LAZILY (inside this
// function, not at module top-level) — they require THIS module for
// activeProfile/DELIVERY_PROFILE, so a top-level require here would recreate the
// exact require cycle the shared-infra move was designed to avoid; a lazy,
// call-time require is safe because by the time any CLI command runs, the whole
// module graph is already fully loaded (the same pattern heartbeat.js already
// uses for runIsHeld).
function profilesSelftest() {
  let failed = 0;
  const ok = (name, cond) => { if (!cond) { failed++; console.log(`FAIL ${name}`); } else console.log(`ok   ${name}`); };

  ok("DELIVERY_PROFILE is shape-valid", validateProfileShape(DELIVERY_PROFILE).length === 0);
  ok("SECOND_PROFILE is shape-valid", validateProfileShape(SECOND_PROFILE).length === 0);
  ok("object-of-objects at a scalar leaf is rejected, naming the leaf", (() => {
    const bad = JSON.parse(JSON.stringify(DELIVERY_PROFILE));
    bad.sentry.thresholds.thrash_n = { nested: "policy" };
    const v = validateProfileShape(bad);
    return v.length > 0 && v.some((x) => x.includes("sentry.thresholds.thrash_n"));
  })());
  ok("unknown top-level key rejected (closed vocabulary)",
    validateProfileShape({ ...DELIVERY_PROFILE, extra_policy: {} }).some((x) => x.includes("extra_policy")));
  ok("array-of-non-strings rejected", (() => {
    const bad = JSON.parse(JSON.stringify(DELIVERY_PROFILE));
    bad.terminal_states = [{ not: "a string" }];
    return validateProfileShape(bad).some((x) => x.includes("terminal_states"));
  })());
  // FAFF-847: sentry.progress shape coverage — missing key, and a non-string-array
  // forward_types, are both rejected naming the leaf; the shipped default excludes
  // the two supervision-cadence types the spec says would defeat the signal.
  ok("sentry.progress missing key rejected", (() => {
    const bad = JSON.parse(JSON.stringify(DELIVERY_PROFILE));
    delete bad.sentry.progress;
    return validateProfileShape(bad).some((x) => x.includes("missing required key: sentry.progress"));
  })());
  ok("sentry.progress.forward_types non-string-array rejected", (() => {
    const bad = JSON.parse(JSON.stringify(DELIVERY_PROFILE));
    bad.sentry.progress.forward_types = [{ not: "a string" }];
    return validateProfileShape(bad).some((x) => x.includes("sentry.progress.forward_types"));
  })());
  ok("DELIVERY_PROFILE.sentry.progress.forward_types excludes supervision-cadence types",
    !DELIVERY_PROFILE.sentry.progress.forward_types.includes("sentry-checkpoint") &&
    !DELIVERY_PROFILE.sentry.progress.forward_types.includes("sentry-trip"));

  const { auditLedger } = require("./runcheck");
  const { eventViolations } = require("./events");
  const { evalThrash } = require("./sentry");

  // runcheck — a delivery outcome is accepted under delivery, rejected under
  // SECOND_PROFILE (disjoint vocab), and SECOND_PROFILE's own state is accepted.
  ok("runcheck: 'shipped' valid under DELIVERY_PROFILE",
    auditLedger({ admitted: ["X"], outcomes: { X: "shipped" } }, "r", DELIVERY_PROFILE).invalid_outcomes.length === 0);
  ok("runcheck: 'shipped' REJECTED under SECOND_PROFILE (dialect-independence proof)",
    auditLedger({ admitted: ["X"], outcomes: { X: "shipped" } }, "r", SECOND_PROFILE).invalid_outcomes.length === 1);
  ok("runcheck: SECOND_PROFILE's own terminal state ('done') accepted under SECOND_PROFILE",
    auditLedger({ admitted: ["X"], outcomes: { X: "done" } }, "r", SECOND_PROFILE).invalid_outcomes.length === 0);
  // FAFF-571: 'superseded' — the new premise-supersession terminal outcome — is
  // accepted under DELIVERY_PROFILE (not flagged an invalid_outcome) and REJECTED
  // under SECOND_PROFILE (disjoint vocab), the same dialect-independence proof the
  // other terminal states above already carry.
  ok("runcheck: 'superseded' valid under DELIVERY_PROFILE (FAFF-571)",
    auditLedger({ admitted: ["X"], outcomes: { X: "superseded" } }, "r", DELIVERY_PROFILE).invalid_outcomes.length === 0);
  ok("runcheck: 'superseded' REJECTED under SECOND_PROFILE (dialect-independence proof)",
    auditLedger({ admitted: ["X"], outcomes: { X: "superseded" } }, "r", SECOND_PROFILE).invalid_outcomes.length === 1);

  // events — a delivery type is accepted under delivery, rejected under
  // SECOND_PROFILE, and SECOND_PROFILE's own type is accepted under SECOND_PROFILE.
  ok("events: delivery 'build-start' valid under DELIVERY_PROFILE",
    eventViolations({ phase: "build", type: "build-start", issue: "X" }, false, DELIVERY_PROFILE).length === 0);
  ok("events: delivery 'build-start' REJECTED under SECOND_PROFILE (dialect-independence proof)",
    eventViolations({ phase: "build", type: "build-start", issue: "X" }, false, SECOND_PROFILE).length > 0);
  ok("events: SECOND_PROFILE's own type accepted under SECOND_PROFILE",
    eventViolations({ phase: "job", type: "job-start", issue: "X" }, false, SECOND_PROFILE).length === 0);

  // sentry — thrash trips at SECOND_PROFILE's OWN thrash_n (5), not delivery's (3).
  const secondTh = SECOND_PROFILE.sentry.thresholds;
  const startType = SECOND_PROFILE.sentry.thrash.start_type;
  const below = Array.from({ length: secondTh.thrash_n - 1 }, (_, i) => ({ type: startType, issue: "A", seq: i }));
  const atN = Array.from({ length: secondTh.thrash_n }, (_, i) => ({ type: startType, issue: "A", seq: i }));
  ok(`sentry: ${secondTh.thrash_n - 1} starts under SECOND_PROFILE's thrash_n (${secondTh.thrash_n}) → no trip`,
    evalThrash(below, secondTh, SECOND_PROFILE) === null);
  ok(`sentry: thrash trips exactly at SECOND_PROFILE's thrash_n (${secondTh.thrash_n}), not delivery's 3`,
    (() => { const t = evalThrash(atN, secondTh, SECOND_PROFILE); return t && t.signal === "fix-review-thrash"; })());
  ok("sentry: delivery's own build-start type does not drive SECOND_PROFILE's thrash predicate",
    evalThrash(atN.map((e) => ({ ...e, type: "build-start" })), secondTh, SECOND_PROFILE) === null);

  console.log(`\nRESULT: ${failed ? "FAIL" : "PASS"} (profiles --selftest, ${failed} failed)`);
  return failed ? 1 : 0;
}


module.exports = {
  DELIVERY_PROFILE, GovernanceProfileError, PROFILES_SPEC, PROFILES_SURFACE, PROFILE_SENTRY_FAILURE_KEYS, PROFILE_SENTRY_THRASH_KEYS,
  PROFILE_SENTRY_THRESHOLD_KEYS, PROFILE_SENTRY_PROGRESS_KEYS, PROFILE_TOP_ARRAY_KEYS, PROFILE_TOP_OPTIONAL_ARRAY_KEYS, SECOND_PROFILE,
  activeProfile, cmdProfiles, isArrOfStrings, isFiniteNum, profilesSelftest, validateProfileShape,
};
