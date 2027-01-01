// ===========================================================================
// === region:factory — prepcheck — verify faff-prep attached every spec it produced (same-turn). ===
// The Stop-hook sibling of runcheck (FAFF-178): "attach the produced spec" is a
// mechanical guarantee, not prose. prep writes an externalised attach-state marker
// at produce time (attached:false, before rendering) and flips it true after the
// tracker save_comment / git-only .faff/specs write; prepcheck audits those markers.
// Like runcheck it trusts prep's externalised marker — the CLI never touches the
// tracker (pure-function invariant). An open marker surfaces until resolved (attach,
// record disposition, or remove the marker); the happy-path flip keeps false-positives
// near-zero.
// ===========================================================================

// An "open" marker = a produced-but-not-attached spec that wasn't parked by design.

const fs = require("node:fs");
const path = require("node:path");
const { overlayHeartbeat, readHeartbeatFile } = require("./heartbeat");
const { runIsHeld } = require("./runcheck");
const { findRoot, readLedger } = require("./shared-infra");

function reviewEvidenceConfirmed(receipt) {
  return !!receipt && typeof receipt === "object" && !Array.isArray(receipt) &&
    (receipt.kind === undefined || receipt.kind === "comment") &&
    typeof receipt.path === "string" && receipt.path.trim() !== "" &&
    typeof receipt.sha256 === "string" && /^[a-f0-9]{64}$/.test(receipt.sha256) &&
    typeof receipt.comment_id === "string" && receipt.comment_id.trim() !== "" &&
    typeof receipt.confirmed_at === "string" && Number.isFinite(Date.parse(receipt.confirmed_at)) &&
    (receipt.parts === undefined || (Array.isArray(receipt.parts) && receipt.parts.length >= 2 &&
      receipt.parts.every((p) => !!p && typeof p.comment_id === "string" && p.comment_id.trim() !== "")));
}

function isPrepMarkerOpen(m) {
  return !!m && m.spec_produced === true && m.disposition !== "parked" &&
    (m.attached !== true || (Object.hasOwn(m, "review_evidence") && !reviewEvidenceConfirmed(m.review_evidence)));
}

// Pure audit over a marker array, with no filesystem access (mirrors
// computeParkHistory's pure shape).
function auditPrepMarkers(markers) {
  const open = [...new Set(markers.filter(isPrepMarkerOpen).map((m) => m.issue))].sort();
  return { open, scanned: markers.length };
}

// Read .faff/prep/*.json into a marker array; malformed / non-file entries are
// skipped (never fatal) — same tolerance as latestRunDir/readLedger.
function readPrepMarkers(root) {
  const dir = path.join(root, ".faff", "prep");
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith(".json")) continue;
    const p = path.join(dir, name);
    let st; try { st = fs.statSync(p); } catch { continue; }
    if (!st.isFile()) continue;
    let m; try { m = JSON.parse(fs.readFileSync(p, "utf8")); } catch { continue; }
    if (!m || typeof m !== "object") continue;
    if (!m.issue) m.issue = name.replace(/\.json$/, "");
    m.mtimeMs = st.mtimeMs; // FAFF-250: runtime-attached (NOT persisted) — the prepcheck hook's marker-mtime liveness floor reads it
    out.push(m);
  }
  return out;
}

function prepReason(open) {
  return (
    `faff prepcheck: faff-prep produced a spec for ${open.length} issue(s) but never ` +
    `confirmed its spec and review evidence: ${open.join(", ")}. A required publication is missing from the tracker ` +
    `(or .faff/specs in git-only mode) — that is a dropped spec, not a finished prep. Attach ` +
    `it (stamp → validate → save_comment → Todo), or record the park disposition, before stopping.`
  );
}

// ---------------------------------------------------------------------------
// FAFF-250 — ownership + liveness gate for the prepcheck Stop hook.
//
// Ports the FAFF-205 → FAFF-233/235 runcheck fix onto prepcheck. The Stop hook
// fires on EVERY session's turn-end and audits every .faff/prep/<ISSUE>.json
// marker globally; a parallel beep-boop drain's legitimately in-flight markers
// (spec_produced, attached:false) used to false-block an unrelated session that
// never produced that spec. The gate: HARD-BLOCK only for the session that OWNS
// the marker (env/session match) or an explicit --recover; a foreign marker a
// live owner still holds → silent; a foreign abandoned marker → a non-blocking
// WARN, never a hard block (FAFF-235 — a non-owner is never trapped).
//
// Pure-function CLI invariant: every signal comes from the marker file, the
// optionally-referenced run ledger, and process env — never the tracker. The
// recorded owner.pid is RECORDED for forensics but NEVER consulted in the
// decision (FAFF-233): a dead recorded pid is no evidence of death while a fresh
// liveness signal still arrives. Liveness is two-tier and never marker-self-
// referential — the marker is written twice (produce, attach) and never on a
// timer, so a heartbeat field ON it would reproduce the FAFF-234 confound; the
// fresh signals are the run ledger (kept fresh by FAFF-234) and the file mtime.
// ---------------------------------------------------------------------------

// NEW staleness window for the marker-mtime liveness floor. A SEPARATE constant
// from the ledger heartbeat window (RUN_HEARTBEAT_STALE_SECS) — the two measure
// different things (ledger heartbeat age vs marker file age) and may want
// independent tuning — but reuses runcheck's 900s value for consistency.
const PREP_MARKER_STALE_SECS_DEFAULT = 900;

function prepMarkerStaleSecs(env) {
  const raw = (env || process.env).FAFF_PREP_MARKER_STALE_SECS;
  const n = raw == null ? NaN : Number(raw);
  return Number.isFinite(n) && n > 0 ? n : PREP_MARKER_STALE_SECS_DEFAULT;
}

// Non-throwing readLedger for prepIsHeld's tier-(a) delegation: a marker's
// owner.run_dir may point at a deleted / rotated / never-existed run dir, so a
// missing OR malformed ledger must resolve to null (the tier no-ops, mtime
// decides) — never throw. Mirrors runcheck's readLedger-throws → silent handling.
function tryReadLedger(runDir) {
  try { return readLedger(runDir); } catch { return null; }
}

// Does the current session OWN this marker? Two signal-agnostic sources mirroring
// runIsOwned: the FAFF_RUN_DIR env pointer matched against owner.run_dir, OR
// owner.session_id matched against FAFF_SESSION_ID. Either match proves ownership.
// A marker with no owner (legacy/unowned) is never owned. An interactive session
// that sets neither env var can never be mistaken for a foreign marker's owner.
function prepIsOwned(marker, env) {
  const e = env || process.env;
  const owner = marker && marker.owner;
  if (!owner) return false; // legacy/unowned
  if (e.FAFF_RUN_DIR && owner.run_dir && path.resolve(e.FAFF_RUN_DIR) === path.resolve(owner.run_dir)) return true;
  if (owner.session_id && e.FAFF_SESSION_ID && owner.session_id === e.FAFF_SESSION_ID) return true;
  return false;
}

// Is a FOREIGN marker still HELD by a live owner? Two-tier (FAFF-250 OQ2) — held
// if EITHER tier judges it live:
//   (a) ledger-delegation — when owner.run_dir references a run ledger, delegate to
//       runIsHeld(that ledger) (the FAFF-234-kept-fresh signal). A missing /
//       unparseable ledger → null → the tier no-ops (never throws).
//   (b) marker-mtime floor — a marker file written within FAFF_PREP_MARKER_STALE_SECS
//       is presumed live. Catches the observed confound (stale ledger heartbeat but
//       fresh file) and covers interactive markers with no ledger to delegate to.
// Neither live ⇒ NOT held (abandoned). pid is NOT consulted (FAFF-233). An
// unreadable/missing mtime (non-finite) skips tier (b) → treated as stale.
function prepIsHeld(marker, markerMtimeMs, nowMs, env) {
  const owner = marker && marker.owner;
  if (owner && owner.run_dir) {
    const ledger = tryReadLedger(owner.run_dir);
    if (ledger) {
      // FAFF-355: overlay the delegated run's dedicated heartbeat file over its ledger
      // field before the (unchanged) runIsHeld predicate runs — tier (a) inherits
      // file-first liveness for free, same as runcheck --hook and the appetite pin.
      overlayHeartbeat(ledger, readHeartbeatFile(owner.run_dir));
      if (runIsHeld(ledger, nowMs, env)) return true; // tier (a)
    }
  }
  if (Number.isFinite(markerMtimeMs) && (nowMs - markerMtimeMs) / 1000 <= prepMarkerStaleSecs(env)) return true; // tier (b)
  return false;
}

// Pure per-marker decision for the prepcheck Stop hook (FAFF-250), the twin of
// runcheckHookDecision's per-ledger ternary. openMarkers are already filtered by
// isPrepMarkerOpen. Each marker is decided INDEPENDENTLY (mirroring runcheck's
// per-ledger decision — never a whole-batch block): owned → block (the FAFF-178
// backstop, preserved for the owning session regardless of liveness); foreign +
// held → silent; foreign + not-held → warn, unless --recover forces the block for
// deliberate human recovery. Returns { block: [issues], warn: [issues] } — block
// takes precedence when the hook emits. Reads each marker's runtime-attached
// mtimeMs (readPrepMarkers stamps it; the tests set it directly).
function prepcheckHookDecision(openMarkers, nowMs, env, opts) {
  const recover = !!(opts && opts.recover);
  const block = [];
  const warn = [];
  for (const m of openMarkers) {
    if (prepIsOwned(m, env)) { block.push(m.issue); continue; }       // own open marker → block (backstop)
    if (prepIsHeld(m, m.mtimeMs, nowMs, env)) continue;               // foreign + live → silent
    if (recover) block.push(m.issue);                                 // foreign + abandoned + --recover → block
    else warn.push(m.issue);                                         // foreign + abandoned → warn, NOT block
  }
  return { block: [...new Set(block)].sort(), warn: [...new Set(warn)].sort() };
}

// ---------------------------------------------------------------------------
// FAFF-258 — single-issue prepcheck mode: the orchestrator↔prep delegation
// reconciliation primitive. Extends FAFF-178's same-turn-attach guard from the
// interactive Stop-hook to the delegated/autonomous prep boundary, where a
// prep flow can emit its terminal token and return before the hook fires. A
// pure marker reader — no tracker call (the pure-function CLI invariant); the
// tracker spec-discovery read lives in the orchestrator's reconciliation.
//
// Additive only: gated on `--issue`, never touches the `--hook` code path
// above (byte-unchanged) or the plain/`--json` global-scan path below.
// ---------------------------------------------------------------------------

// Attempt to read+parse `.faff/prep/<issue>.json`. Returns a filesystem read
// result `{ exists, parseOk, marker }` — the classifier below is pure over
// this shape, so tests can drive it without touching disk.
function readPrepIssueFile(root, issueId) {
  const p = path.join(root, ".faff", "prep", `${issueId}.json`);
  if (!fs.existsSync(p)) return { exists: false };
  let raw;
  try { raw = fs.readFileSync(p, "utf8"); } catch { return { exists: true, parseOk: false }; }
  try {
    const marker = JSON.parse(raw);
    return { exists: true, parseOk: true, marker };
  } catch {
    return { exists: true, parseOk: false };
  }
}

// Pure five-state classifier (filesystem-free): given a read result + the
// optional caller-supplied run_dir, returns { payload, exitCode } per the
// FAFF-258 spec's verdict enum + exit map (0/0/1/2/2 for
// attached/parked/open/missing/malformed).
function classifyPrepIssue(issueId, read, runDir) {
  if (!read.exists) {
    return {
      payload: { issue: issueId, state: "missing", spec_produced: null, attached: null, disposition: null, owner: null, ts: null, owner_matches_run: null },
      exitCode: 2,
    };
  }
  const m = read.marker;
  if (!read.parseOk || !m || typeof m !== "object" || Array.isArray(m) || !("spec_produced" in m)) {
    return {
      payload: { issue: issueId, state: "malformed", spec_produced: null, attached: null, disposition: null, owner: null, ts: null, owner_matches_run: null },
      exitCode: 2,
    };
  }
  const owner = m.owner || null;
  const owner_matches_run = (runDir && owner && owner.run_dir)
    ? path.resolve(runDir) === path.resolve(owner.run_dir)
    : null;
  const payload = {
    issue: issueId,
    spec_produced: m.spec_produced,
    attached: m.attached === undefined ? null : m.attached,
    disposition: m.disposition === undefined ? null : m.disposition,
    owner,
    ts: m.ts === undefined ? null : m.ts,
    owner_matches_run,
  };
  if (m.disposition === "parked") return { payload: { ...payload, state: "parked" }, exitCode: 0 };
  if (isPrepMarkerOpen(m)) return { payload: { ...payload, state: "open" }, exitCode: 1 };
  if (m.spec_produced === true && m.attached === true) return { payload: { ...payload, state: "attached" }, exitCode: 0 };
  if (m.spec_produced === true && m.attached !== true) return { payload: { ...payload, state: "open" }, exitCode: 1 };
  return { payload: { ...payload, state: "missing" }, exitCode: 2 }; // spec_produced not true → produced nothing yet
}

// FAFF-992 — read the `park` ParkCause sub-object off a git-only prep marker. Deliberately SEPARATE
// from classifyPrepIssue (which stays byte-unchanged and never surfaces `park`, so the five-state
// classifier and its exit codes are untouched); FAFF-993's reconsider seam is the consumer. FAIL-SAFE:
// a parked marker with no `park` sub-object (legacy / hand-written) reads as a human park. The
// authoritative machine-checkability of the cited_input is applied by park-history.readReconsider;
// this surfaces the recorded fields faithfully with human fallbacks.
function readParkCause(marker) {
  const p = marker && typeof marker === "object" ? marker.park : null;
  if (!p || typeof p !== "object") {
    return { reconsider: "human", cause_class: null, parked_at: null, cited_input: null };
  }
  return {
    reconsider: p.reconsider === "machine" ? "machine" : "human",
    cause_class: typeof p.cause_class === "string" ? p.cause_class : null,
    parked_at: typeof p.parked_at === "string" ? p.parked_at : null,
    cited_input: (p.cited_input && typeof p.cited_input === "object") ? p.cited_input : null,
  };
}

function prepcheckIssue(root, issueId, runDir) {
  return classifyPrepIssue(issueId, readPrepIssueFile(root, issueId), runDir);
}

// FAFF-993 — the git-only awaiting-spec-review derivation. In tracker mode the FAFF-900 hold is
// carried by the `faff-awaiting-spec-review` label (a tracker no-op in git-only mode); in git-only
// mode the hold's only durable trace is `.faff/resume/<issue>/spec-review-hold.json`. Its PRESENCE
// is the git-only `awaitingSpecReview` signal the prep-queue membership consult maps to
// `faff next --awaiting-spec-review`, so a reconsidered (autonomous) or resolved (interactive) park
// re-enters at the spec-review gate rather than routing straight to graft. Deterministic, network-
// free (a local stat), fail-safe false on any read error. Surfaced on the impure `--issue --json`
// payload only — `classifyPrepIssue` stays filesystem-free and byte-unchanged.
function specReviewHoldPresent(root, issueId) {
  if (typeof root !== "string" || typeof issueId !== "string" || issueId.length === 0) return false;
  try { return fs.existsSync(path.join(root, ".faff", "resume", issueId, "spec-review-hold.json")); }
  catch { return false; }
}

const { parseArgs, usageError } = require("./argv");
const PREPCHECK_SPEC = { flags: {
  "--hook": { arity: 0 }, "--json": { arity: 0 }, "--recover": { arity: 0 },
  "--root": { arity: 1 }, "--issue": { arity: 1 }, "--run-dir": { arity: 1 },
} };

function cmdPrepcheck(args) {
  const { values, errors } = parseArgs(args, PREPCHECK_SPEC);
  if (errors.length) return usageError(errors, "usage: faff prepcheck [--issue ID [--run-dir DIR]] [--hook] [--recover] [--root DIR] [--json]");
  const hook = !!values["--hook"];
  const asJson = !!values["--json"];
  const get = (f) => (values[f] === undefined ? null : values[f]);
  const root = get("--root") || findRoot();

  // FAFF-258: single-issue mode — an exit-coded report (mirrors `runcheck RUN_DIR`),
  // not a hook payload, since it's orchestrator-consumed rather than a Stop-hook.
  // Gated on --issue; the --hook and global-scan paths below are untouched.
  const issue = get("--issue");
  if (issue) {
    const runDir = get("--run-dir");
    const { payload, exitCode } = prepcheckIssue(root, issue, runDir);
    // FAFF-993: surface the git-only awaiting-spec-review derivation (hold-file presence) on the
    // orchestrator-consumed payload, so beep-boop's git-only prep-queue membership can map it to
    // `faff next --awaiting-spec-review` (the label being a tracker no-op in git-only mode).
    payload.awaiting_spec_review = specReviewHoldPresent(root, issue);
    if (asJson) console.log(JSON.stringify(payload, null, 2));
    else console.log(`${payload.state}: ${issue}${payload.awaiting_spec_review ? " (awaiting spec-review)" : ""}`);
    return exitCode;
  }

  const markers = readPrepMarkers(root);
  const result = auditPrepMarkers(markers);

  if (hook) {
    // FAFF-250: per-marker ownership + liveness gate (the runcheck precedent).
    // Block only on a marker THIS session owns, or a foreign abandoned one under
    // --recover; a foreign live marker is silent; a foreign abandoned one warns.
    const recover = !!values["--recover"];
    const open = markers.filter(isPrepMarkerOpen);
    const d = prepcheckHookDecision(open, Date.now(), process.env, { recover });
    // block via the decision payload, not the exit code — same as runcheck --hook.
    if (d.block.length) console.log(JSON.stringify({ decision: "block", reason: prepReason(d.block) }));
    // FAFF-235: foreign + not-held → a one-line, NON-BLOCKING notice on stderr (never
    // the block payload), so a genuinely-abandoned foreign marker is still surfaced
    // without making an unrelated session un-exitable.
    else if (d.warn.length) process.stderr.write(`[warn] ${prepReason(d.warn)}\n`);
    return 0;
  }
  if (asJson) {
    console.log(JSON.stringify(result, null, 2));
  } else if (result.open.length) {
    console.log(`OPEN (${result.open.length}): ${result.open.join(", ")}`);
    console.log("→ prep produced these specs but never attached them: attach, or record the park disposition.");
  } else {
    console.log(`clean: ${result.scanned} prep marker(s), every produced spec attached.`);
  }
  return result.open.length ? 3 : 0;
}


module.exports = { PREP_MARKER_STALE_SECS_DEFAULT, auditPrepMarkers, classifyPrepIssue, cmdPrepcheck, isPrepMarkerOpen, prepIsHeld, prepIsOwned, prepMarkerStaleSecs, prepReason, prepcheckHookDecision, prepcheckIssue, readParkCause, readPrepIssueFile, readPrepMarkers, specReviewHoldPresent, tryReadLedger };
