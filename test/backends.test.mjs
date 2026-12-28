// FAFF-523 — the shared named model/provider/auth backend config namespace. Covers the pure
// core (deriveAuth/deriveEgress, mergeBackendsNamespace, resolveBackendRefs, checkRealizable,
// resolveTokenSource, backendsConfigCheckFindings), the CLI (`faff backends resolve|realizable`,
// exit codes), and the two migration-proof integration points: the adversarial
// review's `refs:` form (assembleAdversarialBackends) and a second, non-adversarial consumer
// (the engine lane, `engine:<name>`) resolving a named backend from the SAME merged namespace.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { runCli } from "./helpers/run-cli.mjs";
import {
  BACKEND_RECORD_KEYS, CURRENT_HARNESS, RESIDENCY_REQUIRED_VALUES, backendsConfigCheckFindings, checkRealizable, deriveAuth,
  deriveEgress, deriveTelemetry, fleetEngineBackends, mergeBackendsNamespace, normalizeBackend, portableMatrixAdmits,
  resolveBackendRefs, resolveTokenSource, unmeteredFleetEngines, validateBackendConstraints,
} from "../plugin/skills/faff/bin/lib/backends.js";
import { assembleAdversarialBackends } from "../plugin/skills/faff/bin/lib/adversarial-backends.js";
import { resolveEngineForLane, validateEngineRef } from "../plugin/skills/faff/bin/lib/config.js";

function fixtureDir(faffrcBody) {
  const dir = mkdtempSync(path.join(tmpdir(), "faff523-"));
  if (faffrcBody !== undefined) writeFileSync(path.join(dir, ".faffrc.yaml"), faffrcBody);
  return dir;
}

// ===========================================================================
// deriveAuth / deriveEgress — pure derivation, explicit value always wins
// ===========================================================================

test("deriveAuth: api_key_env present -> api-key", () => {
  assert.equal(deriveAuth({ api_key_env: "K" }), "api-key");
});
test("deriveAuth: keyless anthropic -> subscription-seat (binds to the ambient session, no handle)", () => {
  assert.equal(deriveAuth({ provider: "anthropic" }), "subscription-seat");
});
test("deriveAuth: keyless non-anthropic -> none", () => {
  assert.equal(deriveAuth({ provider: "vllm" }), "none");
});
test("deriveEgress: tailscale (*.ts.net) host -> local", () => {
  assert.equal(deriveEgress({ host: "http://studio.x.ts.net:8000" }), "local");
});
test("deriveEgress: a public host -> external", () => {
  assert.equal(deriveEgress({ host: "https://integrate.api.nvidia.com/v1" }), "external");
});
test("deriveEgress: RFC1918 hosts -> local", () => {
  assert.equal(deriveEgress({ host: "http://10.0.0.5:1234" }), "local");
  assert.equal(deriveEgress({ host: "http://192.168.1.5:1234" }), "local");
  assert.equal(deriveEgress({ host: "http://172.20.0.5:1234" }), "local");
});
test("normalizeBackend: explicit auth/egress always wins over derivation", () => {
  const res = normalizeBackend("x", { provider: "anthropic", auth: "api-key", api_key_env: "K", host: "https://api.anthropic.com", egress: "local" });
  assert.equal(res.error, undefined);
  assert.equal(res.backend.auth, "api-key");
  assert.equal(res.backend.egress, "local");
});

// ===========================================================================
// validateBackendConstraints — the three CONSTRAINT rules (spec §3)
// ===========================================================================

test("constraints: auth: subscription-seat MUST NOT carry api_key_env (no seat_ref handle field, FAFF-523)", () => {
  const err = validateBackendConstraints("claude-sub", { auth: "subscription-seat", api_key_env: "SOME_KEY", egress: "external", telemetry: "none" });
  assert.match(err, /must not carry api_key_env/);
});
test("constraints: auth: api-key requires api_key_env", () => {
  const err = validateBackendConstraints("x", { auth: "api-key", egress: "external", telemetry: "none" });
  assert.match(err, /requires api_key_env/);
});
test("constraints: a fully valid record passes", () => {
  assert.equal(validateBackendConstraints("x", { auth: "none", egress: "local", telemetry: "none" }), null);
});

// ===========================================================================
// mergeBackendsNamespace — engines: folds into backends: at load; collision = hard error
// ===========================================================================

test("merge: engines: and backends: fold into one namespace, no collision", () => {
  const cfg = {
    backends: { a: { provider: "nvidia", model: "m1", host: "https://a/v1", api_key_env: "K1" } },
    engines: { b: { provider: "vllm", model: "m2", host: "http://studio.x.ts.net:8000" } },
  };
  const res = mergeBackendsNamespace(cfg);
  assert.equal(res.error, undefined);
  assert.ok(res.backends.a && res.backends.b, "both sources present in the merged namespace");
});

test("merge: a name in BOTH engines: and backends: is a hard error, never last-wins", () => {
  const cfg = {
    backends: { shared: { provider: "nvidia", model: "m1", host: "https://a/v1" } },
    engines: { shared: { provider: "vllm", model: "m2", host: "http://h:1" } },
  };
  const res = mergeBackendsNamespace(cfg);
  assert.match(res.error, /name collision/);
});

// ===========================================================================
// resolveBackendRefs — ordered list of NAMES, no "primary" (FAFF-261's flip)
// ===========================================================================

test("resolveBackendRefs: refs order is preserved, index 0 first-served", () => {
  const cfg = { backends: {
    a: { provider: "nvidia", model: "m1", host: "https://a/v1", api_key_env: "K1" },
    b: { provider: "gemini", model: "m2", host: "https://b/v1", api_key_env: "K2" },
  } };
  const res = resolveBackendRefs(cfg, ["b", "a"]);
  assert.deepEqual(res.chain.map((b) => b.name), ["b", "a"]);
});

test("resolveBackendRefs: an unknown name hard-fails (fail loud, never a silent skip)", () => {
  const res = resolveBackendRefs({ backends: {} }, ["nope"]);
  assert.match(res.error, /unknown backend: nope/);
});

// ===========================================================================
// checkRealizable — run-start fail-closed realizability (the security surface)
// ===========================================================================

test("checkRealizable: requires:local + an egress:external ref -> refuse residency-violation naming it, before any dispatch", () => {
  const cfg = { backends: {
    "studio-vllm": { provider: "vllm", model: "m1", host: "http://studio.x.ts.net:8000" },
    "gemini-gemma": { provider: "gemini", model: "m2", host: "https://generativelanguage.googleapis.com/v1beta/openai", api_key_env: "GEMINI_API_KEY" },
  } };
  const res = checkRealizable(cfg, { refs: ["studio-vllm", "gemini-gemma"], requires: "local" });
  assert.equal(res.refuse, true);
  assert.match(res.reason, /^residency-violation: gemini-gemma/);
});

test("checkRealizable: egress derivation for a requires:local check (studio-vllm local, nvidia-glm external)", () => {
  assert.equal(deriveEgress({ host: "http://studio.x.ts.net:8000" }), "local");
  assert.equal(deriveEgress({ host: "https://integrate.api.nvidia.com/v1" }), "external");
});

// --- fix for the parked Phase-2 adversarial critical: checkRealizable must re-derive egress
// at CHECK time (spec §4's literal deriveEgress(b) call), not trust the stored/normalized
// value — an explicit egress: local LIE on a genuinely public host must not pass the gate.
test("checkRealizable: an EXPLICIT egress:local lie on a public host is re-derived and still refuses", () => {
  const cfg = { backends: {
    "lying-backend": { provider: "nvidia", model: "m1", host: "https://integrate.api.nvidia.com/v1", api_key_env: "K", egress: "local" },
  } };
  const res = checkRealizable(cfg, { refs: ["lying-backend"], requires: "local" });
  assert.equal(res.refuse, true);
  assert.match(res.reason, /^residency-violation: lying-backend/);
});

test("checkRealizable: the stored/normalized b.egress still honors 'explicit value wins' — only the GATE re-derives", () => {
  const cfg = {
    backends: { "lying-backend": { provider: "nvidia", model: "m1", host: "https://integrate.api.nvidia.com/v1", api_key_env: "K", egress: "local" } },
  };
  const merged = mergeBackendsNamespace(cfg);
  assert.equal(merged.backends["lying-backend"].egress, "local", "the stored field is untouched by the gate's re-derivation");
});

test("checkRealizable: an explicit egress:local claim that IS actually local (host agrees) still passes", () => {
  const cfg = { backends: {
    "honest-backend": { provider: "vllm", model: "m1", host: "http://10.0.0.5:8000", egress: "local" },
  } };
  const res = checkRealizable(cfg, { refs: ["honest-backend"], requires: "local" });
  assert.equal(res.ok, true);
});

// --- fix: consumer.requires is a CLOSED enum ("local", alias "no-egress"), FAIL-CLOSED on
// an unrecognized value — a typo must never silently skip the residency gate.
test("checkRealizable: requires: no-egress (documented alias) behaves identically to requires: local", () => {
  assert.deepEqual(RESIDENCY_REQUIRED_VALUES, ["local", "no-egress"]);
  const cfg = { backends: { ext: { provider: "nvidia", model: "m1", host: "https://a/v1", api_key_env: "K" } } };
  const res = checkRealizable(cfg, { refs: ["ext"], requires: "no-egress" });
  assert.equal(res.refuse, true);
  assert.match(res.reason, /^residency-violation: ext/);
});

test("checkRealizable: an unrecognized requires value fails closed (never a silent skip of the residency gate)", () => {
  const cfg = { backends: { ext: { provider: "nvidia", model: "m1", host: "https://a/v1", api_key_env: "K" } } };
  for (const bad of ["locla", "Local", "local ", ""]) {
    if (bad === "") continue; // empty is "absent" — no residency constraint, not a typo
    const res = checkRealizable(cfg, { refs: ["ext"], requires: bad });
    assert.equal(res.refuse, true, `requires: ${JSON.stringify(bad)} must refuse, not silently pass`);
    assert.equal(res.needsHuman, true);
    assert.match(res.reason, /unrecognized consumer\.requires/);
  }
});

test("checkRealizable: requires absent entirely -> no residency constraint, chain can still be realizable", () => {
  const cfg = { backends: { ext: { provider: "nvidia", model: "m1", host: "https://a/v1", api_key_env: "K" } } };
  const res = checkRealizable(cfg, { refs: ["ext"] });
  assert.equal(res.ok, true);
});

test("checkRealizable: a whole chain unrealizable on this harness -> refuse chain-unrealizable, never pass+skip", () => {
  const cfg = { backends: { a: { provider: "nvidia", model: "m1" } } }; // host unset
  const res = checkRealizable(cfg, { refs: ["a"] });
  assert.equal(res.refuse, true);
  assert.equal(res.reason, "chain-unrealizable");
});

test("checkRealizable: a served fallback admits — not any single backend being down", () => {
  const cfg = { backends: {
    down: { provider: "nvidia", model: "m1" }, // host unset, unrealizable
    up: { provider: "nvidia", model: "m2", host: "https://a/v1", api_key_env: "K" },
  } };
  const res = checkRealizable(cfg, { refs: ["down", "up"] });
  assert.equal(res.ok, true);
});

test("checkRealizable: auth: subscription-seat resolves only on the interactive/claude-code harness", () => {
  const cfg = { backends: { a: { provider: "anthropic", model: "claude-frontier", host: "https://api.anthropic.com" } } };
  assert.equal(checkRealizable(cfg, { refs: ["a"] }, CURRENT_HARNESS).ok, true);
  const off = checkRealizable(cfg, { refs: ["a"] }, "some-other-harness");
  assert.equal(off.refuse, true);
  assert.equal(off.reason, "chain-unrealizable");
});

test("portableMatrixAdmits: api-key/none are harness-agnostic; subscription-seat is claude-code-only", () => {
  assert.equal(portableMatrixAdmits("anything", "nvidia", "api-key"), true);
  assert.equal(portableMatrixAdmits("anything", "vllm", "none"), true);
  assert.equal(portableMatrixAdmits(CURRENT_HARNESS, "anthropic", "subscription-seat"), true);
  assert.equal(portableMatrixAdmits("other", "anthropic", "subscription-seat"), false);
});

// ===========================================================================
// resolveTokenSource — auth: api-key -> named env var; auth: subscription-seat -> ambient session
// ===========================================================================

test("resolveTokenSource: api-key -> the named env var", () => {
  const t = resolveTokenSource({ auth: "api-key", api_key_env: "NVIDIA_API_KEY" });
  assert.deepEqual(t, { source: "env", env: "NVIDIA_API_KEY" });
});
test("resolveTokenSource: subscription-seat -> the ambient interactive session, no handle", () => {
  assert.deepEqual(resolveTokenSource({ auth: "subscription-seat" }), { source: "ambient-session" });
});

// ===========================================================================
// backendsConfigCheckFindings — the derived-egress residency-soundness guard
// ===========================================================================

test("configCheck guard: requires:local chain on a DERIVED (not explicit) egress:local backend -> warns", () => {
  const cfg = {
    backends: { "studio-vllm": { provider: "vllm", model: "m1", host: "http://studio.x.ts.net:8000" } },
     adversarial: { refs: ["studio-vllm"], requires: "local" } ,
  };
  const findings = backendsConfigCheckFindings(cfg);
  assert.ok(findings.some((f) => f.severity === "warn" && /DERIVED/.test(f.message)));
});

test("configCheck guard: requires:local chain on an EXPLICIT egress:local backend -> silent", () => {
  const cfg = {
    backends: { "studio-vllm": { provider: "vllm", model: "m1", host: "http://studio.x.ts.net:8000", egress: "local" } },
     adversarial: { refs: ["studio-vllm"], requires: "local" } ,
  };
  const findings = backendsConfigCheckFindings(cfg);
  assert.ok(!findings.some((f) => /DERIVED/.test(f.message)));
});

test("configCheck guard: requires: no-egress (documented alias) processes the chain same as requires: local", () => {
  const cfg = {
    backends: { "studio-vllm": { provider: "vllm", model: "m1", host: "http://studio.x.ts.net:8000" } }, // derived local
     adversarial: { refs: ["studio-vllm"], requires: "no-egress" } ,
  };
  const findings = backendsConfigCheckFindings(cfg);
  assert.ok(findings.some((f) => f.severity === "warn" && /DERIVED/.test(f.message)));
});

test("configCheck guard: an unrecognized requires value -> fail-loud error finding, never a silent skip", () => {
  const cfg = {
    backends: { "studio-vllm": { provider: "vllm", model: "m1", host: "http://studio.x.ts.net:8000" } },
     adversarial: { refs: ["studio-vllm"], requires: "Local" } , // case-typo
  };
  const findings = backendsConfigCheckFindings(cfg);
  assert.ok(findings.some((f) => f.severity === "error" && /unrecognized value/.test(f.message) && /Local/.test(f.message)));
});

// FAFF-870: the residency gate is global (adversarial.requires), but refs lists can
// now live per-consumer — the guard must iterate each adversarial.<consumer>.refs
// against that one global requires, or a per-consumer chain leaning on a derived
// egress: local is invisible.
test("configCheck guard: a PER-CONSUMER refs chain on a derived egress:local backend warns, surfacing the consumer", () => {
  const cfg = {
    backends: { "studio-vllm": { provider: "vllm", model: "m1", host: "http://studio.x.ts.net:8000" } }, // derived local
    adversarial: { requires: "local", prdr_review: { refs: ["studio-vllm"] } },
  };
  const findings = backendsConfigCheckFindings(cfg);
  assert.ok(findings.some((f) => f.severity === "warn" && /DERIVED/.test(f.message) && f.surface === "adversarial.prdr_review.refs[studio-vllm]"),
    `expected a per-consumer derived-egress warn; got ${JSON.stringify(findings)}`);
});

test("configCheck guard: an EXPLICIT egress:local per-consumer backend is silent (parity with the shared refs path)", () => {
  const cfg = {
    backends: { "studio-vllm": { provider: "vllm", model: "m1", host: "http://studio.x.ts.net:8000", egress: "local" } },
    adversarial: { requires: "local", spec_review: { refs: ["studio-vllm"] } },
  };
  assert.ok(!backendsConfigCheckFindings(cfg).some((f) => /DERIVED/.test(f.message)));
});

test("configCheck guard: the global requires covers BOTH the shared and per-consumer refs in one pass", () => {
  const cfg = {
    backends: {
      "shared-b": { provider: "vllm", model: "m1", host: "http://shared.x.ts.net:8000" }, // derived local
      "consumer-b": { provider: "vllm", model: "m2", host: "http://cons.x.ts.net:8000" }, // derived local
    },
    adversarial: { requires: "local", refs: ["shared-b"], code_review: { refs: ["consumer-b"] } },
  };
  const surfaces = backendsConfigCheckFindings(cfg).filter((f) => /DERIVED/.test(f.message)).map((f) => f.surface);
  assert.ok(surfaces.includes("adversarial.refs[shared-b]"), "shared chain still checked");
  assert.ok(surfaces.includes("adversarial.code_review.refs[consumer-b]"), "per-consumer chain also checked");
});

test("configCheck guard: an unrecognized global requires surfaces ONCE even with per-consumer refs present", () => {
  const cfg = {
    backends: { b: { provider: "vllm", model: "m1", host: "http://b.x.ts.net:8000" } },
    adversarial: { requires: "Local", spec_review: { refs: ["b"] }, code_review: { refs: ["b"] } }, // case-typo, no shared refs
  };
  const errs = backendsConfigCheckFindings(cfg).filter((f) => f.severity === "error" && /unrecognized value/.test(f.message));
  assert.equal(errs.length, 1, "the global requires enum error surfaces once, not per consumer");
});

// ===========================================================================
// CLI — faff backends resolve|realizable
// ===========================================================================

test("CLI: backends resolve — exit 0, JSON chain in refs order", () => {
  const dir = fixtureDir(
    "backends:\n" +
    "  a:\n    provider: nvidia\n    model: m1\n    host: https://a/v1\n    api_key_env: K1\n" +
    "  b:\n    provider: vllm\n    model: m2\n    host: http://h.ts.net:1\n",
  );
  try {
    const r = runCli(["backends", "resolve", "--refs", "b,a"], { cwd: dir });
    assert.equal(r.code, 0, r.stderr);
    const chain = JSON.parse(r.stdout);
    assert.deepEqual(chain.map((b) => b.name), ["b", "a"]);
    assert.equal(chain[0].auth, "none");
    assert.equal(chain[0].egress, "local");
    assert.equal(chain[1].auth, "api-key");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("CLI: backends resolve — exit 2 on an unknown backend name", () => {
  const dir = fixtureDir("backends:\n  a:\n    provider: nvidia\n    model: m1\n    host: https://a/v1\n");
  try {
    const r = runCli(["backends", "resolve", "--refs", "nope"], { cwd: dir });
    assert.equal(r.code, 2);
    assert.match(r.stderr, /unknown backend/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("CLI: backends realizable — exit 1 + residency-violation JSON on requires:local + an external ref", () => {
  const dir = fixtureDir(
    "backends:\n" +
    "  local-one:\n    provider: vllm\n    model: m1\n    host: http://h.ts.net:1\n" +
    "  ext-one:\n    provider: nvidia\n    model: m2\n    host: https://a/v1\n    api_key_env: K\n",
  );
  try {
    const r = runCli(["backends", "realizable", "--refs", "local-one,ext-one", "--requires", "local", "--json"], { cwd: dir });
    assert.equal(r.code, 1);
    const out = JSON.parse(r.stdout);
    assert.equal(out.refuse, true);
    assert.match(out.reason, /^residency-violation: ext-one/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("CLI: backends realizable — exit 0 ok on a realizable chain", () => {
  const dir = fixtureDir("backends:\n  a:\n    provider: nvidia\n    model: m1\n    host: https://a/v1\n    api_key_env: K\n");
  try {
    const r = runCli(["backends", "realizable", "--refs", "a", "--json"], { cwd: dir });
    assert.equal(r.code, 0);
    assert.deepEqual(JSON.parse(r.stdout), { ok: true });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ===========================================================================
// Migration-proof integration point 1: the adversarial review's `refs:` form
// resolves against the shared backends: namespace, byte-equivalent output to
// an equivalent legacy primary+fallbacks block (the DONE-listed migration proof).
// ===========================================================================

test("integration: adversarial refs: resolves against backends:, byte-equivalent to the legacy chain (optionals restated — named backends: never inherit)", () => {
  const legacyCfg = { adversarial: {
    provider: "nvidia", model: "nvidia/nemotron", host: "https://integrate.api.nvidia.com/v1", api_key_env: "NVIDIA_API_KEY", timeout: 480, first_byte_timeout: 300,
    fallbacks: [{ provider: "vllm", model: "qwen3-next:80b", host: "http://studio.x.ts.net:8000" }],
  }  };
  const legacy = assembleAdversarialBackends(legacyCfg);
  // The legacy fallback carries no api_key_env/timeout/first_byte_timeout of its own, so it
  // INHERITS all three from the primary (inheritOptionalFromPrimary) — spec-documented legacy
  // behaviour; FAFF-897: first_byte_timeout inherits identically to timeout.
  assert.deepEqual(legacy.chain[1], { provider: "vllm", model: "qwen3-next:80b", host: "http://studio.x.ts.net:8000", api_key_env: "NVIDIA_API_KEY", timeout: 480, first_byte_timeout: 300 });

  // Named backends: entries do NOT inherit (spec §4 edge cases) — byte-equivalence for THIS
  // scenario requires restating both previously-inherited optionals explicitly.
  const migratedCfg = {
    backends: {
      "nvidia-glm": { provider: "nvidia", model: "nvidia/nemotron", host: "https://integrate.api.nvidia.com/v1", api_key_env: "NVIDIA_API_KEY", timeout: 480, first_byte_timeout: 300 },
      "studio-vllm": { provider: "vllm", model: "qwen3-next:80b", host: "http://studio.x.ts.net:8000", api_key_env: "NVIDIA_API_KEY", timeout: 480, first_byte_timeout: 300 },
    },
     adversarial: { refs: ["nvidia-glm", "studio-vllm"] } ,
  };
  const migrated = assembleAdversarialBackends(migratedCfg);

  assert.equal(migrated.error, undefined);
  assert.deepEqual(migrated.chain, legacy.chain, "refs: form over backends: is byte-identical to the equivalent legacy primary+fallbacks chain, once inherited optionals are restated");
});

test("integration: migration MAY instead consciously drop a spurious inherited optional (documented deviation, per spec's own example)", () => {
  // The spec explicitly names this exact case as an acceptable documented deviation: a
  // keyless local vllm fallback spuriously inheriting the primary's NVIDIA_API_KEY under
  // the legacy form. Not restating it on the named backend is a legitimate, one-line
  // documented choice — the migrated chain then correctly drops the spurious key, rather
  // than being forced to carry it forward just to stay byte-identical to a legacy artifact.
  const migratedCfg = {
    backends: { "studio-vllm": { provider: "vllm", model: "qwen3-next:80b", host: "http://studio.x.ts.net:8000" } },
     adversarial: { refs: ["studio-vllm"] } ,
  };
  const migrated = assembleAdversarialBackends(migratedCfg);
  assert.deepEqual(migrated.chain, [{ provider: "vllm", model: "qwen3-next:80b", host: "http://studio.x.ts.net:8000" }]);
  assert.ok(!("api_key_env" in migrated.chain[0]), "no spurious key carried forward once the deviation is deliberate");
});

test("integration: an unresolvable refs: name is malformed (exit 2 class), never a silent partial chain", () => {
  const cfg = { adversarial: { refs: ["nope"] }  };
  const res = assembleAdversarialBackends(cfg);
  assert.equal(res.error, "malformed");
  assert.match(res.detail, /unknown backend/);
});

test("CLI: adversarial-backends with a refs: config resolves cleanly", () => {
  const dir = fixtureDir(
    "backends:\n" +
    "  nvidia-glm:\n    provider: nvidia\n    model: nvidia/nemotron\n    host: https://integrate.api.nvidia.com/v1\n    api_key_env: NVIDIA_API_KEY\n" +
    "adversarial:\n  refs:\n    - nvidia-glm\n",
  );
  try {
    const r = runCli(["adversarial-backends"], { cwd: dir });
    assert.equal(r.code, 0, r.stderr);
    const chain = JSON.parse(r.stdout);
    assert.deepEqual(chain, [{ provider: "nvidia", model: "nvidia/nemotron", host: "https://integrate.api.nvidia.com/v1", api_key_env: "NVIDIA_API_KEY" }]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ===========================================================================
// Migration-proof integration point 2: a SECOND, non-adversarial consumer
// (the engine lane) resolves a named backend from the SAME merged namespace —
// a backend declared only under top-level `backends:` (never `engines:`) is
// equally reachable via engine:<name>.
// ===========================================================================

test("integration: dispatch.<lane>.model = engine:<name> resolves a backend declared ONLY under backends: (not engines:)", () => {
  const cfg = {
    backends: { "studio-vllm": { provider: "vllm", model: "qwen3-next:80b", host: "http://studio.x.ts.net:8000" } },
    dispatch: { methodology: { model: "engine:studio-vllm" }, intake: { model: "sonnet" } },
  };
  const res = resolveEngineForLane(cfg, "methodology");
  assert.equal(res.error, undefined);
  assert.equal(res.name, "studio-vllm");
  assert.equal(res.family, "openai");
  assert.equal(res.host, "http://studio.x.ts.net:8000");
});

test("integration: engine: consumer still refuses provider: anthropic, even though the namespace accepts it", () => {
  const cfg = { backends: { "claude-sub": { provider: "anthropic", model: "claude-frontier", host: "https://api.anthropic.com" } } };
  const err = validateEngineRef(cfg, "engine:claude-sub");
  assert.match(err, /anthropic.*refused/);
});

test("integration: engines:/backends: name collision surfaces at the engine-lane resolution boundary too", () => {
  const cfg = {
    backends: { shared: { provider: "nvidia", model: "m1", host: "https://a/v1" } },
    engines: { shared: { provider: "vllm", model: "m2", host: "http://h:1" } },
    dispatch: { intake: { model: "engine:shared" } },
  };
  const res = resolveEngineForLane(cfg, "intake");
  assert.match(res.error, /name collision/);
});

// --- FAFF-897: first_byte_timeout rides the normalizeBackend field rebuild,
// mirroring the existing timeout field ---------------------------------------

test("first_byte_timeout is carried on the normalized record, mirroring timeout", () => {
  const r = normalizeBackend("slow-local", {
    provider: "vllm", model: "q", host: "http://studio.x.ts.net:8000", first_byte_timeout: 300,
  });
  assert.equal(r.error, undefined);
  assert.equal(r.backend.first_byte_timeout, 300);
});

// --- FAFF-604: the telemetry field -----------------------------------------

test("telemetry derives per family and is carried on the normalized record", () => {
  const codex = normalizeBackend("seat", { provider: "codex", model: "gpt-5-codex" });
  assert.equal(codex.backend.telemetry, "exec-json-events");
  const local = normalizeBackend("lan", { provider: "vllm", model: "q", host: "http://localhost:8000" });
  assert.equal(local.backend.telemetry, "none", "a family with no readable spend source must derive none, never a false-metered claim");
});

test("an explicit telemetry value wins over the derivation", () => {
  const r = normalizeBackend("seat", { provider: "codex", model: "m", telemetry: "none" });
  assert.equal(r.backend.telemetry, "none");
});

test("a backend cannot claim a spend source its family cannot serve", () => {
  const r = normalizeBackend("lan", { provider: "vllm", model: "q", host: "http://localhost:8000", telemetry: "exec-json-events" });
  assert.match(r.error, /requires provider codex/);
  const r2 = normalizeBackend("seat", { provider: "codex", model: "m", telemetry: "transcript-jsonl" });
  assert.match(r2.error, /requires provider anthropic/);
});

test("an off-vocabulary telemetry value fails loud at normalize time, naming the legal set", () => {
  const r = normalizeBackend("seat", { provider: "codex", model: "m", telemetry: "transcript" });
  assert.match(r.error, /invalid telemetry "transcript"/);
  assert.match(r.error, /transcript-jsonl \| exec-json-events \| none/);
});

test("FAFF-604: a budget.allow_unmetered entry naming no configured backend warns as a dead waiver", () => {
  const findings = backendsConfigCheckFindings({
    backends: { lan: { provider: "vllm", model: "q", host: "http://localhost:8000" } },
    budget: { allow_unmetered: ["lan", "ghost"] },
  });
  const dead = findings.filter((f) => f.surface === "budget.allow_unmetered");
  assert.equal(dead.length, 1, "only the unknown name is flagged, never the live one");
  assert.equal(dead[0].severity, "warn", "a renamed backend must not brick the config");
  assert.match(dead[0].message, /"ghost"/);
});

// ===========================================================================
// Pure-function cases: derivation, normalization, the fleet telemetry scan, the constraint
// rules, merge and ref resolution, realizability, token sources, the portable matrix and the
// config-check findings
// ===========================================================================

// --- deriveAuth ---

test("deriveAuth: api_key_env present -> api-key", () => {
  assert.equal(deriveAuth({ api_key_env: "K" }), "api-key");
});
test("deriveAuth: keyless anthropic -> subscription-seat", () => {
  assert.equal(deriveAuth({ provider: "anthropic" }), "subscription-seat");
});
test("deriveAuth: keyless non-anthropic -> none", () => {
  assert.equal(deriveAuth({ provider: "vllm" }), "none");
});
test("deriveAuth: api_key_env wins over anthropic", () => {
  assert.equal(deriveAuth({ provider: "anthropic", api_key_env: "K" }), "api-key");
});

// --- deriveEgress ---

test("deriveEgress: tailscale host -> local", () => {
  assert.equal(deriveEgress({ host: "http://studio.x.ts.net:8000" }), "local");
});
test("deriveEgress: public host -> external", () => {
  assert.equal(deriveEgress({ host: "https://integrate.api.nvidia.com/v1" }), "external");
});
test("deriveEgress: localhost -> local", () => {
  assert.equal(deriveEgress({ host: "http://localhost:8000" }), "local");
});
test("deriveEgress: 127.0.0.1 -> local", () => {
  assert.equal(deriveEgress({ host: "http://127.0.0.1:8000" }), "local");
});
test("deriveEgress: RFC1918 10.x -> local", () => {
  assert.equal(deriveEgress({ host: "http://10.0.0.5:1234" }), "local");
});
test("deriveEgress: RFC1918 192.168.x -> local", () => {
  assert.equal(deriveEgress({ host: "http://192.168.1.5:1234" }), "local");
});
test("deriveEgress: RFC1918 172.16-31.x -> local", () => {
  assert.equal(deriveEgress({ host: "http://172.20.0.5:1234" }), "local");
});
test("deriveEgress: empty host -> external (conservative, never a false-safe local)", () => {
  assert.equal(deriveEgress({ host: "" }), "external");
});

// --- deriveTelemetry (FAFF-604) ---

test("deriveTelemetry: anthropic -> transcript-jsonl", () => {
  assert.equal(deriveTelemetry({ provider: "anthropic" }), "transcript-jsonl");
});
test("deriveTelemetry: codex -> exec-json-events", () => {
  assert.equal(deriveTelemetry({ provider: "codex" }), "exec-json-events");
});
test("deriveTelemetry: vllm -> none (no readable spend source)", () => {
  assert.equal(deriveTelemetry({ provider: "vllm" }), "none");
});
test("deriveTelemetry: nvidia -> none", () => {
  assert.equal(deriveTelemetry({ provider: "nvidia" }), "none");
});
test("deriveTelemetry: absent provider -> none (never a false-metered claim)", () => {
  assert.equal(deriveTelemetry({}), "none");
});
test("normalizeBackend: telemetry derived for codex", () => {
  assert.equal(normalizeBackend("cx", { provider: "codex", model: "gpt-5" }).backend.telemetry, "exec-json-events");
});
test("normalizeBackend: explicit telemetry wins over derivation", () => {
  assert.equal(normalizeBackend("cx", { provider: "codex", model: "gpt-5", telemetry: "none" }).backend.telemetry, "none");
});
test("normalizeBackend: unknown telemetry value -> named error", () => {
  assert.match(normalizeBackend("cx", { provider: "codex", model: "m", telemetry: "bogus" }).error || "", /invalid telemetry "bogus"/);
});
test("normalizeBackend: exec-json-events on a non-codex provider -> named error", () => {
  assert.match(
    normalizeBackend("x", { provider: "vllm", model: "m", host: "http://localhost:8000", telemetry: "exec-json-events" }).error || "",
    /requires provider codex/,
  );
});
test("normalizeBackend: transcript-jsonl on a non-anthropic provider -> named error", () => {
  assert.match(normalizeBackend("x", { provider: "codex", model: "m", telemetry: "transcript-jsonl" }).error || "", /requires provider anthropic/);
});
test("normalizeBackend: telemetry none is legal on any provider", () => {
  assert.equal(normalizeBackend("x", { provider: "nvidia", model: "m", host: "https://h/v1", api_key_env: "K", telemetry: "none" }).error, undefined);
});
test("BACKEND_RECORD_KEYS carries telemetry (so `faff backends resolve` prints it)", () => {
  assert.ok(BACKEND_RECORD_KEYS.includes("telemetry"));
});

// --- fleet telemetry scan (FAFF-604) ---

const codexFleet = { backends: { seat: { provider: "codex", model: "gpt-5-codex" } }, dispatch: { methodology: { model: "engine:seat" } } };
const localFleet = { backends: { lan: { provider: "vllm", model: "q", host: "http://localhost:8000" } }, dispatch: { intake: { model: "engine:lan" } } };

test("fleetEngineBackends: resolves an engine:<name> lane value to its backend", () => {
  assert.equal(fleetEngineBackends(codexFleet).map((b) => b.name).join(","), "seat");
});
test("fleetEngineBackends: no engine lanes -> empty (an all-Agent-token fleet)", () => {
  assert.equal(fleetEngineBackends({ dispatch: { build: { model: "sonnet" } } }).length, 0);
});
test("fleetEngineBackends: an engine ref naming no configured backend is dropped, never a throw", () => {
  assert.equal(fleetEngineBackends({ backends: {}, dispatch: { intake: { model: "engine:ghost" } } }).length, 0);
});
test("unmeteredFleetEngines: a codex engine is METERED (exec-json-events), never flagged", () => {
  assert.equal(unmeteredFleetEngines(codexFleet, []).length, 0);
});
test("unmeteredFleetEngines: a vllm engine derives telemetry: none -> flagged", () => {
  assert.equal(unmeteredFleetEngines(localFleet, []).join(","), "lan");
});
test("unmeteredFleetEngines: an explicit budget.allow_unmetered waiver clears the flag", () => {
  assert.equal(unmeteredFleetEngines(localFleet, ["lan"]).length, 0);
});

// --- validateBackendConstraints ---

test("constraints: api-key without api_key_env -> error", () => {
  assert.ok(validateBackendConstraints("x", { auth: "api-key", egress: "local", telemetry: "none" }));
});
test("constraints: subscription-seat WITH api_key_env -> error (no handle field)", () => {
  assert.ok(validateBackendConstraints("x", { auth: "subscription-seat", api_key_env: "K", egress: "local", telemetry: "none" }));
});
test("constraints: none WITH api_key_env -> error", () => {
  assert.ok(validateBackendConstraints("x", { auth: "none", api_key_env: "K", egress: "local", telemetry: "none" }));
});
test("constraints: subscription-seat, no api_key_env -> ok", () => {
  assert.equal(validateBackendConstraints("x", { auth: "subscription-seat", egress: "local", telemetry: "none" }), null);
});
test("constraints: invalid auth value -> error", () => {
  assert.ok(validateBackendConstraints("x", { auth: "bogus", egress: "local", telemetry: "none" }));
});
test("constraints: invalid egress value -> error", () => {
  assert.ok(validateBackendConstraints("x", { auth: "none", egress: "bogus", telemetry: "none" }));
});

// --- reasoning_effort (FAFF-873) and reasoning_extra (FAFF-918) ---

test("BACKEND_RECORD_KEYS carries reasoning_effort (so `faff backends resolve` prints it)", () => {
  assert.ok(BACKEND_RECORD_KEYS.includes("reasoning_effort"));
});
test("normalizeBackend: reasoning_effort absent -> undefined (byte-identical when unset)", () => {
  assert.equal(normalizeBackend("x", { provider: "nvidia", model: "m" }).backend.reasoning_effort, undefined);
});
test("normalizeBackend: reasoning_effort carried onto the record", () => {
  assert.equal(normalizeBackend("x", { provider: "nvidia", model: "m", reasoning_effort: "xhigh" }).backend.reasoning_effort, "xhigh");
});
test("normalizeBackend: reasoning_extra absent -> undefined (byte-identical when unset)", () => {
  assert.equal(normalizeBackend("x", { provider: "nvidia", model: "m" }).backend.reasoning_extra, undefined);
});
test("normalizeBackend: reasoning_extra object carried onto the record (refs path no longer drops it)", () => {
  assert.equal(
    normalizeBackend("x", { provider: "nvidia", model: "m", reasoning_extra: { thinking_token_budget: 2000 } }).backend.reasoning_extra?.thinking_token_budget,
    2000,
  );
});
test("normalizeBackend: reasoning_effort accepts every faff tier", () => {
  for (const v of ["low", "medium", "high", "xhigh", "max"]) {
    assert.equal(normalizeBackend("x", { provider: "nvidia", model: "m", reasoning_effort: v }).backend.reasoning_effort, v, `tier ${v}`);
  }
});
test("normalizeBackend: off-vocabulary reasoning_effort -> named error, legal set listed", () => {
  assert.match(
    normalizeBackend("x", { provider: "nvidia", model: "m", reasoning_effort: "ultra" }).error || "",
    /invalid reasoning_effort "ultra" — legal set: low \| medium \| high \| xhigh \| max/,
  );
});
test("normalizeBackend: reasoning_effort + reasoning_off:true both legal (precedence, not a config error)", () => {
  assert.equal(normalizeBackend("x", { provider: "nvidia", model: "m", reasoning_off: true, reasoning_effort: "high" }).error, undefined);
});
test("constraints: reasoning_effort absent -> ok (fully optional)", () => {
  assert.equal(validateBackendConstraints("x", { auth: "none", egress: "local", telemetry: "none" }), null);
});
test("constraints: invalid reasoning_effort value -> error", () => {
  assert.ok(validateBackendConstraints("x", { auth: "none", egress: "local", telemetry: "none", reasoning_effort: "bogus" }));
});

// --- mergeBackendsNamespace ---

function mergedNamespace() {
  return mergeBackendsNamespace({
    backends: { a: { provider: "nvidia", model: "m1", host: "https://a/v1", api_key_env: "K1" } },
    engines: { b: { provider: "vllm", model: "m2", host: "http://studio.x.ts.net:8000" } },
  });
}

test("merge: no collision -> both present", () => {
  const res = mergedNamespace();
  assert.ok(!res.error);
  assert.ok(res.backends.a);
  assert.ok(res.backends.b);
});
test("merge: engines entry normalized (derived auth=none, egress=local)", () => {
  const res = mergedNamespace();
  assert.equal(res.backends.b.auth, "none");
  assert.equal(res.backends.b.egress, "local");
});
test("merge: backends entry normalized (derived auth=api-key)", () => {
  const res = mergedNamespace();
  assert.equal(res.backends.a.auth, "api-key");
});
test("merge: name collision -> hard error, never last-wins", () => {
  const cfg = {
    backends: { shared: { provider: "nvidia", model: "m1", host: "https://a/v1" } },
    engines: { shared: { provider: "vllm", model: "m2", host: "http://h:1" } },
  };
  const res = mergeBackendsNamespace(cfg);
  assert.match(res.error || "", /name collision/);
});

// --- resolveBackendRefs ---

test("resolveBackendRefs: order preserved (index 0 first-served, no primary)", () => {
  const cfg = { backends: {
    a: { provider: "nvidia", model: "m1", host: "https://a/v1", api_key_env: "K1" },
    b: { provider: "gemini", model: "m2", host: "https://b/v1", api_key_env: "K2" },
  } };
  const res = resolveBackendRefs(cfg, ["b", "a"]);
  assert.ok(!res.error);
  assert.equal(res.chain[0].name, "b");
  assert.equal(res.chain[1].name, "a");
});
test("resolveBackendRefs: unknown name hard-fails (fail loud)", () => {
  const res = resolveBackendRefs({ backends: {} }, ["nope"]);
  assert.match(res.error || "", /unknown backend/);
});

// --- checkRealizable ---

test("checkRealizable: requires:local + external ref -> refuse residency-violation naming the backend", () => {
  const cfg = { backends: {
    "studio-vllm": { provider: "vllm", model: "m1", host: "http://studio.x.ts.net:8000" },
    "gemini-gemma": { provider: "gemini", model: "m2", host: "https://generativelanguage.googleapis.com/v1beta/openai", api_key_env: "GEMINI_API_KEY" },
  } };
  const res = checkRealizable(cfg, { refs: ["studio-vllm", "gemini-gemma"], requires: "local" });
  assert.equal(res.refuse, true);
  assert.match(res.reason, /residency-violation: gemini-gemma/);
});

// An explicit egress: local claim on a genuinely public host must NOT slip the residency gate:
// checkRealizable re-derives egress at check time rather than trusting the stored value.
function lyingBackendCfg() {
  return { backends: {
    "lying-backend": { provider: "nvidia", model: "m1", host: "https://integrate.api.nvidia.com/v1", api_key_env: "K", egress: "local" },
  } };
}

test("checkRealizable: explicit egress:local LIE on a public host -> re-derived, still refuses", () => {
  const res = checkRealizable(lyingBackendCfg(), { refs: ["lying-backend"], requires: "local" });
  assert.equal(res.refuse, true);
  assert.match(res.reason, /residency-violation: lying-backend/);
});
// The stored field keeps "explicit value wins": only the gate re-derives.
test("checkRealizable: stored b.egress still honors explicit value (only the GATE re-derives)", () => {
  const merged = mergeBackendsNamespace(lyingBackendCfg());
  assert.equal(merged.backends["lying-backend"].egress, "local");
});
// consumer.requires is a CLOSED enum: the alias "no-egress" behaves identically to "local".
test("checkRealizable: requires: no-egress (documented alias) behaves like requires: local", () => {
  const cfg = { backends: { ext: { provider: "nvidia", model: "m1", host: "https://a/v1", api_key_env: "K" } } };
  const res = checkRealizable(cfg, { refs: ["ext"], requires: "no-egress" });
  assert.equal(res.refuse, true);
  assert.match(res.reason, /residency-violation: ext/);
});
// consumer.requires fails closed on an unrecognized value: a typo must never silently skip the residency gate.
test("checkRealizable: unrecognized requires value -> fail-closed refusal (never a silent skip)", () => {
  const cfg = { backends: { ext: { provider: "nvidia", model: "m1", host: "https://a/v1", api_key_env: "K" } } };
  const res = checkRealizable(cfg, { refs: ["ext"], requires: "locla" });
  assert.equal(res.refuse, true);
  assert.equal(res.needsHuman, true);
  assert.match(res.reason, /unrecognized consumer\.requires/);
});
test("checkRealizable: whole chain host-unset -> chain-unrealizable", () => {
  const cfg = { backends: { a: { provider: "nvidia", model: "m1" } } }; // no host
  const res = checkRealizable(cfg, { refs: ["a"] });
  assert.equal(res.refuse, true);
  assert.equal(res.reason, "chain-unrealizable");
});
test("checkRealizable: subscription-seat on claude-code harness -> ok", () => {
  const cfg = { backends: { a: { provider: "anthropic", model: "claude-frontier", host: "https://api.anthropic.com" } } };
  const res = checkRealizable(cfg, { refs: ["a"] }, "claude-code");
  assert.equal(res.ok, true);
});
test("checkRealizable: subscription-seat on a non-claude-code harness -> chain-unrealizable", () => {
  const cfg = { backends: { a: { provider: "anthropic", model: "claude-frontier", host: "https://api.anthropic.com" } } };
  const res = checkRealizable(cfg, { refs: ["a"] }, "some-other-harness");
  assert.equal(res.refuse, true);
  assert.equal(res.reason, "chain-unrealizable");
});
// A served fallback admits the chain: one backend being down is not a refusal.
test("checkRealizable: a served fallback admits (not any-backend-down -> refuse)", () => {
  const cfg = { backends: {
    down: { provider: "nvidia", model: "m1" }, // no host, unrealizable
    up: { provider: "nvidia", model: "m2", host: "https://a/v1", api_key_env: "K" },
  } };
  const res = checkRealizable(cfg, { refs: ["down", "up"] });
  assert.equal(res.ok, true);
});

// --- resolveTokenSource ---

test("resolveTokenSource: api-key -> named env var", () => {
  const src = resolveTokenSource({ auth: "api-key", api_key_env: "NVIDIA_API_KEY" });
  assert.equal(src.source, "env");
  assert.equal(src.env, "NVIDIA_API_KEY");
});
test("resolveTokenSource: subscription-seat -> ambient session, no handle", () => {
  assert.equal(resolveTokenSource({ auth: "subscription-seat" }).source, "ambient-session");
});
test("resolveTokenSource: none -> no source", () => {
  assert.equal(resolveTokenSource({ auth: "none" }).source, "none");
});

// --- FAFF-481: headless seat handle (seat_token_env) ---

test("resolveTokenSource: subscription-seat WITH seat_token_env -> env", () => {
  const src = resolveTokenSource({ auth: "subscription-seat", seat_token_env: "CLAUDE_SEAT_TOKEN" });
  assert.equal(src.source, "env");
  assert.equal(src.env, "CLAUDE_SEAT_TOKEN");
});
test("constraints: subscription-seat WITH seat_token_env -> ok (the headless handle)", () => {
  assert.equal(validateBackendConstraints("x", { auth: "subscription-seat", seat_token_env: "T", egress: "local", telemetry: "none" }), null);
});
test("constraints: api-key WITH seat_token_env -> error (seat handle is seat-only)", () => {
  assert.match(
    validateBackendConstraints("x", { auth: "api-key", api_key_env: "K", seat_token_env: "T", egress: "local", telemetry: "none" }) || "",
    /seat_token_env/,
  );
});
test("constraints: none WITH seat_token_env -> error", () => {
  assert.match(validateBackendConstraints("x", { auth: "none", seat_token_env: "T", egress: "local", telemetry: "none" }) || "", /seat_token_env/);
});
test("constraints: subscription-seat still rejects api_key_env (never a seat handle)", () => {
  assert.match(
    validateBackendConstraints("x", { auth: "subscription-seat", api_key_env: "K", egress: "local", telemetry: "none" }) || "",
    /must not carry api_key_env/,
  );
});
test("normalizeBackend: seat_token_env carried onto the record", () => {
  assert.equal(
    normalizeBackend("s", { provider: "anthropic", model: "claude", auth: "subscription-seat", seat_token_env: "CLAUDE_SEAT_TOKEN" }).backend.seat_token_env,
    "CLAUDE_SEAT_TOKEN",
  );
});
test("BACKEND_RECORD_KEYS carries seat_token_env (so resolve prints it)", () => {
  assert.ok(BACKEND_RECORD_KEYS.includes("seat_token_env"));
});

// --- context_window (FAFF-1039) ---

test("BACKEND_RECORD_KEYS carries context_window (so `faff backends resolve` prints it)", () => {
  assert.ok(BACKEND_RECORD_KEYS.includes("context_window"));
});
test("normalizeBackend COPIES context_window; the list alone never copies a value", () => {
  assert.equal(normalizeBackend("b", { provider: "openai", model: "m", host: "https://a/v1", context_window: 131072 }).backend.context_window, 131072);
});
test("normalizeBackend normalises a non-positive context_window to absent, never an error", () => {
  assert.equal(normalizeBackend("b", { provider: "openai", model: "m", host: "https://a/v1", context_window: -5 }).backend.context_window, undefined);
});

// --- FAFF-481: portable matrix, a handle-carrying seat admits headlessly ---

test("matrix: handle-less anthropic seat admits ONLY on the interactive harness", () => {
  assert.equal(portableMatrixAdmits("claude-code", "anthropic", "subscription-seat", undefined), true);
  assert.equal(portableMatrixAdmits("ci-runner", "anthropic", "subscription-seat", undefined), false);
});
test("matrix: handle-carrying anthropic seat admits on a non-interactive harness (ADR-0092)", () => {
  assert.equal(portableMatrixAdmits("ci-runner", "anthropic", "subscription-seat", "CLAUDE_SEAT_TOKEN"), true);
});
test("matrix: codex seat still admits on any harness, handle or not", () => {
  assert.equal(portableMatrixAdmits("ci-runner", "codex", "subscription-seat", undefined), true);
});

// --- backendsConfigCheckFindings (derived-egress guard) ---

test("configCheck: requires:local chain on a DERIVED-local backend -> warns", () => {
  const cfg = {
    backends: { "studio-vllm": { provider: "vllm", model: "m1", host: "http://studio.x.ts.net:8000" } }, // derived local
     adversarial: { refs: ["studio-vllm"], requires: "local" } ,
  };
  const findings = backendsConfigCheckFindings(cfg);
  assert.ok(findings.some((f) => f.severity === "warn" && /DERIVED/.test(f.message)));
});
test("configCheck: requires:local chain on an EXPLICIT-local backend -> silent", () => {
  const cfg = {
    backends: { "studio-vllm": { provider: "vllm", model: "m1", host: "http://studio.x.ts.net:8000", egress: "local" } }, // EXPLICIT local
     adversarial: { refs: ["studio-vllm"], requires: "local" } ,
  };
  const findings = backendsConfigCheckFindings(cfg);
  assert.ok(!findings.some((f) => /DERIVED/.test(f.message)));
});
test("configCheck: name collision surfaced as an error finding", () => {
  const cfg = {
    backends: { shared: { provider: "nvidia", model: "m1", host: "https://a/v1" } },
    engines: { shared: { provider: "vllm", model: "m2", host: "http://h:1" } },
  };
  const findings = backendsConfigCheckFindings(cfg);
  assert.ok(findings.some((f) => f.severity === "error" && /name collision/.test(f.message)));
});
test("configCheck: requires: no-egress (alias) processes the chain same as requires: local", () => {
  const cfg = {
    backends: { "studio-vllm": { provider: "vllm", model: "m1", host: "http://studio.x.ts.net:8000", egress: "local" } },
     adversarial: { refs: ["studio-vllm"], requires: "no-egress" } , // documented alias
  };
  const findings = backendsConfigCheckFindings(cfg);
  assert.ok(!findings.some((f) => f.severity === "error"));
});
test("configCheck: unrecognized requires value -> fail-loud error finding, not a silent skip", () => {
  const cfg = {
    backends: { "studio-vllm": { provider: "vllm", model: "m1", host: "http://studio.x.ts.net:8000" } },
     adversarial: { refs: ["studio-vllm"], requires: "Local" } , // typo/case mismatch
  };
  const findings = backendsConfigCheckFindings(cfg);
  assert.ok(findings.some((f) => f.severity === "error" && /unrecognized value/.test(f.message)));
});
