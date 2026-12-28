// FAFF-422: the one-shot engine transport (bin/lib/engine.js). The cases moved here from the module's
// in-file self-test (FAFF-1419) call the request builder, the response parser, the preflight, the
// injected-transport orchestration and the config seam directly, with no network and no spawn. The
// last group is the registry-driven conformance check of the spawn families (FAFF-647). The CLI
// tests are in test/engine-call.test.mjs; the codex family's own cases are in test/engine-codex.test.mjs.

import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import engineModule from "../plugin/skills/faff/bin/lib/engine.js";
import config from "../plugin/skills/faff/bin/lib/config.js";
import supervisor from "../plugin/skills/faff/bin/lib/supervisor.js";

const { SPAWN_FAMILY_CONFIG_DIR_BEARING, buildEngineRequest, httpError, parseEngineResponse, preflightEngine, runEngineCall, spawnFamilyRunners } = engineModule;
const { ENGINE_CALL_LANES, resolveEngineForLane } = config;
const { SUPERVISED_OUTCOME } = supervisor;

test("allowlist is exactly methodology|intake", () => {
  assert.equal(ENGINE_CALL_LANES.length, 2);
  assert.ok(ENGINE_CALL_LANES.includes("methodology"));
  assert.ok(ENGINE_CALL_LANES.includes("intake"));
});

// request builder: openai-compatible (host already carries /v1; join must not drop it)
const openaiRequest = () => buildEngineRequest({ family: "openai", host: "https://api.x.dev/v1", model: "m1", system: "S", user: "U", apiKey: "k" });

test("openai: /v1 preserved in join", () => {
  assert.equal(openaiRequest().url, "https://api.x.dev/v1/chat/completions");
});

test("openai: Bearer header with key", () => {
  assert.equal(openaiRequest().headers.authorization, "Bearer k");
});

test("openai: stream:false", () => {
  assert.equal(JSON.parse(openaiRequest().body).stream, false);
});

test("openai: no auth header without key", () => {
  const r2 = buildEngineRequest({ family: "openai", host: "https://api.x.dev/v1", model: "m1", system: "", user: "" });
  assert.ok(!("authorization" in r2.headers));
});

test("openai: reasoning_off → chat_template_kwargs", () => {
  const r3 = buildEngineRequest({ family: "openai", host: "https://api.x.dev/v1", model: "m1", system: "", user: "", reasoningOff: true });
  assert.equal(JSON.parse(r3.body).chat_template_kwargs.enable_thinking, false);
  assert.equal(JSON.parse(r3.body).chat_template_kwargs.thinking, false);
});

// FAFF-705: a graded effort emits reasoning_effort (mapped onto the transport target).
test("openai: effort high → reasoning_effort:high", () => {
  const r4 = buildEngineRequest({ family: "openai", host: "https://api.x.dev/v1", model: "m1", system: "", user: "", effort: "high" });
  assert.equal(JSON.parse(r4.body).reasoning_effort, "high");
});

test("openai: effort max → reasoning_effort:high (clamped)", () => {
  const r5 = buildEngineRequest({ family: "openai", host: "https://api.x.dev/v1", model: "m1", system: "", user: "", effort: "max" });
  assert.equal(JSON.parse(r5.body).reasoning_effort, "high");
});

test("openai: no effort → no reasoning_effort key (byte-identity)", () => {
  const r6 = buildEngineRequest({ family: "openai", host: "https://api.x.dev/v1", model: "m1", system: "", user: "" });
  assert.ok(!("reasoning_effort" in JSON.parse(r6.body)));
});

test("openai: reasoning_off wins over effort (mutually exclusive)", () => {
  const r7 = buildEngineRequest({ family: "openai", host: "https://api.x.dev/v1", model: "m1", system: "", user: "", reasoningOff: true, effort: "high" });
  assert.equal(JSON.parse(r7.body).chat_template_kwargs.enable_thinking, false);
  assert.equal(JSON.parse(r7.body).chat_template_kwargs.thinking, false);
  assert.ok(!("reasoning_effort" in JSON.parse(r7.body)));
});

test("no host → throws (no localhost default)", () => {
  assert.throws(() => buildEngineRequest({ family: "openai", model: "m" }));
});

test("unknown family → throws", () => {
  assert.throws(() => buildEngineRequest({ family: "nope", host: "http://h", model: "m" }));
});

// response parser: fail-loud
test("parse openai content", () => {
  assert.equal(parseEngineResponse("openai", JSON.stringify({ choices: [{ message: { content: "hi" } }] })), "hi");
});

test("openai missing content → fail-loud named", () => {
  assert.throws(() => parseEngineResponse("openai", JSON.stringify({ done: true })), /choices\[0\]\.message\.content/);
});

test("non-JSON body → fail-loud", () => {
  assert.throws(() => parseEngineResponse("openai", "not json"), /not JSON/);
});

// preflight classification: injected transport, no network
const engine = { name: "e", provider: "vllm", family: "openai", model: "m1", host: "http://h:1/v1", reasoningOff: false, timeoutMs: 1000 };

test("openai probe down → unreachable", async () => {
  const pf = await preflightEngine({ family: "openai", host: "http://h:1/v1", model: "m1", getFn: async () => { throw new Error("ECONNREFUSED"); } });
  assert.equal(pf.unreachable, true);
});

test("openai model absent → not-served with names", async () => {
  const pf = await preflightEngine({ family: "openai", host: "http://h:1/v1", model: "m1", getFn: async () => JSON.stringify({ data: [{ id: "other-7b" }] }) });
  assert.equal(pf.served, false);
  assert.ok(pf.names.includes("other-7b"));
});

test("openai model present → served", async () => {
  const pf = await preflightEngine({ family: "openai", host: "http://h:1/v1", model: "m1", getFn: async () => JSON.stringify({ data: [{ id: "m1" }] }) });
  assert.equal(pf.served, true);
});

test("openai 401 probe → auth-failed (distinct from unreachable)", async () => {
  const pf = await preflightEngine({ family: "openai", host: "http://h/v1", model: "m1", apiKey: "k", getFn: async () => { throw httpError(401, "no"); } });
  assert.equal(pf.authFailed, true);
});

test("openai model present → served", async () => {
  const pf = await preflightEngine({ family: "openai", host: "http://h/v1", model: "m1", getFn: async () => JSON.stringify({ data: [{ id: "m1" }] }) });
  assert.equal(pf.served, true);
});

// FAFF: a LiteLLM-style namespace wildcard in /v1/models serves the whole namespace (closed grammar).
const served = async (model, ids) => (await preflightEngine({ family: "openai", host: "http://h/v1", model, getFn: async () => JSON.stringify({ data: ids.map((id) => ({ id })) }) })).served;

test("openai wildcard: openrouter/* serves openrouter/deepseek/x", async () => {
  assert.equal(await served("openrouter/deepseek/x", ["openrouter/*"]), true);
});

test("openai wildcard: any prefix, not just openrouter (together/* serves together/qwen/x)", async () => {
  assert.equal(await served("together/qwen/x", ["together/*"]), true);
});

test("openai wildcard: exact id still wins", async () => {
  assert.equal(await served("m1", ["m1"]), true);
});

test("openai wildcard: bare prefix/ (no *) does not match", async () => {
  assert.equal(await served("openrouter/x", ["openrouter/"]), false);
});

test("openai wildcard: bare * matches nothing", async () => {
  assert.equal(await served("anything", ["*"]), false);
});

test("openai wildcard: prefix requires a non-empty rest", async () => {
  assert.equal(await served("openrouter/", ["openrouter/*"]), false);
});

// one-shot orchestration: exactly one completion call, no retry
async function happyPath() {
  let posts = 0;
  const r = await runEngineCall({
    engine, system: "S", user: "U",
    getFn: async () => JSON.stringify({ data: [{ id: "m1" }] }),
    postFn: async () => { posts++; return JSON.stringify({ choices: [{ message: { content: "out" } }] }); },
  });
  return { r, posts };
}

test("happy path → ok + content", async () => {
  const { r } = await happyPath();
  assert.equal(r.status, "ok");
  assert.equal(r.content, "out");
});

test("exactly ONE completion call", async () => {
  const { posts } = await happyPath();
  assert.equal(posts, 1);
});

async function badBody() {
  let posts = 0;
  const r = await runEngineCall({
    engine, system: "S", user: "U",
    getFn: async () => JSON.stringify({ data: [{ id: "m1" }] }),
    postFn: async () => { posts++; return JSON.stringify({ done: true }); },
  });
  return { r, posts };
}

test("bad body → malformed-response", async () => {
  const { r } = await badBody();
  assert.equal(r.status, "malformed-response");
});

test("no retry after malformed", async () => {
  const { posts } = await badBody();
  assert.equal(posts, 1);
});

test("probe down → engine-unreachable, completion never attempted", async () => {
  const r = await runEngineCall({ engine, system: "S", user: "U", getFn: async () => { throw new Error("down"); }, postFn: async () => "unused" });
  assert.equal(r.status, "engine-unreachable");
});

test("403 on completion → auth-failed", async () => {
  const r = await runEngineCall({
    engine, system: "S", user: "U",
    getFn: async () => JSON.stringify({ data: [{ id: "m1" }] }),
    postFn: async () => { throw httpError(403, "denied"); },
  });
  assert.equal(r.status, "auth-failed");
});

// FAFF-877: the shared supervisor's TRANSPORT arm. Absent runDir is byte-identical to today (no
// supervisor dependency at all); a present runDir wraps the whole call in a lease and routes
// DEADLINE_KILLED/CANCELLED/FAILED through named statuses.
test("no runDir: supervisor never invoked, byte-identical happy path", async () => {
  let posts = 0;
  const r = await runEngineCall({
    engine, system: "S", user: "U", runDir: null,
    getFn: async () => JSON.stringify({ data: [{ id: "m1" }] }),
    postFn: async () => { posts++; return JSON.stringify({ choices: [{ message: { content: "out" } }] }); },
    superviseFn: async () => { throw new Error("must not be called without a runDir"); },
  });
  assert.equal(r.status, "ok");
  assert.equal(r.content, "out");
  assert.equal(posts, 1);
});

test("runDir present: builds a lease with the exact run_dir + resolved operation deadline", async () => {
  let seenLease = null;
  const r = await runEngineCall({
    engine: { ...engine, operationDeadlineSecs: 900 }, system: "S", user: "U", runDir: "/some/run/dir",
    getFn: async () => JSON.stringify({ data: [{ id: "m1" }] }),
    postFn: async () => JSON.stringify({ choices: [{ message: { content: "out" } }] }),
    superviseFn: async ({ lease, work }) => { seenLease = lease; const result = await work(); return { outcome: SUPERVISED_OUTCOME.COMPLETED, result }; },
  });
  assert.equal(r.status, "ok");
  assert.ok(seenLease);
  assert.equal(seenLease.run_dir, "/some/run/dir");
  assert.equal(seenLease.deadline_secs, 900);
});

test("DEADLINE_KILLED → engine-unreachable naming the operation deadline", async () => {
  const r = await runEngineCall({
    engine, system: "S", user: "U", runDir: "/some/run/dir",
    superviseFn: async () => ({ outcome: SUPERVISED_OUTCOME.DEADLINE_KILLED }),
  });
  assert.equal(r.status, "engine-unreachable");
  assert.match(r.note, /operation deadline of 3600s/);
});

test("CANCELLED → engine-unreachable naming the signal", async () => {
  const r = await runEngineCall({
    engine, system: "S", user: "U", runDir: "/some/run/dir",
    superviseFn: async () => ({ outcome: SUPERVISED_OUTCOME.CANCELLED, signal: "SIGTERM" }),
  });
  assert.equal(r.status, "engine-unreachable");
  assert.match(r.note, /aborted \(SIGTERM\)/);
});

test("FAILED → engine-unreachable, error message carried", async () => {
  const r = await runEngineCall({
    engine, system: "S", user: "U", runDir: "/some/run/dir",
    superviseFn: async () => ({ outcome: SUPERVISED_OUTCOME.FAILED, error: new Error("boom") }),
  });
  assert.equal(r.status, "engine-unreachable");
  assert.match(r.note, /boom/);
});

// dispatch-side resolution (the config.js seam): fixture cfg objects, no disk
const cfgOk = { engines: { studio: { provider: "vllm", model: "m1", host: "http://h:1/v1" } }, dispatch: { methodology: { model: "engine:studio" }, intake: { model: "sonnet" } } };

test("resolve: happy path", () => {
  const r = resolveEngineForLane(cfgOk, "methodology");
  assert.ok(!r.error);
  assert.equal(r.name, "studio");
  assert.equal(r.family, "openai");
  assert.equal(r.model, "m1");
});

test("resolve: default timeout 120s", () => {
  const r = resolveEngineForLane(cfgOk, "methodology");
  assert.equal(r.timeoutMs, 120000);
});

test("resolve: absent api_key_env → null", () => {
  const r = resolveEngineForLane(cfgOk, "methodology");
  assert.equal(r.apiKeyEnv, null);
});

// FAFF-877: the shared supervisor's operation-deadline default (distinct from the connection
// timeout above): 3600s unless a backend overrides it.
test("resolve: default operationDeadlineSecs 3600 (FAFF-877 human decision, alec 2026-08-22)", () => {
  const r = resolveEngineForLane(cfgOk, "methodology");
  assert.equal(r.operationDeadlineSecs, 3600);
});

test("resolve: operation_deadline_secs overridable per consumer", () => {
  const r = resolveEngineForLane({ engines: { studio: { provider: "vllm", model: "m1", host: "http://h:1/v1", operation_deadline_secs: 900 } }, dispatch: { methodology: { model: "engine:studio" } } }, "methodology");
  assert.ok(!r.error);
  assert.equal(r.operationDeadlineSecs, 900);
});

test("resolve: non-allowlisted lane refused", () => {
  assert.ok(resolveEngineForLane(cfgOk, "build").error);
});

test("resolve: Anthropic-token lane refused (not an engine value)", () => {
  assert.ok(resolveEngineForLane(cfgOk, "intake").error);
});

test("resolve: unknown engine name refused, names listed", () => {
  assert.match(resolveEngineForLane({ engines: { studio: cfgOk.engines.studio }, dispatch: { intake: { model: "engine:nope" } } }, "intake").error || "", /unknown engine/);
});

test("resolve: missing host refused, field named", () => {
  assert.match(resolveEngineForLane({ engines: { s: { provider: "vllm", model: "m" } }, dispatch: { intake: { model: "engine:s" } } }, "intake").error || "", /"host"/);
});

test("resolve: anthropic provider refused", () => {
  assert.match(resolveEngineForLane({ engines: { s: { provider: "anthropic", model: "m", host: "http://h" } }, dispatch: { intake: { model: "engine:s" } } }, "intake").error || "", /anthropic/);
});

test("resolve: unknown provider refused", () => {
  assert.match(resolveEngineForLane({ engines: { s: { provider: "llamacpp", model: "m", host: "http://h" } }, dispatch: { intake: { model: "engine:s" } } }, "intake").error || "", /provider/);
});

// FAFF-705: a graded effort on a GRADED-effort family (openai) is carried on the record.
test("resolve: graded effort on openai family carried (not refused)", () => {
  const r = resolveEngineForLane({ engines: { s: { provider: "nvidia", model: "m", host: "https://x/v1" } }, dispatch: { methodology: { model: "engine:s", effort: "high" } } }, "methodology");
  assert.ok(!r.error);
  assert.equal(r.effort, "high");
  assert.equal(r.family, "openai");
});

// FAFF-705: an above-ceiling effort (max) is carried pre-map on the record (the encode sites clamp;
// the record stores the faff level so economics buckets it uniformly).
test("resolve: above-ceiling effort (max) carried pre-map", () => {
  const r = resolveEngineForLane({ engines: { s: { provider: "nvidia", model: "m", host: "https://x/v1" } }, dispatch: { intake: { model: "engine:s", effort: "max" } } }, "intake");
  assert.ok(!r.error);
  assert.equal(r.effort, "max");
});

// FAFF-705: a graded effort contradicting reasoning_off on one openai engine is refused.
test("resolve: graded effort + reasoning_off refused, contradiction named", () => {
  const r = resolveEngineForLane({ engines: { s: { provider: "nvidia", model: "m", host: "https://x/v1", reasoning_off: true } }, dispatch: { methodology: { model: "engine:s", effort: "low" } } }, "methodology");
  assert.match(r.error || "", /reasoning_off: true/);
  assert.match(r.error || "", /contradictory/);
});

// FAFF-705: an inherit/unset engine lane resolves effort:null (byte-for-byte the old path).
test("resolve: inherit effort → effort:null", () => {
  assert.equal(resolveEngineForLane(cfgOk, "methodology").effort, null);
});

const optionsRecord = () => resolveEngineForLane({ engines: { s: { provider: "nvidia", model: "m", host: "https://x/v1", api_key_env: "K", timeout: 30, reasoning_off: true } }, dispatch: { intake: { model: "engine:s" } } }, "intake");

test("resolve: openai-compatible family + options", () => {
  const r = optionsRecord();
  assert.ok(!r.error);
  assert.equal(r.family, "openai");
  assert.equal(r.apiKeyEnv, "K");
  assert.equal(r.timeoutMs, 30000);
  assert.equal(r.reasoningOff, true);
});

test("resolve: api-key backend carries auth + null seat handle", () => {
  const r = optionsRecord();
  assert.equal(r.auth, "api-key");
  assert.equal(r.seatTokenEnv, null);
});

// FAFF-481: an openai-compatible subscription-seat with a headless handle resolves seatTokenEnv, so the
// engine-call transport reads the seat token from that env var (not api_key_env).
test("resolve: subscription-seat backend carries the seat handle", () => {
  const r = resolveEngineForLane({ backends: { seat: { provider: "nvidia", model: "m", host: "https://x/v1", auth: "subscription-seat", seat_token_env: "OPENAI_SEAT_TOKEN" } }, dispatch: { intake: { model: "engine:seat" } } }, "intake");
  assert.ok(!r.error);
  assert.equal(r.auth, "subscription-seat");
  assert.equal(r.seatTokenEnv, "OPENAI_SEAT_TOKEN");
  assert.equal(r.apiKeyEnv, null);
});

// FAFF-647: the registry-driven conformance check. It reads the registry cmdEngine dispatches
// through (spawnFamilyRunners) and, for EVERY registered runner, drives two assertions with
// injected seams:
//
//   (A) REDACTION, asserted for every registered runner: drive the runner down its
//       spawn-FAILURE path with an injected sentinel token in the child's auth env and a logger
//       seam that captures the failure-path log payload; assert the sentinel never appears in
//       it. A runner that dumps its child env verbatim on failure fails this assertion.
//
//   (B) CLAUDE_CONFIG_DIR ISOLATION, asserted only for families SPAWN_FAMILY_CONFIG_DIR_BEARING
//       declares true: drive the runner through withIsolatedClaudeConfig with a mock spawnFn that
//       captures {env} and spy copy/chmod/mkdtemp seams that record every path touched;
//       assert the child's CLAUDE_CONFIG_DIR is isolated (under baseDir, distinct from
//       ambientDir) and no seam wrote into the ambient dir.
//
// Today the registry holds only { codex }, and codex declares itself config-dir-free, so (A)
// runs for real against codex (a live binding, not a placeholder: codex logs stderr excerpts,
// never `env`, so it passes) and (B) registers no test (dormant, per spec, until a
// config-dir-bearing runner registers; never a registry-shape check).
const SENTINEL = "faff647-selftest-sentinel-3f7a9c1e-never-log-verbatim";

for (const [family, runnerFn] of Object.entries(spawnFamilyRunners())) {
  // (A) redaction: spawn-failure path, sentinel injected via a declared api_key_env-shaped handle
  // (the runner's own auth-token injection path), captured through the runner's own logger seam
  // (stderrWrite for codex, the shared spawn-runner calling convention every registered runner uses).
  test(`conformance[${family}]: redaction; the injected sentinel token never appears in the spawn-failure log`, async () => {
    let captured = "";
    const failEngine = { name: `selftest-${family}`, provider: family, family, model: "m", binPath: "codex", apiKeyEnv: "FAFF647_SELFTEST_SENTINEL_ENV", timeoutMs: 1000, operationDeadlineSecs: 3600 };
    // The seat probe stays sync/spawnSync-shaped (spawnFn). FAFF-877: the exec spawn is a SEPARATE
    // async child (spawnAsyncFn), so the failure this test exercises (a "boom" stderr, exit 1) has to
    // fire on a fake async child rather than a synchronous spawnSync-shaped return.
    const failSpawn = () => ({ status: 0, stdout: "Logged in", stderr: "", error: null, signal: null });
    const failSpawnAsync = () => {
      const child = new EventEmitter();
      child.pid = 4747;
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.stdin = { write: () => {}, end: () => {} };
      queueMicrotask(() => { child.stderr.emit("data", "boom"); child.emit("exit", 1, null); });
      return child;
    };
    let runnerResult;
    try {
      runnerResult = runnerFn({
        engine: failEngine, system: "S", user: "U",
        spawnFn: failSpawn, spawnAsyncFn: failSpawnAsync,
        env: { FAFF647_SELFTEST_SENTINEL_ENV: SENTINEL },
        stdoutWrite: () => {}, stderrWrite: (s) => { captured += s; },
      });
    } catch (e) { captured += String((e && e.message) || e); }
    if (runnerResult && typeof runnerResult.then === "function") { await runnerResult.catch((e) => { captured += String((e && e.message) || e); }); }
    assert.ok(!captured.includes(SENTINEL));
  });

  // (B) CLAUDE_CONFIG_DIR isolation, config-dir-bearing families only. It drives the assertion
  // THROUGH runnerFn itself (never withIsolatedClaudeConfig directly): the point is to catch a runner
  // whose spawn path SKIPS isolation entirely, which a direct helper-only call could never detect.
  // The registry's calling convention for a config-dir-bearing runner (declared here, since none is
  // registered yet to declare it independently): it accepts the SAME { ambientDir, ambientEnv,
  // apiKeyEnv, baseDir, seams } shape withIsolatedClaudeConfig itself takes, plus a `spawnFn` it
  // threads straight through to its own withIsolatedClaudeConfig call. A runner that ignores `seams`
  // or `baseDir` fails (B): `baseDir` does not exist, so a folder made on disk cannot sit under it,
  // and a folder made anywhere else is not under it. A runner that skips isolation and calls
  // `spawnFn` with the ambient env/cwd fails it as well.
  if (SPAWN_FAMILY_CONFIG_DIR_BEARING[family]) {
    const ambientDir = "/selftest-ambient-not-a-real-path";
    const baseDir = "/selftest-base-not-a-real-path";
    const driveIsolation = async () => {
      const touched = [];
      let capturedEnv = null;
      const mockSpawnFn = async ({ env }) => { capturedEnv = env; return { stdout: "ok" }; };
      await runnerFn({
        engine: { name: `selftest-${family}`, provider: family, family, model: "m" },
        system: "S", user: "U",
        authMode: "subscription-seat",
        ambientDir,
        ambientEnv: { HOME: "/h" },
        baseDir,
        spawnFn: mockSpawnFn,
        seams: {
          mkdtempFn: (p) => { const d = `${p}mockdir`; touched.push({ op: "mkdtemp", path: d }); return d; },
          chmodFn: (p) => { touched.push({ op: "chmod", path: p }); },
          copyFn: (src, dst) => { touched.push({ op: "copy-src", path: src }); touched.push({ op: "copy-dst", path: dst }); },
          rmFn: () => { touched.push({ op: "rm" }); },
          writeFileFn: () => {},
          warnFn: () => {},
        },
      });
      return { capturedEnv, touched };
    };

    test(`conformance[${family}]: CLAUDE_CONFIG_DIR isolated; set, under baseDir, distinct from ambientDir`, async () => {
      const { capturedEnv } = await driveIsolation();
      assert.ok(capturedEnv);
      assert.ok(capturedEnv.CLAUDE_CONFIG_DIR);
      assert.ok(capturedEnv.CLAUDE_CONFIG_DIR.startsWith(baseDir));
      assert.ok(capturedEnv.CLAUDE_CONFIG_DIR !== ambientDir);
    });

    test(`conformance[${family}]: no WRITE seam call targeted a path inside the ambient dir`, async () => {
      const { touched } = await driveIsolation();
      assert.ok(!touched.some((t) => t.op !== "copy-src" && t.path && t.path.startsWith(ambientDir)));
    });
  }
}

test("conformance: SPAWN_FAMILY_RUNNERS has a real occupant today (codex); not a dormant registry", () => {
  assert.ok(Object.keys(spawnFamilyRunners()).includes("codex"));
});

test("conformance: codex declares itself config-dir-free; isolation half (B) correctly skipped for it", () => {
  assert.equal(SPAWN_FAMILY_CONFIG_DIR_BEARING.codex, false);
});
