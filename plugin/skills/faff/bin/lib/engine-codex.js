// ===========================================================================
// === region:factory — engine-codex — the codex spawn family (FAFF-593) ===
// ===========================================================================
// The first SPAWN transport family for `faff engine call` (ADR-0054's fork gains
// a child-process branch): a producer dispatch rides a spawned `codex exec --json`
// child instead of an HTTP POST. The prompt goes in on stdin, the response comes
// back as a JSONL event stream on stdout, and the final agent message is the
// producer block. Everything else — the ENGINE_EXIT taxonomy, the lane allowlist,
// the no-retry/no-fallback posture — is inherited from engine.js unchanged.
//
// The child gets no hands: `--sandbox read-only`, `--ephemeral` (no session
// accretion), `--skip-git-repo-check` plus a fresh throwaway temp cwd (removed
// after). Seat auth (`codex login`) is the primary mode; api-key mode exports
// the named env var's value as OPENAI_API_KEY into the child. Fail loud
// everywhere: missing binary, not logged in, unparseable stream, non-zero child
// exit — each a named non-zero exit with a remedy; the caller NEVER re-dispatches
// on the session model (the FAFF-50 silent-downgrade failure mode).
//
// Event/flag shapes follow codex-rs (`exec/src/exec_events.rs`, `exec/src/cli.rs`,
// `cli/src/login.rs`) as pinned in the spec, and were CONFIRMED against a live
// codex-cli 0.145.0 on 2026-07-28 (FAFF-665): the argv below runs exit 0, the
// `item.completed` → `agent_message` envelope holds, taking the LAST agent_message
// is what returns the answer on a multi-message turn, and the usage subtraction
// checks out. Captures in `docs/reference/architecture/codex-cli-observed.md`.
// The drift observable still stands for future versions — re-pin
// parseCodexEvents/buildCodexArgv if a healthy run exits 7 "no agent message".

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const { ENGINE_EXIT } = require("./engine");
const { routeUnknownTtlWrite } = require("./budget");
const { reasoningEffortForTransport } = require("./config");
// FAFF-877: the shared bounded-operation supervisor — the codex exec spawn now runs
// under it (async + detached + heartbeat-renewed) instead of a blocking spawnSync.
const { DEFAULT_OPERATION_DEADLINE_SECS, SUPERVISED_OUTCOME, makeLease, mapKillableOutcome, superviseSubprocess } = require("./supervisor");

const SEAT_PROBE_TIMEOUT_MS = 5000;

function excerpt(s, n = 200) { return String(s || "").trim().slice(0, n); }

// PURE: the exec argv AFTER bin_path — stable order, exactly the spawn posture
// (spec §4): --json is the transport; --ephemeral — a producer dispatch must not
// accrete session files; --skip-git-repo-check + temp cwd — a pure-data-in
// producer gets no repo; --sandbox read-only — the child gets no hands; the
// trailing "-" requests the prompt from stdin.
function buildCodexArgv(model, effort = null) {
  if (!model) throw new Error("buildCodexArgv requires a model");
  const base = ["exec", "--json", "--ephemeral", "--skip-git-repo-check", "--sandbox", "read-only", "-m", String(model)];
  // FAFF-705: a graded effort rides as a `-c model_reasoning_effort=<mapped>` config override
  // (codex's own reasoning-effort dial), before the trailing stdin `-`. The faff level is mapped
  // onto codex's three-level target (xhigh/max clamp to high). Absent effort → unchanged argv.
  if (effort) base.push("-c", `model_reasoning_effort=${reasoningEffortForTransport(effort)}`);
  return [...base, "-"];
}

// PURE: parse the complete stdout JSONL after child exit. Fail-loud: ANY
// non-empty line that fails JSON.parse throws — even when a final message was
// also found (tolerating stray lines would be a silent-degradation crack;
// stdout under --json is all-JSONL by contract, chatter goes to stderr). Blank
// lines are skipped. Returns { events, finalMessage } — the full parsed event
// list (usage fields on turn.completed included, discarded nowhere) is the
// FAFF-604 spend-read extension point. finalMessage is the text of the LAST
// item.completed event whose item declares the agent-message type, or null.
function parseCodexEvents(raw) {
  const events = [];
  let finalMessage = null;
  for (const line of String(raw || "").split("\n")) {
    if (line.trim() === "") continue;
    let ev;
    try { ev = JSON.parse(line); }
    catch { throw new Error(`non-JSON line in codex event stream: ${excerpt(line)}`); }
    events.push(ev);
    // codex-rs exec_events.rs: item.completed carries an item whose type tag is
    // "agent_message" with a `text` field. Both observed tag spellings
    // (`item_type` / `type`) are accepted — same concept, serde-version drift.
    const item = ev && ev.type === "item.completed" ? ev.item : null;
    if (item && (item.item_type === "agent_message" || item.type === "agent_message") && typeof item.text === "string") {
      finalMessage = item.text;
    }
  }
  return { events, finalMessage };
}

// PURE (FAFF-604, extended FAFF-666): total the usage carried on the stream's
// `turn.completed` events into the four token classes budget/economics bucket
// by. `turn.completed.usage` reports FIVE fields (codex-cli 0.145.0,
// docs/reference/architecture/codex-cli-observed.md); every one is either summed into a
// class below or dispositioned in this comment — none is silently dropped.
//
// The class model comes from the Anthropic transcript, where the classes are
// DISJOINT (`input_tokens` excludes the two cache classes). The codex/OpenAI
// shape differs: `cached_input_tokens` is a SUBSET of `input_tokens` — which is
// why codex-rs exposes a `non_cached_input()` helper at all. So the cached
// portion is SUBTRACTED out of the input class rather than added alongside it;
// adding both would count those tokens twice and, once codex models reach the
// price map, bill them twice (at the full input rate AND the cache-read rate).
//
// `cache_write_input_tokens` -> the cache-write classes (FAFF-666, settled by
// FAFF-724; FAFF-964 TTL split): codex reports no TTL split for its cache-write, so
// the whole amount is an unknown-TTL write and is routed through the shared
// `routeUnknownTtlWrite` (→ `cache_write_1h`, the overcount-safe direction). A fresh
// codex spend record therefore carries the split keys, and a legacy bare-`cache_write`
// record is read back-compatibly by `readEngineSpend`.
// codex-rs 0.147.0 maps it from `input_tokens_details.cache_write_tokens`.
// OpenAI defines that object as the detailed breakdown of input tokens, and
// codex's own parser fixture partitions 100 input tokens into 40 cached plus
// 60 cache-write tokens. It is therefore a SUBSET of `input_tokens` and must
// be subtracted alongside `cached`. This also gives true class parity with the
// Anthropic reader, whose `input` class already excludes both cache classes
// (see TOKEN_CLASS_FROM_USAGE in budget.js).
//
// `reasoning_output_tokens` is dispositioned here but NOT added to `output`.
// codex-rs maps it from `output_tokens_details.reasoning_tokens`; OpenAI calls
// that object the detailed breakdown of output tokens. The same codex fixture
// reports 10 output tokens, including 5 reasoning tokens, so reasoning is a
// SUBSET already inside `output_tokens`.
//
// Floored at 0: a stream reporting more cached+cache_write than input is
// incoherent, and clamping keeps the class non-negative rather than
// propagating the nonsense. Missing or non-finite fields contribute nothing
// (an under-count, the safe direction — the same posture the transcript loop
// takes on a malformed record).
function sumCodexUsage(events) {
  const totals = { input: 0, output: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0 };
  const n = (v) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  for (const ev of events || []) {
    if (!ev || ev.type !== "turn.completed") continue;
    const u = ev.usage;
    if (!u || typeof u !== "object") continue;
    const cached = n(u.cached_input_tokens);
    const cacheWrite = n(u.cache_write_input_tokens);
    totals.input += Math.max(0, n(u.input_tokens) - cached - cacheWrite);
    totals.output += n(u.output_tokens);
    const routed = routeUnknownTtlWrite(cacheWrite);
    totals.cache_write_5m += routed.cache_write_5m;
    totals.cache_write_1h += routed.cache_write_1h;
    totals.cache_read += cached;
  }
  return totals;
}

// PURE: split a failed child exit into auth-failed vs engine-unreachable. An
// auth-shaped signal is stderr matching /login|auth|401|403/i or an auth-classed
// error event in the parsed stream; everything else is unreachable. The seat
// probe already caught the commonest auth failure — this catches what it missed
// (expired token mid-window, seat rate-limited).
function classifyCodexFailure(stderr, events) {
  const authRe = /login|auth|401|403/i;
  if (authRe.test(String(stderr || ""))) return "auth";
  for (const ev of events || []) {
    if (ev && ev.type === "error" && authRe.test(String(ev.message || ""))) return "auth";
  }
  return "unreachable";
}

// The one-shot spawn orchestration (spec §4 PROCEDURE dispatch_codex): api-key
// guard → seat probe → ONE exec spawn → fail-loud parse → classify. Returns
// Promise<ENGINE_EXIT> (FAFF-877: was a synchronous int — the exec spawn is now
// ASYNC + DETACHED and runs under the shared operation supervisor, so the parent
// heartbeat renews for the call's full duration instead of a blocked spawnSync
// starving it; bin/faff's dispatcher already accepts int-or-Promise, unchanged).
// spawnFn (the seat probe only, still spawnSync-shaped) / spawnAsyncFn (the ONE exec
// child, node:child_process.spawn-shaped) / env / writers injectable: CI makes
// zero real spawns.
async function runCodexCall({
  engine, system, user,
  spawnFn = spawnSync, spawnAsyncFn = spawn,
  env = process.env, stdoutWrite, stderrWrite, mkdtempFn = fs.mkdtempSync,
  spendSink = null, nowFn = () => new Date().toISOString(),
  // FAFF-877: the EXACT parent run_dir the supervisor's heartbeat lease renews —
  // absent outside a run (an ad-hoc call), which still runs the same bounded,
  // killable spawn, it just has nothing to renew. `superviseFn`/`importKillableSpawn`
  // injectable so a test can drive the supervised, deadline and abort paths with no real timer or process.
  runDir = null, graceSec = undefined,
  superviseFn = superviseSubprocess,
  importKillableSpawn = () => import("./killable-spawn.mjs"),
} = {}) {
  const out = stdoutWrite || ((s) => process.stdout.write(s));
  const err = stderrWrite || ((s) => process.stderr.write(s));
  const binPath = engine.binPath || "codex";

  // 1. api-key mode pre-spawn guard — a declared env var name whose env is unset
  // is auth-failed BEFORE any spawn (probe included), byte-consistent with the
  // HTTP families' behavior.
  let apiKey = null;
  if (engine.apiKeyEnv) {
    apiKey = env[engine.apiKeyEnv];
    if (!apiKey) {
      err(`faff engine call: auth-failed — backends.${engine.name} declares api_key_env "${engine.apiKeyEnv}" but that env var is unset\n`);
      return ENGINE_EXIT.AUTH;
    }
  }

  // 2. Seat probe — `codex login status` (exit-code contract from codex-rs
  // login.rs: 0 logged in, 1 not). The served-model preflight's substitute: it
  // upgrades error QUALITY (a named auth failure before the expensive spawn),
  // never outcome. Probe stderr text is informational only, never parsed for
  // control flow (version-brittle). UNCHANGED — a short, bounded synchronous
  // call (5s ceiling); only the exec child below is long-running.
  const probe = spawnFn(binPath, ["login", "status"], { encoding: "utf8", timeout: SEAT_PROBE_TIMEOUT_MS, env });
  if (probe.error && probe.error.code === "ENOENT") {
    err(`faff engine call: engine-unreachable — codex binary not found at ${binPath}; install codex or set backends.${engine.name}.bin_path\n`);
    return ENGINE_EXIT.UNREACHABLE;
  }
  if (probe.error || probe.status !== 0) {
    const note = excerpt((probe.error && probe.error.message) || probe.stderr || probe.stdout);
    err(`faff engine call: auth-failed — codex is not logged in (${note}); remedy: run \`codex login\` on this machine\n`);
    return ENGINE_EXIT.AUTH;
  }

  // 3. Fresh temp cwd (removed after — a producer dispatch leaves nothing behind).
  // Full env inheritance is DELIBERATE, not a leak: codex needs HOME (auth store
  // discovery), CODEX_HOME (auth store override), and PATH; api-key mode additionally
  // injects the named env var's VALUE as OPENAI_API_KEY. mkdtemp failure (tmpdir
  // unwritable/full) must land on a NAMED exit, never an escaped throw — mkdtempFn
  // injectable so a test can drive this row without touching the real tmpdir.
  const childEnv = apiKey ? { ...env, OPENAI_API_KEY: apiKey } : env;
  let tmp;
  try {
    tmp = mkdtempFn(path.join(os.tmpdir(), "faff-codex-"));
  } catch (e) {
    err(`faff engine call: engine-unreachable — could not create temp working dir for codex exec: ${excerpt(e && e.message)}\n`);
    return ENGINE_EXIT.UNREACHABLE;
  }

  // 4. FAFF-877: the ONE exec spawn — prompt (system + blank line + user — codex exec
  // has no system/user channel split, concatenation order is the contract) written to
  // stdin, now via an ASYNC DETACHED child (its own process group) run under the shared
  // supervisor, instead of a blocking spawnSync. Total budget is the LEASE's operation
  // deadline (engine.operationDeadlineSecs, default 3600s, per-consumer overridable —
  // section 6's human decision) — the old DEFAULT_CODEX_TIMEOUT_MS/spawnSync-`timeout`
  // role is retired for this spawn family; a connection-style timeout stays meaningful
  // only where an actual HTTP connection applies (engine.js's runEngineCall).
  //
  // `capturingSpawnFn` is what makes the RELOCATED killable-spawn.mjs's runKillable —
  // built for review-spawn.mjs's inherit-stdio, pass-the-exit-code-through use — work
  // for this module's need to CAPTURE stdout/stderr for JSONL parsing instead: it wraps
  // the injected `spawnAsyncFn`, pipes stdio, writes the prompt to stdin, and buffers
  // output into this closure's `stdout`/`stderr` — runKillable never inspects the opts
  // object it builds itself beyond handing it to the injected spawnFn (its own documented
  // contract), so overriding stdio here changes nothing about its kill discipline.
  const prompt = `${String(system ?? "")}\n\n${String(user ?? "")}`;
  const argv = buildCodexArgv(engine.model, engine.effort);
  const deadlineSecs = engine.operationDeadlineSecs || DEFAULT_OPERATION_DEADLINE_SECS;
  let stdout = "";
  let stderr = "";
  let spawnErr = null;
  const capturingSpawnFn = (cmd, args) => {
    let child;
    try {
      child = spawnAsyncFn(cmd, args, { cwd: tmp, env: childEnv, detached: true, stdio: ["pipe", "pipe", "pipe"] });
    } catch (e) {
      spawnErr = e;
      throw e; // killable-spawn.mjs's runKillable catches a throwing spawnFn -> spawn-failed
    }
    if (child.stdin) { try { child.stdin.write(prompt); child.stdin.end(); } catch { /* a real fault surfaces on the 'error' event below */ } }
    if (child.stdout) child.stdout.on("data", (c) => { stdout += c; });
    if (child.stderr) child.stderr.on("data", (c) => { stderr += c; });
    child.on("error", (e) => { if (!spawnErr) spawnErr = e; }); // captured for classification; runKillable's OWN "error" listener (registered after this returns) still drives its outcome
    return child;
  };

  let killed;
  try {
    if (runDir) {
      const lease = makeLease({ name: "engine:codex", run_dir: runDir, deadline_secs: deadlineSecs });
      killed = await superviseFn({ lease, target: [binPath, ...argv], spawnFn: capturingSpawnFn, graceSec });
    } else {
      // No run to attribute a heartbeat lease to (an ad-hoc call outside a run) — the
      // spawn is still bounded and killable via the SAME relocated killGroup discipline,
      // it just has nothing to renew (no lease, no supervisor wrapper needed).
      const { runKillable, DEFAULT_GRACE_SECONDS } = await importKillableSpawn();
      const raw = await runKillable(
        { deadlineSec: deadlineSecs, graceSec: graceSec != null ? graceSec : DEFAULT_GRACE_SECONDS, target: [binPath, ...argv] },
        { spawnFn: capturingSpawnFn },
      );
      killed = mapKillableOutcome(raw);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  if (killed.outcome === SUPERVISED_OUTCOME.DEADLINE_KILLED) {
    err(`faff engine call: engine-unreachable — codex exec exceeded its operation deadline of ${deadlineSecs}s\n`);
    return ENGINE_EXIT.UNREACHABLE;
  }
  if (killed.outcome === SUPERVISED_OUTCOME.CANCELLED) {
    err(`faff engine call: engine-unreachable — codex exec aborted (${(killed.result && killed.result.signal) || killed.signal || "signal"})\n`);
    return ENGINE_EXIT.UNREACHABLE;
  }
  if (killed.outcome === SUPERVISED_OUTCOME.FAILED) {
    if (spawnErr && spawnErr.code === "ENOENT") {
      err(`faff engine call: engine-unreachable — codex binary not found at ${binPath}; install codex or set backends.${engine.name}.bin_path\n`);
      return ENGINE_EXIT.UNREACHABLE;
    }
    err(`faff engine call: engine-unreachable — codex exec failed to spawn: ${excerpt((killed.error && killed.error.message) || (spawnErr && spawnErr.message))}\n`);
    return ENGINE_EXIT.UNREACHABLE;
  }

  // killed.outcome === COMPLETED — killed.result is killable-spawn's own
  // {status:"exited", innerExit, signal} outcome shape.
  const exitCode = killed.result && killed.result.innerExit;

  // 5. Fail-loud parse of the complete stream (parse BEFORE the exit-code check —
  // a failed run's error events feed classification).
  let parsed;
  try { parsed = parseCodexEvents(stdout); }
  catch (e) {
    err(`faff engine call: malformed-response — ${e.message}\n`);
    return ENGINE_EXIT.MALFORMED;
  }

  // 6. Non-zero child exit → auth-failed or engine-unreachable, never a retry.
  if (exitCode !== 0) {
    if (classifyCodexFailure(stderr, parsed.events) === "auth") {
      err(`faff engine call: auth-failed — ${excerpt(stderr) || "codex exec auth failure"}; remedy: codex login\n`);
      return ENGINE_EXIT.AUTH;
    }
    err(`faff engine call: engine-unreachable — codex exec exited ${exitCode}: ${excerpt(stderr)}\n`);
    return ENGINE_EXIT.UNREACHABLE;
  }

  // 7. A clean exit with no agent message is malformed, not empty-pass.
  if (parsed.finalMessage === null) {
    err("faff engine call: malformed-response — codex stream completed with no agent message\n");
    return ENGINE_EXIT.MALFORMED;
  }

  // 8. FAFF-604 — record this call's spend. codex exec is `--ephemeral`: no
  // session file, temp cwd already gone, so nothing codex-side survives to be
  // attributed later. The call boundary is the ONLY place that knows both the
  // usage and the run, so attribution happens here, via an injected sink (the
  // caller supplies one bound to the run dir; absent — an ad-hoc call outside a
  // run — nothing is recorded). A sink fault WARNS and leaves the exit code
  // alone: spend metering must never break a producer dispatch. Recorded only on
  // the success path; a failed call's partial usage is left uncounted, the same
  // under-count-not-over-count direction the transcript path already errs in.
  if (spendSink) {
    try {
      spendSink({
        ts: nowFn(),
        engine: engine.name,
        provider: engine.provider,
        model: engine.model,
        source: "exec-json-events",
        // FAFF-705: carry the resolved faff effort level so `economics --by effort` buckets an
        // engine-lane call like an Agent-lane one. Omit the key entirely when null (inherit) —
        // NOT `effort: null` — so an inherit call's record is byte-identical to today.
        ...(engine.effort ? { effort: engine.effort } : {}),
        ...sumCodexUsage(parsed.events),
      });
    } catch (e) {
      err(`faff engine call: warning — could not record codex spend: ${excerpt(e && e.message)}\n`);
    }
  }

  // 9. stdout is the producer block, handed verbatim to the caller (trim only).
  out(parsed.finalMessage.trim() + "\n");
  return ENGINE_EXIT.OK;
}

module.exports = { buildCodexArgv, classifyCodexFailure, parseCodexEvents, runCodexCall, sumCodexUsage };
