// FAFF-483: the harness seam register and its lint, and FAFF-703: the harness and model identity resolver
// (bin/lib/harness.js). The cases moved here from the module's in-file self-test (FAFF-1419) run in process.
// Apart from the two cmdHarness cases, which read the config of the working directory, they touch no file
// and start no process. The last test runs the command through the CLI.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  CURRENT_HARNESS,
  DISPOSITION_DOC,
  IDENTITY_SOURCES,
  REGISTER,
  cmdHarness,
  harnessCheck,
  harnessIdentify,
  resolveHarnessIdentity,
  validateRegister,
} from "../plugin/skills/faff/bin/lib/harness.js";
import { runCli } from "./helpers/run-cli.mjs";

const DOC_OK = [
  "## Disposition vocabulary",
  "| Term | Definition |",
  "| **portable** | works everywhere |",
  "",
  "## The seams",
  "| Seam | Today | Disposition | Evidence |",
  "|---|---|---|---|",
  "| **Subagent dispatch** | x | adapter | y |",
  "| **Skills + frontmatter** | x | portable | y |",
  "| **Headless session entry** | x | adapter | y |",
  "| **Concurrent build fan-out** | x | adapter | y |",
  "| **Tracker MCP access** | x | adapter | y |",
  "| **Skill-to-skill chaining handoff** | x | drop | y |",
  "| **Session context file** | x | adapter | y |",
  "| **Deterministic CLI** | x | portable | y |",
  "",
  "## Next",
].join("\n");

const spawnSpy = { calls: 0 };
const baseDeps = (over = {}) => Object.assign({
  readFile: (rel) => {
    if (rel === DISPOSITION_DOC) return DOC_OK;
    if (rel === "plugin/skills/faff/SKILL.md") return "---\nname: faff\n---\n## Chaining pattern\n";
    if (rel === "plugin/skills/faffter-dark-concurrency-parallel/SKILL.md") return "## Concurrency cap\n";
    if (rel === "AGENTS.md") return "## Product names\n";
    // Registered credential-scope files (forward-check: the site symbol must appear).
    if (rel === "plugin/skills/faff/bin/lib/engine-codex.js") return "function runCodexCall() {}";
    if (rel === "eval/cli-driver.mjs") return "function makeCliDriver() {} export function forwardCredentials() {}";
    if (rel === "eval/live-driver.mjs") return "function makeLiveModel() {}";
    throw new Error("ENOENT " + rel);
  },
  requireModule: (mod) => {
    if (mod === "engine") return { runEngineCall() {}, cmdEngine() {} };
    if (mod === "engine-codex") return { runCodexCall() {} };
    throw new Error("MODULE_NOT_FOUND " + mod);
  },
  listSweepFiles: () => [],
  spawnFn: () => { spawnSpy.calls++; return {}; },
}, over);

const cleanCOMMANDS = { "container-check": () => 0 };

test("clean tree → exit 0, zero findings", () => {
  const r = harnessCheck({ root: ".", COMMANDS: cleanCOMMANDS, register: REGISTER, ...baseDeps() });
  assert.equal(r.exit, 0);
  assert.equal(r.findings.length, 0);
});

test("clean tree → 'Deterministic CLI' reported informational", () => {
  const r = harnessCheck({ root: ".", COMMANDS: cleanCOMMANDS, register: REGISTER, ...baseDeps() });
  assert.ok(r.informational.some((f) => f.kind === "unregistered" && f.detail === "Deterministic CLI"));
});

test("renamed export → export-missing naming runEngineCall, exit 1", () => {
  const r = harnessCheck({ root: ".", COMMANDS: cleanCOMMANDS, register: REGISTER, ...baseDeps({
    requireModule: (mod) => (mod === "engine" ? { cmdEngine() {} } : { runCodexCall() {} }),
  }) });
  assert.equal(r.exit, 1);
  assert.ok(r.findings.some((f) => f.kind === "export-missing" && f.detail === "runEngineCall"));
});

test("absent module → module-missing, exit 1", () => {
  const r = harnessCheck({ root: ".", COMMANDS: cleanCOMMANDS, register: REGISTER, ...baseDeps({
    requireModule: (mod) => { if (mod === "engine-codex") return { runCodexCall() {} }; throw new Error("gone"); },
  }) });
  assert.equal(r.exit, 1);
  assert.ok(r.findings.some((f) => f.kind === "module-missing"));
});

test("reworded section → section-missing for skill-chaining-handoff, exit 1", () => {
  const r = harnessCheck({ root: ".", COMMANDS: cleanCOMMANDS, register: REGISTER, ...baseDeps({
    readFile: (rel) => {
      if (rel === DISPOSITION_DOC) return DOC_OK;
      if (rel === "plugin/skills/faff/SKILL.md") return "---\nname: faff\n---\n## Chain handoff\n"; // reworded
      if (rel === "plugin/skills/faffter-dark-concurrency-parallel/SKILL.md") return "## Concurrency cap\n";
      if (rel === "AGENTS.md") return "## Product names\n";
      throw new Error("ENOENT " + rel);
    },
  }) });
  assert.equal(r.exit, 1);
  assert.ok(r.findings.some((f) => f.kind === "section-missing" && f.seam === "skill-chaining-handoff"));
  assert.ok(!r.findings.some((f) => f.seam === "skill-chaining-handoff" && (f.kind === "module-missing" || f.kind === "export-missing")));
});

test("missing prose file → file-missing, exit 1", () => {
  const r = harnessCheck({ root: ".", COMMANDS: cleanCOMMANDS, register: REGISTER, ...baseDeps({
    readFile: (rel) => {
      if (rel === DISPOSITION_DOC) return DOC_OK;
      if (rel === "plugin/skills/faff/SKILL.md") return "---\nname: faff\n---\n## Chaining pattern\n";
      if (rel === "AGENTS.md") return "## Product names\n";
      throw new Error("ENOENT " + rel); // concurrency SKILL.md gone
    },
  }) });
  assert.equal(r.exit, 1);
  assert.ok(r.findings.some((f) => f.kind === "file-missing"));
});

test("removed seam row → no-doc-row for tracker-access, exit 1", () => {
  const r = harnessCheck({ root: ".", COMMANDS: cleanCOMMANDS, register: REGISTER, ...baseDeps({
    readFile: (rel) => {
      if (rel === DISPOSITION_DOC) return DOC_OK.replace("| **Tracker MCP access** | x | adapter | y |\n", "");
      if (rel === "plugin/skills/faff/SKILL.md") return "---\nname: faff\n---\n## Chaining pattern\n";
      if (rel === "plugin/skills/faffter-dark-concurrency-parallel/SKILL.md") return "## Concurrency cap\n";
      if (rel === "AGENTS.md") return "## Product names\n";
      throw new Error("ENOENT " + rel);
    },
  }) });
  assert.equal(r.exit, 1);
  assert.ok(r.findings.some((f) => f.kind === "no-doc-row" && f.seam === "tracker-access"));
});

test("no '## The seams' heading → seam-table-missing, exit 1", () => {
  const r = harnessCheck({ root: ".", COMMANDS: cleanCOMMANDS, register: REGISTER, ...baseDeps({
    readFile: (rel) => { if (rel === DISPOSITION_DOC) return "# doc\nno seams heading here\n"; throw new Error("ENOENT " + rel); },
  }) });
  assert.equal(r.exit, 1);
  assert.ok(r.findings.some((f) => f.kind === "seam-table-missing"));
});

test("vocab-table label collision → still no-doc-row for tracker-access", () => {
  const collideDoc = [
    "## Disposition vocabulary",
    "| **Tracker MCP access** | not the real row |", // collision in the WRONG table
    "## The seams",
    "| Seam | x |", "|---|---|",
    "| **Subagent dispatch** | x |",
    "| **Skills + frontmatter** | x |",
    "| **Headless session entry** | x |",
    "| **Concurrent build fan-out** | x |",
    "| **Skill-to-skill chaining handoff** | x |",
    "| **Session context file** | x |",
    "## Next",
  ].join("\n");
  const r = harnessCheck({ root: ".", COMMANDS: cleanCOMMANDS, register: REGISTER, ...baseDeps({
    readFile: (rel) => {
      if (rel === DISPOSITION_DOC) return collideDoc;
      if (rel === "plugin/skills/faff/SKILL.md") return "---\nname: faff\n---\n## Chaining pattern\n";
      if (rel === "plugin/skills/faffter-dark-concurrency-parallel/SKILL.md") return "## Concurrency cap\n";
      if (rel === "AGENTS.md") return "## Product names\n";
      throw new Error("ENOENT " + rel);
    },
  }) });
  assert.ok(r.findings.some((f) => f.kind === "no-doc-row" && f.seam === "tracker-access"));
});

test("floor contract not in COMMANDS → floor-contract-missing, exit 1", () => {
  const r = harnessCheck({ root: ".", COMMANDS: {}, register: REGISTER, ...baseDeps() });
  assert.equal(r.exit, 1);
  assert.ok(r.findings.some((f) => f.kind === "floor-contract-missing"));
});

test("new forwarding spawn (param-default callee) → credential-site-unregistered naming file:fn", () => {
  const NEWMOD = [
    'const { spawnSync } = require("node:child_process");',
    "function doThing(spawnFn = spawnSync) {",
    '  return spawnFn("x", [], { env: process.env });',
    "}",
  ].join("\n");
  const r = harnessCheck({ root: ".", COMMANDS: cleanCOMMANDS, register: REGISTER, ...baseDeps({
    listSweepFiles: () => ["plugin/skills/faff/bin/lib/newmod.js"],
    readFile: (rel) => {
      if (rel === "plugin/skills/faff/bin/lib/newmod.js") return NEWMOD;
      return baseDeps().readFile(rel);
    },
  }) });
  assert.equal(r.exit, 1);
  assert.ok(r.findings.some((f) => f.kind === "credential-site-unregistered" && f.detail === "plugin/skills/faff/bin/lib/newmod.js:doThing"));
});

test("sanitized-env spawn (module const literal) → no finding, exit 0", () => {
  const HASHER = [
    'const { spawnSync } = require("node:child_process");',
    'const SANITIZED_ENV = { PATH: "/usr/bin:/bin" };',
    "function sha256(bytes) {",
    '  return spawnSync("shasum", ["-a", "256"], { input: bytes, env: SANITIZED_ENV });',
    "}",
  ].join("\n");
  const r = harnessCheck({ root: ".", COMMANDS: cleanCOMMANDS, register: REGISTER, ...baseDeps({
    listSweepFiles: () => ["plugin/skills/faff/bin/lib/hasher.js"],
    readFile: (rel) => {
      if (rel === "plugin/skills/faff/bin/lib/hasher.js") return HASHER;
      return baseDeps().readFile(rel);
    },
  }) });
  assert.equal(r.exit, 0);
  assert.ok(!r.findings.some((f) => f.kind === "credential-site-unregistered"));
});

test("undecidable env (computed) → treated as forwarding, reported", () => {
  const COMPUTED = [
    'const { spawnSync } = require("node:child_process");',
    "function run(base) {",
    '  return spawnSync("x", [], { env: Object.assign({}, base) });',
    "}",
  ].join("\n");
  const r = harnessCheck({ root: ".", COMMANDS: cleanCOMMANDS, register: REGISTER, ...baseDeps({
    listSweepFiles: () => ["plugin/skills/faff/bin/lib/computed.js"],
    readFile: (rel) => {
      if (rel === "plugin/skills/faff/bin/lib/computed.js") return COMPUTED;
      return baseDeps().readFile(rel);
    },
  }) });
  assert.equal(r.exit, 1);
  assert.ok(r.findings.some((f) => f.kind === "credential-site-unregistered" && f.detail.endsWith(":run")));
});

test("default-less injected spawnFn is not spawn-family → no finding", () => {
  const INJECTED = [
    "async function withIsolated(spawnFn, opts = {}) {",
    "  const env = { CLAUDE_CONFIG_DIR: opts.dir };",
    "  return await spawnFn({ env, cwd: opts.dir });",
    "}",
  ].join("\n");
  const r = harnessCheck({ root: ".", COMMANDS: cleanCOMMANDS, register: REGISTER, ...baseDeps({
    listSweepFiles: () => ["plugin/skills/faff/bin/lib/injected.js"],
    readFile: (rel) => {
      if (rel === "plugin/skills/faff/bin/lib/injected.js") return INJECTED;
      return baseDeps().readFile(rel);
    },
  }) });
  assert.equal(r.exit, 0);
  assert.ok(!r.findings.some((f) => f.kind === "credential-site-unregistered"));
});

test("registered credential site symbol gone → credential-site-missing, exit 1", () => {
  const r = harnessCheck({ root: ".", COMMANDS: cleanCOMMANDS, register: REGISTER, ...baseDeps({
    readFile: (rel) => {
      if (rel === DISPOSITION_DOC) return DOC_OK;
      if (rel === "plugin/skills/faff/SKILL.md") return "---\nname: faff\n---\n## Chaining pattern\n";
      if (rel === "plugin/skills/faffter-dark-concurrency-parallel/SKILL.md") return "## Concurrency cap\n";
      if (rel === "AGENTS.md") return "## Product names\n";
      if (rel === "plugin/skills/faff/bin/lib/engine-codex.js") return "// the symbol was renamed away\n";
      if (rel === "eval/cli-driver.mjs") return "makeCliDriver forwardCredentials";
      if (rel === "eval/live-driver.mjs") return "makeLiveModel";
      throw new Error("ENOENT " + rel);
    },
  }) });
  assert.equal(r.exit, 1);
  assert.ok(r.findings.some((f) => f.kind === "credential-site-missing"));
});

test("unknown harness id → hard error (closed enum)", () => {
  assert.throws(() => validateRegister([{ id: "x", binding: "code", doc_row: "d", driver: { "borg": { module: "m", exports: ["e"] } } }]));
});

test("unbound seam with non-empty driver → hard error", () => {
  assert.throws(() => validateRegister([{ id: "x", binding: "unbound", doc_row: "d", driver: { "claude-code": {} }, open_question: "Q" }]));
});

test("unbound seam with no open_question → hard error", () => {
  assert.throws(() => validateRegister([{ id: "x", binding: "unbound", doc_row: "d", driver: {} }]));
});

test("tracker-access is unbound / empty driver / open_question FAFF-479", () => {
  const tracker = REGISTER.find((s) => s.id === "tracker-access");
  assert.equal(tracker.binding, "unbound");
  assert.equal(Object.keys(tracker.driver).length, 0);
  assert.equal(tracker.open_question, "FAFF-479");
});

test("register declares exactly the seven named seams", () => {
  assert.equal(REGISTER.length, 7);
});

// baseDeps gives every check above a spawnFn that counts its calls in spawnSpy.calls, so this reads the
// total over all of them. This test must stay after them.
test("harness check spawned zero child processes", () => {
  assert.equal(spawnSpy.calls, 0);
});

test("identity: bare env → {claude-code, unknown, default}", () => {
  const id = resolveHarnessIdentity({ env: {}, cfgData: null, engineCtx: null });
  assert.equal(id.harness, CURRENT_HARNESS);
  assert.equal(id.model, "unknown");
  assert.equal(id.source, "default");
});

test("identity: engine ctx → model resolved, source engine", () => {
  const id = resolveHarnessIdentity({ env: {}, cfgData: null, engineCtx: { model: "gpt-5.6-sol" } });
  assert.equal(id.model, "gpt-5.6-sol");
  assert.equal(id.source, "engine");
  assert.equal(id.harness, CURRENT_HARNESS);
});

test("identity: CODEX_HOME env signal → harness codex, source env", () => {
  const id = resolveHarnessIdentity({ env: { CODEX_HOME: "/x" }, cfgData: null, engineCtx: null });
  assert.equal(id.harness, "codex");
  assert.equal(id.source, "env");
  assert.equal(id.model, "unknown");
});

test("identity: CLAUDE_CODE_SESSION_ID env signal → harness claude-code, source env", () => {
  const id = resolveHarnessIdentity({ env: { CLAUDE_CODE_SESSION_ID: "s1" }, cfgData: null, engineCtx: null });
  assert.equal(id.harness, "claude-code");
  assert.equal(id.source, "env");
});

test("identity: FAFF_HARNESS_MODEL declaration → model resolved, source declared", () => {
  const id = resolveHarnessIdentity({ env: { FAFF_HARNESS_MODEL: "opus-4.8" }, cfgData: null, engineCtx: null });
  assert.equal(id.model, "opus-4.8");
  assert.equal(id.source, "declared");
});

test("identity: config provenance.* → harness+model from config, source config", () => {
  const id = resolveHarnessIdentity({ env: {}, cfgData: { provenance: { harness: "codex", model: "gpt-5.6-sol" } }, engineCtx: null });
  assert.equal(id.harness, "codex");
  assert.equal(id.model, "gpt-5.6-sol");
  assert.equal(id.source, "config");
});

test("identity: models.<lane> never leaks into model (stays unknown)", () => {
  const id = resolveHarnessIdentity({ env: {}, cfgData: { models: { build: "opus" } }, engineCtx: null });
  assert.equal(id.model, "unknown");
});

// The spread of resolutions that the next three tests check.
const resolutions = () => [
  resolveHarnessIdentity({ env: {} }),
  resolveHarnessIdentity({ env: { CODEX_HOME: "/x" } }),
  resolveHarnessIdentity({ env: {}, engineCtx: { model: "m" } }),
  resolveHarnessIdentity({ env: {}, cfgData: { provenance: { harness: "codex" } } }),
];

test("identity: harness never empty across resolutions", () => {
  assert.ok(resolutions().every((c) => c.harness && c.harness.length > 0));
});

test("identity: model is 'unknown' or a concrete id across resolutions", () => {
  assert.ok(resolutions().every((c) => c.model === "unknown" || c.model.length > 0));
});

test("identity: source is always one of the closed 5-value enum", () => {
  assert.ok(resolutions().every((c) => IDENTITY_SOURCES.includes(c.source)));
});

test("harnessIdentify: a throwing config loader still resolves (fail-quiet)", () => {
  const id = harnessIdentify({ env: {}, loadConfig: () => { throw new Error("broken .faffrc"); } });
  assert.equal(id.harness, CURRENT_HARNESS);
  assert.equal(id.model, "unknown");
  assert.equal(id.source, "default");
});

test("harnessIdentify: threads loaded config through to the resolver", () => {
  const id = harnessIdentify({ env: {}, loadConfig: () => [{ provenance: { harness: "codex", model: "m1" } }] });
  assert.equal(id.harness, "codex");
  assert.equal(id.model, "m1");
  assert.equal(id.source, "config");
});

// Calls cmdHarness in process with console.log captured. Only the last value printed is kept.
function runIdentifyJson() {
  const origLog = console.log;
  let printed = "";
  console.log = (s) => { printed = s; };
  try {
    const exit = cmdHarness(["identify", "--json"], {});
    return { exit, printed };
  } finally {
    console.log = origLog;
  }
}

test("cmdHarness identify --json: exits 0", () => {
  const { exit } = runIdentifyJson();
  assert.equal(exit, 0);
});

test("cmdHarness identify --json: prints parseable {harness,model,source}", () => {
  const parsed = JSON.parse(runIdentifyJson().printed);
  assert.ok(parsed);
  assert.equal(typeof parsed.harness, "string");
  assert.equal(typeof parsed.model, "string");
  assert.ok(IDENTITY_SOURCES.includes(parsed.source));
});

// Runs the command through the CLI, in a temporary folder with its own .faff/config.yaml.
test("seams --json lists the seven seams: exit 0 and no stderr", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "faff-harness-cli-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, ".faff"));
  fs.writeFileSync(path.join(root, ".faff", "config.yaml"), "");
  const r = runCli(["harness", "seams", "--json"], { cwd: root });
  assert.equal(r.code, 0);
  assert.equal(r.stderr, "");
  const out = JSON.parse(r.stdout);
  assert.deepEqual(Object.keys(out), ["bounded_claim", "seams"]);
  assert.deepEqual(out.seams.map((s) => [s.id, s.binding, s.driver_side_check]), [
    ["subagent-dispatch", "code", true],
    ["skill-artifact", "prose", true],
    ["headless-session-entry", "code", true],
    ["concurrent-build-fanout", "prose", true],
    ["tracker-access", "unbound", false],
    ["skill-chaining-handoff", "prose", true],
    ["session-context-file", "prose", true],
  ]);
});
