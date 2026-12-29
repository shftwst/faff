// FAFF-647 — a `claude -p` engine-call spawn gets its own CLAUDE_CONFIG_DIR, not
// the orchestrator's. Covers: the pure helper functions (mintIsolatedConfigDir,
// forwardClaudeCredential, buildIsolatedChildEnv), the withIsolatedClaudeConfig
// orchestrator's auth-mode split (api-key never forwards a credential file;
// subscription-seat forwards + chmods it), and the SPAWN_FAMILY_RUNNERS
// registry that replaced engine.js's hardcoded `if (res.family === "codex")`
// fork — asserting codex still dispatches through it byte-equivalently and that
// it declares itself config-dir-free. The registry-driven conformance test
// (redaction for every runner; CLAUDE_CONFIG_DIR isolation for config-dir-bearing
// families) is in test/engine.test.mjs. The cases moved here from the helper's
// in-file self-test (FAFF-1419) are at the end of this file: pure checks of
// buildIsolatedChildEnv, then the other helpers against a real temp tree and
// withIsolatedClaudeConfig against spy seams.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, statSync, existsSync, rmSync, chmodSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import isolation from "../plugin/skills/faff/bin/lib/claude-config-isolation.js";
import engine from "../plugin/skills/faff/bin/lib/engine.js";
import engineCodex from "../plugin/skills/faff/bin/lib/engine-codex.js";

const { mintIsolatedConfigDir, forwardClaudeCredential, buildIsolatedChildEnv, withIsolatedClaudeConfig, CREDENTIAL_FILENAME, CLAUDE_AUTH_TOKEN_ENV, REDACTED_MASK } = isolation;
const { spawnFamilyRunners, SPAWN_FAMILY_CONFIG_DIR_BEARING } = engine;
const { runCodexCall } = engineCodex;

function tmp(prefix) { return mkdtempSync(path.join(tmpdir(), prefix)); }

// --- the registry (replaces engine.js's hardcoded codex fork) ---

test("SPAWN_FAMILY_RUNNERS registry: codex is registered as the first occupant", () => {
  const runners = spawnFamilyRunners();
  assert.equal(runners.codex, runCodexCall, "the SAME runCodexCall production dispatch already used — not a re-implementation");
});

test("SPAWN_FAMILY_CONFIG_DIR_BEARING: codex declares itself config-dir-free", () => {
  assert.equal(SPAWN_FAMILY_CONFIG_DIR_BEARING.codex, false);
});

test("registry lookup dispatches codex byte-equivalently to the pre-refactor hardcoded fork", async () => {
  // Same call shape the runCodexCall tests in test/engine-codex.test.mjs drive: the point is that
  // engine.js's dispatch now reaches it via SPAWN_FAMILY_RUNNERS[family], not a
  // hardcoded `if`, with no behavioural change. FAFF-877: runCodexCall is now
  // async and the exec spawn is a separate async child (spawnAsyncFn) — the seat
  // probe stays sync/spawnFn-shaped, unchanged.
  const { EventEmitter } = await import("node:events");
  const runner = spawnFamilyRunners().codex;
  let stdout = "";
  const AGENT_LINE = JSON.stringify({ type: "item.completed", item: { item_type: "agent_message", text: "hi" } });
  const code = await runner({
    engine: { name: "seat", provider: "codex", family: "codex", model: "m", binPath: "codex", apiKeyEnv: null, timeoutMs: 1000, operationDeadlineSecs: 3600 },
    system: "S", user: "U",
    spawnFn: () => ({ status: 0, stdout: "ok", stderr: "", error: null, signal: null }),
    spawnAsyncFn: () => {
      const child = new EventEmitter();
      child.pid = 9191;
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.stdin = { write: () => {}, end: () => {} };
      queueMicrotask(() => { child.stdout.emit("data", `${AGENT_LINE}\n`); child.emit("exit", 0, null); });
      return child;
    },
    stdoutWrite: (s) => (stdout += s), stderrWrite: () => {},
  });
  assert.equal(code, 0);
  assert.equal(stdout, "hi\n");
});

// --- mintIsolatedConfigDir ---

test("mintIsolatedConfigDir: fresh empty dir under baseDir, mode 0700", () => {
  const base = tmp("faff647-base-");
  try {
    const dir = mintIsolatedConfigDir({ baseDir: base });
    try {
      assert.ok(dir.startsWith(base));
      assert.equal(statSync(dir).mode & 0o777, 0o700);
      assert.deepEqual(readdirSync(dir), []);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test("mintIsolatedConfigDir: defaults baseDir to os.tmpdir() when unset", () => {
  const dir = mintIsolatedConfigDir({});
  try { assert.ok(dir.startsWith(tmpdir())); } finally { rmSync(dir, { recursive: true, force: true }); }
});

// --- forwardClaudeCredential ---

test("forwardClaudeCredential: copies only .credentials.json, chmod 0600, nothing else", () => {
  const ambient = tmp("faff647-ambient-");
  const isolated = tmp("faff647-isolated-");
  try {
    writeFileSync(path.join(ambient, CREDENTIAL_FILENAME), "seat-token");
    writeFileSync(path.join(ambient, ".claude.json"), "mutable-state");
    const dst = forwardClaudeCredential(isolated, { ambientDir: ambient });
    assert.equal(dst, path.join(isolated, CREDENTIAL_FILENAME));
    assert.equal(readFileSync(dst, "utf8"), "seat-token");
    assert.equal(statSync(dst).mode & 0o777, 0o600);
    assert.equal(existsSync(path.join(isolated, ".claude.json")), false);
  } finally {
    rmSync(ambient, { recursive: true, force: true });
    rmSync(isolated, { recursive: true, force: true });
  }
});

test("forwardClaudeCredential: absent credential file -> null, never throws", () => {
  const ambient = tmp("faff647-ambient-empty-");
  const isolated = tmp("faff647-isolated-");
  try {
    assert.doesNotThrow(() => {
      const r = forwardClaudeCredential(isolated, { ambientDir: ambient });
      assert.equal(r, null);
    });
  } finally {
    rmSync(ambient, { recursive: true, force: true });
    rmSync(isolated, { recursive: true, force: true });
  }
});

test("forwardClaudeCredential: no ambientDir -> null, never throws", () => {
  assert.equal(forwardClaudeCredential("/some/dir", {}), null);
});

// --- buildIsolatedChildEnv ---

test("buildIsolatedChildEnv: full ambient env inherited, exactly one CLAUDE_CONFIG_DIR override", () => {
  const { env } = buildIsolatedChildEnv({ HOME: "/h", PATH: "/bin", SHELL: "/bin/zsh" }, "/tmp/iso");
  assert.equal(env.HOME, "/h");
  assert.equal(env.PATH, "/bin");
  assert.equal(env.SHELL, "/bin/zsh");
  assert.equal(env.CLAUDE_CONFIG_DIR, "/tmp/iso");
});

test("buildIsolatedChildEnv: redactedEnv masks the injected api-key value, env carries the real one", () => {
  const { env, redactedEnv } = buildIsolatedChildEnv({}, "/tmp/iso", { name: CLAUDE_AUTH_TOKEN_ENV, value: "sk-live-secret-value" });
  assert.equal(env[CLAUDE_AUTH_TOKEN_ENV], "sk-live-secret-value");
  assert.notEqual(redactedEnv[CLAUDE_AUTH_TOKEN_ENV], "sk-live-secret-value");
  assert.doesNotMatch(JSON.stringify(redactedEnv), /sk-live-secret-value/);
});

// --- withIsolatedClaudeConfig: auth-mode split ---

test("withIsolatedClaudeConfig: subscription-seat mode forwards the credential file, injects no token", async () => {
  const ambient = tmp("faff647-ambient-seat-");
  writeFileSync(path.join(ambient, CREDENTIAL_FILENAME), "seat-cred");
  let capturedEnv = null;
  try {
    await withIsolatedClaudeConfig(async ({ env, cwd }) => {
      capturedEnv = env;
      assert.equal(existsSync(path.join(cwd, CREDENTIAL_FILENAME)), true, "credential forwarded before spawnFn runs");
      return { stdout: "" };
    }, { authMode: "subscription-seat", ambientDir: ambient, ambientEnv: { HOME: "/h" } });
    assert.equal(capturedEnv[CLAUDE_AUTH_TOKEN_ENV], undefined, "subscription-seat mode injects no token env override");
  } finally { rmSync(ambient, { recursive: true, force: true }); }
});

test("withIsolatedClaudeConfig: api-key mode injects the token value, forwards no credential file", async () => {
  const ambient = tmp("faff647-ambient-apikey-");
  writeFileSync(path.join(ambient, CREDENTIAL_FILENAME), "should-never-be-copied");
  let capturedEnv = null;
  try {
    await withIsolatedClaudeConfig(async ({ env, cwd }) => {
      capturedEnv = env;
      assert.equal(existsSync(path.join(cwd, CREDENTIAL_FILENAME)), false, "api-key mode forwards no credential file");
      return { stdout: "" };
    }, { authMode: "api-key", ambientDir: ambient, ambientEnv: { HOME: "/h", MY_KEY_ENV: "sk-injected" }, apiKeyEnv: "MY_KEY_ENV" });
    assert.equal(capturedEnv[CLAUDE_AUTH_TOKEN_ENV], "sk-injected");
  } finally { rmSync(ambient, { recursive: true, force: true }); }
});

test("withIsolatedClaudeConfig: isolated dir is gone after the finally, even on a spawnFn throw", async () => {
  let seenDir = null;
  await assert.rejects(
    withIsolatedClaudeConfig(async ({ cwd }) => { seenDir = cwd; throw new Error("spawn boom"); }, { authMode: "api-key", ambientEnv: {} }),
    /spawn boom/,
  );
  assert.ok(seenDir);
  assert.equal(existsSync(seenDir), false, "cleanup still ran in finally despite the thrown error");
});

test("withIsolatedClaudeConfig: a mkdtemp failure surfaces (never silently swallowed)", async () => {
  await assert.rejects(
    withIsolatedClaudeConfig(async () => ({ stdout: "" }), {
      authMode: "api-key", ambientEnv: {},
      seams: { mkdtempFn: () => { throw new Error("ENOSPC: no space left on device"); } },
    }),
    /ENOSPC/,
  );
});

// --- the cases moved from the helper's in-file self-test (FAFF-1419) ---

// buildIsolatedChildEnv: pure
test("buildIsolatedChildEnv: full ambient inheritance + one override", () => {
  const { env } = buildIsolatedChildEnv({ HOME: "/home/u", PATH: "/bin" }, "/tmp/iso1");
  assert.equal(env.HOME, "/home/u");
  assert.equal(env.PATH, "/bin");
  assert.equal(env.CLAUDE_CONFIG_DIR, "/tmp/iso1");
});

test("buildIsolatedChildEnv: no api-key override -> redactedEnv identical to env", () => {
  const { redactedEnv } = buildIsolatedChildEnv({ HOME: "/home/u", PATH: "/bin" }, "/tmp/iso1");
  assert.equal(redactedEnv.HOME, "/home/u");
  assert.ok(!("ANTHROPIC_API_KEY" in redactedEnv));
});

test("buildIsolatedChildEnv: api-key mode injects the real value into env", () => {
  const { env } = buildIsolatedChildEnv({ HOME: "/home/u" }, "/tmp/iso2", { name: "ANTHROPIC_API_KEY", value: "sk-real-secret" });
  assert.equal(env.ANTHROPIC_API_KEY, "sk-real-secret");
});

test("buildIsolatedChildEnv: redactedEnv masks the same key, never the raw value", () => {
  const { redactedEnv } = buildIsolatedChildEnv({ HOME: "/home/u" }, "/tmp/iso2", { name: "ANTHROPIC_API_KEY", value: "sk-real-secret" });
  assert.equal(redactedEnv.ANTHROPIC_API_KEY, REDACTED_MASK);
  assert.notEqual(redactedEnv.ANTHROPIC_API_KEY, "sk-real-secret");
});

// Real fs: an ambient dir with a dummy credential + dummy mutable config, and an empty base dir.
function realTree(t) {
  const ambientDir = tmp("faff-claude-cfg-ambient-");
  const baseDir = tmp("faff-claude-cfg-base-");
  t.after(() => {
    rmSync(ambientDir, { recursive: true, force: true });
    rmSync(baseDir, { recursive: true, force: true });
  });
  writeFileSync(path.join(ambientDir, CREDENTIAL_FILENAME), JSON.stringify({ token: "seat-oauth-token" }));
  const mutableConfigPath = path.join(ambientDir, ".claude.json");
  writeFileSync(mutableConfigPath, JSON.stringify({ mutable: true }));
  const mutableBefore = readFileSync(mutableConfigPath);
  return { ambientDir, baseDir, mutableConfigPath, mutableBefore };
}

// mintIsolatedConfigDir: a fresh dir under baseDir, distinct from ambient, 0700.
function mintedDir(t) {
  const { ambientDir, baseDir } = realTree(t);
  const dir = mintIsolatedConfigDir({ baseDir });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, ambientDir, baseDir };
}

test("mintIsolatedConfigDir: fresh dir created under baseDir", (t) => {
  const { dir, baseDir } = mintedDir(t);
  assert.ok(dir.startsWith(baseDir));
});

test("mintIsolatedConfigDir: distinct from the ambient dir", (t) => {
  const { dir, ambientDir } = mintedDir(t);
  assert.ok(dir !== ambientDir);
});

test("mintIsolatedConfigDir: mode 0700, not the platform default", (t) => {
  const { dir } = mintedDir(t);
  assert.equal(statSync(dir).mode & 0o777, 0o700);
});

// forwardClaudeCredential: only the credential file, chmod 0600, nothing else, writes nothing into ambient.
function forwardedCredential(t) {
  const { ambientDir, baseDir, mutableConfigPath, mutableBefore } = realTree(t);
  const dir = mintIsolatedConfigDir({ baseDir });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dst = forwardClaudeCredential(dir, { ambientDir });
  return { dir, dst, mutableConfigPath, mutableBefore };
}

test("forwardClaudeCredential: returns the copied path", (t) => {
  const { dir, dst } = forwardedCredential(t);
  assert.equal(dst, path.join(dir, CREDENTIAL_FILENAME));
});

test("forwardClaudeCredential: credential copy exists, mode 0600", (t) => {
  const { dst } = forwardedCredential(t);
  assert.ok(existsSync(dst));
  assert.equal(statSync(dst).mode & 0o777, 0o600);
});

test("forwardClaudeCredential: mutable .claude.json is NOT copied", (t) => {
  const { dir } = forwardedCredential(t);
  assert.ok(!existsSync(path.join(dir, ".claude.json")));
});

test("forwardClaudeCredential: ambient dir untouched (byte-identical mutable config)", (t) => {
  const { mutableConfigPath, mutableBefore } = forwardedCredential(t);
  assert.ok(readFileSync(mutableConfigPath).equals(mutableBefore));
});

test("forwardClaudeCredential: absent credential file -> null, never throws", (t) => {
  const isolated = tmp("faff-claude-cfg-nofile-");
  const ambient = tmp("faff-claude-cfg-empty-ambient-");
  t.after(() => {
    rmSync(isolated, { recursive: true, force: true });
    rmSync(ambient, { recursive: true, force: true });
  });
  assert.equal(forwardClaudeCredential(isolated, { ambientDir: ambient }), null);
});

// withIsolatedClaudeConfig: end to end, injected spy seams recording every touched path.
async function spiedSeatRun(t) {
  const ambient2 = tmp("faff-claude-cfg-ambient2-");
  const base2 = tmp("faff-claude-cfg-base2-");
  t.after(() => {
    rmSync(ambient2, { recursive: true, force: true });
    rmSync(base2, { recursive: true, force: true });
  });
  writeFileSync(path.join(ambient2, CREDENTIAL_FILENAME), "cred");
  writeFileSync(path.join(ambient2, ".claude.json"), "mutable");
  const touched = [];
  const spySeams = {
    mkdtempFn: (p) => { const d = mkdtempSync(p); touched.push({ op: "mkdtemp", path: d }); return d; },
    chmodFn: (p, mode) => { touched.push({ op: "chmod", path: p }); chmodSync(p, mode); },
    copyFn: (src, dst) => { touched.push({ op: "copy-src", path: src }); touched.push({ op: "copy-dst", path: dst }); copyFileSync(src, dst); },
    rmFn: (...a) => rmSync(...a),
    writeFileFn: (...a) => writeFileSync(...a),
  };
  let capturedCwd = null;
  let capturedEnv = null;
  const spawnFn = async ({ env, cwd }) => { capturedEnv = env; capturedCwd = cwd; return { stdout: "ok" }; };
  const result = await withIsolatedClaudeConfig(spawnFn, { authMode: "subscription-seat", ambientDir: ambient2, ambientEnv: { HOME: "/h" }, baseDir: base2, seams: spySeams });
  return { ambient2, base2, touched, capturedCwd, capturedEnv, result };
}

test("withIsolatedClaudeConfig: returns spawnFn's result", async (t) => {
  const { result } = await spiedSeatRun(t);
  assert.ok(result);
  assert.equal(result.stdout, "ok");
});

test("withIsolatedClaudeConfig: child CLAUDE_CONFIG_DIR is fresh, under baseDir, distinct from ambient", async (t) => {
  const { ambient2, base2, capturedEnv } = await spiedSeatRun(t);
  assert.ok(capturedEnv.CLAUDE_CONFIG_DIR);
  assert.ok(capturedEnv.CLAUDE_CONFIG_DIR.startsWith(base2));
  assert.ok(capturedEnv.CLAUDE_CONFIG_DIR !== ambient2);
});

test("withIsolatedClaudeConfig: cwd handed to spawnFn is the isolated dir", async (t) => {
  const { capturedCwd, capturedEnv } = await spiedSeatRun(t);
  assert.equal(capturedCwd, capturedEnv.CLAUDE_CONFIG_DIR);
});

test("withIsolatedClaudeConfig: full ambient env inherited (HOME preserved)", async (t) => {
  const { capturedEnv } = await spiedSeatRun(t);
  assert.equal(capturedEnv.HOME, "/h");
});

test("withIsolatedClaudeConfig: isolated dir removed after (the finally ran)", async (t) => {
  const { capturedCwd } = await spiedSeatRun(t);
  assert.ok(!existsSync(capturedCwd));
});

// copy-src is a READ from the ambient dir (fetching the credential), legitimate per spec ("reads from
// ambientDir but writes NOTHING into ambientDir"); only write-shaped ops (mkdtemp/chmod/copy-dst) must
// never target a path inside the ambient dir.
test("withIsolatedClaudeConfig: no WRITE seam call ever targeted a path inside the ambient dir", async (t) => {
  const { ambient2, touched } = await spiedSeatRun(t);
  assert.ok(!touched.some((entry) => entry.op !== "copy-src" && entry.path.startsWith(ambient2)));
});

test("withIsolatedClaudeConfig: the credential WAS forwarded (copy-dst recorded, late, before spawn)", async (t) => {
  const { touched } = await spiedSeatRun(t);
  assert.ok(touched.filter((entry) => entry.op === "copy-dst")[0]);
});

// Cleanup-fault path: a forced rmFn throw is logged loud, the forwarded credential is overwritten on a
// best-effort basis, and the dispatch result is preserved.
async function cleanupFaultRun(t) {
  const ambient3 = tmp("faff-claude-cfg-ambient3-");
  t.after(() => rmSync(ambient3, { recursive: true, force: true }));
  writeFileSync(path.join(ambient3, CREDENTIAL_FILENAME), "the-real-secret-token");
  let warned = "";
  let overwritten = null;
  const spawnFn = async ({ cwd }) => ({ stdout: "done", cwd });
  const result = await withIsolatedClaudeConfig(spawnFn, {
    authMode: "subscription-seat",
    ambientDir: ambient3,
    ambientEnv: {},
    seams: {
      rmFn: () => { throw new Error("EACCES: permission denied"); },
      writeFileFn: (p_, content) => { overwritten = { path: p_, content }; },
      warnFn: (msg) => { warned += msg; },
    },
  });
  t.after(() => rmSync(result.cwd, { recursive: true, force: true }));
  return { result, warned, overwritten };
}

test("cleanup fault: dispatch result is preserved (not masked)", async (t) => {
  const { result } = await cleanupFaultRun(t);
  assert.ok(result);
  assert.equal(result.stdout, "done");
});

test("cleanup fault: logged loud with the isolated dir path", async (t) => {
  const { result, warned } = await cleanupFaultRun(t);
  assert.match(warned, /warning — could not remove isolated CLAUDE_CONFIG_DIR/);
  assert.ok(warned.includes(result.cwd));
});

test("cleanup fault: EACCES cause named in the warning", async (t) => {
  const { warned } = await cleanupFaultRun(t);
  assert.match(warned, /EACCES/);
});

test("cleanup fault: forwarded credential best-effort overwritten before abandoning the dir", async (t) => {
  const { overwritten } = await cleanupFaultRun(t);
  assert.ok(overwritten);
  assert.equal(overwritten.content, "");
  assert.ok(overwritten.path.endsWith(CREDENTIAL_FILENAME));
});
