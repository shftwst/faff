// ===========================================================================
// === region:factory — claude-config-isolation (FAFF-647) ===
// ===========================================================================
// Carries ADR-0003's config-isolation lesson into the `faff engine call` seam,
// ahead of ADR-0054's reserved third transport branch (a tool-needing `claude -p`
// spawn). A nested `claude -p` and the session that spawned it both reach for the
// same global config (`~/.claude.json`, the wider `~/.claude` dir) unless the
// child is pointed elsewhere via CLAUDE_CONFIG_DIR — ADR-0003 recorded the crash
// that happens when they race over it. The eval driver (`eval/cli-driver.mjs`)
// already solved this for its own reps (FAFF-138/139); this module adopts that
// proven shape — full ambient env, one surgical CLAUDE_CONFIG_DIR override, only
// the credential file forwarded, per-spawn `finally` cleanup — as a reusable
// helper in the plugin's (CommonJS) engine-call library, so a future `claude -p`
// branch adopts isolation by construction instead of re-assembling it under
// deadline.
//
// The primary API is withIsolatedClaudeConfig: ONE orchestration function that
// owns mint -> try{build-env -> late-credential-forward -> spawn -> capture} ->
// finally{cleanup}. The three sub-steps (mint / forward / build-env) stay
// exported as injectable seams for test/claude-config-isolation.test.mjs, which
// calls them directly. They are testing seams, not a caller-facing kit; a
// future `claude` runner calls ONLY the orchestrator and cannot sequence the
// isolation wrong because it never assembles the sequence itself.
//
// No live consumer ships in this ticket (ADR-0054's `claude -p` transport is
// explicitly out of scope — see FAFF-647 §2); this is precursor hardening. The
// registry that makes the guarantee enforceable against a future runner lives in
// engine.js (SPAWN_FAMILY_RUNNERS).

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const CREDENTIAL_FILENAME = ".credentials.json";
// The env var name a `claude -p` child reads its Anthropic auth token from —
// mirrors codex's OPENAI_API_KEY injection (engine-codex.js) for api-key mode.
const CLAUDE_AUTH_TOKEN_ENV = "ANTHROPIC_API_KEY";
const REDACTED_MASK = "***REDACTED***";

function excerpt(s, n = 200) { return String(s || "").trim().slice(0, n); }

// mintIsolatedConfigDir({ mkdtempFn, baseDir, chmodFn }) -> path
// A fresh, empty dir under baseDir (default os.tmpdir()), forced to mode 0700 —
// never relying on the platform mkdtemp default for the dir's mode. baseDir is a
// SEAM: if os.tmpdir() ever shares claude-box's host bind mount, the fix is
// passing a container-local baseDir here, a parameter, not a redesign. Errors
// (tmpdir full/unwritable) are NOT caught here — they must surface so the caller
// can name a non-zero engine exit rather than silently proceeding unisolated.
function mintIsolatedConfigDir({ mkdtempFn = fs.mkdtempSync, baseDir = os.tmpdir(), chmodFn = fs.chmodSync } = {}) {
  const dir = mkdtempFn(path.join(baseDir, "faff-claude-cfg-"));
  chmodFn(dir, 0o700);
  return dir;
}

// forwardClaudeCredential(isolatedDir, { ambientDir, copyFn, chmodFn }) -> path | null
// Copies ONLY .credentials.json from ambientDir into isolatedDir, chmod 0600 on
// the copy (a copy does not preserve mode). Best-effort: a missing credential
// file (or any copy/chmod fault) returns null, never throws — api-key auth needs
// no credential file, and a genuinely mis-configured seat surfaces downstream as
// the child's own "Not logged in". Reads from ambientDir; writes NOTHING into it.
function forwardClaudeCredential(isolatedDir, { ambientDir, copyFn = fs.copyFileSync, chmodFn = fs.chmodSync } = {}) {
  if (!ambientDir) return null;
  const src = path.join(ambientDir, CREDENTIAL_FILENAME);
  const dst = path.join(isolatedDir, CREDENTIAL_FILENAME);
  try {
    copyFn(src, dst);
    chmodFn(dst, 0o600);
    return dst;
  } catch {
    return null;
  }
}

// buildIsolatedChildEnv(ambientEnv, isolatedDir, injectedApiKeyEnv?) -> { env, redactedEnv }
// env: the full ambient env (HOME/PATH/etc — the child needs it to function)
// with CLAUDE_CONFIG_DIR overridden, plus (api-key mode) the named auth token
// value injected. redactedEnv: the SAME map with that auth-token value masked.
// Exactly one isolation override; full ambient inheritance otherwise. `env` is
// NEVER logged verbatim by any caller: see the conformance test in
// test/engine.test.mjs, which test-enforces this rather than leaving it as caller discipline.
function buildIsolatedChildEnv(ambientEnv, isolatedDir, injectedApiKeyEnv = null) {
  const env = { ...ambientEnv, CLAUDE_CONFIG_DIR: isolatedDir };
  const redactedEnv = { ...env };
  if (injectedApiKeyEnv && injectedApiKeyEnv.name) {
    env[injectedApiKeyEnv.name] = injectedApiKeyEnv.value;
    redactedEnv[injectedApiKeyEnv.name] = REDACTED_MASK;
  }
  return { env, redactedEnv };
}

// withIsolatedClaudeConfig(spawnFn, opts) -> Promise<result>
// opts: { authMode: "api-key"|"subscription-seat", ambientDir, ambientEnv,
//         apiKeyEnv?, baseDir?, seams? }
// Owns the WHOLE lifecycle (spec §3/§4 PROCEDURE): mint -> TRY { build-env ->
// forward credential (LATE, immediately before spawn, subscription-seat only) ->
// spawnFn({env, cwd}) -> capture } -> FINALLY { best-effort rmSync; on fault,
// log loud + best-effort overwrite the forwarded credential; never rethrow over
// the dispatch result }. Returns whatever spawnFn returns, AFTER cleanup has run.
// spawnFn may be sync or return a Promise — always awaited.
//
// mkdtemp failure happens OUTSIDE the try (step 2 of the procedure) and is left
// to propagate uncaught: the caller (a future runner) turns that into a named,
// non-zero engine exit, exactly as runCodexCall already does for its own
// temp-cwd mkdtemp failure — never an escaped throw swallowed silently here.
async function withIsolatedClaudeConfig(spawnFn, opts = {}) {
  const { authMode, ambientDir = null, ambientEnv = process.env, apiKeyEnv = null, baseDir = os.tmpdir(), seams = {} } = opts;
  const {
    mkdtempFn = fs.mkdtempSync,
    chmodFn = fs.chmodSync,
    copyFn = fs.copyFileSync,
    rmFn = fs.rmSync,
    writeFileFn = fs.writeFileSync,
    warnFn = (msg) => process.stderr.write(msg),
  } = seams;

  const isolatedDir = mintIsolatedConfigDir({ mkdtempFn, baseDir, chmodFn });
  let credentialPath = null;
  try {
    let injectedApiKeyEnv = null;
    if (authMode === "api-key" && apiKeyEnv) {
      injectedApiKeyEnv = { name: CLAUDE_AUTH_TOKEN_ENV, value: ambientEnv[apiKeyEnv] };
    }
    const { env } = buildIsolatedChildEnv(ambientEnv, isolatedDir, injectedApiKeyEnv);
    if (authMode === "subscription-seat") {
      credentialPath = forwardClaudeCredential(isolatedDir, { ambientDir, copyFn, chmodFn });
    }
    const result = await spawnFn({ env, cwd: isolatedDir });
    return result; // captured into the caller's own return value BEFORE cleanup runs (finally, below)
  } finally {
    try {
      rmFn(isolatedDir, { recursive: true, force: true });
    } catch (cleanupErr) {
      // Best-effort scrub before abandoning a dir we could not remove — a
      // swallowed rmSync fault would otherwise leave a live credential copy in
      // tmp indefinitely with no signal. Truncation is itself best-effort; the
      // loud log below is the backstop if it also faults.
      if (credentialPath) {
        try { writeFileFn(credentialPath, ""); } catch { /* best-effort only — the warn below is the backstop */ }
      }
      warnFn(`faff engine call: warning — could not remove isolated CLAUDE_CONFIG_DIR ${isolatedDir}: ${excerpt(cleanupErr && cleanupErr.message)}\n`);
      // never rethrow — a cleanup fault must not mask the dispatch's real result
    }
  }
}

module.exports = {
  buildIsolatedChildEnv,
  CLAUDE_AUTH_TOKEN_ENV,
  CREDENTIAL_FILENAME,
  forwardClaudeCredential,
  mintIsolatedConfigDir,
  REDACTED_MASK,
  withIsolatedClaudeConfig,
};
