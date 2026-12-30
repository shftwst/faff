#!/usr/bin/env node
// Qualify pinned shipped code using contract checks and installed workflows.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { dumps, utcNowIso } from "../lib/py.ts";

const THIS_FILE = fileURLToPath(import.meta.url);
export const HERE = path.dirname(THIS_FILE);
export const ROOT = path.resolve(HERE, "../../..");
const CATALOG = "test/workflow-suite/scenarios.json";
const RUNNER_COPY = "e2e/ported/workflow-suite/run.ts";

export type Row = Record<string, any>;

export class ValueError extends Error {}
export class SubprocessError extends Error {}
export class TimeoutExpired extends SubprocessError {}
export class Interrupted extends Error {}

const interruption = new AbortController();

/** Signal handler: stops the running scenario's process group and ends the run as incomplete. */
export function terminate(): void {
  interruption.abort();
}

function check_interrupt(): void {
  if (interruption.signal.aborted) throw new Interrupted("termination requested");
}

// Faults that belong to the run (a process, the file system, a malformed receipt). Anything else is a defect in this file and is left to surface.
function run_fault(error: unknown): boolean {
  return error instanceof ValueError || error instanceof SubprocessError || error instanceof SyntaxError
    || (error instanceof Error && !(error instanceof TypeError) && typeof (error as NodeJS.ErrnoException).code === "string");
}

function is_object(value: unknown): value is Row {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function truthy(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0;
  if (is_object(value)) return Object.keys(value).length > 0;
  return Boolean(value);
}

// Follows links in the part of the path that exists, so printed run folders match what the file system reports.
function real_path(target: string): string {
  let existing = path.resolve(target);
  const rest: string[] = [];
  while (!fs.existsSync(existing) && path.dirname(existing) !== existing) {
    rest.unshift(path.basename(existing));
    existing = path.dirname(existing);
  }
  return path.join(fs.realpathSync(existing), ...rest);
}

export function save(file: string, value: unknown): void {
  const parsed = path.parse(file);
  const temp = path.join(parsed.dir, parsed.name + ".tmp");
  fs.writeFileSync(temp, dumps(value, { indent: 2 }) + "\n");
  fs.renameSync(temp, file);
}

function checked(args: string[], cwd: string | undefined, timeout: number): string {
  const result = spawnSync(args[0]!, args.slice(1), { cwd, encoding: "utf8", timeout: timeout * 1000, stdio: ["inherit", "pipe", "pipe"] });
  if (result.error) {
    if ((result.error as NodeJS.ErrnoException).code === "ETIMEDOUT") throw new TimeoutExpired(args.join(" ") + " timed out");
    throw result.error;
  }
  if (result.status !== 0) throw new SubprocessError(args.join(" ") + " exited " + result.status + ": " + result.stderr.trim());
  return result.stdout;
}

export function output(args: string[], cwd: string): string {
  return checked(args, cwd, 180).trim();
}

export function resolve(source: string, ref: string): string {
  if (!ref || ref.startsWith("-")) throw new ValueError("invalid Git revision");
  const refs = [ref];
  if (/^v?\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(ref)) refs.push("faff--v" + ref.replace(/^v/, ""));
  for (const name of refs) {
    try {
      return output(["git", "rev-parse", "--verify", "--end-of-options", name + "^{commit}"], source);
    } catch (error) {
      if (!(error instanceof SubprocessError) || error instanceof TimeoutExpired) throw error;
    }
  }
  throw new ValueError("revision not available locally: " + ref + "; fetch the branch/tag first");
}

export function snapshot(source: string, sha: string, dest: string): void {
  fs.mkdirSync(dest);
  checked(["git", "init", "-q", dest], undefined, 30);
  checked(["git", "-C", dest, "fetch", "-q", "--depth=1", "--no-tags", source, sha], undefined, 240);
  checked(["git", "-C", dest, "-c", "advice.detachedHead=false", "checkout", "-q", "--detach", "FETCH_HEAD"], undefined, 120);
}

export function selection(catalog: Row, profile: string, names: string[] | null | undefined): Row[] {
  const all_rows = new Map<string, Row>(catalog.scenarios.map((row: Row) => [row.id, row]));
  if (all_rows.size !== catalog.scenarios.length) throw new ValueError("duplicate scenario IDs");
  let rows: Row[];
  if (names && names.length) {
    if (names.length !== new Set(names).size || names.some((name) => !all_rows.has(name))) {
      throw new ValueError("unknown or repeated scenario");
    }
    rows = names.map((name) => all_rows.get(name)!);
  } else {
    rows = [...all_rows.values()].filter((row) => profile === "release" || (row.kind === "installed") === (profile === "live"));
  }
  if (!rows.length) throw new ValueError("empty suite");
  return rows;
}

export function verdict(rows: Row[]): "pass" | "fail" | "incomplete" {
  if (rows.some((row) => row.status === "fail")) return "fail";
  if (!rows.length || rows.some((row) => row.status !== "pass")) return "incomplete";
  return "pass";
}

export function installed_result(directory: string, code: number): [string, string] {
  let invocation: unknown, workflow: unknown, score: unknown;
  try {
    invocation = JSON.parse(fs.readFileSync(path.join(directory, "invocation.json"), "utf8"));
    workflow = JSON.parse(fs.readFileSync(path.join(directory, "workflow.json"), "utf8"));
    score = JSON.parse(fs.readFileSync(path.join(directory, "score.json"), "utf8"));
  } catch (error) {
    if (!run_fault(error)) throw error;
    return ["incomplete", "missing or unreadable installed-workflow receipts"];
  }
  if (!is_object(invocation) || !is_object(workflow) || !is_object(score)) {
    return ["incomplete", "installed-workflow receipts are not objects"];
  }
  if (invocation.installed !== true || invocation.terminal !== true || truthy(invocation.error) || invocation.returncode !== 0) {
    return ["incomplete", "installation/provider/process did not complete; inspect invocation.json"];
  }
  const checks = workflow.checks;
  if (!is_object(checks) || !Object.keys(checks).length || Object.values(checks).some((value) => typeof value !== "boolean")) {
    return ["incomplete", "workflow assertion receipt is malformed"];
  }
  if (!is_object(score.assertions) || !Object.keys(score.assertions).length) {
    return ["incomplete", "supporting score receipt is malformed"];
  }
  // The native scorer owns policy; a prose success or process exit alone earns no credit.
  if (workflow.pass !== true || !Object.values(checks).every(Boolean) || code !== 0) {
    return ["fail", "installed workflow missed its artifact/behaviour assertions"];
  }
  return ["pass", "native installed-workflow scorers passed"];
}

export function report(directory: string, state: Row): void {
  state.status = state.finished ? verdict(state.results) : "running";
  save(path.join(directory, "report.json"), state);
  const lines = ["# SuperDomestique workflow verification", "", "Status: " + state.status, "",
    "Scope: " + state.scope + ". Unselected and listed coverage gaps are untested.", "",
    "| Arm | Requested revision | Commit |", "|---|---|---|"];
  for (const [arm, pin] of Object.entries<Row>(state.pins)) lines.push(`| ${arm} | ${pin.requested} | ${pin.sha} |`);
  lines.push("", "| Arm | Scenario | Model | Trial | Result | Seconds | Evidence |", "|---|---|---|---:|---|---:|---|");
  for (const row of state.results as Row[]) {
    const cells = ["arm", "scenario", "model", "trial", "status", "seconds", "path"].map((key) => String(row[key] ?? ""));
    lines.push("| " + cells.join(" | ") + " |");
  }
  lines.push("", "## Coverage still needed", "", ...state.coverage_gaps.map((gap: string) => "- " + gap));
  fs.writeFileSync(path.join(directory, "REPORT.md"), lines.join("\n") + "\n");
}

/** Runs a command in its own process group, with `log` (a file descriptor) as its output. Resolves with the exit code. */
export function run_process(args: string[], cwd: string, env: NodeJS.ProcessEnv | null, log: number, timeout: number): Promise<number> {
  return new Promise((resolve_code, reject) => {
    check_interrupt();
    const child = spawn(args[0]!, args.slice(1), { cwd, env: env ?? process.env, stdio: ["inherit", log, log], detached: true });
    let stopped: Error | null = null;
    let escalation: NodeJS.Timeout | undefined;
    const kill_group = (signal: NodeJS.Signals) => {
      if (child.pid === undefined) return;
      try {
        process.kill(-child.pid, signal);
      } catch (error) {
        // The group is already gone (or holds only finished processes, which macOS reports as a permission fault).
        if (!["ESRCH", "EPERM"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
      }
    };
    // Stop the process group on timeout/interruption, including the billable model child.
    const stop = (reason: Error) => {
      if (stopped) return;
      stopped = reason;
      kill_group("SIGTERM");
      escalation = setTimeout(() => kill_group("SIGKILL"), 5000);
    };
    const on_timeout = setTimeout(() => stop(new TimeoutExpired(args.join(" ") + " timed out after " + timeout + " seconds")), timeout * 1000);
    const on_interrupt = () => stop(new Interrupted("termination requested"));
    interruption.signal.addEventListener("abort", on_interrupt);
    const settle = () => {
      clearTimeout(on_timeout);
      clearTimeout(escalation);
      interruption.signal.removeEventListener("abort", on_interrupt);
    };
    child.on("error", (error) => {
      settle();
      reject(error);
    });
    child.on("exit", (code, signal) => {
      settle();
      if (stopped) {
        // A descendant may ignore TERM even after its immediate parent exits.
        kill_group("SIGKILL");
        reject(stopped);
      } else {
        resolve_code(code ?? -(os.constants.signals[signal!] ?? 1));
      }
    });
  });
}

export function default_runs(source: string): string {
  let common = output(["git", "rev-parse", "--git-common-dir"], source);
  if (!path.isAbsolute(common)) common = path.join(source, common);
  return path.join(path.dirname(real_path(common)), ".local-verification/workflow-suite/runs");
}

function which(name: string): string | null {
  for (const folder of (process.env.PATH ?? "").split(path.delimiter)) {
    const candidate = path.join(folder || ".", name);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      if (fs.statSync(candidate).isFile()) return candidate;
    } catch {
      // Not in this folder.
    }
  }
  return null;
}

export async function execute_case(scenario: Row, target: string, harness: string, dest: string, model: string, timeout: number): Promise<Row> {
  fs.mkdirSync(dest, { recursive: true });
  const result: Row = { status: "incomplete", detail: "", seconds: 0 };
  const started = performance.now();
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.NODE_TEST_CONTEXT; // This is an independent test invocation, even from node:test.
  // Fixtures own their git identity. The operator signing key is never needed.
  Object.assign(env, { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "commit.gpgSign", GIT_CONFIG_VALUE_0: "false" });
  const is_file = (base: string, name: string) => fs.statSync(path.join(base, name), { throwIfNoEntry: false })?.isFile() ?? false;
  const log_file = path.join(dest, "command.log");
  try {
    const missing = ((scenario.requires ?? []) as string[]).filter((name) => !is_file(target, name));
    if (missing.length) {
      result.detail = "target does not support this scenario: " + missing.join(", ");
      return result;
    }
    let args: string[];
    let cwd: string;
    if (scenario.kind === "contracts") {
      const files: string[] = scenario.files;
      if (!files.length || files.some((name) => !is_file(harness, name))) {
        result.detail = "harness scenario tests are missing";
        return result;
      }
      args = ["node", "--import", "./test/hermetic-env.mjs", "--test", "--test-reporter=tap", ...files];
      cwd = target;
    } else if (scenario.kind === "fixture-tests") {
      // The catalogue's fixture controls are still the Python tests in the pinned harness.
      args = ["python3", "-m", "unittest", "discover", "-s", path.join(harness, "test/beep-boop-e2e")];
      cwd = harness;
    } else if (scenario.kind === "installed") {
      if (!which("claude")) {
        result.detail = "Claude Code CLI is unavailable; run this profile in an authenticated worker";
        return result;
      }
      // The installed driver is still the Python one in the pinned harness.
      args = ["python3", path.join(harness, "test/beep-boop-e2e/waves.py"), scenario.mode,
        "--snapshot", target, "--ref", "HEAD", "--model", model, "--output", path.join(dest, "artifacts")];
      cwd = harness;
    } else {
      result.detail = "unsupported scenario kind";
      return result;
    }
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "faff-suite-test-"));
    let code: number;
    try {
      env.TMPDIR = tmp;
      const log = fs.openSync(log_file, "w");
      try {
        code = await run_process(args, cwd, env, log, timeout);
      } finally {
        fs.closeSync(log);
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
    if (scenario.kind === "installed") {
      [result.status, result.detail] = installed_result(path.join(dest, "artifacts"), code);
      const session = path.join(dest, "artifacts/session.json");
      if (fs.existsSync(session)) {
        const data = JSON.parse(fs.readFileSync(session, "utf8"));
        Object.assign(result, { usage: data.usage ?? null, turns: data.turns ?? null });
      }
      const timeline = path.join(dest, "artifacts/responses.jsonl");
      if (fs.existsSync(timeline)) {
        const rows: Row[] = fs.readFileSync(timeline, "utf8").split(/\r?\n/).filter((line) => line.trim()).map((line) => JSON.parse(line));
        const ids = new Set(rows.filter((row) => truthy(row.response)).map((row) => row.response));
        result.observed_responses = ids.size;
        result.response_coverage = "unique observed parent/worker model message IDs; not provider-billed request count";
      }
    } else {
      const log = fs.readFileSync(log_file, "utf8");
      let complete: boolean;
      // Zero tests and skipped tests must never produce a qualification pass.
      if (scenario.kind === "contracts") {
        const count = /^# tests (\d+)\s*$/m.exec(log);
        const counts = ["skipped", "todo", "cancelled"].map((name) => new RegExp("^# " + name + " (\\d+)\\s*$", "m").exec(log));
        result.tests = count ? Number(count[1]) : 0;
        complete = result.tests > 0 && counts.every((match) => match !== null && Number(match[1]) === 0);
      } else {
        const count = /^Ran (\d+) tests?/m.exec(log);
        result.tests = count ? Number(count[1]) : 0;
        complete = result.tests > 0 && !/skipped[= ]/.test(log);
      }
      result.status = complete ? (code ? "fail" : "pass") : "incomplete";
      result.detail = "see command.log; harness assertions are identical across arms";
    }
  } catch (error) {
    if (!run_fault(error)) throw error;
    // Differs from the Python, which kept a status already set when a later receipt (session.json, responses.jsonl) was unreadable.
    result.status = "incomplete";
    result.detail = "runner/process did not complete; inspect command.log and retained artifacts";
  } finally {
    result.seconds = Math.round((performance.now() - started) / 10) / 100;
    save(path.join(dest, "result.json"), result);
  }
  return result;
}

const USAGE = "usage: run.ts [-h] [--profile {quick,live,release}] [--scenario SCENARIO] [--ref REF] [--baseline BASELINE]\n"
  + "              [--model MODEL] [--repeat REPEAT] [--timeout TIMEOUT] [--output OUTPUT] [--list]";
const HELP = USAGE + "\n\nQualify pinned shipped code using contract checks and installed workflows.\n\noptions:\n"
  + "  --ref REF            candidate commit or local release tag\n"
  + "  --baseline BASELINE  optional comparison commit or release, e.g. 0.45.0\n"
  + "  --model MODEL        Claude Code model ID; repeat for several models\n"
  + "  --timeout TIMEOUT    seconds per scenario, including setup\n"
  + "  --output OUTPUT      new results directory; existing paths are refused";

function integer(name: string, text: string): number {
  if (!/^\s*[+-]?\d+\s*$/.test(text)) throw new ValueError(`argument --${name}: invalid int value: '${text}'`);
  return Number(text);
}

function run_stamp(): string {
  const iso = utcNowIso();
  const micros = iso[19] === "." ? iso.slice(20, 26) : "000000";
  return iso.slice(0, 19).replace(/[-:]/g, "") + micros + "Z";
}

export interface Paths {
  /** The checkout whose revisions are pinned. */
  root?: string;
  /** The scenario catalogue to run. */
  catalog?: string;
}

export async function main(argv: string[] = process.argv.slice(2), paths: Paths = {}): Promise<number> {
  const root = paths.root ?? ROOT;
  const catalog_file = paths.catalog ?? path.join(ROOT, CATALOG);
  const parser_error = (message: string): number => {
    process.stderr.write(USAGE + "\nrun.ts: error: " + message + "\n");
    return 2;
  };
  let args;
  try {
    args = parseArgs({ args: argv, allowPositionals: false, options: {
      help: { type: "boolean", short: "h" }, profile: { type: "string", default: "quick" },
      scenario: { type: "string", multiple: true }, ref: { type: "string", default: "HEAD" },
      baseline: { type: "string" }, model: { type: "string", multiple: true },
      repeat: { type: "string", default: "1" }, timeout: { type: "string", default: "7500" },
      output: { type: "string" }, list: { type: "boolean" },
    } }).values;
  } catch (error) {
    return parser_error((error as Error).message);
  }
  if (args.help) {
    console.log(HELP);
    return 0;
  }
  const catalog: Row = JSON.parse(fs.readFileSync(catalog_file, "utf8"));
  let rows: Row[], pins: Record<string, Row>, harness_sha: string, models: string[], directory: string, repeat: number, timeout: number;
  try {
    if (!["quick", "live", "release"].includes(args.profile)) {
      throw new ValueError(`argument --profile: invalid choice: '${args.profile}' (choose from quick, live, release)`);
    }
    repeat = integer("repeat", args.repeat);
    timeout = integer("timeout", args.timeout);
    rows = selection(catalog, args.profile, args.scenario);
    if (repeat < 1 || timeout < 1) throw new ValueError("repeat and timeout must be positive");
    if (args.list) {
      for (const row of rows) console.log(row.id + " [" + row.kind + "]: " + row.description);
      return 0;
    }
    const requested: Record<string, string> = { candidate: args.ref };
    if (args.baseline) requested.baseline = args.baseline;
    pins = Object.fromEntries(Object.entries(requested).map(([arm, ref]) => [arm, { requested: ref, sha: resolve(root, ref) }]));
    harness_sha = resolve(root, "HEAD");
    models = args.model ?? ["claude-opus-5-5"];
    if (models.length !== new Set(models).size || models.some((m) => !m.trim() || m.startsWith("-"))) {
      throw new ValueError("invalid or repeated model");
    }
    directory = real_path(args.output ?? path.join(default_runs(root), run_stamp()));
    fs.mkdirSync(path.dirname(directory), { recursive: true });
    fs.mkdirSync(directory, { mode: 0o700 });
  } catch (error) {
    if (!run_fault(error) || error instanceof SubprocessError) throw error;
    return parser_error((error as Error).message);
  }
  console.log("Run artifacts: " + directory);
  const sha256 = (file: string) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  const state: Row = { schema_version: 1, status: "running", finished: false, pins,
    harness: { sha: harness_sha, runner_sha256: sha256(THIS_FILE), catalog_sha256: sha256(catalog_file) },
    scope: rows.some((r) => r.kind === "installed") ? "installed workflows plus deterministic checks" : "deterministic checks only; installed model workflows are untested",
    selected_scenarios: rows.map((r) => r.id), coverage_gaps: catalog.coverage_gaps, results: [] };
  report(directory, state);
  try {
    const harness = path.join(directory, "harness");
    snapshot(root, harness_sha, harness);
    // Keep the catalogue and runner that produced this run beside the pinned harness.
    fs.mkdirSync(path.join(harness, path.dirname(CATALOG)), { recursive: true });
    fs.copyFileSync(catalog_file, path.join(harness, CATALOG));
    fs.mkdirSync(path.join(harness, path.dirname(RUNNER_COPY)), { recursive: true });
    fs.copyFileSync(THIS_FILE, path.join(harness, RUNNER_COPY));
    const targets: Record<string, string> = {};
    for (const [arm, pin] of Object.entries(pins)) {
      const target = path.join(directory, arm);
      snapshot(root, pin.sha, target);
      // Use one pinned assertion set for both arms, never each revision's own tests.
      fs.cpSync(path.join(harness, "test"), path.join(target, "test"), { recursive: true, dereference: true });
      targets[arm] = target;
    }
    const arms = Object.keys(pins);
    for (const scenario of rows) {
      const live = scenario.kind === "installed";
      for (const model of live ? models : ["none"]) {
        for (let trial = 1; trial <= (live ? repeat : 1); trial++) {
          const order = trial % 2 ? arms : [...arms].reverse();
          for (const arm of order) {
            check_interrupt();
            const dest = path.join(directory, "cases", scenario.id, String(Math.max(models.indexOf(model), 0)), String(trial), arm);
            const result = await execute_case(scenario, targets[arm]!, harness, dest, model, timeout);
            Object.assign(result, { arm, scenario: scenario.id, model, trial, path: path.relative(directory, dest) });
            state.results.push(result);
            report(directory, state);
            console.log(`${arm} ${scenario.id} ${model} #${trial}: ${result.status}`);
          }
        }
      }
    }
    state.finished = true;
  } catch (error) {
    if (!run_fault(error) && !(error instanceof Interrupted)) throw error;
    state.results.push({ arm: "runner", scenario: "setup", status: "incomplete", detail: "setup interrupted; see retained snapshots" });
    state.finished = true;
  }
  report(directory, state);
  return { pass: 0, fail: 1, incomplete: 2 }[state.status as "pass" | "fail" | "incomplete"];
}

if (process.argv[1] === THIS_FILE) {
  process.on("SIGTERM", terminate);
  process.on("SIGINT", terminate);
  process.exit(await main());
}
