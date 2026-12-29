// FAFF-593: the codex spawn family (bin/lib/engine-codex.js). The cases moved here from the module's
// in-file self-test (FAFF-1419) drive the dispatch table through an injected spawn (zero real spawns)
// and the config-guard rows through fixture config objects. The CLI-level codex tests are in
// test/engine-call.test.mjs; the conformance check of the registry is in test/engine.test.mjs.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { EventEmitter } from "node:events";
import engineModule from "../plugin/skills/faff/bin/lib/engine.js";
import engineCodex from "../plugin/skills/faff/bin/lib/engine-codex.js";
import config from "../plugin/skills/faff/bin/lib/config.js";
import backends from "../plugin/skills/faff/bin/lib/backends.js";
import supervisor from "../plugin/skills/faff/bin/lib/supervisor.js";

const { ENGINE_EXIT } = engineModule;
const { buildCodexArgv, classifyCodexFailure, parseCodexEvents, runCodexCall, sumCodexUsage } = engineCodex;
const { resolveEngineForLane, validateEngineRef } = config;
const { checkRealizable, deriveAuth, deriveEgress, mergeBackendsNamespace, portableMatrixAdmits } = backends;
const { SUPERVISED_OUTCOME } = supervisor;

const sink = () => {};
const engine = { name: "seat", provider: "codex", family: "codex", model: "gpt-5-codex", binPath: "codex", apiKeyEnv: null, timeoutMs: 1000, operationDeadlineSecs: 3600 };
const AGENT_LINE = JSON.stringify({ type: "item.completed", item: { id: "item_0", item_type: "agent_message", text: "the block" } });
const TURN_LINE = JSON.stringify({ type: "turn.completed", usage: { input_tokens: 10, output_tokens: 5 } });
const probeOk = { status: 0, stdout: "Logged in using ChatGPT", stderr: "", error: null, signal: null };
// Injected sync spawn: the SEAT PROBE ONLY (unchanged spawnSync-shaped contract).
const seq = (probeRes, calls) => (cmd, args, opts) => {
  if (calls) calls.push({ cmd, args, opts });
  return probeRes;
};

// FAFF-877: a fake ASYNC exec child (node:child_process.spawn's return shape: pid,
// stdin.write/end, stdout/stderr as event emitters, on(event,cb)) built on a real
// node:events EventEmitter so BOTH this test's own listeners (stdin capture) and
// runKillable's own "error"/"exit" listeners (registered after spawnFn returns)
// coexist correctly. Events fire on a microtask, after capturingSpawnFn's own
// synchronous listener registration completes, mirroring real async spawn timing.
// Zero real processes, zero real timers.
function fakeExecChild({ stdout = "", stderr = "", exitCode = 0, signal = null, errorCode = null, onStdin = null } = {}) {
  const child = new EventEmitter();
  child.pid = 4242;
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.stdin = { write: (s) => { if (onStdin) onStdin(s); }, end: () => {} };
  queueMicrotask(() => {
    if (errorCode) {
      const e = new Error(`spawn codex ${errorCode}`);
      e.code = errorCode;
      child.emit("error", e);
      return;
    }
    if (stdout) child.stdout.emit("data", stdout);
    if (stderr) child.stderr.emit("data", stderr);
    child.emit("exit", exitCode, signal);
  });
  return child;
}
// seqAsync: the exec spawn fake. One call per invocation, each entry exposing the stdin text
// actually written (`entry.stdin()`) alongside cmd/args/opts (no `input` option any more:
// FAFF-877 writes the prompt to the child's stdin stream instead).
const seqAsync = (execSpec, calls) => (cmd, args, opts) => {
  let written = "";
  if (calls) calls.push({ cmd, args, opts, stdin: () => written });
  return fakeExecChild({ ...execSpec, onStdin: (s) => { written += s; } });
};

// argv shape: pure, stable order
test("argv is exactly the posture flags in stable order", () => {
  assert.equal(buildCodexArgv("m").join(" "), "exec --json --ephemeral --skip-git-repo-check --sandbox read-only -m m -");
});

// FAFF-705: a graded effort appends -c model_reasoning_effort=<mapped> before the trailing -.
test("argv: graded effort appends model_reasoning_effort before trailing -", () => {
  assert.equal(buildCodexArgv("m", "medium").join(" "), "exec --json --ephemeral --skip-git-repo-check --sandbox read-only -m m -c model_reasoning_effort=medium -");
});

test("argv: above-ceiling effort clamps to high in argv", () => {
  assert.equal(buildCodexArgv("m", "xhigh").join(" "), "exec --json --ephemeral --skip-git-repo-check --sandbox read-only -m m -c model_reasoning_effort=high -");
});

test("argv: absent effort → unchanged argv (byte-identity)", () => {
  assert.equal(buildCodexArgv("m", null).join(" "), "exec --json --ephemeral --skip-git-repo-check --sandbox read-only -m m -");
});

// parser: fail-loud, events kept (FAFF-604 seam)
test("parse: final agent message extracted", () => {
  const p = parseCodexEvents(`${TURN_LINE}\n${AGENT_LINE}\n`);
  assert.equal(p.finalMessage, "the block");
});

test("parse: all events kept incl. usage fields (FAFF-604 seam)", () => {
  const p = parseCodexEvents(`${TURN_LINE}\n${AGENT_LINE}\n`);
  assert.equal(p.events.length, 2);
  assert.equal(p.events[0].usage.input_tokens, 10);
});

test("parse: stray non-JSON line fails loud even with a message present", () => {
  assert.throws(() => parseCodexEvents(`${AGENT_LINE}\nnot json\n`), /non-JSON line/);
});

test("parse: only turn events -> no final message (null, not empty pass)", () => {
  assert.equal(parseCodexEvents(`${TURN_LINE}\n`).finalMessage, null);
});

// usage summing (FAFF-604): pure
const mixedUsage = () => sumCodexUsage([
  { type: "turn.completed", usage: { input_tokens: 10, output_tokens: 5, cached_input_tokens: 3 } },
  { type: "turn.completed", usage: { input_tokens: 1, output_tokens: 2 } },
  { type: "item.completed", usage: { input_tokens: 999 } }, // not a turn event: never counted
]);

// input_tokens 10+1 = 11, of which 3 are cached → 8 non-cached input + 3 cache_read.
test("usage: sums turn.completed, splitting cached input OUT of the input class (disjoint, never double-counted)", () => {
  const u = mixedUsage();
  assert.equal(u.input, 8);
  assert.equal(u.output, 7);
  assert.equal(u.cache_read, 3);
  assert.equal(u.cache_write_5m, 0);
  assert.equal(u.cache_write_1h, 0);
});

test("usage: the two input classes partition input_tokens", () => {
  const u = mixedUsage();
  assert.equal(u.input + u.cache_read, 11);
});

test("usage: a non-turn event's usage is not counted", () => {
  const u = mixedUsage();
  assert.equal(u.input, 8);
});

// FAFF-964: codex reports no TTL split, so its cache-write routes entirely to 1h.
test("usage: codex cache_write routes to cache_write_1h (unknown-TTL → 1h), subtracted out of input", () => {
  const uw = sumCodexUsage([{ type: "turn.completed", usage: { input_tokens: 100, output_tokens: 0, cache_write_input_tokens: 60 } }]);
  assert.equal(uw.cache_write_1h, 60);
  assert.equal(uw.cache_write_5m, 0);
  assert.equal(uw.input, 40);
});

test("usage: missing/non-numeric fields contribute nothing (under-count, the safe direction)", () => {
  const empty = sumCodexUsage([{ type: "turn.completed" }, { type: "turn.completed", usage: { input_tokens: "x" } }]);
  assert.equal(empty.input, 0);
  assert.equal(empty.output, 0);
  assert.equal(empty.cache_read, 0);
});

test("usage: empty/absent stream -> zeros, never a throw", () => {
  assert.equal(sumCodexUsage(null).input, 0);
  assert.equal(sumCodexUsage([]).output, 0);
});

// spend sink (FAFF-604): the call-boundary attribution, zero real I/O
async function successfulCall() {
  const recorded = [];
  const code = await runCodexCall({
    engine, system: "S", user: "U",
    spawnFn: seq(probeOk),
    spawnAsyncFn: seqAsync({ stdout: `${TURN_LINE}\n${AGENT_LINE}\n` }),
    stdoutWrite: sink, stderrWrite: sink,
    spendSink: (r) => recorded.push(r), nowFn: () => "2026-07-25T00:00:00Z",
  });
  return { code, recorded, r: recorded[0] };
}

test("sink: a successful call records exactly one SpendRecord", async () => {
  const { code, recorded } = await successfulCall();
  assert.equal(code, ENGINE_EXIT.OK);
  assert.equal(recorded.length, 1);
});

test("sink: record carries engine/provider/model + the exec-json-events source label", async () => {
  const { r } = await successfulCall();
  assert.ok(r);
  assert.equal(r.engine, "seat");
  assert.equal(r.provider, "codex");
  assert.equal(r.model, "gpt-5-codex");
  assert.equal(r.source, "exec-json-events");
});

test("sink: record carries the class-mapped usage sums", async () => {
  const { r } = await successfulCall();
  assert.ok(r);
  assert.equal(r.input, 10);
  assert.equal(r.output, 5);
  assert.equal(r.cache_read, 0);
  assert.equal(r.cache_write_5m, 0);
  assert.equal(r.cache_write_1h, 0);
});

test("sink: TURN_LINE carries no cached tokens, so input is unsplit here", async () => {
  const { r } = await successfulCall();
  assert.ok(r);
  assert.equal(r.input, 10);
});

// FAFF-705: an inherit (no effort) call records NO effort key: byte-identity for pre-705 runs.
test("sink: inherit call omits the effort key (byte-identity)", async () => {
  const { r } = await successfulCall();
  assert.ok(r);
  assert.ok(!("effort" in r));
});

// FAFF-705: a graded-effort codex call carries -c model_reasoning_effort in argv AND the resolved faff
// level on the SpendRecord (stored pre-map, for the economics effort axis).
async function gradedEffortCall() {
  const recorded = [];
  const calls = [];
  const effEngine = { ...engine, effort: "high" };
  const code = await runCodexCall({
    engine: effEngine, system: "S", user: "U",
    spawnFn: seq(probeOk),
    spawnAsyncFn: seqAsync({ stdout: `${TURN_LINE}\n${AGENT_LINE}\n` }, calls),
    stdoutWrite: sink, stderrWrite: sink,
    spendSink: (r) => recorded.push(r), nowFn: () => "2026-08-09T00:00:00Z",
  });
  return { code, recorded, exec: calls[0] };
}

test("sink: graded effort argv carries -c model_reasoning_effort=high", async () => {
  const { code, exec } = await gradedEffortCall();
  assert.equal(code, ENGINE_EXIT.OK);
  assert.ok(exec);
  assert.ok(exec.args.join(" ").includes("-c model_reasoning_effort=high"));
});

test("sink: graded effort record carries the faff level (pre-map)", async () => {
  const { recorded } = await gradedEffortCall();
  assert.ok(recorded[0]);
  assert.equal(recorded[0].effort, "high");
});

// A failed call records nothing: attributing partial usage from a failure is an over-count risk;
// leaving it uncounted errs the way the transcript already does.
test("sink: a FAILED call records no spend", async () => {
  const recorded = [];
  const code = await runCodexCall({
    engine, system: "S", user: "U",
    spawnFn: seq(probeOk),
    spawnAsyncFn: seqAsync({ stdout: "", stderr: "boom", exitCode: 1 }),
    stdoutWrite: sink, stderrWrite: sink, spendSink: (r) => recorded.push(r),
  });
  assert.notEqual(code, ENGINE_EXIT.OK);
  assert.equal(recorded.length, 0);
});

// A sink fault must never change the dispatch's exit code: metering is observability, not a
// precondition of the producer call succeeding.
test("sink: a write fault warns and leaves the exit code + producer output untouched", async () => {
  let stderr = "", stdout = "";
  const code = await runCodexCall({
    engine, system: "S", user: "U",
    spawnFn: seq(probeOk),
    spawnAsyncFn: seqAsync({ stdout: `${TURN_LINE}\n${AGENT_LINE}\n` }),
    stdoutWrite: (s) => (stdout += s), stderrWrite: (s) => (stderr += s),
    spendSink: () => { throw new Error("ENOSPC writing engine-spend.jsonl"); },
  });
  assert.equal(code, ENGINE_EXIT.OK);
  assert.equal(stdout.trim(), "the block");
  assert.match(stderr, /warning — could not record codex spend/);
  assert.match(stderr, /ENOSPC/);
});

// No sink (an ad-hoc call outside a run) is a clean no-op, never a throw.
test("sink: absent sink is a clean no-op", async () => {
  const code = await runCodexCall({
    engine, system: "S", user: "U",
    spawnFn: seq(probeOk),
    spawnAsyncFn: seqAsync({ stdout: `${TURN_LINE}\n${AGENT_LINE}\n` }),
    stdoutWrite: sink, stderrWrite: sink, spendSink: null,
  });
  assert.equal(code, ENGINE_EXIT.OK);
});

// classifier
test("classify: 401 stderr -> auth", () => {
  assert.equal(classifyCodexFailure("HTTP 401 from upstream", []), "auth");
});

test("classify: auth-classed error event -> auth", () => {
  assert.equal(classifyCodexFailure("", [{ type: "error", message: "please login again" }]), "auth");
});

test("classify: model-not-found stderr -> unreachable", () => {
  assert.equal(classifyCodexFailure("model not found", []), "unreachable");
});

// dispatch table
async function happyCall() {
  const calls = [];
  let stdout = "";
  const code = await runCodexCall({
    engine, system: "S", user: "U",
    spawnFn: seq(probeOk),
    spawnAsyncFn: seqAsync({ stdout: `${TURN_LINE}\n${AGENT_LINE}\n` }, calls),
    stdoutWrite: (s) => (stdout += s), stderrWrite: sink,
  });
  return { calls, stdout, code };
}

test("happy path: exit 0, stdout is the message text", async () => {
  const { code, stdout } = await happyCall();
  assert.equal(code, ENGINE_EXIT.OK);
  assert.equal(stdout, "the block\n");
});

test("happy path: exactly one exec spawn", async () => {
  const { calls } = await happyCall();
  assert.equal(calls.length, 1);
});

// FAFF-877: the prompt now travels via the child's stdin STREAM, not a spawnSync `input` option.
// The ONE exec spawn's args[0] is "exec" (buildCodexArgv's own stable first token), and the child's
// captured stdin equals the same concatenation.
test("happy path: exactly one exec spawn is the codex exec command", async () => {
  const { calls } = await happyCall();
  assert.equal(calls[0].args[0], "exec");
});

test("happy path: prompt is system + blank line + user, written to the child's stdin", async () => {
  const { calls } = await happyCall();
  assert.equal(calls[0].stdin(), "S\n\nU");
});

test("happy path: temp cwd created fresh and removed after", async () => {
  const { calls } = await happyCall();
  assert.match(calls[0].opts.cwd, /faff-codex-/);
  assert.ok(!fs.existsSync(calls[0].opts.cwd));
});

test("happy path: the exec child is spawned detached with piped stdio (FAFF-877; never inherit, never a blocking sync spawn)", async () => {
  const { calls } = await happyCall();
  assert.equal(calls[0].opts.detached, true);
  assert.ok(Array.isArray(calls[0].opts.stdio));
  assert.ok(calls[0].opts.stdio.every((s) => s === "pipe"));
});

test("seat probe fail: exit 6 naming codex login, exec never spawned", async () => {
  const probeCalls = [];
  const execCalls = [];
  let stderr = "";
  const code = await runCodexCall({
    engine, system: "S", user: "U",
    spawnFn: seq({ status: 1, stdout: "", stderr: "Not logged in", error: null, signal: null }, probeCalls),
    spawnAsyncFn: seqAsync({}, execCalls),
    stdoutWrite: sink, stderrWrite: (s) => (stderr += s),
  });
  assert.equal(code, ENGINE_EXIT.AUTH);
  assert.match(stderr, /codex login/);
  assert.equal(probeCalls.length, 1);
  assert.equal(execCalls.length, 0);
});

// The PROBE's own ENOENT branch (step 2): the exec spawn is never reached.
test("binary missing (probe): exit 5 naming install/bin_path, exec never spawned", async () => {
  let stderr = "";
  const execCalls = [];
  const enoent = { status: null, stdout: null, stderr: null, error: Object.assign(new Error("spawnSync codex ENOENT"), { code: "ENOENT" }), signal: null };
  const code = await runCodexCall({ engine, system: "S", user: "U", spawnFn: () => enoent, spawnAsyncFn: seqAsync({}, execCalls), stdoutWrite: sink, stderrWrite: (s) => (stderr += s) });
  assert.equal(code, ENGINE_EXIT.UNREACHABLE);
  assert.match(stderr, /install codex|bin_path/);
  assert.equal(execCalls.length, 0);
});

// FAFF-877: the EXEC's own ENOENT branch, a distinct code path from the probe's (the FAILED
// outcome's spawnErr.code check), so it needs its own coverage.
test("binary missing (exec): exit 5 naming install/bin_path", async () => {
  let stderr = "";
  const code = await runCodexCall({
    engine, system: "S", user: "U",
    spawnFn: seq(probeOk),
    spawnAsyncFn: seqAsync({ errorCode: "ENOENT" }),
    stdoutWrite: sink, stderrWrite: (s) => (stderr += s),
  });
  assert.equal(code, ENGINE_EXIT.UNREACHABLE);
  assert.match(stderr, /install codex|bin_path/);
});

test("api_key_env unset: exit 6 before ANY spawn (probe included)", async () => {
  const probeCalls = [];
  let stderr = "";
  const keyed = { ...engine, apiKeyEnv: "FAFF593_SELFTEST_UNSET" };
  const code = await runCodexCall({ engine: keyed, system: "S", user: "U", spawnFn: seq(probeOk, probeCalls), env: {}, stdoutWrite: sink, stderrWrite: (s) => (stderr += s) });
  assert.equal(code, ENGINE_EXIT.AUTH);
  assert.match(stderr, /FAFF593_SELFTEST_UNSET/);
  assert.equal(probeCalls.length, 0);
});

test("api-key mode: named env var's value injected as OPENAI_API_KEY", async () => {
  const calls = [];
  const keyed = { ...engine, apiKeyEnv: "FAFF593_SELFTEST_SET" };
  await runCodexCall({
    engine: keyed, system: "S", user: "U",
    spawnFn: seq(probeOk),
    spawnAsyncFn: seqAsync({ stdout: `${AGENT_LINE}\n` }, calls),
    env: { FAFF593_SELFTEST_SET: "sk-test" }, stdoutWrite: sink, stderrWrite: sink,
  });
  assert.ok(calls[0]);
  assert.equal(calls[0].opts.env.OPENAI_API_KEY, "sk-test");
});

test("malformed JSONL: exit 7 with excerpt", async () => {
  let stderr = "";
  const code = await runCodexCall({
    engine, system: "S", user: "U",
    spawnFn: seq(probeOk),
    spawnAsyncFn: seqAsync({ stdout: "chatter, not JSON\n" }),
    stdoutWrite: sink, stderrWrite: (s) => (stderr += s),
  });
  assert.equal(code, ENGINE_EXIT.MALFORMED);
  assert.match(stderr, /chatter, not JSON/);
});

test("mkdtemp failure: named exit 5, no exec spawn, never an escaped throw", async () => {
  const probeCalls = [];
  const execCalls = [];
  let stderr = "";
  const code = await runCodexCall({
    engine, system: "S", user: "U",
    spawnFn: seq(probeOk, probeCalls),
    spawnAsyncFn: seqAsync({}, execCalls),
    mkdtempFn: () => { throw new Error("ENOSPC: no space left on device"); },
    stdoutWrite: sink, stderrWrite: (s) => (stderr += s),
  });
  assert.equal(code, ENGINE_EXIT.UNREACHABLE);
  assert.match(stderr, /temp working dir/);
  assert.match(stderr, /ENOSPC/);
  assert.equal(probeCalls.length, 1);
  assert.equal(execCalls.length, 0);
});

test("non-auth child failure: exit 5 with stderr excerpt", async () => {
  let stderr = "";
  const code = await runCodexCall({
    engine, system: "S", user: "U",
    spawnFn: seq(probeOk),
    spawnAsyncFn: seqAsync({ stdout: "", stderr: "model not found: gpt-nope", exitCode: 1 }),
    stdoutWrite: sink, stderrWrite: (s) => (stderr += s),
  });
  assert.equal(code, ENGINE_EXIT.UNREACHABLE);
  assert.match(stderr, /model not found/);
});

test("auth-shaped child failure: exit 6", async () => {
  const code = await runCodexCall({
    engine, system: "S", user: "U",
    spawnFn: seq(probeOk),
    spawnAsyncFn: seqAsync({ stdout: "", stderr: "HTTP 401 unauthorized", exitCode: 1 }),
    stdoutWrite: sink, stderrWrite: sink,
  });
  assert.equal(code, ENGINE_EXIT.AUTH);
});

test("no agent message: exit 7", async () => {
  const code = await runCodexCall({
    engine, system: "S", user: "U",
    spawnFn: seq(probeOk),
    spawnAsyncFn: seqAsync({ stdout: `${TURN_LINE}\n` }),
    stdoutWrite: sink, stderrWrite: sink,
  });
  assert.equal(code, ENGINE_EXIT.MALFORMED);
});

// FAFF-877: the old spawnSync-`timeout`/ETIMEDOUT path is retired for this spawn family: a slow/hung
// exec is now bounded by the LEASE's operation deadline, enforced by the relocated killable-spawn.mjs's
// own deadline+grace kill. Drive it via an injected `importKillableSpawn` returning killed-deadline
// directly (no real timers) and assert the resulting message names the operation deadline.
test("operation deadline exceeded: exit 5 naming the configured deadline (3600s)", async () => {
  let stderr = "";
  const code = await runCodexCall({
    engine, system: "S", user: "U",
    spawnFn: seq(probeOk),
    importKillableSpawn: async () => ({ DEFAULT_GRACE_SECONDS: 30, runKillable: async () => ({ status: "killed-deadline", innerExit: null, signal: "SIGKILL" }) }),
    stdoutWrite: sink, stderrWrite: (s) => (stderr += s),
  });
  assert.equal(code, ENGINE_EXIT.UNREACHABLE);
  assert.match(stderr, /operation deadline of 3600s/);
});

// The same deadline path, with a per-consumer override on the engine record: confirms the message
// names the ACTUAL configured value, not a hardcoded one.
test("operation deadline exceeded: names a per-consumer override, not the default", async () => {
  let stderr = "";
  const shortDeadline = { ...engine, operationDeadlineSecs: 60 };
  const code = await runCodexCall({
    engine: shortDeadline, system: "S", user: "U",
    spawnFn: seq(probeOk),
    importKillableSpawn: async () => ({ DEFAULT_GRACE_SECONDS: 30, runKillable: async () => ({ status: "killed-deadline", innerExit: null, signal: "SIGKILL" }) }),
    stdoutWrite: sink, stderrWrite: (s) => (stderr += s),
  });
  assert.equal(code, ENGINE_EXIT.UNREACHABLE);
  assert.match(stderr, /operation deadline of 60s/);
});

// CANCELLED (SIGINT/SIGTERM during the exec) -> engine-unreachable, signal named.
test("exec aborted (SIGTERM): exit 5, signal named", async () => {
  let stderr = "";
  const code = await runCodexCall({
    engine, system: "S", user: "U",
    spawnFn: seq(probeOk),
    importKillableSpawn: async () => ({ DEFAULT_GRACE_SECONDS: 30, runKillable: async () => ({ status: "killed-abort", innerExit: null, signal: "SIGTERM" }) }),
    stdoutWrite: sink, stderrWrite: (s) => (stderr += s),
  });
  assert.equal(code, ENGINE_EXIT.UNREACHABLE);
  assert.match(stderr, /aborted \(SIGTERM\)/);
});

// FAFF-877: runDir wiring. A real run_dir threads through to a LEASE the injected superviseFn
// receives, carrying the exact run_dir and the resolved operation deadline; a null run_dir (an
// ad-hoc call outside a run) never builds a lease at all and takes the importKillableSpawn branch
// instead (already exercised above). The stub superviseFn also invokes the passed-through spawnFn
// (mirroring superviseSubprocess's own real contract of calling into killable-spawn's runKillable,
// which calls spawnFn) so the exec's captured stdout still flows.
async function runDirCall() {
  let seenLease = null;
  let seenTarget = null;
  const code = await runCodexCall({
    engine, system: "S", user: "U",
    spawnFn: seq(probeOk),
    runDir: "/some/run/dir",
    superviseFn: async ({ lease, target, spawnFn: execSpawnFn }) => {
      seenLease = lease;
      seenTarget = target;
      const child = execSpawnFn(target[0], target.slice(1));
      const exitCode = await new Promise((resolve) => child.on("exit", (code_) => resolve(code_)));
      return { outcome: SUPERVISED_OUTCOME.COMPLETED, result: { status: "exited", innerExit: exitCode, signal: null } };
    },
    spawnAsyncFn: seqAsync({ stdout: `${TURN_LINE}\n${AGENT_LINE}\n` }),
    stdoutWrite: sink, stderrWrite: sink,
  });
  return { code, seenLease, seenTarget };
}

test("runDir present: builds a lease with the EXACT run_dir and the resolved operation deadline", async () => {
  const { code, seenLease } = await runDirCall();
  assert.equal(code, ENGINE_EXIT.OK);
  assert.ok(seenLease);
  assert.equal(seenLease.run_dir, "/some/run/dir");
  assert.equal(seenLease.deadline_secs, 3600);
  assert.equal(seenLease.name, "engine:codex");
});

test("runDir present: the target argv is [binPath, ...codex exec argv]", async () => {
  const { seenTarget } = await runDirCall();
  assert.ok(seenTarget);
  assert.equal(seenTarget[0], "codex");
  assert.equal(seenTarget[1], "exec");
});

// config guards (fixture cfg objects, the read-time half)
const codexCfg = () => ({ backends: { seat: { provider: "codex", model: "gpt-5-codex" } }, dispatch: { methodology: { model: "engine:seat" } } });

test("resolve: codex-shaped record (family codex, bin_path default, no host)", () => {
  const r = resolveEngineForLane(codexCfg(), "methodology");
  assert.ok(!r.error);
  assert.equal(r.family, "codex");
  assert.equal(r.binPath, "codex");
  assert.equal(r.host, null);
});

test("resolve: explicit bin_path honored", () => {
  const r2 = resolveEngineForLane({ backends: { seat: { provider: "codex", model: "m", bin_path: "/opt/codex" } }, dispatch: { intake: { model: "engine:seat" } } }, "intake");
  assert.ok(!r2.error);
  assert.equal(r2.binPath, "/opt/codex");
});

test("guard: host present on codex refused, named", () => {
  assert.match(validateEngineRef({ backends: { seat: { provider: "codex", model: "m", host: "http://h:1" } } }, "engine:seat") || "", /no host/);
});

test("guard: reasoning_off on codex refused, named", () => {
  assert.match(validateEngineRef({ backends: { seat: { provider: "codex", model: "m", reasoning_off: true } } }, "engine:seat") || "", /reasoning_off/);
});

test("guard: auth none on codex refused, named", () => {
  assert.match(validateEngineRef({ backends: { seat: { provider: "codex", model: "m", auth: "none" } } }, "engine:seat") || "", /auth "none"/);
});

test("guard: deriveAuth keyless codex -> subscription-seat", () => {
  assert.equal(deriveAuth({ provider: "codex" }), "subscription-seat");
});

test("guard: codex seat admits on ANY harness (Anthropic binding untouched)", () => {
  assert.equal(portableMatrixAdmits("some-other-harness", "codex", "subscription-seat"), true);
  assert.equal(portableMatrixAdmits("some-other-harness", "anthropic", "subscription-seat"), false);
  assert.equal(portableMatrixAdmits("claude-code", "anthropic", "subscription-seat"), true);
});

test("guard: hostless codex ref is realizable (matrix admission only)", () => {
  const cfg = { backends: { seat: { provider: "codex", model: "m" } } };
  assert.equal(checkRealizable(cfg, { refs: ["seat"] }).ok, true);
});

test("guard: codex in a requires:local chain refuses (egress external)", () => {
  const cfg = { backends: { seat: { provider: "codex", model: "m" } } };
  const res = checkRealizable(cfg, { refs: ["seat"], requires: "local" });
  assert.equal(res.refuse, true);
  assert.match(res.reason, /residency-violation/);
});

test("guard: deriveEgress on hostless codex -> external (deliberate, not accidental)", () => {
  const cfg = { backends: { seat: { provider: "codex", model: "m" } } };
  const merged = mergeBackendsNamespace(cfg);
  assert.equal(deriveEgress(merged.backends.seat), "external");
  assert.equal(merged.backends.seat.egress, "external");
});
