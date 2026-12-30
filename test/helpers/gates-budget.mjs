// FAFF-1405: `faff gates run --budget-secs N --resume`. Drives the real CLI on throwaway git repos
// whose rungs are package.json `sleep` scripts, so each case controls exactly when a unit finishes
// relative to the budget and the ceiling (budget + min(60, budget) on the call clock). Budgets leave
// at least a second of slack either side of every boundary, so a loaded host stays deterministic.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "plugin", "skills", "faff", "bin", "faff");

export function env(extra = {}) {
  const e = { ...process.env, ...extra };
  delete e.NODE_TEST_CONTEXT;
  return e;
}

export function git(dir, ...args) {
  const r = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout;
}

export function repo(files) {
  const dir = mkdtempSync(join(tmpdir(), "faff-gates-budget-"));
  for (const [f, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), body);
  }
  git(dir, "init", "-q");
  git(dir, "config", "user.email", "t@example.invalid");
  git(dir, "config", "user.name", "t");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "init");
  return dir;
}

export const pkg = (scripts) => ({ "package.json": JSON.stringify({ scripts }) });

export function gates(dir, args, extraEnv) {
  const r = spawnSync("node", [CLI, "gates", "run", "--root", dir, ...args], { encoding: "utf8", env: env(extraEnv) });
  let json = null;
  if (args.includes("--json")) { try { json = JSON.parse(r.stdout); } catch { /* not JSON */ } }
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, json };
}

export function ownedRun(dir, name = "active", status = "running") {
  const runDir = join(dir, ".faff", "runs", name);
  mkdirSync(runDir, { recursive: true });
  writeFileSync(join(runDir, "run-ledger.json"), JSON.stringify({ owner: { status } }));
  return runDir;
}

export const contractBlock = (stdout) => (stdout.match(/```faff-contract:quality-gates\n([^\n]*)\n```/) || [])[1];
export const progressFile = (dir) => join(dir, ".faff", "gates", "run-progress.json");
export const readProgress = (dir) => JSON.parse(readFileSync(progressFile(dir), "utf8"));
