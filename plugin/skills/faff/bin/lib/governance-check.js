// ===========================================================================
// === region:factory — governance-check — FAFF-363: the harness-independent CI enforcement binding ===
// The composition verb behind `.github/actions/governance-check` — the required
// status check that binds faff's governance floor to any emitter, not just the
// Claude Code harness. Composes ALREADY-SHIPPED cores: runcheck's completeness
// audit (`auditLedger`), the budget envelope's LAST recorded `budget-checkpoint`
// event (never a live token recompute), merge-gate's floor-artifact re-validation
// (`readAcComplete`/`readReviewVerdict` + the `resolveHoldoutLeg` posture — the SAME
// functions `merge-gate` reads, never a forked rule), audit's events↔ledger coherence join
// (`buildReconstruction`), and the run-ledger's owner-block shape. Adds NO new
// invariant — every leg re-reads/re-validates a substrate an existing verb already
// produces or validates; this verb only aggregates the verdict and renders it.
//
// Factory (not governance), mirroring merge-gate's own placement for the identical
// reason (see REGION_MAP's merge-gate comment): this file references
// computeReviewVerdict-derived helpers from merge-gate.js/contract-defs.js
// (factory identifiers), so a governance-region tag would violate the direction
// lint (`faff regions check`) the instant it did.
//
// Pure evaluator posture: NO network call anywhere in this file. The only
// subprocess is a local `git rev-parse` (branch-name issue derivation) — repo
// introspection, not a network call. Every read is scoped to the given run
// dirs + the local repo; nothing here reaches the tracker, a forge API, or an
// LLM. Fail-closed on malformed input (a malformed run-ledger.json is a fail-loud
// exit 2, never a leg failure); explicit on absent (`--issue`/branch-derivation
// failing degrades to "every admitted issue with a terminal outcome", never a
// silent empty check). Anchor paths are PR-controlled input: `--derive-anchor-dirs`
// (the Action's discovery core) rejects traversal segments and realpath-contains
// every derived dir under the anchors root, and `--anchors-root` re-asserts that
// containment on the supplied `--anchor-dir`s (fail-loud exit 2, never a redirect).
// ===========================================================================

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { auditLedger, TERMINAL_STATES } = require("./runcheck");
const { readAcFloor, readReviewState, resolveHoldoutLeg } = require("./merge-gate");
const { acceptingSourcesFor } = require("./merge-gate-floor"); // FAFF-1624
const { buildReconstruction, readEvents } = require("./audit");
const { FLOOR_LEVELS } = require("./contract-defs");
const { verifyAuthLeg, hasGovernanceContext, expectedRunIdForDir } = require("./commissaire");
const { findRoot, readLedger } = require("./shared-infra");
const { verifyChain, verifyEffectsChain } = require("./events");
const { checkAnchorDir, evaluateRunDirEventsSchema, sanitiseDisplay } = require("./evidence");

// ---------------------------------------------------------------------------
// Leg: budget — the ledger envelope + the LAST recorded budget-checkpoint event.
// NEVER recomputes tokens (that stays `faff budget check`'s live-recompute job —
// this verb only re-reads what a run already recorded). A checkpoint's `data` is
// the `BudgetState` shape `faff budget check --json` emits: `{breached, outcome}`.
// Gates ONLY on `breached.length > 0 && outcome === "escalate"` (the recorded
// at_ceiling value at breach time) — a `stop`/`narrow` breach already ended that
// run cleanly and is not a merge-floor concern.
// ---------------------------------------------------------------------------

// Read events.jsonl for `budget-checkpoint` events only, in seq order. Returns
// `null` when events.jsonl itself is absent/unreadable (distinct from `[]` —
// present but carrying no checkpoints), so the caller can fall back to the
// ledger's own `stop_reason` (the one other durable record of a budget escalate).
function readBudgetCheckpoints(runDir) {
  let raw;
  try { raw = fs.readFileSync(path.join(runDir, "events.jsonl"), "utf8"); }
  catch { return null; }
  const records = raw.split("\n").filter((l) => l.trim() !== "")
    .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean)
    .filter((e) => e && e.type === "budget-checkpoint");
  records.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  return records;
}

// PURE. `checkpoints` is the array `readBudgetCheckpoints` returns (or `null` for
// an absent/unreadable events substrate).
function evaluateBudgetLeg(ledger, checkpoints) {
  if (checkpoints === null) {
    const stopReason = (ledger && typeof ledger.stop_reason === "string") ? ledger.stop_reason : "";
    if (stopReason.startsWith("budget-escalated")) {
      return { pass: false, detail: `no events substrate — ledger stop_reason records ${stopReason}` };
    }
    return { pass: true, detail: "no checkpoints (events.jsonl absent) — ledger records no budget escalation" };
  }
  if (checkpoints.length === 0) return { pass: true, detail: "no budget-checkpoint events recorded" };
  const last = checkpoints[checkpoints.length - 1];
  const data = (last && typeof last.data === "object" && last.data) || {};
  const breached = Array.isArray(data.breached) ? data.breached : [];
  const outcome = data.outcome;
  if (breached.length > 0 && outcome === "escalate") {
    return { pass: false, detail: `breached [${breached.join(",")}] at outcome escalate (seq ${last.seq})` };
  }
  return {
    pass: true,
    detail: breached.length
      ? `breached [${breached.join(",")}] at outcome ${outcome} (non-gating — not escalate)`
      : "clean",
  };
}

// ---------------------------------------------------------------------------
// Leg: liveness — is the ledger's owner block WELL-FORMED (gating)? status +
// heartbeat age are REPORTED only, never gating — a committed snapshot cannot
// prove the emitting run is still heartbeat-live at CI time (see the spec's
// "snapshot divergence" failure mode), so this leg asserts SHAPE, not freshness.
// An absent owner block is legacy-tolerated (pre-owner-block ledgers exist).
// ---------------------------------------------------------------------------

const OWNER_STATUSES = new Set(["running", "done", "aborted-resumable"]);

function evaluateLivenessLeg(ledger, nowMs) {
  const owner = ledger ? ledger.owner : undefined;
  if (owner === undefined) {
    return { pass: true, detail: "no owner block (legacy run)", status: null, heartbeat_age_secs: null };
  }
  if (owner === null || typeof owner !== "object" || Array.isArray(owner)
      || typeof owner.status !== "string" || !OWNER_STATUSES.has(owner.status)) {
    return { pass: false, detail: `malformed owner block: ${JSON.stringify(owner)}`, status: null, heartbeat_age_secs: null };
  }
  let heartbeatAgeSecs = null;
  const t = Date.parse(owner.last_heartbeat);
  if (Number.isFinite(t)) heartbeatAgeSecs = Math.round((nowMs - t) / 1000);
  return {
    pass: true,
    detail: `status ${owner.status}${heartbeatAgeSecs != null ? `, heartbeat age ${heartbeatAgeSecs}s` : ""} (report-only — snapshot semantics)`,
    status: owner.status,
    heartbeat_age_secs: heartbeatAgeSecs,
  };
}

// ---------------------------------------------------------------------------
// Leg: merge_floor — for each target issue, re-validate the SAME persisted floor
// artifacts `faff merge-gate` reads, through the SAME functions (never a forked
// rule): `readAcComplete` + `readReviewVerdict` (both merge-gate.js). The holdout
// leg re-validates through the SAME posture resolver the live merge floor uses
// (`resolveHoldoutLeg`, FAFF-1040) — capability-driven and level-agnostic, never a
// forked `level === "L4"` test, so this gating mirror can never contradict the live
// floor (it would otherwise refuse a no-SUT run the live floor passes through, and
// miss a caged unattended-L3 run's failing verdict the live floor now blocks).
// ---------------------------------------------------------------------------

// FAFF-1475: `humanOnly` is the anchored human-only set ({ unattended, ids }) or null. Only the anchor
// leg passes one; the live-run-dir leg passes none and so blocks on a pending human criterion as before.
// `options.prBody` is the published pull request body for the narrative reader alone; undefined means none.
// FAFF-1500: `options.stampIssue` is the anchored issue the review acceptance's stamp event names. Only the anchor
// leg passes it, because it hands `"."` in as the issue directory. `options.acSources` (FAFF-1624) are the accepting
// sources for excepted criteria; only the anchor leg passes them, so the live-run-dir leg never accepts a ratification.
// FAFF-1624: the excepted criteria a person ratified, by the name part of `decided_by` (the anchor keeps the full value).
function ratifiedResult(acFloor) {
  const records = acFloor.complete && Array.isArray(acFloor.ratified) ? acFloor.ratified : [];
  return records.length === 0 ? {} : { ac_exceptions_ratified: records.map((r) => ({ ac_id: r.ac_id, name: r.decided_by.replace(/ <[^<>]*>$/, ""), recorded_at: r.recorded_at })) };
}

function evaluateMergeFloorLeg(runDir, issue, level, humanOnly = null, options = {}) { // `level` retained for signature parity; the holdout leg is level-agnostic
  const narrative = options.prBody === undefined ? undefined : { body: options.prBody, published: true };
  const acFloor = readAcFloor(runDir, issue, humanOnly, undefined, narrative, options.acSources || []);
  const acComplete = acFloor.complete;
  const review = readReviewState(runDir, issue, { stampIssue: options.stampIssue });
  const reviewVerdict = review.signal;
  const reasons = [];
  if (!acComplete) reasons.push(typeof acFloor.reason === "string" && acFloor.reason ? `ac-checklist.json incomplete: ${sanitiseDisplay(acFloor.reason)}` : "ac-checklist.json missing/incomplete", ...(acFloor.exception_lines || []));
  if (reviewVerdict !== "pass") reasons.push(`review-verdict ${reviewVerdict}`, ...review.lines);
  const holdoutLeg = resolveHoldoutLeg(runDir, issue);
  if (holdoutLeg.holdout_posture === "strict" && holdoutLeg.holdout !== "meets-spec") reasons.push(`holdout ${holdoutLeg.holdout}`);
  return { issue, pass: reasons.length === 0, ac_complete: acComplete, review_verdict: reviewVerdict, holdout: holdoutLeg.holdout, reasons, ac_called_out: acFloor.called_out, ...ratifiedResult(acFloor) };
}

// ---------------------------------------------------------------------------
// Leg: integrity (FAFF-568) — re-hash the committed chain and confirm the ledger
// fold. GATING (a broken chain must fail the merge, per the RFC), unlike coherence.
// COMPOSES `faff events verify`'s core (`verifyChain`) — never a forked hash-walk (the
// file's own invariant: a leg re-reads a verb's substrate). Classifies rather than
// blanket-failing: `verified` passes; `legacy-unverifiable` and `mixed` gate per
// legacy-policy (fail under `fail`; pass — with a loud note under `warn` — otherwise);
// `broken` (a prev/ledger mismatch — tampering), `witness-mismatch` (the chain-head.json
// witness disagrees with the re-derived log — a post-anchor rewrite, failed regardless
// of legacy-policy), and `malformed` (a corrupt committed anchor) all fail-closed. An
// absent events.jsonl → verified (nothing to break), so a run/PR carrying no chain is
// a clean no-op. Under `requireWitness` (anchor evaluation only) an events.jsonl with
// no chain-head.json beside it is `witness-absent` — fail-closed, since deleting the
// witness would otherwise re-open every spoof the cross-check closed. `note` (when
// set) is a warning line the shell emits to stderr and the renderers carry in the
// detail column — `warn` is never silently identical to `pass`.
// ---------------------------------------------------------------------------

// FAFF-621: the per-chain integrity classification, parametrised by ledger + witness file so
// BOTH the events chain and the declared-effects chain run the identical leg logic. `r` is the
// VerifyResult (from verifyChain / verifyEffectsChain); `ledgerFile`/`witnessFile` name the
// substrate for the requireWitness fail-closed check and (effects only) a ledger-name detail
// prefix. Returns the run-result shape evaluateIntegrityLeg composes.
function integrityLegForChain(r, legacyPolicy, opts, dir, ledgerFile, witnessFile) {
  let pass, note = null;
  if (r.status === "verified") pass = true;
  else if (r.status === "legacy-unverifiable" || r.status === "mixed") {
    pass = legacyPolicy !== "fail";
    if (pass && legacyPolicy === "warn") {
      note = r.status === "mixed"
        ? "mixed chain (prev-less lines content-unverifiable) — pass under legacy-policy warn"
        : "legacy schema-1 log (no chain) — pass under legacy-policy warn";
    }
  } else pass = false; // broken | witness-mismatch | malformed → fail-closed
  // FAFF-568 fix pass 2: an ANCHOR requires its witness. `faff events anchor` always writes the
  // witness beside a present ledger, so a ledger in an anchor dir with NO witness means
  // post-anchor deletion or a broken writer — and deleting the witness would otherwise re-open
  // the legacy-downgrade spoof the cross-check closed. Fail-closed (`witness-absent`), but only
  // when the leg would otherwise pass. FAFF-621: this fires per ledger — an absent
  // declared-effects.jsonl never trips it (the `fs.existsSync(ledgerFile)` guard), so a run/PR
  // with no effects ledger is unaffected.
  if (opts.requireWitness && pass && r.witness === "absent" && fs.existsSync(path.join(dir, ledgerFile))) {
    return {
      pass: false, status: "witness-absent",
      detail: `witness-absent: anchor carries ${ledgerFile} but no ${witnessFile} — an anchor is CLI-written with its witness, so absence means post-anchor deletion or a broken writer (fail-closed)`,
      first_break: null, note: null, torn_tail: r.torn_tail, witness: "absent",
    };
  }
  let detail = r.detail;
  if (r.status === "broken" && r.first_break) {
    detail = `broken at line ${r.first_break.line}${r.first_break.seq != null ? ` (seq ${r.first_break.seq})` : ""}`;
  } else if (r.status === "broken" && r.ledger_fold === "mismatch") {
    detail = "ledger fold mismatch (unrecorded ledger rewrite)";
  }
  // FAFF-621: name the effects ledger in its detail so a human can tell which chain broke; the
  // events detail stays byte-identical to today (no prefix).
  if (ledgerFile !== "events.jsonl" && !pass) detail = `declared-effects.jsonl: ${detail}`;
  if (note) detail = `${detail} [warn]`;
  return { pass, status: r.status, detail, first_break: r.first_break, note, torn_tail: r.torn_tail, witness: r.witness };
}

// FAFF-568/621: re-hash the committed chain(s) and confirm — GATING (a broken chain must fail
// the merge). COMPOSES the verifier cores (verifyChain + verifyEffectsChain), never a forked
// hash-walk. Both ledgers run the identical classification (integrityLegForChain); the leg
// passes IFF BOTH pass. An absent ledger → verified (nothing to break), so a run/PR carrying no
// chain (or no effects ledger) is a clean no-op. When events fails, its exact result is returned
// (byte-identical to the pre-FAFF-621 leg — existing forensics preserved); only when events
// passes is the effects verdict surfaced.
function evaluateIntegrityLeg(dir, legacyPolicy = "pass", opts = {}) {
  const events = integrityLegForChain(verifyChain(dir, { legacyPolicy }), legacyPolicy, opts, dir, "events.jsonl", "chain-head.json");
  if (!events.pass) return events; // events failure keeps today's exact result + forensics
  const effects = integrityLegForChain(verifyEffectsChain(dir, { legacyPolicy }), legacyPolicy, opts, dir, "declared-effects.jsonl", "effects-chain-head.json");
  if (!effects.pass) return effects; // events clean, effects broken → surface the effects failure
  // FAFF-828: the schema:3 auth leg. When the ledger carries any schema:3 governance record, the
  // integrity leg ALSO re-authenticates each record — producer claims under the master-re-derived
  // HMAC key (only when the master is present; the honest symmetric limit is non-gating), and every
  // Commissaire decision under the public PK (always checkable). A forged/tampered decision, a
  // producer-auth mismatch, or a revoked/unadmitted producer fails-closed here, gating the merge
  // exactly as a broken chain does. An ordinary run with no schema:3 record is a clean no-op.
  if (hasGovernanceContext(dir)) {
    const auth = verifyAuthLeg(dir, undefined, undefined, undefined, expectedRunIdForDir(dir));
    if (!auth.pass) {
      const first = auth.failures[0];
      return {
        pass: false, status: "auth-failed",
        detail: `declared-effects.jsonl: schema:3 auth leg failed (${auth.failures.length} record(s)): first at seq ${first.seq} — ${first.reason}`,
        first_break: null, note: null, torn_tail: effects.torn_tail, witness: effects.witness,
      };
    }
  }
  // Both pass — prefer whichever carries a warn note (so `warn` is never silently identical to
  // `pass`); default to the events result (byte-identical to today when effects is absent/clean).
  if (!events.note && effects.note) return effects;
  return events;
}

// An ANCHOR is a per-PR snapshot, not a live run dir — completeness/budget/liveness never run
// against it (its run-ledger.json is a frozen copy whose `admitted` array is run-scoped, not
// PR-scoped — sweeping it would false-fail on undispatched work). FAFF-623: merge_floor DOES
// run against it — unlike completeness/budget it reads only per-ISSUE floor artifacts
// (ac-checklist.json / review-verdict.json / holdout.json), which `faff events anchor` now also
// copies DIRECTLY INTO the anchor dir (`--dest`), and nothing about the leg depends on the rest
// of a shared run. Reused via `evaluateMergeFloorLeg(dir, ".", level)` — the "." issue segment is
// a deliberate `path.join` no-op (`path.join(dir, ".", "x")` normalises to `path.join(dir, "x")`),
// so the floor files are read straight out of `dir` itself. This is chosen over the tempting
// `evaluateMergeFloorLeg(path.dirname(dir), issue, level)` shortcut, which only works when the
// anchor dir's OWN BASENAME happens to equal the issue id (true for graft's own
// `.faff/anchors/<run>/<issue>/` convention, but not a real invariant of this function or of
// `--anchor-dir` callers generally — the "." form has no such hidden dependency on caller-chosen
// directory names). `issue` for display/reasons purposes is still resolved from chain-head.json
// (falling back to the dir basename only when that's unreadable) and spliced onto the result
// below, independently of the file-lookup path. Returns the same run-result shape as
// `evaluateRunDir` so the renderers/reasons are unchanged; completeness/budget/liveness stay n/a.
// `pass = integrity.pass && merge_floor.pass`, plus `evidence_schema.pass` under
// `requireEvidenceSchema` (FAFF-1278).
// FAFF-1475: the human-only set from an anchor directory, read as raw bytes. The unattended fact comes
// from the anchored file alone, and the level it must agree with from the anchor's own run-ledger.json.
function readAnchorDirHumanOnly(dir, issue, anchorLedger) {
  try {
    const level = anchorLedger && typeof anchorLedger.level === "string" ? anchorLedger.level : null;
    if (level === null) return null;
    const file = fs.readFileSync(path.join(dir, "human-only-acs.json"));
    const events = fs.readFileSync(path.join(dir, "events.jsonl"));
    return require("./human-only-acs").readHumanOnlyAcs(file, events, issue, level);
  } catch { return null; }
}

// FAFF-1624: the accepting sources for an anchor directory; the level is the anchor's own committed run-ledger.json level.
function readAnchorDirAcSources(dir, issue, anchorLedger) {
  const level = anchorLedger && typeof anchorLedger.level === "string" ? anchorLedger.level : null;
  const readAnchored = (name) => { try { return fs.readFileSync(path.join(dir, name)); } catch { return null; } };
  return acceptingSourcesFor({ readAnchored, issue, level, checkChecklist: false });
}

function evaluateAnchorDir(dir, legacyPolicy = "pass", level = "L3", { requireEvidenceSchema = false, prBody } = {}) {
  const integrity = evaluateIntegrityLeg(dir, legacyPolicy, { requireWitness: true });
  let label = path.basename(dir);
  let issue = path.basename(dir);
  try {
    const ch = JSON.parse(fs.readFileSync(path.join(dir, "chain-head.json"), "utf8"));
    if (ch && typeof ch.run_id === "string" && ch.run_id) label = ch.run_id + (ch.issue ? `/${ch.issue}` : "");
    if (ch && typeof ch.issue === "string" && ch.issue) issue = ch.issue;
  } catch { /* no chain-head witness — label/issue stay the dir basename */ }
  // FAFF-1040: the merge-floor holdout leg is now capability-driven and LEVEL-AGNOSTIC (it consults
  // `resolveHoldoutLeg`, the same posture the live floor uses), so the FAFF-690 anchor-level derivation
  // that used to switch the holdout leg on/off is gone — the leg enforces a fresh caged verdict at any
  // level and passes through its absence, identically here and at merge-gate, with no level to derive.
  // The anchor's committed run-ledger.json is still read below for the FAFF-796 outcome check.
  let anchorLedger = null;
  try {
    anchorLedger = JSON.parse(fs.readFileSync(path.join(dir, "run-ledger.json"), "utf8"));
  } catch { anchorLedger = null; /* no/unreadable/malformed anchor ledger → outcome undefined below */ }
  // FAFF-796: an outcome-aware merge_floor — a run-level (git-only) anchor deliberately anchors
  // NON-shipped issues too (parked/errored/routed-out/superseded/…), which never reached review
  // and so carry none of evaluateMergeFloorLeg's expected floor files. Reusing the leg unchanged
  // would FAIL every non-shipped subdir and defeat the whole feature — ADR 0109's own rationale
  // is that a non-shipping issue has no merge floor to bind, so there is nothing to assert. Keyed
  // off the anchor's OWN committed run-ledger.json outcome for THIS issue — a POSITIVE non-shipped
  // signal, never mere floor-file absence, so a genuinely shipped issue whose floor files failed
  // to copy still fails (fail-closed). A per-PR anchor is minted before its issue's outcome is
  // recorded (faff-graft Step 9b runs before the Step-10 ship handoff), so `outcome` there is
  // `undefined` — falls straight through to "evaluated as today" — and even a LATER re-read of an
  // eventually-shipped per-PR anchor keeps the same path (`outcome === "shipped"` is excluded
  // below). Byte-for-byte unchanged per-PR behaviour either way.
  const outcome = anchorLedger && anchorLedger.outcomes && typeof anchorLedger.outcomes === "object" && !Array.isArray(anchorLedger.outcomes)
    ? anchorLedger.outcomes[issue] : undefined;
  const isNonShipped = typeof outcome === "string" && outcome !== "shipped" && TERMINAL_STATES.has(outcome);
  // Wrapped in the same `{ pass, issues: [...] }` shape `evaluateRunDir` uses (line ~376) —
  // buildReasons/the text+markdown renderers index `legs.merge_floor.issues`, so the raw
  // per-issue evaluateMergeFloorLeg result (no `issues` array) must never be assigned directly.
  const floorResult = isNonShipped
    ? { issue, pass: true, ac_complete: null, review_verdict: null, holdout: null, reasons: [] }
    : { ...evaluateMergeFloorLeg(dir, ".", level, readAnchorDirHumanOnly(dir, issue, anchorLedger), { prBody, stampIssue: issue, acSources: readAnchorDirAcSources(dir, issue, anchorLedger) }), issue };
  const merge_floor = isNonShipped
    ? { pass: true, issues: [floorResult], detail: `n/a — non-shipped run-level issue (outcome: ${JSON.stringify(outcome)})` }
    : { pass: floorResult.pass, issues: [floorResult] };
  const naDetail = (name) => `n/a — anchor snapshot (${name} runs on live run dirs only)`;
  const evidence_schema = evidenceSchemaLeg(dir, requireEvidenceSchema);
  return {
    run_id: label,
    run_dir: dir,
    issues_checked: [issue],
    is_anchor: true,
    legs: {
      completeness: { pass: true, undispatched: [], invalid_outcomes: [], detail: naDetail("completeness") },
      budget: { pass: true, detail: naDetail("budget") },
      merge_floor,
      coherence: { clean: true },
      liveness: { pass: true, detail: naDetail("liveness"), status: null, heartbeat_age_secs: null },
      integrity,
      evidence_schema,
    },
    pass: integrity.pass && merge_floor.pass && (evidence_schema.report_only || evidence_schema.pass),
  };
}

// The evidence-schema leg validates the anchor's evidence documents against the bundled v0.3 schemas.
// Report-only by default (FAFF-1263): it never reaches `pass`, `reasons` or the annotations. Under
// `require` (FAFF-1278) it gates, and only `pass` passes, so legacy, fail and error all fail. Every
// path placed in files[] or detail is sanitised first: anchor file names are PR-authored.
function evidenceSchemaLeg(dir, requireSchema = false) {
  const check = checkAnchorDir(dir, {});
  const gating = requireSchema ? { report_only: false, pass: check.status === "pass" } : { report_only: true };
  if (check.status === "error") return { ...gating, status: "error", files: [], detail: `validator error: ${check.reason}` };
  const files = check.files.map((f) => ({ path: f.path, status: f.status }));
  const detail = check.status === "pass" ? "all files conform to v0.3"
    : check.status === "legacy" ? "legacy anchor (no evidence document carries schema_version)"
    : `${files.length} file(s) non-conforming: ${files.slice(0, 3).map((f) => f.path).join(", ")}`;
  // FAFF-1347: carry the anchor's events.jsonl scope block (scope identity, refusal literals,
  // residue counts) so it reaches the text / --summary-md / --json renderers, not just --json. The
  // scope clause is folded into `detail` (the string every renderer already prints) AND kept as the
  // typed `events_scope` block in --json. Every spliced value is already sanitised by checkAnchorDir.
  const es = check.events_scope;
  let scopeClause = "";
  if (es) {
    scopeClause = es.scope === null
      ? ` [events scope: refused (${es.scope_refusals.join(", ") || "none"})]`
      : ` [events scope: ${es.scope}; out-of-scope ${es.out_of_scope_rows}, unadmitted ${es.unadmitted_issue_rows}, unattributable ${es.unattributable_rows}${es.unattributable_gating ? " (gating)" : " (advisory)"}]`;
  }
  const leg = { ...gating, status: check.status, files, detail: sanitiseDisplay(detail) + scopeClause };
  if (es) leg.events_scope = es;
  return leg;
}

// FAFF-1347: the run-dir whole-file evidence_schema leg. Judges run_dir/events.jsonl WHOLE-FILE
// through the SAME classifier with narrowing off (evidence.evaluateRunDirEventsSchema), gating under
// `--require-evidence-schema` and report-only otherwise (the same posture the anchor-dir evidence
// leg takes). Described as a run-close and local-feedback check, NOT a trusted gate: both call sites
// (the action's head step, anchor-run's self-verify) run the in-checkout binary the PR authors, and
// no run dir is committed in this repo. Every per-line value is sanitised; the annotation path
// additionally escapeWorkflowData's the whole reason.
const RUN_DIR_SCHEMA_DETAIL_MAX = 10;
function runDirEvidenceSchemaLeg(runDir, requireSchema = false) {
  let r;
  try { r = evaluateRunDirEventsSchema(runDir, {}); }
  catch (e) {
    const name = e && typeof e.name === "string" && /^[A-Za-z][A-Za-z0-9_$]{0,63}$/.test(e.name) ? e.name : "Error";
    const base = requireSchema ? { report_only: false, pass: false } : { report_only: true };
    return { ...base, status: "error", detail: sanitiseDisplay(`validator error: ${name}`), violating_lines: [], advisory_lines: [], legacy_relief: false };
  }
  if (r.schema_unavailable) {
    const base = requireSchema ? { report_only: false, pass: false } : { report_only: true };
    return { ...base, status: "error", detail: sanitiseDisplay(`schema-unavailable ${r.where}`), violating_lines: [], advisory_lines: [], legacy_relief: false };
  }
  const base = requireSchema ? { report_only: false, pass: r.pass } : { report_only: true };
  const fmtEntry = (e) => e.type === null
    ? `line ${e.line} (unparseable)`
    : `line ${e.line} (${sanitiseDisplay(e.type)}, issue=${sanitiseDisplay(String(e.issue))})`;
  const violating_lines = r.gating.map(fmtEntry);
  const advisory_lines = r.advisory.map(fmtEntry);
  const status = r.pass ? "pass" : "fail";
  let detail;
  if (r.pass) {
    detail = r.advisory.length
      ? `all rows gating-clean; ${r.advisory.length} advisory under the legacy cutoff`
      : "all rows conform (whole-file)";
  } else {
    const shown = violating_lines.slice(0, RUN_DIR_SCHEMA_DETAIL_MAX);
    const more = violating_lines.length > RUN_DIR_SCHEMA_DETAIL_MAX ? ` (+${violating_lines.length - RUN_DIR_SCHEMA_DETAIL_MAX} more)` : "";
    detail = `${r.gating.length} violating line(s): ${shown.join("; ")}${more}`
      + (r.advisory.length ? `; ${r.advisory.length} advisory under the legacy cutoff` : "");
  }
  return { ...base, status, detail: sanitiseDisplay(detail), violating_lines, advisory_lines, legacy_relief: r.legacy_relief };
}

// ---------------------------------------------------------------------------
// Anchor discovery core (FAFF-568 fix pass) — the Action's `--derive-anchor-dirs`
// mode composes this. Input: the PR diff's changed paths + the configured
// anchors-path. Output: the anchor dirs (<anchors-path>/<run>/<issue>) to verify,
// derived by PREFIX-STRIPPING (works for any anchors-path depth — 1, 2, 3+
// segments — never an awk segment-count heuristic), plus the dropped paths with
// reasons (the caller warns loudly; a drop is never silent). Containment is
// two-fold: any ".."/"."/empty segment below the prefix is rejected (traversal),
// and each surviving dir must REALPATH-resolve under the anchors root (symlink
// escape — a PR can commit a symlink). A dir the PR itself deleted is skipped
// ("not carried anymore", mirroring the run-dir discovery's posture).
// ---------------------------------------------------------------------------

function deriveAnchorDirs(changedPaths, anchorsPath) {
  const prefix = String(anchorsPath).replace(/\/+$/, "");
  const dirs = [];
  const dropped = [];
  const seen = new Set();
  for (const p of changedPaths) {
    const f = String(p).trim();
    if (!f) continue;
    if (!f.startsWith(prefix + "/")) continue; // not under anchors-path — not ours
    const segs = f.slice(prefix.length + 1).split("/");
    if (segs.some((s) => s === ".." || s === "." || s === "")) {
      dropped.push({ path: f, reason: "path-traversal segment below anchors-path" });
      continue;
    }
    if (segs.length < 3) {
      dropped.push({ path: f, reason: "too shallow — an anchor file lives at <anchors-path>/<run>/<issue>/<file>" });
      continue;
    }
    const dir = `${prefix}/${segs[0]}/${segs[1]}`;
    if (seen.has(dir)) continue;
    seen.add(dir);
    let st;
    try { st = fs.statSync(dir); } catch { continue; } // the PR deleted it — not carried anymore
    if (!st.isDirectory()) continue;
    let rootReal, dirReal;
    try { rootReal = fs.realpathSync(prefix); dirReal = fs.realpathSync(dir); }
    catch { dropped.push({ path: f, reason: "anchors-path/anchor dir unresolvable" }); continue; }
    if (dirReal !== rootReal && !dirReal.startsWith(rootReal + path.sep)) {
      dropped.push({ path: f, reason: "resolves outside anchors-path (symlink escape)" });
      continue;
    }
    dirs.push(dir);
  }
  return { dirs: dirs.sort(), dropped };
}

// FAFF-796: `--from-tree` — the git-only discovery source. deriveAnchorDirs's stdin/PR source
// reads CHANGED PATHS from a diff; a git-only run-close anchor has no PR diff to read from, so
// this walks the anchors-path FILESYSTEM directly instead. Reuses deriveAnchorDirs verbatim —
// never a forked segment-guard/containment/deletion-skip — by SYNTHESISING one changed-path-
// shaped string per discovered <run>/<issue> pair and handing the whole list to it (ADR 0109's
// "grow a second discovery source, both route through the same evaluateAnchorDir core"). `runId`
// scopes the walk to exactly that run's subtree; omitted, every immediate child of anchorsPath is
// walked. A run-level anchor's own summary.md sits at <anchorsPath>/<run>/summary.md — depth 1
// below anchorsPath, below the existing 3-segment floor — so it is naturally excluded with no new
// guard. Filesystem-read errors (absent anchorsPath / absent named run) degrade to an empty
// result, never a throw — mirroring deriveAnchorDirs's own "not carried anymore" tolerance.
function deriveAnchorDirsFromTree(anchorsPath, runId) {
  const prefix = String(anchorsPath).replace(/\/+$/, "");
  let runRoots;
  if (runId) {
    runRoots = [runId];
  } else {
    try {
      runRoots = fs.readdirSync(prefix, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
    } catch { return { dirs: [], dropped: [] }; } // anchors-path absent — nothing to discover
  }
  const syntheticPaths = [];
  // Adversarial review (FAFF-796): the stdin/PR source reports every too-shallow path it drops
  // (with a reason); a naive walk that just filters non-directory entries would silently lose
  // that same diagnostic for a stray file under <run>/ (e.g. a hand-created README.md beside the
  // run-level summary.md) — a real observability asymmetry between the two discovery sources,
  // even though both correctly EXCLUDE the file either way. Collect it here and merge below.
  const skippedFiles = [];
  for (const run of runRoots) {
    let entries;
    try { entries = fs.readdirSync(path.join(prefix, run), { withFileTypes: true }); }
    catch { continue; } // named run missing/unreadable — nothing under it
    for (const e of entries) {
      if (!e.isDirectory()) {
        // The run-level summary.md is EXPECTED here (spec: depth 1, below the 3-segment floor) —
        // report it only as an informational skip, never framed as a traversal-style drop.
        skippedFiles.push({ path: `${prefix}/${run}/${e.name}`, reason: e.name === "summary.md" ? "run-level summary.md (expected, not an anchor dir)" : "not a directory (not an <issue> anchor dir)" });
        continue;
      }
      // A synthetic file path under <prefix>/<run>/<issue>/ — deriveAnchorDirs only reads the
      // SEGMENTS below prefix to derive the dir; the literal filename is never read back.
      syntheticPaths.push(`${prefix}/${run}/${e.name}/_probe`);
    }
  }
  const { dirs, dropped } = deriveAnchorDirs(syntheticPaths, prefix);
  return { dirs, dropped: [...dropped, ...skippedFiles] };
}

// Re-assert containment on an explicit `--anchor-dir` when `--anchors-root` is
// supplied (defence-in-depth behind the discovery above — the CLI never trusts
// that its caller already contained the path). Returns null when contained, a
// human-readable violation string otherwise. Fail-closed on unresolvable paths.
function anchorDirContainmentViolation(anchorDir, anchorsRoot) {
  let rootReal, dirReal;
  try { rootReal = fs.realpathSync(anchorsRoot); dirReal = fs.realpathSync(anchorDir); }
  catch (e) { return `cannot resolve for containment: ${e.message}`; }
  if (dirReal !== rootReal && !dirReal.startsWith(rootReal + path.sep)) {
    return `resolves to ${dirReal}, outside the anchors root ${rootReal}`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Issue derivation for the merge-floor leg: explicit `--issue` > branch-name
// match > every admitted issue with a terminal outcome in this run dir. PURE
// over its inputs (the branch-name regex match, and the ledger read) — the git
// spawn that PRODUCES the branch name lives in `deriveIssueFromBranch` below.
// ---------------------------------------------------------------------------

const ISSUE_BRANCH_RE = /[A-Za-z]+-[0-9]+/;

// PURE: extract the case-insensitive issue-shaped token from a branch name,
// upcased — the same heuristic the composite Action applies to derive its own
// `issue` input default from the PR head branch (spec §3, "issue" WHAT input).
function matchIssueFromBranchName(branchName) {
  if (typeof branchName !== "string") return null;
  const m = branchName.match(ISSUE_BRANCH_RE);
  return m ? m[0].toUpperCase() : null;
}

// Local git introspection only (no network) — resolve the checked-out branch
// name and extract an issue id from it. Any failure (detached HEAD, not a git
// repo, no match) degrades to `null`, never a thrown error.
function deriveIssueFromBranch(cwd) {
  const r = spawnSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd, encoding: "utf8", timeout: 10000 });
  if (r.status !== 0) return null;
  return matchIssueFromBranchName((r.stdout || "").trim());
}

// PURE: the three-tier fallback. `explicitIssue` and `branchIssue` are already
// resolved by the caller (branchIssue is `null` whenever explicitIssue is set —
// the git spawn is skipped entirely in that case, an optimisation with no
// behavioural difference since explicit always wins).
function resolveTargetIssues(explicitIssue, branchIssue, ledger) {
  if (explicitIssue) return [explicitIssue];
  if (branchIssue) return [branchIssue];
  const outcomes = (ledger && ledger.outcomes && typeof ledger.outcomes === "object" && !Array.isArray(ledger.outcomes))
    ? ledger.outcomes : {};
  return Object.keys(outcomes).filter((issue) => TERMINAL_STATES.has(outcomes[issue]));
}

// ---------------------------------------------------------------------------
// Per-run-dir evaluation: the thin impure shell around the pure leg functions
// above. Malformed run-ledger.json (absent, unreadable, or auditLedger's own
// "outcomes must be an object" throw) is FAIL-LOUD — `{malformed:true}` — the
// caller turns that into exit 2, never a leg failure (spec §4 step 1).
// ---------------------------------------------------------------------------

function evaluateRunDir(runDir, opts) {
  let ledger;
  try { ledger = readLedger(runDir); }
  catch (e) { return { malformed: true, run_dir: runDir, error: `run-ledger.json unreadable/invalid JSON: ${e.message}` }; }

  const label = (ledger && typeof ledger.run_id === "string" && ledger.run_id) || path.basename(runDir);

  let audit;
  try { audit = auditLedger(ledger, label); }
  catch (e) { return { malformed: true, run_dir: runDir, error: `malformed run-ledger.json: ${e.message}` }; }
  const completeness = {
    pass: audit.clean,
    undispatched: audit.undispatched,
    invalid_outcomes: audit.invalid_outcomes,
    detail: audit.clean ? "clean" : `undispatched=[${audit.undispatched.join(",")}] invalid=[${audit.invalid_outcomes.join(",")}]`,
  };

  const checkpoints = readBudgetCheckpoints(runDir);
  const budget = evaluateBudgetLeg(ledger, checkpoints);
  const liveness = evaluateLivenessLeg(ledger, opts.nowMs);

  const branchIssue = opts.issue ? null : deriveIssueFromBranch(opts.root);
  const issues = resolveTargetIssues(opts.issue, branchIssue, ledger);
  const floorIssues = issues.map((issue) => evaluateMergeFloorLeg(runDir, issue, opts.level, null, { prBody: opts.prBody }));
  const merge_floor = { pass: floorIssues.every((f) => f.pass), issues: floorIssues };

  // Coherence: reuse audit.js's OWN join verbatim (never a forked recompute) —
  // report-only, mirroring `faff audit`'s own posture (a readable run exits 0
  // even when incoherent). provenanceMap is deliberately {} — coherence never
  // depends on it, and reading `.faff/provenance/*` would be an unused I/O cost.
  const eventsResult = readEvents(runDir);
  const recon = buildReconstruction(label, runDir, eventsResult, ledger, {});
  const coherence = recon.coherence;

  // FAFF-568: integrity — re-hash this run dir's own committed chain (GATING). A live
  // run dir carries a valid chain by construction; an absent events.jsonl → verified.
  const integrity = evaluateIntegrityLeg(runDir, opts.legacyPolicy || "pass");

  // FAFF-1347: the run-dir whole-file evidence_schema leg. Gating under --require-evidence-schema,
  // report-only otherwise — so a report-only leg never changes `pass`.
  const evidence_schema = runDirEvidenceSchemaLeg(runDir, !!opts.requireEvidenceSchema);

  const pass = completeness.pass && budget.pass && merge_floor.pass && liveness.pass && integrity.pass
    && (evidence_schema.report_only || evidence_schema.pass);

  return {
    run_id: label,
    run_dir: runDir,
    issues_checked: issues,
    legs: { completeness, budget, merge_floor, coherence, liveness, integrity, evidence_schema },
    pass,
  };
}

// One reason string per failing GATING leg, naming run-id + leg + cause (spec's
// `GovernanceCheckVerdict.reasons` shape). Coherence never contributes (report-only).
function buildReasons(runResult) {
  const reasons = [];
  const { run_id, legs } = runResult;
  if (!legs.completeness.pass) reasons.push(`${run_id}: completeness — ${legs.completeness.detail}`);
  if (!legs.budget.pass) reasons.push(`${run_id}: budget — ${legs.budget.detail}`);
  if (!legs.merge_floor.pass) {
    for (const f of legs.merge_floor.issues) {
      if (!f.pass) reasons.push(`${run_id}: merge_floor — ${f.issue}: ${f.reasons.join("; ")}`);
    }
  }
  if (!legs.liveness.pass) reasons.push(`${run_id}: liveness — ${legs.liveness.detail}`);
  if (legs.integrity && !legs.integrity.pass) reasons.push(`${run_id}: integrity — ${legs.integrity.detail}`);
  const schema = legs.evidence_schema;
  if (schema && !schema.report_only && !schema.pass) reasons.push(`${run_id}: evidence_schema — ${schema.status}: ${schema.detail}`);
  return reasons;
}

// FAFF-1475: one note naming the human-only criteria an unattended pass skipped, empty otherwise.
function calledOutNote(f) {
  return Array.isArray(f.ac_called_out) && f.ac_called_out.length > 0 ? ` (human-only ACs called out: ${f.ac_called_out.join(", ")})` : "";
}

// FAFF-1624: one note naming the excepted criteria a person ratified, empty otherwise.
function ratifiedNote(f) {
  if (!Array.isArray(f.ac_exceptions_ratified) || f.ac_exceptions_ratified.length === 0) return "";
  const each = f.ac_exceptions_ratified.map((r) => `${sanitiseDisplay(r.ac_id)} by ${sanitiseDisplay(r.name)} at ${sanitiseDisplay(r.recorded_at)}`);
  return ` (exceptions ratified: ${each.join(", ")})`;
}

function renderGovernanceCheckText(verdict) {
  for (const r of verdict.runs) {
    console.log(`run ${r.run_id}  (${r.run_dir})`);
    console.log(`  completeness: ${r.legs.completeness.pass ? "pass" : "FAIL"} — ${r.legs.completeness.detail}`);
    console.log(`  budget:       ${r.legs.budget.pass ? "pass" : "FAIL"} — ${r.legs.budget.detail}`);
    const floorDetail = r.legs.merge_floor.issues.length
      ? r.legs.merge_floor.issues.map((f) => `${f.issue}:${f.pass ? "pass" : f.reasons.join(",")}${calledOutNote(f)}${ratifiedNote(f)}`).join("; ")
      : "(no target issues)";
    console.log(`  merge_floor:  ${r.legs.merge_floor.pass ? "pass" : "FAIL"} — ${floorDetail}`);
    console.log(`  coherence:    ${r.legs.coherence.clean ? "clean" : "findings"} (report-only)`);
    console.log(`  liveness:     ${r.legs.liveness.pass ? "pass" : "FAIL"} — ${r.legs.liveness.detail}`);
    if (r.legs.integrity) console.log(`  integrity:    ${r.legs.integrity.pass ? "pass" : "FAIL"} — ${r.legs.integrity.detail}`);
    const schema = r.legs.evidence_schema;
    if (schema) console.log(`  evidence_schema: ${schema.report_only ? `${schema.status} (report-only)` : schema.pass ? "pass" : `FAIL (${schema.status})`} — ${schema.detail}`);
  }
  console.log(`\nverdict: ${verdict.pass ? "PASS" : "FAIL"}`);
  for (const reason of verdict.reasons) console.log(`  ✗ ${reason}`);
}

// Renders the SAME verdict as a job-summary markdown table — the flight-recorder
// readout, byte-identical whether it lands in a local terminal capture or
// $GITHUB_STEP_SUMMARY (the verb owns rendering, so local and CI never drift).
function renderGovernanceCheckSummaryMd(verdict) {
  const lines = ["# faff governance-check", "", `**verdict:** ${verdict.pass ? "✅ pass" : "❌ fail"}`, ""];
  for (const r of verdict.runs) {
    lines.push(`## ${r.run_id}`, "", "| leg | result | detail |", "|---|---|---|");
    lines.push(`| completeness | ${r.legs.completeness.pass ? "pass" : "**FAIL**"} | ${r.legs.completeness.detail} |`);
    lines.push(`| budget | ${r.legs.budget.pass ? "pass" : "**FAIL**"} | ${r.legs.budget.detail} |`);
    const floorDetail = r.legs.merge_floor.issues.length
      ? r.legs.merge_floor.issues.map((f) => `${f.issue}: ${f.pass ? "pass" : f.reasons.join("; ").replaceAll("|", "\\|")}${(calledOutNote(f) + ratifiedNote(f)).replaceAll("|", "\\|")}`).join("<br>")
      : "(no target issues)";
    lines.push(`| merge_floor | ${r.legs.merge_floor.pass ? "pass" : "**FAIL**"} | ${floorDetail} |`);
    lines.push(`| coherence _(report-only)_ | ${r.legs.coherence.clean ? "clean" : "findings"} | ${r.legs.coherence.clean ? "—" : "see \`faff audit ${r.run_id}\`"} |`);
    lines.push(`| liveness | ${r.legs.liveness.pass ? "pass" : "**FAIL**"} | ${r.legs.liveness.detail} |`);
    if (r.legs.integrity) lines.push(`| integrity | ${r.legs.integrity.pass ? "pass" : "**FAIL**"} | ${r.legs.integrity.detail} |`);
    const schema = r.legs.evidence_schema;
    if (schema) {
      const leg = schema.report_only ? "evidence_schema _(report-only)_" : "evidence_schema";
      const result = schema.report_only ? schema.status : schema.pass ? "pass" : `**FAIL** (${schema.status})`;
      lines.push(`| ${leg} | ${result} | ${schema.detail.replaceAll("|", "\\|")} |`);
    }
    lines.push("");
  }
  if (verdict.reasons.length) {
    lines.push("### failing reasons", "");
    for (const reason of verdict.reasons) lines.push(`- ${reason}`);
    lines.push("");
  }
  return lines.join("\n") + "\n";
}

// FAFF-913: escape a value spliced into a `::error::` GitHub Actions workflow-command
// line. GitHub's published workflow-command *data* escaping is exactly `%`/`\r`/`\n`
// (percent FIRST, so the `%`-escapes introduced below are not double-escaped), then
// the two line terminators. The `::` command delimiter is NOT in that published table
// and is neutralised explicitly — a PR-controlled value carrying a literal `::` would
// otherwise mangle the `::error::` line or open a second same-line workflow command
// (an annotation-injection vector). The `::` replacement runs AFTER the `%`-escape so
// its introduced `%3A` is not itself re-percent-escaped. Lossless: renders as
// `%0A`/`%25`/`%3A%3A`, leaving single colons in legitimate reason text readable.
function escapeWorkflowData(s) {
  return String(s)
    .replaceAll("%", "%25")
    .replaceAll("\r", "%0D")
    .replaceAll("\n", "%0A")
    .replaceAll("::", "%3A%3A");
}

// FAFF-913: a THIRD renderer of the SAME verdict, alongside the text + summary-md
// renderers above — the verb owns rendering, so local and CI never drift. It surfaces
// the genuine failure as job-level `::error::` GitHub Actions annotations, the one
// surface a required-check failure directs the reader to (the Checks tab / PR banner),
// which the step summary and the separate PR bot comment are not. Writes to stdout via
// `console.log` — the same stream `renderGovernanceCheckText` uses, and the stream
// GitHub scans for workflow commands (the pinned annotation-stream contract the smoke
// test asserts against). CI-only and fail-only: a `::error::` line is meaningless noise
// outside an Actions runner or on a pass. Every spliced value is sanitized through
// `escapeWorkflowData` because annotation data (run/anchor ids, per-leg reason text)
// originates from PR-authored artifacts.
function renderGovernanceCheckAnnotations(verdict) {
  if (process.env.GITHUB_ACTIONS !== "true") return;
  if (verdict.pass) return;

  for (const reason of verdict.reasons) {
    console.log(`::error::faff governance-check: ${escapeWorkflowData(reason)}`);
  }

  // Detect on the STRUCTURED leg result — verdict.runs[].legs.merge_floor.pass is the
  // same field buildReasons reads — never by sniffing the free-text reason, so this hint
  // cannot drift from what actually failed. Emitted exactly once per invocation, however
  // many runs/anchors have a failing merge_floor leg. The literal carries none of the
  // escaped characters, but it rides the same helper so no future edit can reintroduce an
  // unescaped value on this path.
  if (verdict.runs.some((r) => r.legs && r.legs.merge_floor && r.legs.merge_floor.pass === false)) {
    console.log(
      "::error::faff governance-check: " +
        escapeWorkflowData(
          "merge_floor failures need recorded evidence (ac-checklist / review " +
            "verdict / holdout) before landing by hand. See " +
            "docs/guide/governance-check.md, or land the issue through " +
            "/faff-graft's review step instead.",
        ),
    );
  }
}

const { parseArgs, usageError } = require("./argv");
const GOVERNANCE_CHECK_SPEC = { flags: {
  "--json": { arity: 0 },
  "--run-dir": { arity: 1, repeatable: true }, "--issue": { arity: 1 }, "--level": { arity: 1 }, "--summary-md": { arity: 1 },
  // FAFF-568/623: anchors are integrity + merge-floor targets (never the run-scoped
  // completeness/budget/liveness sweep); --anchors-root re-asserts containment;
  // --derive-anchor-dirs is the Action's discovery mode (changed paths on stdin).
  "--anchor-dir": { arity: 1, repeatable: true }, "--legacy-policy": { arity: 1 },
  "--anchors-root": { arity: 1 }, "--derive-anchor-dirs": { arity: 1 },
  // FAFF-796: --from-tree switches --derive-anchor-dirs from the stdin/PR-diff source to a
  // filesystem walk of the anchors-path (the git-only run-level discovery source); --run
  // optionally scopes that walk to one run id.
  "--from-tree": { arity: 0 }, "--run": { arity: 1 },
  // FAFF-1278: the anchor evidence-schema leg gates instead of reporting.
  "--require-evidence-schema": { arity: 0 },
  // FAFF-1633: the published pull request body, read by the narrative reader alone.
  "--pr-body-file": { arity: 1 },
} };

function cmdGovernanceCheck(args) {
  const { values, errors } = parseArgs(args, GOVERNANCE_CHECK_SPEC);
  if (errors.length) return usageError(errors, "usage: faff governance-check --run-dir DIR... [--anchor-dir DIR...] [--anchors-root DIR] [--legacy-policy pass|warn|fail] [--issue ID] [--level L1|L2|L3|L4] [--require-evidence-schema] [--pr-body-file FILE] [--summary-md FILE] [--json] | --derive-anchor-dirs ANCHORS_PATH [--from-tree [--run RUN_ID]]");
  const json = !!values["--json"];

  // FAFF-568 fix pass: `--derive-anchor-dirs <ANCHORS_PATH>` — the Action's anchor
  // discovery core. Reads the PR diff's changed paths from stdin (one per line),
  // prints the derived, containment-checked anchor dirs to stdout (one per line),
  // warns on stderr for every dropped path. One home for the derivation rule — the
  // workflow shell never re-implements it with awk.
  //
  // FAFF-796: `--from-tree` swaps the stdin/PR-diff source for a filesystem walk of the
  // anchors-path (git-only run-level discovery, no PR diff exists) — same containment-checked
  // output, same dropped-path warnings, only the input source differs. `--run` scopes the walk.
  const derivePath = values["--derive-anchor-dirs"] === undefined ? null : values["--derive-anchor-dirs"];
  if (derivePath !== null) {
    if (!derivePath) {
      process.stderr.write("faff governance-check: --derive-anchor-dirs requires the anchors-path value\n");
      return 2;
    }
    const fromTree = !!values["--from-tree"];
    const runIdFlag = values["--run"] === undefined ? null : values["--run"];
    let dirs, dropped;
    if (fromTree) {
      ({ dirs, dropped } = deriveAnchorDirsFromTree(derivePath, runIdFlag));
    } else {
      let raw = "";
      try { raw = fs.readFileSync(0, "utf8"); } catch { raw = ""; }
      ({ dirs, dropped } = deriveAnchorDirs(raw.split("\n"), derivePath));
    }
    for (const d of dropped) process.stderr.write(`faff governance-check: anchor path dropped — ${d.reason}: ${d.path}\n`);
    for (const d of dirs) console.log(d);
    return 0;
  }

  const runDirs = values["--run-dir"] || [];
  const anchorDirs = values["--anchor-dir"] || [];
  const issueFlag = values["--issue"] || null;
  const levelFlag = values["--level"] || "L3";
  const legacyPolicy = values["--legacy-policy"] || "pass";
  const anchorsRoot = values["--anchors-root"] === undefined ? null : values["--anchors-root"];
  const summaryMdPath = values["--summary-md"] === undefined ? null : values["--summary-md"];

  let prBody;
  if (values["--pr-body-file"] !== undefined) {
    try { prBody = fs.readFileSync(values["--pr-body-file"], "utf8"); }
    catch {
      process.stderr.write(`faff governance-check: --pr-body-file unreadable: ${values["--pr-body-file"]}\n`);
      return 2;
    }
  }

  if (!runDirs.length && !anchorDirs.length) {
    process.stderr.write("faff governance-check: at least one --run-dir or --anchor-dir is required\n");
    return 2;
  }
  if (!FLOOR_LEVELS.includes(levelFlag)) {
    process.stderr.write(`faff governance-check: --level ${JSON.stringify(levelFlag)} not in {${FLOOR_LEVELS.join(",")}}\n`);
    return 2;
  }
  if (!["pass", "warn", "fail"].includes(legacyPolicy)) {
    process.stderr.write(`faff governance-check: --legacy-policy must be pass|warn|fail (got ${JSON.stringify(legacyPolicy)})\n`);
    return 2;
  }
  for (const d of [...runDirs, ...anchorDirs]) {
    if (!fs.existsSync(d) || !fs.statSync(d).isDirectory()) {
      process.stderr.write(`faff governance-check: run/anchor dir is not a directory: ${d}\n`);
      return 2;
    }
  }
  // FAFF-568 fix pass: with `--anchors-root` supplied, every `--anchor-dir` must
  // realpath-contain under it — a PR-controlled path that escapes the anchors
  // subtree is a fail-loud exit 2 (a redirected verification target, never verified).
  if (anchorsRoot) {
    for (const d of anchorDirs) {
      const violation = anchorDirContainmentViolation(d, anchorsRoot);
      if (violation) {
        process.stderr.write(`faff governance-check: --anchor-dir ${d} ${violation}\n`);
        return 2;
      }
    }
  }

  const root = findRoot();
  const nowMs = Date.now();
  const results = [];
  for (const d of runDirs) {
    const r = evaluateRunDir(d, { issue: issueFlag, level: levelFlag, nowMs, root, legacyPolicy, requireEvidenceSchema: !!values["--require-evidence-schema"], prBody });
    if (r.malformed) {
      process.stderr.write(`faff governance-check: ${r.run_dir}: ${r.error}\n`);
      return 2;
    }
    results.push(r);
  }
  // FAFF-568: anchors are integrity-verified always; FAFF-623: also merge-floor-verified
  // (never completeness/budget/liveness-swept — those stay run-scoped, see evaluateAnchorDir).
  for (const d of anchorDirs) {
    results.push(evaluateAnchorDir(d, legacyPolicy, levelFlag, { requireEvidenceSchema: !!values["--require-evidence-schema"], prBody }));
  }

  const pass = results.every((r) => r.pass);
  const reasons = results.flatMap(buildReasons);
  const verdict = { runs: results, pass, reasons };

  // FAFF-568 fix pass: legacy-policy `warn` actually warns — one stderr line per
  // integrity note (legacy/mixed under warn), distinct from a silent `pass`. The
  // note also rides the detail column in both renderers.
  for (const r of results) {
    if (r.legs.integrity && r.legs.integrity.note) {
      process.stderr.write(`faff governance-check: ${r.run_id}: integrity — ${r.legs.integrity.note}\n`);
    }
  }

  if (json) console.log(JSON.stringify(verdict));
  else renderGovernanceCheckText(verdict);
  if (summaryMdPath) {
    try { fs.appendFileSync(summaryMdPath, renderGovernanceCheckSummaryMd(verdict)); }
    catch (e) { process.stderr.write(`faff governance-check: warning — could not write --summary-md: ${e.message}\n`); }
  }
  // FAFF-913: job-level `::error::` annotations for a failing verdict. Rides only the
  // non-`json` path (matching the `if (json) … else renderGovernanceCheckText` split
  // above), so `--json` stdout stays pure JSON; the renderer itself is also CI-only and
  // fail-only. The `!json` guard is load-bearing and is observed by the smoke test.
  if (!json && !verdict.pass) renderGovernanceCheckAnnotations(verdict);

  return pass ? 0 : 1;
}

module.exports = {
  anchorDirContainmentViolation,
  buildReasons,
  cmdGovernanceCheck,
  deriveAnchorDirs,
  deriveAnchorDirsFromTree,
  evaluateAnchorDir,
  evaluateBudgetLeg,
  evaluateIntegrityLeg,
  evaluateLivenessLeg,
  evaluateMergeFloorLeg,
  evaluateRunDir,
  escapeWorkflowData,
  matchIssueFromBranchName,
  readBudgetCheckpoints,
  renderGovernanceCheckAnnotations,
  renderGovernanceCheckSummaryMd,
  renderGovernanceCheckText,
  resolveTargetIssues,
};
