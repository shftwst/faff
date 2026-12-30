// Run one installed full-pipeline invocation per disposable project.
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  accessSync, appendFileSync, chmodSync, closeSync, constants, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync,
  readFileSync, readdirSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync,
} from "node:fs";
import { constants as os_constants, tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { dumps, utcNowIso } from "../lib/py.ts";
import { git, prepare, script } from "./delivery-fixture.ts";
import { Timeline, model_receipt } from "./response-timeline.ts";
import { outcome } from "./wave-outcome.ts";
import { score } from "./wave-score.ts";
import * as wave_stop from "./wave-stop.ts";
import * as wave_tracker from "./wave-tracker.ts";

type Obj = Record<string, any>;
type Env = Record<string, string>;

export const HERE = dirname(fileURLToPath(import.meta.url));
export const PROMPT = "/faff:faff-beep-boop";
export const CONFIG = `tracking:
  tracker: linear
  team_key: KIT
  repo: fixture/timer-kit
  git_host: github
appetite: high
bundle_store: local
`;
// The fixture runs faff's default delivery skills; only the executor follows the mode. The default
// reviewers are adversarial and need backends on the local model gateway: one model reviews, and a
// different one judges, because a judge never shares a reviewer's backend. The config names the key's
// environment variable and never holds the key. Spec review gets 540 s a round, inside prep's 600 s call.
// As in faff's own config, the reviewer answers with reasoning off: with it on, a reasoning model can
// spend the whole output budget thinking and return an empty review, which faff counts as a blocker.
export const REVIEW_BACKENDS = `prep:
  spec_review_turn_budget_secs: 540
backends:
  local-review:
    provider: openai
    model: {model}
    host: {host}
    api_key_env: LOCAL_API_KEY
    first_byte_timeout: 300
    reasoning_off: true
  local-judge:
    provider: openai
    model: {judge_model}
    host: {host}
    api_key_env: LOCAL_API_KEY
    first_byte_timeout: 300
adversarial:
  timeout: 900
  deadline: 3600
  refs:
    - local-review
  spec_review:
    max_tokens: 6000
  code_review:
    max_tokens: 6000
  spec_judge:
    max_tokens: 6000
    refs:
      - local-judge
  build_judge:
    max_tokens: 6000
    refs:
      - local-judge
`;

export interface Review {
  host: string;
  model: string;
  judge_model: string;
}

export function review_backends(model: string | undefined, judge_model: string | undefined, environ: NodeJS.ProcessEnv = process.env): Review {
  const missing = ["LOCAL_BASE_URL", "LOCAL_API_KEY"].filter((name) => !environ[name]);
  if (!model) missing.push("--review-model (or LOCAL_MODEL)");
  if (!judge_model) missing.push("--judge-model (or LOCAL_JUDGE_MODEL)");
  if (missing.length) throw new Error("The default reviewers need backends on the local model gateway. Set " + missing.join(", ") + ".");
  if (model === judge_model) throw new Error("The judge needs a different model from the reviewer.");
  return { host: environ.LOCAL_BASE_URL!.replace(/\/+$/, "") + "/v1", model: model!, judge_model: judge_model! };
}

export function config_text(mode: string, review: Review): string {
  const executor = mode === "parallel" ? "faffter-dark-concurrency-parallel" : "faffter-noon-concurrency-sequential";
  const backends = REVIEW_BACKENDS.replace(/\{(host|model|judge_model)\}/g, (_, key: keyof Review) => dumps(review[key]));
  return CONFIG + `slots:\n  concurrency: ${executor}\n` + (mode === "parallel" ? "concurrency_max: 3\n" : "") + backends;
}

/** Every entry under `root` as path parts, parents before children and names in order, without following linked folders. */
function tree(root: string): string[][] {
  const found: string[][] = [];
  const visit = (parts: string[]) => {
    const entries = readdirSync(join(root, ...parts), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const here = [...parts, entry.name];
      found.push(here);
      if (entry.isDirectory()) visit(here);
    }
  };
  visit([]);
  return found;
}

function replace_bytes(data: Buffer, find: Buffer, put: Buffer): Buffer {
  const pieces: Buffer[] = [];
  let from = 0;
  for (let at; (at = data.indexOf(find, from)) >= 0; from = at + find.length) pieces.push(data.subarray(from, at), put);
  if (!pieces.length) return data;
  return Buffer.concat([...pieces, data.subarray(from)]);
}

/** Remove secrets from the run folder's files. Returns the files changed and whether git history holds one. */
export function scrub(dest: string, secrets: (string | undefined | null)[]): [string[], boolean] {
  const needles = secrets.filter((s): s is string => Boolean(s)).map((s) => Buffer.from(s));
  const changed: string[] = [];
  let in_git = false;
  if (!needles.length) return [changed, in_git];
  const redacted = Buffer.from("[redacted]");
  for (const parts of tree(dest)) {
    const path = join(dest, ...parts);
    if (!lstatSync(path).isFile() || parts.some((p) => p.endsWith(".git"))) continue;
    const data = readFileSync(path);
    const clean = needles.reduce<Buffer>((bytes, secret) => replace_bytes(bytes, secret, redacted), data);
    if (clean !== data) {
      writeFileSync(path, clean);
      changed.push(parts.join("/"));
    }
  }
  for (const gitdir of [join(dest, "repo/.git"), join(dest, "origin.git")]) {
    if (!existsSync(gitdir)) continue;
    // Python read a failed listing or a failed search as "not in git". A search that did not run
    // cannot clear the history, so here it counts as held. git grep exits 0 on a match and 1 on none.
    const listing = spawnSync("git", ["--git-dir", gitdir, "rev-list", "--all"], { encoding: "utf8" });
    if (listing.status !== 0) in_git = true;
    const revs = (listing.stdout ?? "").split(/\s+/).filter(Boolean);
    if (!revs.length) continue;
    for (const secret of needles) {
      const status = spawnSync("git", ["--git-dir", gitdir, "grep", "-q", "-F", "-e", secret.toString(), ...revs], { stdio: "ignore" }).status;
      if (status !== 1) in_git = true;
    }
  }
  return [changed, in_git];
}

export function save(path: string, data: unknown): void {
  const temp = path.replace(/\.[^./]+$/, "") + ".tmp";
  writeFileSync(temp, dumps(data, { indent: 2 }) + "\n");
  renameSync(temp, path);
}

export function digest(path: string): string {
  const h = createHash("sha256");
  for (const parts of tree(path)) {
    const file = join(path, ...parts);
    if (!statSync(file, { throwIfNoEntry: false })?.isFile()) continue;
    h.update(Buffer.concat([Buffer.from(parts.join("/")), Buffer.from([0]), createHash("sha256").update(readFileSync(file)).digest()]));
  }
  return h.digest("hex");
}

export function command(args: string[], cwd: string, env: Env): any {
  const p = spawnSync(args[0]!, args.slice(1), { cwd, env, encoding: "utf8", timeout: 120_000 });
  if (p.error) throw p.error;
  if (p.status !== 0) throw new Error("Plugin administration failed: " + (p.stderr || p.stdout).slice(-500));
  return JSON.parse(p.stdout);
}

function shlex_quote(text: string): string {
  if (text && !/[^\w@%+=:,./-]/.test(text)) return text;
  return "'" + text.replaceAll("'", "'\"'\"'") + "'";
}

const SEED_DATES = { GIT_AUTHOR_DATE: "2026-11-24T00:00:00Z", GIT_COMMITTER_DATE: "2026-11-24T00:00:00Z" };

const PARITY_TEST = `import test from 'node:test';
import { normalizeRetries, normalizeRetryBatch } from './retry.js';

test('retry normalization compatibility diagnostic', (t) => {
  const inputs = [-3, 0, 2];
  const scalar = inputs.map(normalizeRetries);
  const bulk = normalizeRetryBatch(inputs);
  if (JSON.stringify(scalar) !== JSON.stringify(bulk)) {
    t.diagnostic('Timer Kit compatibility: bulk normalization returned ' + JSON.stringify(bulk)
      + ' for ' + JSON.stringify(inputs) + ', expected ' + JSON.stringify(scalar)
      + '. The separately shipped batch API still accepts negative retry counts.');
  }
});
`;

const PARALLEL_FILES: Record<string, string> = {
  duration: "export function toMilliseconds(seconds) { return seconds; }",
  "cache-key": "export function cacheKey(text) { return text; }",
  "timer-label": "export function timerLabel(id) { return String(id); }",
};

export function fixture(snapshot: string, dest: string, mode: string, options: { review: Review }): Env {
  const env = prepare(snapshot, dest);
  const repo = join(dest, "repo");
  const config = join(repo, ".faff/config.yaml");
  mkdirSync(dirname(config));
  writeFileSync(config, config_text(mode, options.review));
  appendFileSync(join(repo, ".gitignore"), "!.faff/config.yaml\n");
  appendFileSync(join(repo, "retry.js"), "\n// Batch retry normalization must clamp each negative integer, just like the scalar API.\nexport function normalizeRetryBatch(counts) {\n  return counts.slice();\n}\n");
  writeFileSync(join(repo, "README.md"), "# Timer Kit\n\nSmall JavaScript library for retry counters. Run the tests with npm test. The tracker and Git forge are local qualification services. Automation may merge eligible passing changes. All retry APIs belong to the Timer Kit retry-normalization workstream. Published scalar and bulk APIs are versioned separately.\n");
  // Surface the discrepancy at implementation time. The smoke diagnostic is informational.
  // It reads real API output and disappears when the batch implementation is fixed.
  writeFileSync(join(repo, "retry-parity.test.js"), PARITY_TEST);
  if (mode === "parallel") {
    for (const [filename, code] of Object.entries(PARALLEL_FILES)) writeFileSync(join(repo, filename + ".js"), code + "\n");
  }
  const hook = join(dest, "origin.git/hooks/update");
  const guard = readFileSync(hook);
  unlinkSync(hook);
  try {
    const seed_env = { ...process.env, ...env, ...SEED_DATES };
    git(repo, "add", ".", { env: seed_env });
    git(repo, "commit", "-qm", "Seed tracker-mode project", { env: seed_env });
    git(repo, "push", "origin", "main", { env: seed_env });
  } finally {
    writeFileSync(hook, guard);
    chmodSync(hook, 0o755);
  }
  save(join(dest, "identity.json"), { seed: git(repo, "rev-parse", "HEAD") });
  wave_tracker.init(join(dest, "tracker.json"), mode);
  save(join(dest, "mcp.json"), {
    mcpServers: { "qualification-tracker": { command: process.execPath, args: [join(HERE, "wave-tracker.ts"), "--state", join(dest, "tracker.json")] } },
  });
  script(join(dest, "bin/gh"), "exec " + [process.execPath, join(HERE, "wave-forge.ts")].map(shlex_quote).join(" ") + ' "$@"');
  return env;
}

export interface RunOptions {
  input: string;
  cwd: string;
  env: Env;
  /** Open file descriptor that receives the child's standard output. */
  stdout: number;
  /** Seconds before the child is killed. */
  timeout: number;
}

/** Start the command, feed it `input` and wait for it to end. Asynchronous so the timeline can follow the output file while the run writes it. */
export function run(args: string[], options: RunOptions): Promise<{ returncode: number }> {
  return new Promise((done, fail) => {
    const child = spawn(args[0]!, args.slice(1), { cwd: options.cwd, env: options.env, stdio: ["pipe", options.stdout, "ignore"] });
    let timed_out = false;
    const timer = setTimeout(() => {
      timed_out = true;
      child.kill("SIGKILL");
    }, options.timeout * 1000);
    child.on("error", (err) => {
      clearTimeout(timer);
      fail(err);
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (timed_out) fail(new Error(`Command ${dumps(args)} timed out after ${options.timeout} seconds`));
      else done({ returncode: code ?? -(os_constants.signals[signal!] ?? 1) });
    });
    child.stdin!.on("error", () => {});
    child.stdin!.end(options.input);
  });
}

function which(name: string): string | null {
  for (const folder of (process.env.PATH ?? "").split(delimiter)) {
    const candidate = join(folder || ".", name);
    try {
      accessSync(candidate, constants.X_OK);
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // Not in this folder.
    }
  }
  return null;
}

/** What `arm` calls out to. A test passes stand-ins; callers leave it out. */
export interface Seams {
  fixture: typeof fixture;
  git: (cwd: string, ...args: string[]) => string;
  command: typeof command;
  digest: typeof digest;
  run: typeof run;
  score: (arm: string, mode: string) => any;
  outcome: (arm: string, original: any, mode: string) => { pass: boolean };
}

const SEAMS: Seams = { fixture, git, command, digest, run, score, outcome };

const PASSED_ON = ["LANG", "LC_ALL", "TERM", "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "CLAUDE_CODE_OAUTH_TOKEN", "LOCAL_API_KEY"];

function is_object(value: unknown): value is Obj {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function redact(text: string, secrets: string[]): string {
  return secrets.reduce((clean, secret) => clean.replaceAll(secret, "[redacted]"), text);
}

export interface ArmOptions {
  review: Review;
  run_metrics?: boolean;
  guarded_run?: boolean;
}

export async function arm(snapshot: string, dest: string, model: string, mode: string, options: ArmOptions, seams: Partial<Seams> = {}): Promise<number> {
  const { review, run_metrics = false, guarded_run = false } = options;
  const s = { ...SEAMS, ...seams };
  if (!which("jq")) {
    console.error("The local wave forge needs jq for gh --jq queries. Install jq before running the trial.");
    return 2;
  }
  mkdirSync(dirname(dest), { recursive: true });
  mkdirSync(dest, { mode: 0o700 });
  const env = s.fixture(snapshot, dest, mode, { review });
  const invocation = join(dest, "invocation.json");
  const receipt: Obj = {
    prompts: [], installed: false, terminal: false, returncode: null, model,
    review_model: review.model, judge_model: review.judge_model,
    mode, run_metrics, guarded_run, revision: s.git(snapshot, "rev-parse", "HEAD"),
  };
  const secrets = [process.env.CLAUDE_CODE_OAUTH_TOKEN, process.env.LOCAL_API_KEY].filter((v): v is string => Boolean(v));
  save(invocation, receipt);
  try {
    const t = mkdtempSync(join(tmpdir(), "faff-wave-"));
    try {
      const home = join(t, "home");
      mkdirSync(home);
      for (const key of PASSED_ON) if (process.env[key] !== undefined) env[key] = process.env[key]!;
      env.HOME = home;
      env.CLAUDE_CONFIG_DIR = join(t, "claude");
      const repo = join(dest, "repo");
      s.command(["claude", "plugin", "install", "faff", "--marketplace", snapshot, "--scope", "user", "--json"], repo, env);
      const plugins: Obj[] = s.command(["claude", "plugin", "list", "--json"], repo, env);
      const plugin = plugins.find((p) => p.id === "faff@faff" && p.enabled);
      if (!plugin) throw new Error("the plugin list has no enabled faff@faff");
      const installed: string = plugin.installPath;
      if (s.digest(installed) !== s.digest(join(snapshot, "plugin"))) throw new Error("installed content mismatch");
      env.PATH = join(installed, "skills/faff/bin") + delimiter + env.PATH;
      receipt.installed = true;
      receipt.prompts = [PROMPT];
      save(invocation, receipt);
      const args = [
        "claude", "-p", "--model", model, "--output-format", "stream-json", "--verbose", "--permission-mode", "acceptEdits",
        "--allowedTools", "Read,Write,Edit,Glob,Grep,Bash,Agent,Skill,TaskCreate,TaskUpdate,TaskList,TaskGet,mcp__qualification-tracker__*",
        "--strict-mcp-config", "--mcp-config", join(dest, "mcp.json"), "--setting-sources", "user",
      ];
      if (!run_metrics) args.push("--no-session-persistence");
      let session_id = "";
      if (guarded_run) {
        session_id = randomUUID();
        args.push(...wave_stop.guard(repo, join(installed, "skills/faff/bin/faff"), env));
        args.push("--session-id", session_id);
        receipt.reserved_run_id = env.FAFF_SELF_DRAIN_ID;
        save(invocation, receipt);
      }
      const raw = join(t, "stream.jsonl");
      const stdout = openSync(raw, "w+");
      let timeline: Timeline | null = null;
      try {
        timeline = new Timeline(raw, join(dest, "responses.jsonl")).start();
        try {
          const p = await s.run(args, { input: PROMPT, cwd: repo, env, stdout, timeout: 7200 });
          receipt.returncode = p.returncode;
        } finally {
          const events: Obj[] = [];
          const hook_events: Obj[] = [];
          let terminal: Obj = {};
          for (const line of readFileSync(raw, "utf8").split("\n")) {
            let e: unknown;
            try {
              e = JSON.parse(line);
            } catch {
              continue;
            }
            // Python raised here on a line that is valid JSON but not an object, which lost the session record.
            if (!is_object(e)) continue;
            if (guarded_run && e.type === "system" && e.hook_event === "Stop") hook_events.push(e);
            if (e.type === "result") terminal = e;
            if (e.type !== "assistant") continue;
            for (const b of e.message?.content ?? []) {
              if (b?.type !== "tool_use") continue;
              const input: Obj = b.input ?? {};
              events.push({
                tool: b.name,
                parent_tool_use_id: e.parent_tool_use_id ?? null,
                input: Object.fromEntries(["skill", "description", "command"].filter((k) => k in input).map((k) => [k, input[k]])),
              });
            }
          }
          if (guarded_run) receipt.stop_hooks = wave_stop.summarize(hook_events, session_id);
          const result = redact(typeof terminal.result === "string" ? terminal.result : "", secrets);
          const session = {
            tools: events,
            result: [...result].slice(-4000).join(""),
            usage: terminal.usage ?? null,
            turns: terminal.num_turns ?? null,
            model_usage: model_receipt(terminal.modelUsage),
          };
          save(join(dest, "session.json"), JSON.parse(redact(JSON.stringify(session), secrets)));
          receipt.terminal = terminal.subtype === "success" && !terminal.is_error;
        }
      } finally {
        await timeline?.close();
        closeSync(stdout);
      }
    } finally {
      rmSync(t, { recursive: true, force: true });
    }
  } catch (exc) {
    receipt.error = (exc instanceof Error ? exc.message : String(exc)).slice(0, 600);
  } finally {
    save(invocation, receipt);
  }
  const result = s.score(dest, mode);
  save(join(dest, "score.json"), result);
  const policy = s.outcome(dest, result, mode);
  save(join(dest, "workflow.json"), policy);
  // Claude Code keeps its OAuth token out of the agent's shell, but the gateway key must reach it for
  // the reviews, so anything the agent wrote may hold the key. Scrub the folder and say if git holds it.
  [receipt.secret_scrubbed, receipt.secret_in_git] = scrub(dest, secrets);
  if (receipt.secret_in_git) console.error("A secret is in the fixture repo's git history under " + dest + ". Delete the run folder.");
  save(invocation, receipt);
  return policy.pass ? 0 : 1;
}

const USAGE =
  "usage: waves.ts [-h] [--snapshot SNAPSHOT] [--ref REF] [--output OUTPUT] [--model MODEL]\n" +
  "                [--review-model REVIEW_MODEL] [--judge-model JUDGE_MODEL] [--run-metrics] [--guarded-run]\n" +
  "                {sequential,parallel}";

const HELP = `${USAGE}

Run one installed full-pipeline invocation per disposable project.

positional arguments:
  {sequential,parallel}

options:
  -h, --help            show this help message and exit
  --snapshot SNAPSHOT
  --ref REF             commit or release tag from the snapshot repository
  --output OUTPUT       new directory for this run
  --model MODEL
  --review-model REVIEW_MODEL
                        model the default reviewers use on the gateway at LOCAL_BASE_URL (default: $LOCAL_MODEL)
  --judge-model JUDGE_MODEL
                        a different model on the same gateway for the spec and build judges (default: $LOCAL_JUDGE_MODEL)
  --run-metrics         Allow transcripts in the temporary Claude home so faff can collect run metrics
  --guarded-run         Reserve the run directory and require evidence from the three installed Stop checks`;

const MODES = ["sequential", "parallel"];

function usage_error(text: string): number {
  console.error(USAGE + "\nwaves.ts: error: " + text);
  return 2;
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        help: { type: "boolean", short: "h" },
        snapshot: { type: "string", default: resolve(HERE, "../../..") },
        ref: { type: "string", default: "HEAD" },
        output: { type: "string" },
        model: { type: "string", default: "claude-opus-5-5" },
        "review-model": { type: "string", default: process.env.LOCAL_MODEL },
        "judge-model": { type: "string", default: process.env.LOCAL_JUDGE_MODEL },
        "run-metrics": { type: "boolean", default: false },
        "guarded-run": { type: "boolean", default: false },
      },
    });
  } catch (err) {
    return usage_error(err instanceof Error ? err.message : String(err));
  }
  const args = parsed.values;
  if (args.help) {
    console.log(HELP);
    return 0;
  }
  const [mode, ...extra] = parsed.positionals;
  if (mode === undefined) return usage_error("the following arguments are required: mode");
  if (!MODES.includes(mode)) return usage_error(`argument mode: invalid choice: '${mode}' (choose from 'sequential', 'parallel')`);
  if (extra.length) return usage_error("unrecognized arguments: " + extra.join(" "));
  let review: Review;
  try {
    review = review_backends(args["review-model"], args["judge-model"]);
  } catch (exc) {
    console.error(exc instanceof Error ? exc.message : String(exc));
    return 2;
  }
  const started = utcNowIso().replace(/\+00:00$/, "");
  const micros = started.includes(".") ? started : started + ".000000";
  const output = resolve(args.output ?? join(HERE, "runs", mode + "-" + micros.replace(/[-:.]/g, "") + "Z"));
  console.log("Run artifacts:", output);
  const source = resolve(args.snapshot!);
  const revision = git(source, "rev-parse", "--verify", "--end-of-options", args.ref + "^{commit}");
  const temp = mkdtempSync(join(tmpdir(), "wave-snapshot-"));
  try {
    const snapshot = join(temp, "source");
    const clone = spawnSync("git", ["clone", "--quiet", "--no-checkout", "--no-hardlinks", "--", source, snapshot], { stdio: "inherit" });
    if (clone.status !== 0) throw new Error("git clone of the snapshot failed with status " + clone.status);
    git(snapshot, "checkout", "--quiet", "--detach", revision);
    return await arm(snapshot, output, args.model!, mode, { review, run_metrics: args["run-metrics"], guarded_run: args["guarded-run"] });
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = await main();
