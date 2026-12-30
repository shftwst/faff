// Exercise the installed run owner's Stop checks in an isolated Claude home.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { dumps } from "../lib/py.ts";

export const CHECKS = ["runcheck", "inflightcheck", "turncheck"] as const;

export type Runner = (command: string[], options: { cwd: string; env: Record<string, string> }) => void;

/** Run one probe and throw when it cannot start, times out or exits non-zero. */
export function run_probe(command: string[], options: { cwd: string; env: Record<string, string> }): void {
  const done = spawnSync(command[0]!, command.slice(1), {
    cwd: options.cwd, env: options.env, stdio: ["ignore", "pipe", "pipe"], timeout: 20_000,
  });
  if (done.error) throw done.error;
  if (done.status !== 0) {
    throw new Error(`Command ${dumps(command)} returned non-zero exit status ${done.status ?? done.signal}.`);
  }
}

function shell_quote(text: string): string {
  if (text === "") return "''";
  return /^[A-Za-z0-9_@%+=:,./-]+$/.test(text) ? text : "'" + text.replaceAll("'", "'\"'\"'") + "'";
}

/** The `run` argument exists so a test can stand in for the probe; callers leave it out. */
export function guard(repo: string, binary: string, env: Record<string, string>, run: Runner = run_probe): string[] {
  if (env.FAFF_RUN_DIR) throw new Error("cannot reserve a new run over an inherited handoff");
  const now = new Date().toISOString();
  const stamp = now.slice(0, 10).replaceAll("-", "") + "-" + now.slice(11, 19).replaceAll(":", "");
  const run_id = `run-${stamp}-beepboop-full-${randomBytes(6).toString("hex")}`;
  const target = join(repo, ".faff/runs", run_id);
  if (existsSync(target)) throw new Error("run folder already exists: " + target);
  // An inherited directory tells run trigger to read an existing ledger. Only
  // the Stop handlers need that pointer before run open mints this reservation.
  env.FAFF_SELF_DRAIN_ID = run_id;
  env.FAFF_SESSION_ID = run_id;
  const probe_env = Object.fromEntries(Object.entries(env).filter(([key]) => key !== "CLAUDE_CODE_OAUTH_TOKEN"));
  const checks = [];
  for (const name of CHECKS) {
    const command = ["env", `FAFF_RUN_DIR=${target}`, binary, name, "--hook"];
    run(command, { cwd: repo, env: probe_env });
    checks.push({ type: "command", command: command.map(shell_quote).join(" ") });
  }
  const settings = { hooks: { Stop: [{ hooks: checks }] } };
  return ["--settings", dumps(settings), "--include-hook-events"];
}

export interface StopProof {
  started: number;
  completed: number;
  errors: number;
  blocks: number;
  terminal_blocks: number;
}

/** Pair native Stop events and retain counts only. Hook output can contain issue data. */
export function summarize(events: readonly Record<string, unknown>[], session_id: string): StopProof {
  const started = new Set<string>();
  const completed = new Set<string>();
  let errors = 0;
  const blocked: boolean[] = [];
  for (const event of events) {
    if (event.hook_event !== "Stop" || event.session_id !== session_id) continue;
    const phase = event.subtype;
    if (phase !== "hook_started" && phase !== "hook_response") continue;
    const ident = event.hook_id;
    if (typeof ident !== "string" || !ident) {
      errors += 1;
    } else if (phase === "hook_started") {
      if (started.has(ident)) errors += 1;
      started.add(ident);
    } else if (!started.has(ident) || completed.has(ident)) {
      errors += 1;
    } else {
      completed.add(ident);
      const code = event.exit_code;
      if (typeof code !== "number" || code !== 0 || event.outcome !== "success") errors += 1;
      const text = event.stdout;
      if (typeof text !== "string") {
        errors += 1;
        continue;
      }
      let decision: unknown = null;
      if (text.trim()) {
        try {
          decision = JSON.parse(text);
        } catch {
          errors += 1;
          continue;
        }
      }
      const block = typeof decision === "object" && decision !== null && !Array.isArray(decision)
        && (decision as Record<string, unknown>).decision === "block";
      if (text.trim() && !block) errors += 1;
      blocked.push(block);
    }
  }
  const count = (rows: boolean[]) => rows.filter(Boolean).length;
  return {
    started: started.size, completed: completed.size, errors,
    blocks: count(blocked), terminal_blocks: count(blocked.slice(-CHECKS.length)),
  };
}

export function verified(proof: unknown): boolean {
  if (typeof proof !== "object" || proof === null || Array.isArray(proof)) return false;
  const row = proof as Record<string, unknown>;
  for (const field of ["started", "completed", "errors", "blocks", "terminal_blocks"]) {
    const value = row[field];
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0) return false;
  }
  const { started, completed: count, errors, blocks, terminal_blocks } = row as unknown as StopProof;
  return count === started && count >= CHECKS.length && count % CHECKS.length === 0
    && blocks <= count - CHECKS.length && errors === 0 && terminal_blocks === 0;
}
