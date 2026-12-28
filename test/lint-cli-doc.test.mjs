// FAFF-237 — `faff lint-cli-doc`: asserts docs/guide/cli.md documents every subcommand the
// CLI dispatches (the COMMANDS registry), bidirectionally. The canonical set is the compiled
// registry (Object.keys(COMMANDS)), so --root fixtures control only the *documented* side.
// The real repo tree (every command documented) must pass clean.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { diffCliDoc, parseDocumentedCommands } from "../plugin/skills/faff/bin/lib/lint-cli-doc.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..");
const BIN = join(REPO, "plugin", "skills", "faff", "bin", "faff");
const REAL_DOC = readFileSync(join(REPO, "docs", "guide", "cli.md"), "utf8");

const run = (args) => spawnSync(process.execPath, [BIN, "lint-cli-doc", ...args], { encoding: "utf8" });

// Build a throwaway root whose docs/guide/cli.md = body, run lint-cli-doc --root over it.
function runOnDoc(body) {
  const dir = mkdtempSync(join(tmpdir(), "faff-lintclidoc-"));
  const full = join(dir, "docs", "guide", "cli.md");
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, body);
  const r = run(["--root", dir]);
  rmSync(dir, { recursive: true, force: true });
  return r;
}

test("the real repo tree passes — every subcommand documented (green by construction)", () => {
  const r = run(["--root", REPO]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /PASS  lint-cli-doc: \d+ subcommands documented/);
});

test("a subcommand present in the CLI but absent from the doc fails, naming it", () => {
  // A doc that documents only `config` leaves every other real command missing.
  const r = runOnDoc("| Subcommand | What |\n|---|---|\n| `config get` | reads config |\n");
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout, /FAIL\s+docs\/guide\/cli\.md ✗ missing: eligible/); // a real command, absent here
});

test("a documented command the CLI does not expose fails as orphaned, naming it", () => {
  // The real doc (all real commands documented) + one ghost row → exactly one orphaned, no missing.
  const r = runOnDoc(REAL_DOC + "\n| `zzzghost --x` | not a real command |\n");
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout, /FAIL\s+docs\/guide\/cli\.md ✗ orphaned: zzzghost/);
  assert.doesNotMatch(r.stdout, /✗ missing:/); // all real commands still documented
});

test("FP guard: leading --flag / dotfile spans are not parsed as commands", () => {
  // Real doc (in sync) + junk rows whose leading backtick span is a flag or a dotfile —
  // neither matches the command-shaped anchor, so the set stays in sync and passes.
  const r = runOnDoc(REAL_DOC + "\n| `--some-flag` | a flag, not a command |\n| `.faffrc.yaml` | a file, not a command |\n");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /PASS/);
});

test("an unreadable doc exits 2", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-lintclidoc-empty-"));
  const r = run(["--root", dir]); // no docs/guide/cli.md under this root
  rmSync(dir, { recursive: true, force: true });
  assert.equal(r.status, 2, r.stdout + r.stderr);
});

test("--json reports the diff machine-readably", () => {
  const r = run(["--root", REPO, "--json"]);
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.ok, true);
  assert.deepEqual(out.missing, []);
  assert.deepEqual(out.orphaned, []);
});

// parseDocumentedCommands and diffCliDoc, called in process. No CLI is started here.

// parseDocumentedCommands: leading span only; flags/paths not matched; dedupe to base.
const doc = [
  "| Subcommand | What it does |",
  "|---|---|",
  "| `config <path\\|get…> …` | reads `.faffrc.yaml`, the `--json` form |",
  "| `config init --set k=v` | merge a `tracking:` block |",
  "| `validate-adapters --configured` | pre-flight `.faff/` occupants |",
  "| `worktree-prune [--own PATH]` | scoped prune; never touch `records/adr/` |",
  "some prose with a `--flag` and `.faffrc.yaml` span, not a table row",
].join("\n");
const parseDoc = () => parseDocumentedCommands(doc);

test("parses 3 base commands", () => {
  assert.equal(parseDoc().size, 3);
});

test("config deduped to one", () => {
  assert.ok(parseDoc().has("config"));
});

test("validate-adapters base", () => {
  assert.ok(parseDoc().has("validate-adapters"));
});

test("worktree-prune base", () => {
  assert.ok(parseDoc().has("worktree-prune"));
});

test("no false hit on --flag span", () => {
  assert.ok(!parseDoc().has("flag"));
});

test("no false hit on .faffrc span", () => {
  assert.ok(!parseDoc().has("faffrc"));
});

// diffCliDoc: missing + orphaned both detected and named.
const driftDiff = () => diffCliDoc(new Set(["config", "next", "lint-cli-doc"]), new Set(["config", "next", "ghost"]));

test("one missing", () => {
  assert.equal(driftDiff().missing.length, 1);
});

test("missing names lint-cli-doc", () => {
  assert.equal(driftDiff().missing[0], "lint-cli-doc");
});

test("one orphaned", () => {
  assert.equal(driftDiff().orphaned.length, 1);
});

test("orphaned names ghost", () => {
  assert.equal(driftDiff().orphaned[0], "ghost");
});

// in-sync sets → empty diff.
const syncDiff = () => diffCliDoc(new Set(["a", "b"]), new Set(["a", "b"]));

test("in-sync no missing", () => {
  assert.equal(syncDiff().missing.length, 0);
});

test("in-sync no orphaned", () => {
  assert.equal(syncDiff().orphaned.length, 0);
});
