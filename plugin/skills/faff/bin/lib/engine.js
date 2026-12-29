// ===========================================================================
// === region:factory — engine — one-shot local-engine dispatch (FAFF-422) ===
// ===========================================================================
// `faff engine call` — the direct-API one-shot transport for engine-valued lanes.
// A dispatch.<lane>.model value of `engine:<name>` routes the producer request out of session
// as ONE non-streaming completion against the configured engine (an openai-compatible
// /v1/chat/completions; the codex SPAWN family forks to engine-codex.js after resolution — FAFF-593). v1 allowlist: methodology | intake (the
// pure-data-in producers) — enforced HERE at dispatch as well as at config read (the
// capability-mismatch guard, enforced not documented).
//
// Deliberately NOT a generalisation of review-call.mjs: its exit taxonomy encodes
// review-verdict routing (pass+skip semantics) this transport forbids. This module
// borrows its idioms (providerFamily whitelist, family-conditional preflight,
// api_key_env indirection) as patterns, on a one-shot shape:
// pure request/parse fns, injectable transport (CI makes zero real network calls),
// fail-loud parse, no localhost default. No retry, no fallback chain, no second
// backend — every non-zero exit is terminal for the dispatch and the caller NEVER
// re-dispatches on the session model (the FAFF-50 silent-downgrade failure mode).

const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const https = require("node:https");
const { ENGINE_CALL_LANES, legacyTreeGuard, loadConfig, reasoningEffortForTransport, resolveEngineForLane } = require("./config");
const { CANONICAL_CONFIG, findRoot, latestRunDir } = require("./shared-infra");
// FAFF-877: the shared bounded-operation supervisor — the HTTP transport arm the
// non-spawn engine family (openai-compatible) runs its call under.
const { DEFAULT_OPERATION_DEADLINE_SECS, SUPERVISED_OUTCOME, makeLease, superviseOperation } = require("./supervisor");

// engine-call's own small exit taxonomy (distinct named codes; NOT review-call's EXIT
// table — that one routes review verdicts). 2 = usage/config fault, per house convention.
const ENGINE_EXIT = { OK: 0, CONFIG: 2, NOT_SERVED: 4, UNREACHABLE: 5, AUTH: 6, MALFORMED: 7 };

const DEFAULT_PREFLIGHT_TIMEOUT_MS = 5000;

// PURE: join an OpenAI-style base URL (host already ends in /v1) with an endpoint path,
// without the new URL("/models", base) trap that would drop the /v1 prefix.
function joinUrl(base, path_) {
  return String(base).replace(/\/+$/, "") + path_;
}

// PURE: the one-shot request spec. openai-compatible:
// /v1/chat/completions with stream:false (reasoning_off → chat_template_kwargs:
// {thinking:false, enable_thinking:false} — enable_thinking is the key Qwen3/vLLM/
// SGLang/HF/MLX chat templates actually read to gate the think phase, FAFF-898;
// thinking is kept alongside for compatibility, at zero cost since unrecognised
// kwargs are ignored — the adversarial-block idiom). No localhost default — host
// comes from config or not at all.
function buildEngineRequest({ family, host, model, system, user, reasoningOff = false, effort = null, apiKey = null } = {}) {
  if (!host) throw new Error("buildEngineRequest requires a host (no localhost default)");
  if (!model) throw new Error("buildEngineRequest requires a model");
  const messages = [{ role: "system", content: String(system ?? "") }, { role: "user", content: String(user ?? "") }];
  let url;
  const payload = { model, messages, stream: false };
  if (family === "openai") {
    url = joinUrl(host, "/chat/completions");
    // FAFF-705: emit reasoning_effort only when a graded effort is present AND reasoning is not
    // being silenced (the two knobs are mutually exclusive — resolve refuses the pair). The faff
    // level is mapped onto the three-level transport target (xhigh/max clamp to high).
    if (reasoningOff) payload.chat_template_kwargs = { thinking: false, enable_thinking: false };
    else if (effort) payload.reasoning_effort = reasoningEffortForTransport(effort);
  } else {
    throw new Error(`buildEngineRequest: unknown engine family "${family}"`);
  }
  const body = JSON.stringify(payload);
  const headers = { "content-type": "application/json", "content-length": Buffer.byteLength(body) };
  if (family === "openai" && apiKey) headers.authorization = `Bearer ${apiKey}`;
  return { url, method: "POST", headers, body };
}

// PURE: extract the completion text. Fail-loud on a shape it doesn't know — a missing
// content field is a malformed-response exit with a body excerpt, never an empty pass.
function parseEngineResponse(family, raw) {
  let obj;
  try { obj = typeof raw === "string" ? JSON.parse(raw) : raw; }
  catch { throw new Error(`engine response is not JSON: ${String(raw).slice(0, 200)}`); }
  const content = obj?.choices?.[0]?.message?.content;
  if (typeof content !== "string") {
    throw new Error(`engine response missing choices[0].message.content: ${JSON.stringify(obj).slice(0, 200)}`);
  }
  return content;
}

// PURE: is the configured model in the engine's served list? (preflight body parsers)
// A LiteLLM-style passthrough gateway advertises a namespace wildcard ("openrouter/*") in
// /v1/models instead of concrete ids — its own assertion that it serves that whole namespace, so
// honour it. Closed grammar: only a trailing "/*" entry, matching "<prefix>/<non-empty rest>"; no
// general globbing, and a bare "*" never matches ("*".endsWith("/*") is false). Exact membership
// wins first. This trades away preflight precision for a wildcard namespace — a typo'd id under it
// now passes preflight and fails at the POST — which is acceptable: the probe changes error
// QUALITY, never outcome (the completion call is the final arbiter).
function modelServedOpenAi(body, model) {
  try {
    const names = (JSON.parse(body).data || []).map((m) => m && m.id).filter((n) => typeof n === "string");
    const served = names.includes(model) || names.some((n) => n.endsWith("/*") && model.startsWith(n.slice(0, -1)) && model.length > n.length - 1);
    return { served, names };
  } catch { return { served: false, names: [] }; }
}

function httpError(status, data) {
  const e = new Error(`HTTP ${status}: ${String(data).slice(0, 200)}`);
  e.statusCode = status;
  return e;
}
function isAuthError(e) { return !!e && (e.statusCode === 401 || e.statusCode === 403); }

// Default transports (injectable — tests pass mocks; importing this module opens no socket).
function defaultGet(url, timeoutMs, headers = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const lib = u.protocol === "https:" ? https : http;
    const r = lib.request(u, { method: "GET", headers }, (res) => {
      let data = "";
      res.setEncoding("utf8");
      res.on("data", (c) => (data += c));
      res.on("end", () => (res.statusCode >= 200 && res.statusCode < 300 ? resolve(data) : reject(httpError(res.statusCode, data))));
    });
    r.on("error", reject);
    r.setTimeout(timeoutMs, () => r.destroy(new Error(`engine preflight timed out after ${timeoutMs}ms`)));
    r.end();
  });
}
function defaultPost(req, { timeoutMs = 120000 } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(req.url);
    const lib = u.protocol === "https:" ? https : http;
    const r = lib.request(u, { method: req.method, headers: req.headers }, (res) => {
      let data = "";
      res.setEncoding("utf8");
      res.on("data", (c) => (data += c));
      res.on("end", () => (res.statusCode >= 200 && res.statusCode < 300 ? resolve(data) : reject(httpError(res.statusCode, data))));
    });
    r.on("error", reject);
    r.setTimeout(timeoutMs, () => r.destroy(new Error(`engine request timed out after ${timeoutMs}ms`)));
    r.write(req.body);
    r.end();
  });
}

// Family-conditional preflight (the review-call precedent): the openai-compatible family
// exposes a probe (/v1/models), so engine-unreachable (infra)
// splits from model-not-served (config fault) into distinct named errors. A future
// probe-less family fails classified at first call instead — the probe changes error
// QUALITY, never outcome. openai auth (401/403 on the probe) is auth-failed, not unreachable.
async function preflightEngine({ family, host, model, apiKey = null, getFn = defaultGet, timeoutMs = DEFAULT_PREFLIGHT_TIMEOUT_MS } = {}) {
  const url = joinUrl(host, "/models");
  const headers = family === "openai" && apiKey ? { authorization: `Bearer ${apiKey}` } : {};
  let body;
  try { body = await getFn(url, timeoutMs, headers); }
  catch (e) {
    if (family === "openai" && isAuthError(e)) return { authFailed: true, error: e.message };
    return { unreachable: true, error: e.message };
  }
  const { served, names } = modelServedOpenAi(body, model);
  return { served, names };
}

// The one-shot orchestration: preflight → ONE non-streaming completion → fail-loud parse.
// No retry, no fallback, no second backend (a silent chain is a silent downgrade wearing
// resilience clothes). Transport injectable (getFn/postFn) so CI makes zero real calls.
//
// FAFF-877: `runDir` (the EXACT parent run_dir; absent outside a run) additionally routes
// the WHOLE call through the shared operation supervisor's TRANSPORT arm — no process to
// kill here (unlike engine-codex.js's spawn family), so the supervisor owns both the
// heartbeat-renewal timer AND the total operation deadline (`engine.operationDeadlineSecs`,
// distinct from `engine.timeoutMs`, the per-request connection timeout passed to `postFn`
// below, unchanged). Absent `runDir` is byte-identical to today — no supervisor wrapping,
// no new dependency on that module for the many existing direct/ad-hoc callers.
async function runEngineCall({ engine, apiKey = null, system, user, getFn = defaultGet, postFn = defaultPost, runDir = null, superviseFn = superviseOperation } = {}) {
  const doCall = async () => {
    const pf = await preflightEngine({ family: engine.family, host: engine.host, model: engine.model, apiKey, getFn });
    if (pf.authFailed) return { status: "auth-failed", note: pf.error };
    if (pf.unreachable) return { status: "engine-unreachable", note: pf.error };
    if (!pf.served) return { status: "model-not-served", names: pf.names };
    const req = buildEngineRequest({ family: engine.family, host: engine.host, model: engine.model, system, user, reasoningOff: engine.reasoningOff, effort: engine.effort, apiKey });
    let raw;
    try { raw = await postFn(req, { timeoutMs: engine.timeoutMs }); }
    catch (e) {
      if (isAuthError(e)) return { status: "auth-failed", note: e.message };
      return { status: "engine-unreachable", note: e.message };
    }
    try { return { status: "ok", content: parseEngineResponse(engine.family, raw) }; }
    catch (e) { return { status: "malformed-response", note: e.message }; }
  };

  if (!runDir) return doCall(); // outside a run — nothing to renew, byte-identical to today

  const deadlineSecs = engine.operationDeadlineSecs || DEFAULT_OPERATION_DEADLINE_SECS;
  const lease = makeLease({ name: `engine:${engine.name || engine.family}`, run_dir: runDir, deadline_secs: deadlineSecs });
  const sup = await superviseFn({ lease, work: doCall });
  if (sup.outcome === SUPERVISED_OUTCOME.COMPLETED) return sup.result;
  if (sup.outcome === SUPERVISED_OUTCOME.DEADLINE_KILLED) return { status: "engine-unreachable", note: `operation deadline of ${deadlineSecs}s exceeded` };
  if (sup.outcome === SUPERVISED_OUTCOME.CANCELLED) return { status: "engine-unreachable", note: `aborted (${sup.signal || "signal"})` };
  return { status: "engine-unreachable", note: (sup.error && sup.error.message) || "supervised engine call failed" };
}

// FAFF-647: the spawn-family runner registry — the ONE source of truth both
// cmdEngine dispatch (below) and the conformance test read. This REPLACES
// the earlier hardcoded `if (res.family === "codex")` fork with a lookup over
// the same two-family dispatch (behaviour unchanged for codex); adding a family
// is one registry entry, not a new fork. Distinct from config.js's
// ENGINE_PROVIDER_FAMILY, which maps provider name to a family-name STRING and
// holds no runner functions.
//
// Lazily requires engine-codex.js (which itself requires this module's
// ENGINE_EXIT) to preserve the pre-existing circular-require-safe lazy-load
// shape — engine-codex.js is still only ever loaded once both modules have
// finished their own top-level evaluation.
function spawnFamilyRunners() {
  const { runCodexCall } = require("./engine-codex");
  return { codex: runCodexCall };
}

// Which families are config-dir-bearing (have a CLAUDE_CONFIG_DIR to isolate) —
// a DECLARED property of the family, not a name guess. codex declares itself
// config-dir-free (nothing to isolate: `--sandbox read-only`, `--ephemeral`, a
// throwaway temp cwd already cover it); a future `claude` family declares
// itself config-dir-bearing, which is what makes the conformance test's
// CLAUDE_CONFIG_DIR isolation assertion (B, in test/engine.test.mjs) bind against
// it the moment it registers, with no test edit required.
const SPAWN_FAMILY_CONFIG_DIR_BEARING = { codex: false };

const ENGINE_USAGE = "usage: faff engine call --lane methodology|intake --system FILE --user FILE [--root DIR] [--run-dir DIR]\n";

// `faff engine call` — stdout is the engine's completion text (the producer output).
// exit 0 ok · 2 usage/config fault (non-allowlisted lane, unknown engine, missing field,
// off-vocabulary value, anthropic provider, effort-lane conflict) · 4 model-not-served ·
// 5 engine-unreachable · 6 auth-failed · 7 malformed-response. Every non-zero exit is
// terminal: the caller surfaces/parks per its existing failure handling.
const { parseArgs, usageError } = require("./argv");
const ENGINE_SPEC = {
  flags: { "--lane": { arity: 1 }, "--system": { arity: 1 }, "--user": { arity: 1 }, "--root": { arity: 1 }, "--run-dir": { arity: 1 } },
  positionals: { min: 0, max: 1, name: "call" },
};

// FAFF-604/FAFF-642: bind the codex spend sink to a run. Resolution follows the
// SAME stamped-signal-before-guess chain every other run-resolving site in
// bin/lib already takes (heartbeat.js's resolveHeartbeatRunDir, quality.js,
// economics.js, …): explicit `--run-dir` flag → the `$FAFF_RUN_DIR` pointer the
// owning orchestrator exported → only then the newest dir under `.faff/runs`
// (an mtime-shaped guess — the attribution class FAFF-229 retired for
// transcripts). A stamped pointer is evidence; a newest-mtime pick is a guess,
// so only the guess speaks on stderr — the flag/env paths are silent on the
// happy route (warning on every compliant flagless in-run dispatch would just
// teach readers to ignore the channel). Every spend record also carries
// `attribution` (flag | env | latest-run) so the doubt survives past a stderr
// line nobody reads. No run at all → no sink: nothing is recorded, and we say
// so once rather than silently dropping the spend. Never redirects an explicit
// signal — a flag/env dir with no run-ledger.json is used anyway (just noticed),
// unlike the sibling READERS' downgrade-to-latest (right for a read, wrong for
// a write: it would move a caller's spend to a run they never named).
function resolveSpendSink(runDirFlag, root, env) {
  const e = env || process.env;
  let runDir, source;
  if (runDirFlag) {
    runDir = runDirFlag;
    source = "flag";
  } else if (e.FAFF_RUN_DIR) {
    runDir = e.FAFF_RUN_DIR;
    source = "env";
  } else {
    try { runDir = latestRunDir(root); } catch { runDir = null; }
    source = "latest-run";
  }
  if (!runDir) {
    process.stderr.write("faff engine call: engine call outside a run — spend not metered (pass --run-dir, set $FAFF_RUN_DIR, or run inside a run)\n");
    return null;
  }
  if (source === "latest-run") {
    process.stderr.write(`faff engine call: no --run-dir and no $FAFF_RUN_DIR — attributing codex spend to the newest run ${runDir} (pass --run-dir to attribute it exactly)\n`);
  }
  if (!fs.existsSync(path.join(runDir, "run-ledger.json"))) {
    process.stderr.write(`faff engine call: ${runDir} has no run-ledger.json — recording spend there anyway (resolved from ${source})\n`);
  }
  const { appendEngineSpend } = require("./budget");
  return (record) => appendEngineSpend(runDir, { ...record, attribution: source });
}

function cmdEngine(args) {
  const { values, positionals, errors } = parseArgs(args, ENGINE_SPEC);
  if (errors.length) { usageError(errors, ENGINE_USAGE); return ENGINE_EXIT.CONFIG; }
  const sub = positionals[0];
  if (sub !== "call") { process.stderr.write(ENGINE_USAGE); return ENGINE_EXIT.CONFIG; }
  const get = (f) => (values[f] === undefined ? null : values[f]);
  const lane = get("--lane");
  const systemFile = get("--system");
  const userFile = get("--user");
  const root = get("--root") || findRoot();
  if (!lane || !systemFile || !userFile) { process.stderr.write(ENGINE_USAGE); return ENGINE_EXIT.CONFIG; }
  // Dispatch-time allowlist guard — independent of config state (the second enforcement
  // point of the FAFF-422 capability-mismatch guard; read-time validateDispatchKey is the first).
  if (!ENGINE_CALL_LANES.includes(lane)) {
    process.stderr.write(`faff engine call: lane "${lane}" is not engine-dispatchable — v1 allowlist: ${ENGINE_CALL_LANES.join(" | ")} (FAFF-422: a tool-needing producer can never reach a tool-incapable transport)\n`);
    return ENGINE_EXIT.CONFIG;
  }
  let cfg;
  try {
    const legacy = legacyTreeGuard(root);
    if (legacy) { process.stderr.write(`faff engine call: ${legacy}\n`); return ENGINE_EXIT.CONFIG; }
    [cfg] = loadConfig(root);
  } catch (e) {
    if (e.message === "legacy-config-name" || e.message === "multiple-config") {
      process.stderr.write(`faff engine call: config resolution failed (${e.message}) — fix the ${CANONICAL_CONFIG}\n`);
      return ENGINE_EXIT.CONFIG;
    }
    throw e;
  }
  const res = resolveEngineForLane(cfg, lane);
  if (res.error) { process.stderr.write(`faff engine call: ${res.error}\n`); return ENGINE_EXIT.CONFIG; }
  // FAFF-705: one informational stderr note when the requested effort is clamped to the
  // transport ceiling (xhigh/max → high) — mirrors resolveSpendSink's "spend not metered"
  // note. A note, not a refusal (the ticket sanctions mapping to the nearest supported);
  // emitted once per call at dispatch, never per token. low/medium/high pass through silently.
  if (res.effort) {
    const mapped = reasoningEffortForTransport(res.effort);
    if (mapped !== res.effort) {
      const effortSource = `dispatch.${lane}.effort`;
      process.stderr.write(`faff engine call: ${effortSource} "${res.effort}" clamped to "${mapped}" — engines.${res.name} (${res.provider}) reasoning-effort tops out at ${mapped}; set ${effortSource} to ${mapped} to silence this note.\n`);
    }
  }
  // FAFF-593/FAFF-647: a SPAWN transport family (codex today) is not HTTP — fork
  // after config resolution to the registered runner, which owns its whole
  // procedure (api-key guard, seat probe, exec spawn, parse, classify) and its
  // own failure tags (a spawn record has no host, so the HTTP `@ host` tag would
  // be a lie). Looked up through SPAWN_FAMILY_RUNNERS (above) rather than a
  // hardcoded per-family `if` — this IS the registry lookup the conformance
  // test also drives, from the same map. Synchronous int (or Promise) return
  // — bin/faff's dispatcher accepts either.
  // FAFF-877: the EXACT parent run_dir for the shared supervisor's heartbeat lease —
  // flag → $FAFF_RUN_DIR only (NEVER a latest-run fallback: ticking the wrong run's
  // heartbeat is worse than ticking none). Distinct from resolveSpendSink's own
  // resolution below, which DOES fall back to the newest run for spend attribution —
  // a looser, best-effort read, not a liveness-renewal target. Shared by both the
  // spawn-family (codex) and the HTTP dispatch below.
  const runDir = get("--run-dir") || process.env.FAFF_RUN_DIR || null;
  const spawnRunner = spawnFamilyRunners()[res.family];
  if (spawnRunner) {
    let system, user;
    try { system = fs.readFileSync(systemFile, "utf8"); user = fs.readFileSync(userFile, "utf8"); }
    catch (e) { process.stderr.write(`faff engine call: cannot read prompt file — ${e.message}\n`); return ENGINE_EXIT.CONFIG; }
    return spawnRunner({ engine: res, system, user, spendSink: resolveSpendSink(get("--run-dir"), root), runDir });
  }
  // Token indirection: config carries the env var NAME, never the key. A declared
  // handle whose env is unset is auth-failed BEFORE any network call — named, never a 401 later.
  // FAFF-481: which env var holds the token follows backends.js resolveTokenSource —
  // auth: api-key → api_key_env; auth: subscription-seat → seat_token_env (the headless seat
  // handle; a spawned engine-call has no ambient session, so a handle-less HTTP seat has no
  // token to send). A legacy/unspecified auth resolves api_key_env, byte-for-byte today.
  const tokenEnv = (res.auth === "subscription-seat") ? res.seatTokenEnv : res.apiKeyEnv;
  let apiKey = null;
  if (tokenEnv) {
    apiKey = process.env[tokenEnv];
    if (!apiKey) {
      const handleField = res.auth === "subscription-seat" ? "seat_token_env" : "api_key_env";
      process.stderr.write(`faff engine call: auth-failed — engines.${res.name} declares ${handleField} "${tokenEnv}" but that env var is unset\n`);
      return ENGINE_EXIT.AUTH;
    }
  }
  let system, user;
  try { system = fs.readFileSync(systemFile, "utf8"); user = fs.readFileSync(userFile, "utf8"); }
  catch (e) { process.stderr.write(`faff engine call: cannot read prompt file — ${e.message}\n`); return ENGINE_EXIT.CONFIG; }
  return runEngineCall({ engine: res, apiKey, system, user, runDir }).then((r) => {
    if (r.status === "ok") { process.stdout.write(r.content.trim() + "\n"); return ENGINE_EXIT.OK; }
    const tag = `engines.${res.name} (${res.provider} ${res.model} @ ${res.host})`;
    if (r.status === "engine-unreachable") { process.stderr.write(`faff engine call: engine-unreachable — ${tag}: ${r.note}\n`); return ENGINE_EXIT.UNREACHABLE; }
    if (r.status === "model-not-served") { process.stderr.write(`faff engine call: model-not-served — ${tag}; served: ${r.names && r.names.length ? r.names.join(", ") : "(none listed)"}\n`); return ENGINE_EXIT.NOT_SERVED; }
    if (r.status === "auth-failed") { process.stderr.write(`faff engine call: auth-failed — ${tag}: ${r.note}\n`); return ENGINE_EXIT.AUTH; }
    process.stderr.write(`faff engine call: malformed-response — ${tag}: ${r.note}\n`);
    return ENGINE_EXIT.MALFORMED;
  });
}

module.exports = { ENGINE_EXIT, SPAWN_FAMILY_CONFIG_DIR_BEARING, buildEngineRequest, cmdEngine, defaultGet, defaultPost, httpError, isAuthError, joinUrl, modelServedOpenAi, parseEngineResponse, preflightEngine, resolveSpendSink, runEngineCall, spawnFamilyRunners };
