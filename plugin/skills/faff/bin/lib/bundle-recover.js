// ===========================================================================
// === region:factory — bundle-recover — FAFF-820: recover safely on a later executor from a verified Phase 0 bundle ===
//
// A READ-ONLY recovery verb for a FRESH executor with no local `.faff/runs/<run-id>/`:
// discover the most recent Phase 0 recovery bundle for an issue across every run
// (FAFF-819's bundle store), verify it through the SAME fail-closed six-value ladder
// `faff bundle verify` uses (`classifyBundle`/`verifyBundleIdentity` — never forked),
// reconstruct the run directory at a fresh root from a CLEAN bundle's own bytes, and
// compute a read-only resume-or-park preview by handing the reconstructed ledger to
// the SAME shipped resume cores `faff lights-out --resume` uses (`classifyReEnterable`,
// `reconstructResumePlan`, `gatherResumeEvidence`).
//
// This verb writes NO owner state (never owner.status, never owner.epoch) and makes
// NO forge call (`gh`) — a shipped issue whose merge cannot be proven from bundle
// bytes parks, never skips (the bundle carries no merge-record.json, so the reused
// evidence gatherer's own null-recorded short-circuit already enforces this). The
// continuation that DOES write owner state stays `faff lights-out --resume <run-id>`,
// run separately once this verb reports `reconstructed` — see records/specs/
// 2026-08-17-faff-820-*.md §2 (out of scope) for the ADR-lineage rationale (ADR-0056/
// 0057/0098/0115: only the run's own agents write owner.status).
//
// Design-ambiguity note (flagged, not silently resolved): the spec's discovery
// mechanism is keyed by issue (`refs/faff/bundles/*/seg-*/<ISSUE>` / `.faff/bundles/
// */seg-*/<ISSUE>/`), which can never surface a run-close boundary (its boundary_key
// is literally "run-close", never an issue id) — yet spec §4's edge cases require a
// run-close bundle to be reachable "via --run-id". This module resolves that gap by
// additionally probing the run-close identity for the given --run-id directly (at the
// segment id observed on that run's own per-issue candidates, or segment 0 as a
// last-resort default when none was found) whenever --run-id is supplied. Flagged in
// the FAFF-820 build report for human confirmation.
// ===========================================================================

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { parseArgs, usageError } = require("./argv");
const { findRoot, readLedger, isSafeAnchorRelPath } = require("./shared-infra");
const { atomicWriteSingleValueFile, isValidIssueId, withLedgerLock } = require("./heartbeat");
const { verifyBundleIdentity, resolveBundleStore, resolveBundleStoreName } = require("./bundle");
const { classifyReEnterable, reconstructResumePlan } = require("./resume");
const { gatherResumeEvidence } = require("./lights-out");
const { computeEscapes } = require("./effects");
const { computeRecoveryDispositionVerdict } = require("./contract-defs");

const GIT_REMOTE_NAME = "origin"; // matches bundle.js's gitRemoteBundleStore default — never a second remote name

// ---------------------------------------------------------------------------
// PURE — selectMostRecent(cleanCandidates): the cross-run "most recent" pick (spec §3).
// `candidates` is [{ identity, ts }] — every entry ALREADY verified CLEAN by the caller
// (this function never re-derives a verdict). Orders by latest `last_safe_boundary.ts`,
// tiebreaks on the sortable `run-YYYYMMDD-HHMMSS` prefix of run_id, and reports an
// ambiguity signal when two DISTINCT candidates (different run_id or boundary_key) are
// indistinguishable on both. Selection ordering is explicitly best-effort, not
// correctness-bearing (spec §3 "Selection ordering is best-effort") — a wrong pick is
// bounded by the CLEAN-only admission gate and the park defaults, never a bad accept.
// ---------------------------------------------------------------------------
const RUN_ID_SORT_PREFIX_RE = /^run-(\d{8}-\d{6})/;
function runIdSortPrefix(runId) {
  const m = typeof runId === "string" ? runId.match(RUN_ID_SORT_PREFIX_RE) : null;
  return m ? m[1] : null;
}

function selectMostRecent(candidates) {
  const list = Array.isArray(candidates)
    ? candidates.filter((c) => c && c.identity && typeof c.ts === "string")
    : [];
  if (list.length === 0) return { chosen: null, ambiguous: false };

  const scored = list.map((c) => ({
    candidate: c,
    tsMs: Date.parse(c.ts),
    prefix: runIdSortPrefix(c.identity.run_id),
  }));
  scored.sort((a, b) => {
    const tsA = Number.isFinite(a.tsMs) ? a.tsMs : -Infinity;
    const tsB = Number.isFinite(b.tsMs) ? b.tsMs : -Infinity;
    if (tsB !== tsA) return tsB - tsA; // latest ts first
    const pa = a.prefix || "";
    const pb = b.prefix || "";
    if (pb !== pa) return pb.localeCompare(pa); // latest run_id prefix first
    return 0; // indistinguishable on both keys — the ambiguity check below decides
  });

  const top = scored[0];
  const runnerUp = scored[1];
  const distinctBundle = !!runnerUp && (
    runnerUp.candidate.identity.run_id !== top.candidate.identity.run_id
    || runnerUp.candidate.identity.boundary_key !== top.candidate.identity.boundary_key
  );
  const tied = distinctBundle
    && runnerUp.tsMs === top.tsMs
    && (runnerUp.prefix || "") === (top.prefix || "");
  if (tied) return { chosen: null, ambiguous: true };
  return { chosen: top.candidate, ambiguous: false };
}

// ---------------------------------------------------------------------------
// PURE — idempotencyDecision(existingLedgerBytes, bundleLedgerBytes): the write-once
// rule (spec §3, reusing the SAME rule `localExistingBundleResult` applies to a bundle
// store write). `absent` when nothing exists yet at the reconstruction target (proceed
// to write); `match` when the existing bytes equal the bundle's own (idempotent no-op);
// `conflict` when they differ (never overwritten — surfaced as an identity-conflict refusal).
// ---------------------------------------------------------------------------
// FAFF-1258: a third match case keeps a second recovery a no-op after the legacy-snapshot upgrade
// stamped the restored ledger. The comparison is semantic (never the serialiser's formatting): the
// snapshot parses with no schema_version, the existing ledger parses with schema_version 1, and the
// existing ledger minus its stamp deep-equals the snapshot, or the snapshot after redaction with the
// currently known secret values. A changed set of known secrets between recoveries reads as `conflict`.
function isStampedUpgradeOf(existingBytes, snapshotBytes) {
  const parse = (buf) => { try { return JSON.parse(buf.toString("utf8")); } catch { return undefined; } };
  const isRecord = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  const snapshot = parse(snapshotBytes);
  const existing = parse(existingBytes);
  if (!isRecord(snapshot) || !isRecord(existing) || "schema_version" in snapshot || existing.schema_version !== 1) return false;
  const { schema_version: _stamp, ...unstamped } = existing;
  const { isDeepStrictEqual } = require("node:util");
  if (isDeepStrictEqual(unstamped, snapshot)) return true;
  const { resolveKnownSecretValues, redactKnownSecrets } = require("./redact");
  return isDeepStrictEqual(unstamped, redactKnownSecrets(snapshot, resolveKnownSecretValues()));
}

function hasSchemaVersion(bytes) {
  try { const v = JSON.parse(bytes.toString("utf8")); return v !== null && typeof v === "object" && "schema_version" in v; } catch { return true; }
}

function idempotencyDecision(existingLedgerBytes, bundleLedgerBytes) {
  if (existingLedgerBytes === null || existingLedgerBytes === undefined) return "absent";
  const a = Buffer.isBuffer(existingLedgerBytes) ? existingLedgerBytes : Buffer.from(String(existingLedgerBytes));
  const b = Buffer.isBuffer(bundleLedgerBytes) ? bundleLedgerBytes : Buffer.from(String(bundleLedgerBytes));
  if (a.equals(b)) return "match";
  return isStampedUpgradeOf(a, b) ? "match" : "conflict";
}

// FAFF-1258: the restore stays a byte copy; a legacy (unstamped) snapshot is then upgraded through the
// shared serialisers. Runs after events.jsonl is in place, because the identity mutation appends a
// ledger-write event that re-syncs the ledger fold to the upgraded bytes. A failed upgrade leaves the
// restored bytes untouched and never changes the recovery's disposition or exit code.
function upgradeRestored(runDir, issueDir) {
  const warn = (what, e) => process.stderr.write(`bundle-recover: ${what}: ${e && e.message ? e.message : e}\n`);
  const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; } };
  const evidence = require("./evidence");
  const ledgerPath = path.join(runDir, "run-ledger.json");
  const ledger = readJson(ledgerPath);
  if (ledger && typeof ledger === "object" && !("schema_version" in ledger)) {
    try {
      const { mutateLedgerUnderLock } = require("./heartbeat");
      // a concurrent recovery may have stamped it since the read above: then there is nothing to write
      mutateLedgerUnderLock(runDir, (fresh) => (fresh && "schema_version" in fresh ? null : fresh));
    } catch (e) { warn("legacy ledger snapshot not upgraded", e); }
  } else if (ledger && typeof ledger === "object") {
    const r = evidence.validateEvidenceDocument("run-ledger.json", ledger);
    if (r.violations.length > 0) process.stderr.write(`bundle-recover: restored run-ledger.json has ${r.violations.length} schema violation(s), first: ${r.violations[0].message}\n`);
  }
  const landingPath = path.join(issueDir, "landing-progress.json");
  const landing = fs.existsSync(landingPath) ? readJson(landingPath) : null;
  if (landing && typeof landing === "object" && !Array.isArray(landing) && !("schema_version" in landing)) {
    try {
      const { writeRunState } = require("./effects");
      writeRunState("bundle-recover", "landing-progress.json", landingPath, landing, landing, undefined, { quiet: true });
    } catch (e) { warn("legacy landing-progress.json not upgraded", e); }
  }
}

// ---------------------------------------------------------------------------
// PURE — foldEscapesIntoPlan(plan, escapes): the escaped-effect fold (spec §3
// "Escaped-effect check" / §4 preview_resume). Any `computeEscapes` escape moves its
// issue OUT of every dispatch-eligible bucket and INTO park — an ambiguous effect state
// must never read as skip/continue/redispatch, only as a park needing reconciliation.
// An issue already parked (e.g. a shipped-divergence park) is left as-is, never duplicated.
// ---------------------------------------------------------------------------
function foldEscapesIntoPlan(plan, escapes) {
  const base = plan && typeof plan === "object" ? plan : {};
  const next = {
    skip: Array.isArray(base.skip) ? base.skip.slice() : [],
    continue_review: Array.isArray(base.continue_review) ? base.continue_review.slice() : [],
    continue_from_push: Array.isArray(base.continue_from_push) ? base.continue_from_push.slice() : [],
    redispatch: Array.isArray(base.redispatch) ? base.redispatch.slice() : [],
    park: Array.isArray(base.park) ? base.park.slice() : [],
    terminal: Array.isArray(base.terminal) ? base.terminal.slice() : [],
    drain_remainder: base.drain_remainder !== false,
  };
  for (const esc of (escapes || [])) {
    const issue = esc.issue;
    if (next.park.some((p) => p.issue === issue)) continue; // already parked — never a duplicate/contradictory entry
    next.skip = next.skip.filter((i) => i !== issue);
    next.continue_review = next.continue_review.filter((i) => i !== issue);
    next.continue_from_push = next.continue_from_push.filter((i) => i !== issue);
    next.redispatch = next.redispatch.filter((i) => i !== issue);
    next.park.push({
      issue,
      divergence: {
        class: "escaped-side-effect",
        issue,
        detail: `${(esc.escaped || []).length} observed effect(s) at step ${esc.step} with no covering declaration`,
      },
    });
  }
  return next;
}

// PURE — the shared shape of a refused disposition (spec §3 RecoveryDisposition record).
function refusedDisposition({ bundle_verdict, bundle_identity, run_id, boundary_kind, reason, candidates_considered }) {
  return {
    verb: "bundle-recover",
    disposition: "refused",
    bundle_verdict,
    bundle_identity: bundle_identity || null,
    run_id: run_id || "",
    run_dir: null,
    boundary_kind: boundary_kind || "issue-merge-floor",
    reason,
    resume_preview: null,
    candidates_considered: Number.isInteger(candidates_considered) ? candidates_considered : 0,
  };
}

// ---------------------------------------------------------------------------
// IMPURE — cross-run discovery (spec §3 "Cross-run discovery mechanism"). Store-specific,
// reusing each occupant's own primitives/idiom; returns raw {run_id, run_segment_id,
// boundary_kind, boundary_key} candidates to verify (never a verdict itself — verification
// is always the separate, unforked verifyBundleIdentity step below).
// ---------------------------------------------------------------------------
function discoverLocalCandidates(root, issue) {
  const bundlesRoot = path.join(root, ".faff", "bundles");
  const out = [];
  let runDirs;
  try { runDirs = fs.readdirSync(bundlesRoot); } catch { return out; }
  for (const runId of runDirs) {
    let segDirs;
    try { segDirs = fs.readdirSync(path.join(bundlesRoot, runId)); } catch { continue; }
    for (const seg of segDirs) {
      const m = seg.match(/^seg-(\d+)$/);
      if (!m) continue;
      const boundaryDir = path.join(bundlesRoot, runId, seg, issue);
      if (fs.existsSync(path.join(boundaryDir, "manifest.json"))) {
        out.push({ run_id: runId, run_segment_id: Number(m[1]), boundary_kind: "issue-merge-floor", boundary_key: issue });
      }
    }
  }
  return out;
}

function discoverLocalRunCloseCandidate(root, runId, segmentId) {
  const dir = path.join(root, ".faff", "bundles", runId, `seg-${segmentId}`, "run-close");
  if (fs.existsSync(path.join(dir, "manifest.json"))) {
    return { run_id: runId, run_segment_id: segmentId, boundary_kind: "run-close", boundary_key: "run-close" };
  }
  return null;
}

// Widens gitRemoteBundleStore.listBoundaries' own ls-remote glob idiom (bundle.js
// `refs/faff/bundles/${run_id}/seg-${run_segment_id}/*`) from one (run_id, segment) to
// every run's boundary ref for this issue — the SAME "no fetch, one ls-remote" read shape.
function discoverGitRemoteCandidates(root, issue) {
  const pattern = `refs/faff/bundles/*/seg-*/${issue}`;
  const r = spawnSync("git", ["-C", root, "ls-remote", GIT_REMOTE_NAME, pattern], { encoding: "utf8" });
  if (r.status !== 0 || r.error) return { candidates: [], unreachable: true };
  const out = [];
  for (const line of (r.stdout || "").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const refPath = trimmed.split(/\s+/)[1];
    const m = refPath && refPath.match(/^refs\/faff\/bundles\/([^/]+)\/seg-(\d+)\/(.+)$/);
    if (!m || m[3] !== issue) continue; // defence in depth against a glob false-positive
    out.push({ run_id: m[1], run_segment_id: Number(m[2]), boundary_kind: "issue-merge-floor", boundary_key: m[3] });
  }
  return { candidates: out, unreachable: false };
}

function discoverGitRemoteRunCloseCandidate(root, runId, segmentId) {
  const ref = `refs/faff/bundles/${runId}/seg-${segmentId}/run-close`;
  const r = spawnSync("git", ["-C", root, "ls-remote", GIT_REMOTE_NAME, ref], { encoding: "utf8" });
  if (r.status !== 0 || r.error || !(r.stdout || "").trim()) return null;
  return { run_id: runId, run_segment_id: segmentId, boundary_kind: "run-close", boundary_key: "run-close" };
}

// discover_by_issue (spec §4 step 2): store-dispatch + the --run-id narrowing + the
// run-close-via---run-id probe (see the module banner's flagged design-ambiguity note).
function discoverCandidates({ storeName, root, issue, runId }) {
  let raw;
  let unreachable = false;
  if (storeName === "git-remote") {
    const r = discoverGitRemoteCandidates(root, issue);
    raw = r.candidates;
    unreachable = r.unreachable;
  } else {
    raw = discoverLocalCandidates(root, issue);
  }
  if (runId) raw = raw.filter((c) => c.run_id === runId);
  if (runId && !unreachable) {
    const segmentsToProbe = raw.length ? [...new Set(raw.map((c) => c.run_segment_id))] : [0];
    for (const seg of segmentsToProbe) {
      const rc = storeName === "git-remote"
        ? discoverGitRemoteRunCloseCandidate(root, runId, seg)
        : discoverLocalRunCloseCandidate(root, runId, seg);
      if (rc) raw.push(rc);
    }
  }
  return { candidates: raw, unreachable };
}

// ---------------------------------------------------------------------------
// IMPURE — fetch two of a CLEAN bundle's own already-proven member bytes for
// reconstruction (ledger_snapshot, anchors). No re-verification here — the digest chain
// was already proven CLEAN for this exact identity by verifyBundleIdentity/classifyBundle;
// this is a second READ of already-trusted bytes, never a second trust decision.
// ---------------------------------------------------------------------------
function fetchCleanMemberBytes(store, identity, names) {
  const out = {};
  for (const name of names) {
    const m = store.member(identity, name);
    if (!m || m.status !== "ok") {
      throw new Error(`member ${name} unreadable after a CLEAN verdict for ${identity.run_id}/${identity.boundary_key} — internal fault`);
    }
    out[name] = m.bytes;
  }
  return out;
}

// ---------------------------------------------------------------------------
// IMPURE — reconstruct_projection (spec §3/§4): write EXACTLY three targets from the
// CLEAN bundle's own bytes — nothing else is claimed as recovered (no shell, container,
// worktree, or per-issue build checkpoint outside the anchor's own files map). FAFF-845 adds one
// ADDITIVE fourth write, strictly guarded on presence: a restored landing-progress.json is also
// copied to <run-dir>/<issue>/ (Option A) so it stays readable via the existing reader; a bundle
// with no landing-progress.json still writes only the original three targets.
// ---------------------------------------------------------------------------
// A CLEAN verdict proves the anchors member's BYTES match the bundle's own recorded digest —
// it proves nothing about the rel-paths encoded inside those bytes being safe to join onto a
// real directory. Reject absolute paths and any ".."-segment before ever touching disk: this
// write is a NEW persistent-write surface (bundle.js's own tamper check only ever materialises
// into a throwaway temp dir), so the containment guard is defence-in-depth within FAFF-819's
// CLEAN trust model, not a redundant check.
// FAFF-865: isSafeAnchorRelPath now lives in shared-infra.js (a leaf module both this file and
// bundle.js already import), reused here via the destructure above — its public export from
// THIS module's own module.exports is unchanged (see the re-export below).

// FAFF-876 — a run-close anchor's `files` map has no flat top-level "events.jsonl" key (the
// run-anchor root nests one verbatim copy per admitted-issue subdir instead — see bundle.js's
// readAnchorDir, which this mirrors). Every per-issue copy is byte-identical (mintIssueAnchor
// always copies the SAME run-level events.jsonl), so the first one found (sorted) suffices as
// the reconstructed run-dir's own copy. Returns null when none exists (e.g. an all-parked run).
function firstNestedEventsKey(files) {
  const keys = Object.keys(files).filter((k) => k.endsWith("/events.jsonl")).sort();
  return keys.length ? keys[0] : null;
}

// PURE — validate the anchors member before any disk write: valid JSON, an events.jsonl key, and
// only contained rel-paths. Throws on any failure, so a refusal never leaves a partial write.
function validateProjection(identity, memberBytes) {
  let anchors;
  try { anchors = JSON.parse(memberBytes.anchors.toString("utf8")); }
  catch (e) { throw new Error(`anchors member is not valid JSON after a CLEAN verdict: ${e.message}`); }
  const files = (anchors && typeof anchors.files === "object" && anchors.files) ? anchors.files : {};
  // hasOwnProperty, never a truthiness check — an empty (but PRESENT) events.jsonl
  // base64-decodes to "", which is falsy and would wrongly read as absent.
  const eventsKey = identity.boundary_kind === "run-close" ? firstNestedEventsKey(files) : "events.jsonl";
  if (!eventsKey || !Object.prototype.hasOwnProperty.call(files, eventsKey)) {
    // REQUIRED_MEMBERS + mintIssueAnchor guarantee a CLEAN bundle's anchor always carries
    // events.jsonl — reaching here is an internal fault, not a normal branch.
    throw new Error("a CLEAN bundle's anchor carries no events.jsonl — internal fault");
  }
  for (const rel of Object.keys(files)) {
    if (!isSafeAnchorRelPath(rel)) {
      throw new Error(`anchors member carries an unsafe path "${rel}" (absolute or '..'-escaping) — refusing to write outside the anchor directory`);
    }
  }
  return { files, eventsKey };
}

// `written` (optional) collects every file this call writes and every directory it creates, so a
// failed restore can remove exactly those and nothing that was already there (removeWritten).
function reconstructProjection(targetRoot, identity, memberBytes, written = { files: [], dirs: [] }) {
  const { files, eventsKey } = validateProjection(identity, memberBytes);
  const runId = identity.run_id;
  const boundaryKey = identity.boundary_key;
  const runDir = path.join(targetRoot, ".faff", "runs", runId);
  // FAFF-876 — run-close resolves the run-anchor ROOT directly (no boundaryKey subdir),
  // mirroring bundle.js's readAnchorDir; every other boundary_kind keeps today's
  // <runId>/<boundaryKey>/ resolution, unchanged.
  const anchorDir = identity.boundary_kind === "run-close"
    ? path.join(targetRoot, ".faff", "anchors", runId)
    : path.join(targetRoot, ".faff", "anchors", runId, boundaryKey);
  const mkdir = (dir) => {
    const first = fs.mkdirSync(dir, { recursive: true });
    if (first) written.dirs.push({ first, last: dir });
  };
  const target = (file) => { written.files.push(file); return file; };

  mkdir(runDir);
  // atomic publish of the same bytes: ledger readers do not take the lock, so they must never see a torn file
  atomicWriteSingleValueFile(target(path.join(runDir, "run-ledger.json")), memberBytes.ledger_snapshot);
  for (const [rel, b64] of Object.entries(files)) {
    const dest = path.join(anchorDir, rel);
    mkdir(path.dirname(dest));
    fs.writeFileSync(target(dest), Buffer.from(b64, "base64"));
  }
  fs.copyFileSync(path.join(anchorDir, eventsKey), target(path.join(runDir, "events.jsonl")));

  // FAFF-845 (Option A, owned here) — additive: when the restored anchor carries a
  // landing-progress.json (rides in via events.js's optionalFloorFiles, FAFF-846), copy it up
  // into <run-dir>/<issue>/ too, matching where `faff landing-progress read <run-dir> <issue>`
  // looks. Guarded strictly on presence — a bundle with no landing-progress.json writes nothing
  // extra here, so this projection stays byte-identical to today's for every such bundle.
  // identity.boundary_key is already charset-validated upstream (validateIdentityForHandle) —
  // reused here, no new untrusted path surface.
  const landingSrc = path.join(anchorDir, "landing-progress.json");
  if (fs.existsSync(landingSrc)) {
    const issueDir = path.join(runDir, boundaryKey);
    mkdir(issueDir);
    fs.copyFileSync(landingSrc, target(path.join(issueDir, "landing-progress.json")));
  }
  const hasScopedEvidence = ["ac-tool-evidence.json", "delivery-scope.json"].some(name => fs.existsSync(path.join(anchorDir, name)));
  for (const name of hasScopedEvidence ? ["ac-checklist.json", "ac-tool-evidence.json", "review-verdict.json", "human-only-acs.json", "review-acceptance.json", "ac-exception-ratification.json", "spec-commit.json", "delivery-scope.json"] : []) {
    const src = path.join(anchorDir, name);
    if (!fs.existsSync(src)) continue;
    const issueDir = path.join(runDir, boundaryKey);
    mkdir(issueDir);
    fs.copyFileSync(src, target(path.join(issueDir, name)));
  }
  return { runDir, anchorDir };
}

// Best-effort undo of a failed reconstructProjection: delete the files it wrote, ledger first so a partial
// cleanup still reads as `absent` next time, then each directory it created, deepest first, only while
// empty. Never recursive, so pre-existing files and the held lock survive.
function removeWritten(written) {
  for (const file of written.files) {
    try { fs.rmSync(file, { force: true }); } catch { /* best-effort cleanup */ }
  }
  for (const { first, last } of [...written.dirs].reverse()) {
    const top = path.resolve(first);
    for (let dir = path.resolve(last); dir.startsWith(top); dir = path.dirname(dir)) {
      try { fs.rmdirSync(dir); } catch { break; }
      if (dir === top) break;
    }
  }
}

// FAFF-1281 — the restore section: the existence read, the write-once decision and, on `absent`, every
// restore write happen under the run-ledger lock, so two recoveries of one run cannot both restore.
// The legacy upgrade runs after release (the lock is not re-entrant). Returns
// { decision: absent|match|conflict|locked|failed, createdRunDir, existingStamped?, error? }.
function restoreUnderLedgerLock(root, runDir, identity, memberBytes) {
  let createdRunDir = false;
  const attempt = () => {
    try { createdRunDir = Boolean(fs.mkdirSync(runDir, { recursive: true })) || createdRunDir; }
    catch (error) { return { decision: "failed", error }; }
    return withLedgerLock(runDir, () => {
      let existing = null;
      try { existing = fs.readFileSync(path.join(runDir, "run-ledger.json")); }
      catch (e) { if (!e || e.code !== "ENOENT") throw e; }
      const decision = idempotencyDecision(existing, memberBytes.ledger_snapshot);
      if (decision === "absent") {
        const written = { files: [], dirs: [] };
        try { reconstructProjection(root, identity, memberBytes, written); }
        catch (error) { removeWritten(written); return { decision: "failed", error }; }
      }
      return { decision, existingStamped: existing !== null && hasSchemaVersion(existing) };
    });
  };
  const lockFailure = (e) => {
    if (e && e.code === "LEDGER_LOCKED") return { decision: "locked" };
    if (e && e.code === "ENOENT") return { decision: "failed", error: e };
    throw e;
  };
  // An ENOENT on acquire means a concurrent failed recovery removed the empty run dir between our
  // mkdir and our lock: retry mkdir-then-lock once, with a fresh lock budget.
  const section = (() => {
    try { return attempt(); }
    catch (e) { if (!e || e.code !== "ENOENT") return lockFailure(e); }
    try { return attempt(); }
    catch (e) { return lockFailure(e); }
  })();
  return { ...section, createdRunDir };
}

// ---------------------------------------------------------------------------
// IMPURE (read-only) — preview_resume (spec §4): gathers evidence from the reconstructed
// directory the SAME way `resumeLightsOut` does (the unforked `gatherResumeEvidence`),
// runs the SAME pure `classifyReEnterable`/`reconstructResumePlan` cores, and folds in
// any `computeEscapes` escape over the reconstructed anchor's declared-effects.jsonl.
// Writes nothing: no ledger write, no owner.epoch/owner.status, no heartbeat file.
// ---------------------------------------------------------------------------
function readDeclaredEffectsEntries(anchorDir) {
  const p = path.join(anchorDir, "declared-effects.jsonl");
  if (!fs.existsSync(p)) return [];
  return fs.readFileSync(p, "utf8").split("\n").filter((l) => l.trim() !== "")
    .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

// PURE — the canonical "nothing to resume" plan: every bucket empty, drain_remainder false
// (there is no admitted-set settlement left to drain — the run itself is not re-enterable).
function emptyResumePlan() {
  return { skip: [], continue_review: [], continue_from_push: [], redispatch: [], park: [], terminal: [], drain_remainder: false };
}

function previewResume(runDir, root, boundaryKey) {
  const ledger = readLedger(runDir);
  // No live heartbeat is possible on a reconstructed directory (spec "Cross-box liveness"):
  // this verb never writes a heartbeat file for a run it did not itself continue, and a
  // fresh box cannot observe the original box's process — held is always false here.
  const cls = classifyReEnterable(ledger, { held: false });
  if (!cls.reEnterable) {
    // done-clean (or any other refusal state, e.g. a run-close ledger with every outcome
    // already settled) has nothing left to resume — running reconstructResumePlan here would
    // wrongly park a settled, unprovable-merge issue on a run nobody will ever continue. The
    // `state` field already carries WHY (done-clean, live-running, ...); the plan itself stays
    // the canonical empty shape.
    return { reEnterable: false, state: cls.state, plan: emptyResumePlan() };
  }
  const evidence = gatherResumeEvidence(runDir, root, ledger, null);
  let plan = reconstructResumePlan(ledger, evidence);

  const runId = path.basename(runDir);
  const anchorDir = path.join(root, ".faff", "anchors", runId, boundaryKey);
  const entries = readDeclaredEffectsEntries(anchorDir);
  const { escapes } = computeEscapes(entries, null);
  plan = foldEscapesIntoPlan(plan, escapes);

  return { reEnterable: true, state: cls.state, plan };
}

// ---------------------------------------------------------------------------
// IMPURE shell — bundleRecover (spec §4 PROCEDURE bundle_recover): resolve, discover,
// verify, select, reconstruct, preview, report. Every read-only step reuses a shipped
// primitive verbatim; this function introduces no new verification/resume logic.
// ---------------------------------------------------------------------------
function bundleRecover({ issue, runId, root, dryRun, store, storeName }) {
  const resolvedRoot = root || findRoot();
  const resolvedStoreName = storeName || resolveBundleStoreName(resolvedRoot);
  const resolvedStore = store || resolveBundleStore(resolvedRoot);

  const { candidates: rawCandidates, unreachable } = discoverCandidates({
    storeName: resolvedStoreName, root: resolvedRoot, issue, runId,
  });
  if (unreachable) {
    return refusedDisposition({
      bundle_verdict: "VERIFICATION_UNAVAILABLE", bundle_identity: null, run_id: runId || "",
      boundary_kind: "issue-merge-floor",
      reason: `the ${resolvedStoreName} store's backing remote is unreachable — discovery could not enumerate bundles for ${issue}`,
      candidates_considered: 0,
    });
  }
  if (rawCandidates.length === 0) {
    return refusedDisposition({
      bundle_verdict: "MISSING", bundle_identity: null, run_id: runId || "",
      boundary_kind: "issue-merge-floor",
      reason: `no bundle for ${issue} in the ${resolvedStoreName} store`,
      candidates_considered: 0,
    });
  }

  const verified = rawCandidates.map((identity) => verifyBundleIdentity(identity, { root: resolvedRoot, store: resolvedStore }));

  const clean = [];
  const cleanDroppedForTs = []; // CLEAN candidates whose own last_safe_boundary.ts was missing/unreadable/malformed — kept separate so a refusal never claims "no CLEAN bundle" when one genuinely was CLEAN
  for (const v of verified) {
    if (v.verdict !== "CLEAN") continue;
    let ts = null;
    try {
      const m = resolvedStore.member(v.identity, "last_safe_boundary");
      if (m && m.status === "ok") {
        const parsed = JSON.parse(m.bytes.toString("utf8"));
        if (typeof parsed.ts === "string") ts = parsed.ts;
      }
    } catch { ts = null; }
    if (ts) clean.push({ identity: v.identity, ts });
    else cleanDroppedForTs.push(v);
  }

  if (clean.length === 0 && cleanDroppedForTs.length > 0) {
    // A defensive-only path: classifyBundle already proved CLEAN, so the digest chain is
    // intact — this only fires if last_safe_boundary itself is unreadable/malformed at read
    // time (a store hiccup between verify and this second member fetch, or a genuinely
    // malformed member classifyBundle's own MALFORMED leg somehow missed). Never report "no
    // CLEAN bundle" here — one WAS CLEAN; name the real, specific reason instead.
    const cause = cleanDroppedForTs[0];
    return refusedDisposition({
      bundle_verdict: "CLEAN", bundle_identity: cause.identity,
      run_id: (cause.identity && cause.identity.run_id) || runId || "",
      boundary_kind: (cause.identity && cause.identity.boundary_kind) || "issue-merge-floor",
      reason: `a CLEAN bundle for ${issue} carried no usable last_safe_boundary.ts (the member was missing, unreadable, or malformed at read time) — refusing rather than guessing a recency order`,
      candidates_considered: rawCandidates.length,
    });
  }

  if (clean.length === 0) {
    const preferred = verified.find((v) => v.verdict === "STALE") || verified[0];
    const supersededNote = preferred.superseded_by
      ? `; superseded_by ${preferred.superseded_by.run_id}/${preferred.superseded_by.boundary_key}` : "";
    return refusedDisposition({
      bundle_verdict: preferred.verdict, bundle_identity: preferred.identity,
      run_id: (preferred.identity && preferred.identity.run_id) || runId || "",
      boundary_kind: (preferred.identity && preferred.identity.boundary_kind) || "issue-merge-floor",
      reason: `no CLEAN bundle for ${issue}; verdicts seen: ${verified.map((v) => v.verdict).join(", ")}${supersededNote}`,
      candidates_considered: rawCandidates.length,
    });
  }

  const { chosen, ambiguous } = selectMostRecent(clean);
  if (ambiguous) {
    return refusedDisposition({
      bundle_verdict: "CLEAN", bundle_identity: null, run_id: runId || "",
      boundary_kind: "issue-merge-floor",
      reason: `two equally-recent CLEAN bundles for ${issue} — refusing to guess`,
      candidates_considered: rawCandidates.length,
    });
  }

  const identity = chosen.identity;
  const memberBytes = fetchCleanMemberBytes(resolvedStore, identity, ["ledger_snapshot", "anchors"]);

  const realRunDir = path.join(resolvedRoot, ".faff", "runs", identity.run_id);
  const refuse = (reason) => refusedDisposition({
    bundle_verdict: "CLEAN", bundle_identity: identity, run_id: identity.run_id, boundary_kind: identity.boundary_kind,
    reason, candidates_considered: rawCandidates.length,
  });
  const conflictReason = `a different run-ledger.json already exists at ${realRunDir} (write-once — never overwritten)`;
  const issueDirOf = (runDir) => path.join(runDir, identity.boundary_key);
  const noop = () => ({
    verb: "bundle-recover", disposition: "noop-already-present", bundle_verdict: "CLEAN", bundle_identity: identity,
    run_id: identity.run_id, run_dir: realRunDir, boundary_kind: identity.boundary_kind,
    reason: "the reconstructed run directory already exists with a byte-identical ledger — nothing to do",
    resume_preview: previewResume(realRunDir, resolvedRoot, identity.boundary_key).plan,
    candidates_considered: rawCandidates.length,
  });

  if (dryRun) {
    // Read-only against the real root, so no lock: the real ledger is read, never written.
    const realLedgerPath = path.join(realRunDir, "run-ledger.json");
    const existingLedgerBytes = fs.existsSync(realLedgerPath) ? fs.readFileSync(realLedgerPath) : null;
    const decision = idempotencyDecision(existingLedgerBytes, memberBytes.ledger_snapshot);
    if (decision === "conflict") return refuse(conflictReason);
    if (decision === "match") return noop();
    const scratchRoot = fs.mkdtempSync(path.join(os.tmpdir(), "faff-bundle-recover-dry-"));
    try {
      let scratchRunDir;
      try {
        ({ runDir: scratchRunDir } = reconstructProjection(scratchRoot, identity, memberBytes));
        upgradeRestored(scratchRunDir, issueDirOf(scratchRunDir));
      } catch (e) {
        // The scratch dir is discarded either way (the finally); the failure still surfaces as a
        // founded refusal, not an uncaught throw.
        return refuse(`reconstruction failed: ${e.message}`);
      }
      const preview = previewResume(scratchRunDir, scratchRoot, identity.boundary_key);
      return {
        verb: "bundle-recover", disposition: "reconstructed", bundle_verdict: "CLEAN", bundle_identity: identity,
        run_id: identity.run_id, run_dir: realRunDir, boundary_kind: identity.boundary_kind,
        reason: "dry-run — would reconstruct and preview the resume plan; the real root was left untouched",
        resume_preview: preview.plan, candidates_considered: rawCandidates.length, dry_run: true,
      };
    } finally {
      fs.rmSync(scratchRoot, { recursive: true, force: true });
    }
  }

  // Validate before creating anything, so a malformed anchors member leaves the real root untouched.
  try { validateProjection(identity, memberBytes); }
  catch (e) { return refuse(`reconstruction failed: ${e.message}`); }

  const section = restoreUnderLedgerLock(resolvedRoot, realRunDir, identity, memberBytes);
  if (section.createdRunDir && (section.decision === "locked" || section.decision === "failed")) {
    // Refuse rather than leave a half-written directory; only a run dir this call created, and only when empty.
    try { fs.rmdirSync(realRunDir); } catch { /* not empty, or already gone */ }
  }
  if (section.decision === "conflict") return refuse(conflictReason);
  if (section.decision === "locked") {
    return refuse(`the run-ledger lock at ${realRunDir} is held by another writer; nothing restored`);
  }
  if (section.decision === "failed") return refuse(`reconstruction failed: ${section.error.message}`);
  if (section.decision === "match") {
    // a first recovery whose upgrade failed leaves the unstamped snapshot bytes in place; finish it now
    if (!section.existingStamped) upgradeRestored(realRunDir, issueDirOf(realRunDir));
    return noop();
  }

  upgradeRestored(realRunDir, issueDirOf(realRunDir));
  const preview = previewResume(realRunDir, resolvedRoot, identity.boundary_key);
  return {
    verb: "bundle-recover", disposition: "reconstructed", bundle_verdict: "CLEAN", bundle_identity: identity,
    run_id: identity.run_id, run_dir: realRunDir, boundary_kind: identity.boundary_kind,
    reason: "reconstructed from a CLEAN Phase 0 recovery bundle",
    resume_preview: preview.plan, candidates_considered: rawCandidates.length,
  };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------
const BUNDLE_RECOVER_SPEC = {
  flags: {
    "--json": { arity: 0 }, "--dry-run": { arity: 0 },
    "--issue": { arity: 1 }, "--run-id": { arity: 1 }, "--root": { arity: 1 },
  },
};
const USAGE = "usage: faff bundle-recover --issue ISSUE-ID [--run-id ID] [--root DIR] [--dry-run] [--json]";

function bundleRecoverExitCode(disposition) {
  return (disposition === "reconstructed" || disposition === "noop-already-present") ? 0 : 1;
}

function emit(contractData, asJson) {
  if (asJson) { console.log(JSON.stringify(contractData)); return; }
  const lines = [`bundle-recover: ${contractData.disposition}${contractData.dry_run ? " (dry-run)" : ""} — ${contractData.reason}`];
  if (contractData.bundle_identity) {
    const id = contractData.bundle_identity;
    lines.push(`  identity: ${id.run_id}/seg-${id.run_segment_id}/${id.boundary_key} (${contractData.bundle_verdict})`);
  } else {
    lines.push(`  bundle_verdict: ${contractData.bundle_verdict}`);
  }
  if (contractData.run_dir) lines.push(`  run_dir: ${contractData.run_dir}`);
  if (contractData.resume_preview) {
    const p = contractData.resume_preview;
    lines.push(`  resume preview — skip:${p.skip.length} continue_review:${p.continue_review.length} continue_from_push:${p.continue_from_push.length} redispatch:${p.redispatch.length} park:${p.park.length} terminal:${(p.terminal || []).length}`);
  }
  console.log(lines.join("\n"));
}

function cmdBundleRecover(args) {
  const { values, errors } = parseArgs(args, BUNDLE_RECOVER_SPEC);
  if (errors.length) return usageError(errors, USAGE);
  const issue = values["--issue"] || null;
  if (!issue) { process.stderr.write(`faff bundle-recover: --issue is required\n${USAGE}\n`); return 2; }
  if (!isValidIssueId(issue)) { process.stderr.write(`faff bundle-recover: --issue ${JSON.stringify(issue)} is not a valid issue id\n`); return 2; }
  const runId = values["--run-id"] || null;
  const root = values["--root"] || findRoot();
  const dryRun = !!values["--dry-run"];
  const asJson = !!values["--json"];

  let raw;
  try {
    raw = bundleRecover({ issue, runId, root, dryRun });
  } catch (e) {
    process.stderr.write(`faff bundle-recover: ${e.message}\n`);
    return 2;
  }

  const { contractData, failLoud } = computeRecoveryDispositionVerdict(raw);
  if (failLoud || !contractData) {
    process.stderr.write(`faff bundle-recover: internal — emitted disposition non-conformant: ${failLoud || "no contract data"}\n`);
    return 2;
  }
  if (!contractData.conformant) {
    process.stderr.write(`faff bundle-recover: internal — emitted disposition failed its own contract: ${contractData.violations.join("; ")}\n`);
    return 2;
  }

  emit(contractData, asJson);
  return bundleRecoverExitCode(contractData.disposition);
}

module.exports = {
  selectMostRecent, runIdSortPrefix, idempotencyDecision, foldEscapesIntoPlan, refusedDisposition,
  discoverLocalCandidates, discoverLocalRunCloseCandidate, discoverGitRemoteCandidates, discoverGitRemoteRunCloseCandidate,
  discoverCandidates, fetchCleanMemberBytes, isSafeAnchorRelPath, emptyResumePlan, reconstructProjection, previewResume, bundleRecover,
  cmdBundleRecover, bundleRecoverExitCode,
};
