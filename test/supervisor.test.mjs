// FAFF-877 — supervisor.js: the shared bounded-operation supervisor. The pure/injected
// core (makeLease / withHeartbeatRenewal / superviseOperation / superviseSubprocess /
// mapKillableOutcome) is exercised by the first group of tests below, which are the
// module's former --selftest. They use fake timers and a fake killable-spawn module, so
// none of them waits or starts a process.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync, readFileSync, statSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const { makeLease, superviseOperation, superviseSubprocess, SUPERVISED_OUTCOME, withHeartbeatRenewal, defaultHeartbeatTick, mapKillableOutcome, DEFAULT_OPERATION_DEADLINE_SECS } = require("../plugin/skills/faff/bin/lib/supervisor.js");

// makeLease

test("makeLease: expires_at = started_at + deadline_secs*1000", () => {
  const lease = makeLease({ name: "engine:codex", run_dir: "/r", deadline_secs: 120, startedAt: 1000, nowFn: () => 1000 });
  assert.equal(lease.expires_at, 1000 + 120000);
});

test("makeLease: name/run_dir carried", () => {
  const lease = makeLease({ name: "engine:codex", run_dir: "/r", deadline_secs: 120, startedAt: 1000, nowFn: () => 1000 });
  assert.equal(lease.name, "engine:codex");
  assert.equal(lease.run_dir, "/r");
});

test("makeLease: absent/invalid deadline_secs -> DEFAULT_OPERATION_DEADLINE_SECS (3600)", () => {
  const defaulted = makeLease({ run_dir: "/r", startedAt: 0, nowFn: () => 0 });
  assert.equal(defaulted.deadline_secs, DEFAULT_OPERATION_DEADLINE_SECS);
  assert.equal(defaulted.expires_at, 3600000);
});

test("makeLease: no run_dir -> throws (never a latest-run fallback)", () => {
  assert.throws(() => makeLease({ deadline_secs: 60 }));
});

// withHeartbeatRenewal: arms the interval, calls heartbeatTick from it and clears it in a
// finally, on success and on a throw

// One run of withHeartbeatRenewal around a work fn that returns "done", with a fake interval
// timer. Each test that calls it reads a different part of what the run recorded.
async function renewalRun() {
  const ticks = [];
  const fakeTimer = { id: "t" };
  let armedMs = null;
  let cleared = 0;
  let tickFn = null;
  const lease = makeLease({ run_dir: "/r", deadline_secs: 60, startedAt: 0, nowFn: () => 0 });
  const result = await withHeartbeatRenewal(lease, async () => "done", {
    heartbeatTick: (rd) => ticks.push(rd),
    setIntervalFn: (fn, ms) => { tickFn = fn; armedMs = ms; return fakeTimer; },
    clearIntervalFn: (t) => { if (t === fakeTimer) cleared++; },
  });
  return { result, ticks, armedMs, cleared, tickFn };
}

test("withHeartbeatRenewal: interval armed at renewalSecs*1000 (default 60s)", async () => {
  const { armedMs } = await renewalRun();
  assert.equal(armedMs, 60000);
});

test("withHeartbeatRenewal: returns the work fn's result verbatim", async () => {
  const { result } = await renewalRun();
  assert.equal(result, "done");
});

test("withHeartbeatRenewal: clears the interval in finally", async () => {
  const { cleared } = await renewalRun();
  assert.equal(cleared, 1);
});

test("withHeartbeatRenewal: a manual tick invocation calls heartbeatTick with the lease's run_dir", async () => {
  const { ticks, tickFn } = await renewalRun();
  tickFn();
  assert.equal(ticks[0], "/r");
});

test("withHeartbeatRenewal: a thrown work fn still clears the renewal timer (finally)", async () => {
  // a thrown workFn still clears the timer (finally, not only the happy path)
  let cleared = 0;
  const fakeTimer = { id: "t2" };
  const lease = makeLease({ run_dir: "/r", deadline_secs: 60, startedAt: 0, nowFn: () => 0 });
  await assert.rejects(() => withHeartbeatRenewal(lease, async () => { throw new Error("boom"); }, {
    setIntervalFn: () => fakeTimer,
    clearIntervalFn: (t) => { if (t === fakeTimer) cleared++; },
  }));
  assert.equal(cleared, 1);
});

// superviseOperation (transport arm): COMPLETED / DEADLINE_KILLED / FAILED / CANCELLED, and a
// late work resolution after the deadline

test("superviseOperation: healthy work -> COMPLETED with the verbatim result", async () => {
  const lease = makeLease({ run_dir: "/r", deadline_secs: 3600, startedAt: 0, nowFn: () => 0 });
  const r = await superviseOperation({
    lease, work: async () => "ok",
    setIntervalFn: () => ({}), clearIntervalFn: () => {},
    setTimeoutFn: () => ({}), clearTimeoutFn: () => {},
    onSignal: () => {}, offSignal: () => {},
  });
  assert.equal(r.outcome, SUPERVISED_OUTCOME.COMPLETED);
  assert.equal(r.result, "ok");
});

test("superviseOperation: a never-resolving work fn is settled by the deadline timer -> DEADLINE_KILLED", async () => {
  // work() never resolves, so only the deadline timer settles this. Capture the deadline
  // callback via the injected setTimeoutFn and fire it BEFORE awaiting the pending promise.
  const lease = makeLease({ run_dir: "/r", deadline_secs: 60, startedAt: 0, nowFn: () => 0 });
  let deadlineCb = null;
  const pending = superviseOperation({
    lease, work: () => new Promise(() => {}),
    setIntervalFn: () => ({}), clearIntervalFn: () => {},
    setTimeoutFn: (fn) => { deadlineCb = fn; return {}; }, clearTimeoutFn: () => {},
    onSignal: () => {}, offSignal: () => {},
    nowFn: () => 0,
  });
  deadlineCb();
  const r = await pending;
  assert.equal(r.outcome, SUPERVISED_OUTCOME.DEADLINE_KILLED);
});

test("superviseOperation: a rejecting work fn -> FAILED, error carried", async () => {
  const lease = makeLease({ run_dir: "/r", deadline_secs: 3600, startedAt: 0, nowFn: () => 0 });
  const r = await superviseOperation({
    lease, work: async () => { throw new Error("transport down"); },
    setIntervalFn: () => ({}), clearIntervalFn: () => {},
    setTimeoutFn: () => ({}), clearTimeoutFn: () => {},
    onSignal: () => {}, offSignal: () => {},
  });
  assert.equal(r.outcome, SUPERVISED_OUTCOME.FAILED);
  assert.match(r.error.message, /transport down/);
});

test("superviseOperation: SIGTERM -> CANCELLED", async () => {
  const lease = makeLease({ run_dir: "/r", deadline_secs: 3600, startedAt: 0, nowFn: () => 0 });
  let sigtermHandler = null;
  const pending = superviseOperation({
    lease, work: () => new Promise(() => {}),
    setIntervalFn: () => ({}), clearIntervalFn: () => {},
    setTimeoutFn: () => ({}), clearTimeoutFn: () => {},
    onSignal: (sig, h) => { if (sig === "SIGTERM") sigtermHandler = h; }, offSignal: () => {},
  });
  sigtermHandler();
  const r = await pending;
  assert.equal(r.outcome, SUPERVISED_OUTCOME.CANCELLED);
  assert.equal(r.signal, "SIGTERM");
});

test("superviseOperation: single-settle; deadline wins over a late work resolution", async () => {
  // The deadline fires first; the work fn is then resolved late, after the call has returned.
  const lease = makeLease({ run_dir: "/r", deadline_secs: 60, startedAt: 0, nowFn: () => 0 });
  let deadlineCb = null;
  let resolveWork = null;
  const pending = superviseOperation({
    lease, work: () => new Promise((res) => { resolveWork = res; }),
    setIntervalFn: () => ({}), clearIntervalFn: () => {},
    setTimeoutFn: (fn) => { deadlineCb = fn; return {}; }, clearTimeoutFn: () => {},
    onSignal: () => {}, offSignal: () => {},
    nowFn: () => 0,
  });
  deadlineCb();
  const r = await pending;
  resolveWork("too-late"); // late resolution after settle: the module documents it as a no-op
  assert.equal(r.outcome, SUPERVISED_OUTCOME.DEADLINE_KILLED);
});

// superviseSubprocess: renewal wraps runKillable; the deadline and the kill are delegated to it

// One run of superviseSubprocess around a fake runKillable that reports a clean exit. Each
// test that calls it reads a different part of what the run recorded.
async function cleanSubprocessRun() {
  const ticks = [];
  let tickFn = null;
  let deadlineSec = null;
  const fakeChild = { pid: 4242, on: () => {} };
  const lease = makeLease({ run_dir: "/r", deadline_secs: 480, startedAt: 0, nowFn: () => 0 });
  const fakeKillableModule = {
    DEFAULT_GRACE_SECONDS: 30,
    runKillable: async (opts, io) => {
      deadlineSec = opts.deadlineSec;
      io.spawnFn("codex", ["exec"], { detached: true, stdio: "inherit" });
      return { status: "exited", innerExit: 0, signal: null };
    },
  };
  const r = await superviseSubprocess({
    lease, target: ["codex", "exec"],
    spawnFn: (cmd, args) => { void cmd; void args; return fakeChild; },
    heartbeatTick: (rd) => ticks.push(rd),
    setIntervalFn: (fn) => { tickFn = fn; return {}; },
    clearIntervalFn: () => {},
    importKillableSpawn: async () => fakeKillableModule,
  });
  return { r, ticks, tickFn, deadlineSec };
}

test("superviseSubprocess: passes the lease's OWN deadline_secs straight through as deadlineSec (no separate supervisor-level timer)", async () => {
  const { deadlineSec } = await cleanSubprocessRun();
  assert.equal(deadlineSec, 480);
});

test("superviseSubprocess: a clean exit -> COMPLETED", async () => {
  const { r } = await cleanSubprocessRun();
  assert.equal(r.outcome, SUPERVISED_OUTCOME.COMPLETED);
});

test("superviseSubprocess: the renewal timer is armed and ticks the lease's run_dir", async () => {
  const { ticks, tickFn } = await cleanSubprocessRun();
  tickFn();
  assert.equal(ticks[0], "/r");
});

test("superviseSubprocess: killable-spawn's killed-deadline -> DEADLINE_KILLED", async () => {
  const lease = makeLease({ run_dir: "/r", deadline_secs: 1, startedAt: 0, nowFn: () => 0 });
  const fakeKillableModule = { DEFAULT_GRACE_SECONDS: 30, runKillable: async () => ({ status: "killed-deadline", innerExit: null, signal: "SIGKILL" }) };
  const r = await superviseSubprocess({
    lease, target: ["codex", "exec"],
    setIntervalFn: () => ({}), clearIntervalFn: () => {},
    importKillableSpawn: async () => fakeKillableModule,
  });
  assert.equal(r.outcome, SUPERVISED_OUTCOME.DEADLINE_KILLED);
});

test("superviseSubprocess: killable-spawn's killed-abort -> CANCELLED", async () => {
  const lease = makeLease({ run_dir: "/r", deadline_secs: 480, startedAt: 0, nowFn: () => 0 });
  const fakeKillableModule = { DEFAULT_GRACE_SECONDS: 30, runKillable: async () => ({ status: "killed-abort", innerExit: null, signal: "SIGTERM" }) };
  const r = await superviseSubprocess({
    lease, target: ["codex", "exec"],
    setIntervalFn: () => ({}), clearIntervalFn: () => {},
    importKillableSpawn: async () => fakeKillableModule,
  });
  assert.equal(r.outcome, SUPERVISED_OUTCOME.CANCELLED);
  assert.equal(r.signal, "SIGTERM");
});

test("superviseSubprocess: killable-spawn's spawn-failed -> FAILED", async () => {
  const lease = makeLease({ run_dir: "/r", deadline_secs: 480, startedAt: 0, nowFn: () => 0 });
  const fakeKillableModule = { DEFAULT_GRACE_SECONDS: 30, runKillable: async () => ({ status: "spawn-failed", innerExit: null, signal: null }) };
  const r = await superviseSubprocess({
    lease, target: ["codex", "exec"],
    setIntervalFn: () => ({}), clearIntervalFn: () => {},
    importKillableSpawn: async () => fakeKillableModule,
  });
  assert.equal(r.outcome, SUPERVISED_OUTCOME.FAILED);
});

test("superviseSubprocess: no lease -> throws (never a silent no-op)", async () => {
  await assert.rejects(() => superviseSubprocess({ lease: null, target: ["x"] }));
});

// defaultHeartbeatTick hands its run dir to cmdHeartbeat as an explicit target, and
// cmdHeartbeat writes one line to stderr and returns 3 for a missing one. The tick swallows
// any failure, so the call returns normally.
test("defaultHeartbeatTick: never throws, even on a bogus run_dir (cmdHeartbeat's own soft no-op)", () => {
  assert.doesNotThrow(() => defaultHeartbeatTick("/definitely/not/a/run/dir"));
});

// mapKillableOutcome: a pure mapping table, including the fail-safe on malformed input

test("mapKillableOutcome: exited -> COMPLETED", () => {
  assert.equal(mapKillableOutcome({ status: "exited" }).outcome, SUPERVISED_OUTCOME.COMPLETED);
});

test("mapKillableOutcome: killed-deadline -> DEADLINE_KILLED", () => {
  assert.equal(mapKillableOutcome({ status: "killed-deadline" }).outcome, SUPERVISED_OUTCOME.DEADLINE_KILLED);
});

test("mapKillableOutcome: killed-abort -> CANCELLED", () => {
  assert.equal(mapKillableOutcome({ status: "killed-abort" }).outcome, SUPERVISED_OUTCOME.CANCELLED);
});

test("mapKillableOutcome: spawn-failed -> FAILED", () => {
  assert.equal(mapKillableOutcome({ status: "spawn-failed" }).outcome, SUPERVISED_OUTCOME.FAILED);
});

test("mapKillableOutcome: malformed/null -> FAILED, never a silent COMPLETED", () => {
  assert.equal(mapKillableOutcome(null).outcome, SUPERVISED_OUTCOME.FAILED);
  assert.equal(mapKillableOutcome({}).outcome, SUPERVISED_OUTCOME.FAILED);
});

// The spec's own "Integration smoke test" (FAFF-877 section 8) — REAL heartbeat-file
// writes on a REAL temp run dir, and the REAL relocated killable-spawn.mjs (not a
// stubbed importKillableSpawn) — only the child process itself and the deadline/renewal
// timings are faked/shortened, per the spec's own "injected fake child" wording. This is
// the one test that proves supervisor.js and killable-spawn.mjs genuinely wire together,
// beyond either module's own independently-injected unit coverage.
function mintRunDir() {
  const dir = mkdtempSync(path.join(tmpdir(), "faff877-smoke-"));
  writeFileSync(path.join(dir, "run-ledger.json"), JSON.stringify({ run_id: path.basename(dir), owner: { status: "running" } }, null, 2) + "\n");
  return dir;
}

test("integration smoke: a supervised operation under its deadline keeps the parent heartbeat file advancing (renewal-keeps-alive)", async () => {
  const runDir = mintRunDir();
  try {
    const before = statSync(path.join(runDir, "heartbeat"), { throwIfNoEntry: false });
    assert.equal(before, undefined, "no heartbeat file exists yet — the op's own renewal ticks are what create it");
    const lease = makeLease({ name: "smoke:transport", run_dir: runDir, deadline_secs: 5 });
    const outcome = await superviseOperation({
      lease,
      // A real 150ms "slow" op, well under the 5s lease deadline — long enough for at
      // least one real renewal tick at the shortened 30ms cadence below.
      work: () => new Promise((resolve) => setTimeout(() => resolve("done"), 150)),
      renewalSecs: 0.03,
    });
    assert.equal(outcome.outcome, SUPERVISED_OUTCOME.COMPLETED);
    assert.equal(outcome.result, "done");
    const raw = readFileSync(path.join(runDir, "heartbeat"), "utf8").trim();
    assert.ok(raw.length > 0, "the renewal timer's real tick created the heartbeat file");
    assert.ok(Number.isFinite(Date.parse(raw)), "the heartbeat file carries a real parseable ISO timestamp");
  } finally { rmSync(runDir, { recursive: true, force: true }); }
});

test("integration smoke: a hung child past its operation deadline is stopped via the REAL relocated killable-spawn.mjs (deadline-kills-the-tree)", async () => {
  const runDir = mintRunDir();
  try {
    const lease = makeLease({ name: "smoke:subprocess", run_dir: runDir, deadline_secs: 0.05 }); // 50ms — deliberately tiny
    const killed = [];
    // A dedicated, REFERENCED (non-unref'd) real timer so the event loop has something
    // keeping it alive independent of killable-spawn.mjs's own unref'd deadline timer —
    // real-runKillable integration is exercised via `importKillableSpawn` defaulting to
    // the real dynamic `import("./killable-spawn.mjs")`; only spawnFn/killFn are faked
    // (per the spec's own "injected fake child" wording).
    const keepAlive = setInterval(() => {}, 10);
    try {
      const outcome = await superviseSubprocess({
        lease,
        target: ["fake-hung-binary"],
        graceSec: 0.02, // hard-kill fires at (deadlineSec+graceSec)*1000 = 70ms
        renewalSecs: 1000, // renewal irrelevant to this assertion; keep it inert
        // A fake child that never emits 'exit' — the real runKillable's own deadline+grace
        // timer (unfaked) is what settles this, proving the REAL relocated module's kill
        // discipline fires end-to-end through superviseSubprocess's dynamic import.
        spawnFn: () => ({ pid: 54321, on: () => {} }),
        killFn: (pid, sig) => killed.push([pid, sig]),
      });
      assert.equal(outcome.outcome, SUPERVISED_OUTCOME.DEADLINE_KILLED);
      assert.ok(killed.length >= 1, "the real killable-spawn.mjs hard-kill fired");
      assert.equal(killed[0][0], -54321, "signals the NEGATIVE pgid — the whole process group, never the bare pid");
      assert.equal(killed[0][1], "SIGKILL");
    } finally { clearInterval(keepAlive); }
  } finally { rmSync(runDir, { recursive: true, force: true }); }
});

// From HOW (behaviour): "STOPS renewing in a finally on COMPLETED / CANCELLED / FAILED /
// lease expiry" — explicit per-outcome coverage that the renewal interval is cleared,
// not just the deadline timer (the exact failure mode the spec's own Failure modes
// section names: "the renewal timer keeps ticking after the operation is really dead").
test("renewal timer is cleared on every one of the four SupervisedOutcome branches", async () => {
  const outcomes = [];
  const cases = [
    { label: "COMPLETED", work: async () => "ok" },
    { label: "FAILED", work: async () => { throw new Error("boom"); } },
  ];
  for (const { label, work } of cases) {
    let cleared = 0;
    const fakeTimer = { id: label };
    const lease = makeLease({ run_dir: "/r", deadline_secs: 3600, startedAt: 0, nowFn: () => 0 });
    const r = await superviseOperation({
      lease, work,
      setIntervalFn: () => fakeTimer, clearIntervalFn: (t) => { if (t === fakeTimer) cleared++; },
      setTimeoutFn: () => ({}), clearTimeoutFn: () => {},
      onSignal: () => {}, offSignal: () => {},
    });
    outcomes.push([label, r.outcome, cleared]);
  }
  for (const [label, outcome, cleared] of outcomes) {
    assert.equal(cleared, 1, `${label}: the renewal interval was cleared exactly once`);
  }

  // DEADLINE_KILLED and CANCELLED — the never-resolving-work branches.
  {
    let cleared = 0;
    const fakeTimer = { id: "deadline" };
    let deadlineCb = null;
    const lease = makeLease({ run_dir: "/r", deadline_secs: 60, startedAt: 0, nowFn: () => 0 });
    const pending = superviseOperation({
      lease, work: () => new Promise(() => {}),
      setIntervalFn: () => fakeTimer, clearIntervalFn: (t) => { if (t === fakeTimer) cleared++; },
      setTimeoutFn: (fn) => { deadlineCb = fn; return {}; }, clearTimeoutFn: () => {},
      onSignal: () => {}, offSignal: () => {},
      nowFn: () => 0,
    });
    deadlineCb();
    const r = await pending;
    assert.equal(r.outcome, SUPERVISED_OUTCOME.DEADLINE_KILLED);
    assert.equal(cleared, 1, "DEADLINE_KILLED: the renewal interval was cleared exactly once");
  }
  {
    let cleared = 0;
    const fakeTimer = { id: "cancel" };
    let sigtermHandler = null;
    const lease = makeLease({ run_dir: "/r", deadline_secs: 3600, startedAt: 0, nowFn: () => 0 });
    const pending = superviseOperation({
      lease, work: () => new Promise(() => {}),
      setIntervalFn: () => fakeTimer, clearIntervalFn: (t) => { if (t === fakeTimer) cleared++; },
      setTimeoutFn: () => ({}), clearTimeoutFn: () => {},
      onSignal: (sig, h) => { if (sig === "SIGTERM") sigtermHandler = h; }, offSignal: () => {},
    });
    sigtermHandler();
    const r = await pending;
    assert.equal(r.outcome, SUPERVISED_OUTCOME.CANCELLED);
    assert.equal(cleared, 1, "CANCELLED: the renewal interval was cleared exactly once");
  }
});

// From WHY: "Heartbeat renewal, token chunks, and process existence emit no
// workflow-progress event" — structural: the renewal tick's write path (heartbeat.js's
// cmdHeartbeat -> writeHeartbeatFile) touches ONLY the dedicated heartbeat file, never
// events.jsonl, so FAFF-847's fresh-heartbeat-without-progress condition stays reachable.
test("a real renewal tick writes ONLY the heartbeat file — never events.jsonl (no manufactured workflow-progress event)", async () => {
  const runDir = mintRunDir();
  try {
    const lease = makeLease({ name: "smoke:no-progress", run_dir: runDir, deadline_secs: 5 });
    await superviseOperation({
      lease,
      work: () => new Promise((resolve) => setTimeout(() => resolve("done"), 100)),
      renewalSecs: 0.03,
      setTimeoutFn: (fn, ms) => setTimeout(fn, ms), clearTimeoutFn: clearTimeout,
      onSignal: () => {}, offSignal: () => {},
    });
    const { existsSync } = require("node:fs");
    assert.ok(existsSync(path.join(runDir, "heartbeat")), "the heartbeat file was written");
    assert.ok(!existsSync(path.join(runDir, "events.jsonl")), "no events.jsonl was ever created by a renewal tick");
  } finally { rmSync(runDir, { recursive: true, force: true }); }
});
