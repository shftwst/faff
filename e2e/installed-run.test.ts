// The installed-run and analyse commands, run as programs against real folders and real git, with a
// small program standing in for `claude` and another for `jq`. No agent harness and no model is started.

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ACCEPTS_EVERY_COMMAND, CHOICE_NOTE, NOTES_THE_CHOICE_FOR_THE_FORGE, REFUSES_TO_INSTALL, RUNS_A_SHORT_SESSION, program } from "./adapters/outbound/claude-code/testing/stand-in-claude.ts";

const RUN_TS = path.join(path.dirname(fileURLToPath(import.meta.url)), "run.ts");
const KEY = "gateway-key-that-must-not-be-kept";

const scratch = mkdtempSync(path.join(tmpdir(), "faff-e2e-installed-"));
test.after(() => rmSync(scratch, { recursive: true, force: true }));

// A repository that stands in for faff: its plugin holds a faff that accepts every command.
const source = path.join(scratch, "faff");
program(path.join(source, "plugin", "skills", "faff", "bin"), "faff", ACCEPTS_EVERY_COMMAND);
const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" };
for (const args of [["init", "--quiet", "--initial-branch=main"], ["add", "--all"], ["commit", "--quiet", "--message", "stand-in faff"]]) execFileSync("git", ["-C", source, ...args], { env: GIT_ENV });
const REVISION = execFileSync("git", ["-C", source, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();

interface Ended {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly runFolder: string;
  readonly temp: string;
}

/** Runs the command with `claude` and `jq` stand-ins first on the PATH, and its temporary files in a folder of the test's own. */
const installedRun = (name: string, claude: string, ...args: readonly string[]): Ended => {
  const bin = path.join(scratch, `${name}-bin`);
  const temp = path.join(scratch, `${name}-tmp`);
  const runFolder = path.join(scratch, name);
  program(bin, "claude", claude);
  program(bin, "jq", "exit 0");
  mkdirSync(temp, { recursive: true });
  const env = { PATH: `${bin}:${process.env["PATH"] ?? ""}`, TMPDIR: temp, CLAUDE_CODE_OAUTH_TOKEN: "stand-in-sign-in", LOCAL_BASE_URL: "https://gateway.invalid", LOCAL_API_KEY: KEY, LOCAL_MODEL: "env/review-model", LOCAL_JUDGE_MODEL: "env/judge-model" };
  // The code a run here tests and scores is the fixture's own, so it runs on this machine.
  const ended = spawnSync(process.execPath, [RUN_TS, "installed-run", ...args, "--snapshot", source, "--output", runFolder, "--run-untrusted-code-on-host"], { env, encoding: "utf8" });
  return { status: ended.status, stdout: ended.stdout, stderr: ended.stderr, runFolder, temp };
};

const json = (folder: string, file: string) => JSON.parse(readFileSync(path.join(folder, file), "utf8"));
const score = (mode: string, folder: string) => spawnSync(process.execPath, [RUN_TS, "score", mode, folder, "--run-untrusted-code-on-host"], { encoding: "utf8" });

const everyFile = (folder: string): readonly string[] =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? (entry.name.endsWith(".git") ? [] : everyFile(path.join(folder, entry.name))) : entry.isFile() ? [path.join(folder, entry.name)] : []));

test("a harness that refuses the plugin leaves a scored run folder that says so, and no scratch folder behind", () => {
  const ended = installedRun("refused", REFUSES_TO_INSTALL, "parallel");
  assert.equal(ended.stderr, `Run artifacts: ${ended.runFolder}\n`);
  const report = JSON.parse(ended.stdout);
  assert.deepEqual([report.installed, report.terminal, report.returncode, report.session_error, report.revision], [false, false, null, "Plugin administration failed at install: Error: marketplace not found\n", REVISION]);
  assert.deepEqual(json(ended.runFolder, "invocation.json"), {
    prompts: [],
    installed: false,
    terminal: false,
    returncode: null,
    model: "claude-opus-5-5",
    review_model: "env/review-model",
    judge_model: "env/judge-model",
    mode: "parallel",
    run_metrics: false,
    guarded_run: false,
    revision: REVISION,
    error: "Plugin administration failed at install: Error: marketplace not found\n",
    secret_scrubbed: [],
    secret_in_git: false,
  });
  const scored = score("parallel", ended.runFolder);
  assert.deepEqual([ended.status, JSON.parse(scored.stdout).verdict], [scored.status, report.verdict]);
  assert.notEqual(ended.status, 0);
  assert.equal(json(ended.runFolder, "workflow.json").pass, false);
  assert.equal(existsSync(path.join(ended.runFolder, "responses.jsonl")), false);
  assert.deepEqual(readdirSync(ended.temp), []);
  assert.match(execFileSync("git", ["-C", path.join(ended.runFolder, "repo"), "show", "HEAD:.faff/config.yaml"], { encoding: "utf8" }), /model: "env\/judge-model"/);
});

test("a guarded session is recorded, scored and swept: the Stop checks are counted, and the key the agent quoted is gone from every kept file", () => {
  const ended = installedRun("guarded", RUNS_A_SHORT_SESSION, "sequential", "--guarded-run", "--run-metrics", "--model", "stand-in-model");
  const report = JSON.parse(ended.stdout);
  assert.deepEqual([report.installed, report.terminal, report.returncode, report.session_error, report.secret_scrubbed], [true, true, 0, null, ["note-from-the-agent.txt"]]);

  const invocation = json(ended.runFolder, "invocation.json");
  assert.match(invocation.reserved_run_id, /^run-\d{8}-\d{6}-beepboop-full-[0-9a-f]{12}$/);
  assert.deepEqual(
    [invocation.prompts, invocation.model, invocation.run_metrics, invocation.guarded_run, invocation.stop_hooks, invocation.secret_in_git],
    [["/faff:faff-beep-boop"], "stand-in-model", true, true, { started: 3, completed: 3, errors: 0, blocks: 0, terminal_blocks: 0 }, false],
  );

  const session = json(ended.runFolder, "session.json");
  assert.deepEqual(session.tools, [{ tool: "Bash", parent_tool_use_id: null, input: { command: "echo [redacted] for KIT-17" } }]);
  assert.deepEqual([session.result, session.turns, session.unreadable_lines], ["/faff:faff-beep-boop ran with [redacted]", 1, [{ line: 2, reason: "not JSON" }]]);
  const rows = readFileSync(path.join(ended.runFolder, "responses.jsonl"), "utf8").trimEnd().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(rows.map((row) => [row.response, row.model, row.tools, row.usage]), [["r1", "stand-in", [{ id: "t1", name: "Bash", issues: ["KIT-17"], categories: [] }], { input_tokens: 1, output_tokens: 2 }]]);

  assert.equal(readFileSync(path.join(ended.runFolder, "note-from-the-agent.txt"), "utf8"), "[redacted]\n");
  assert.deepEqual(everyFile(ended.runFolder).filter((file) => readFileSync(file).includes(KEY)), []);
  assert.deepEqual(readdirSync(ended.temp), []);

  const scored = score("sequential", ended.runFolder);
  assert.deepEqual([ended.status, JSON.parse(scored.stdout).verdict], [scored.status, report.verdict]);
  const analysed = spawnSync(process.execPath, [RUN_TS, "analyse", ended.runFolder], { encoding: "utf8" });
  assert.equal(analysed.status, 0, analysed.stderr);
  assert.deepEqual([JSON.parse(analysed.stdout).guarded.total.responses, JSON.parse(analysed.stdout).guarded.merges], [1, 0]);
});

test("a run does not start in a folder that is already there, without the review gateway, or without the sign-in", () => {
  const again = installedRun("refused", REFUSES_TO_INSTALL, "parallel");
  assert.deepEqual([again.status, again.stdout], [4, ""]);
  assert.match(again.stderr, /could not be made: the run folder already exists\n$/);
  const bare = spawnSync(process.execPath, [RUN_TS, "installed-run", "sequential", "--output", path.join(scratch, "never")], { env: { PATH: process.env["PATH"] ?? "" }, encoding: "utf8" });
  assert.deepEqual([bare.status, existsSync(path.join(scratch, "never"))], [2, false]);
  assert.match(bare.stderr, /LOCAL_BASE_URL, LOCAL_API_KEY/);
  const unsigned = { PATH: process.env["PATH"] ?? "", LOCAL_BASE_URL: "https://gateway.invalid", LOCAL_API_KEY: KEY, LOCAL_MODEL: "m", LOCAL_JUDGE_MODEL: "j" };
  const notSignedIn = spawnSync(process.execPath, [RUN_TS, "installed-run", "sequential", "--snapshot", source, "--output", path.join(scratch, "unsigned"), "--run-untrusted-code-on-host"], { env: unsigned, encoding: "utf8" });
  assert.deepEqual([notSignedIn.status, notSignedIn.stdout, existsSync(path.join(scratch, "unsigned"))], [4, "", false]);
  assert.match(notSignedIn.stderr, /Set CLAUDE_CODE_OAUTH_TOKEN\.\n$/);
});

test("the flag reaches the session as the variable the fake forge reads", () => {
  const ended = installedRun("flag-to-forge", NOTES_THE_CHOICE_FOR_THE_FORGE, "sequential");
  assert.equal(readFileSync(path.join(ended.runFolder, CHOICE_NOTE), "utf8"), "host", ended.stderr);
});

test("with no container runtime and no flag for the host, neither command runs anything, and each says why, whatever the environment holds", () => {
  // A PATH that holds node alone, so no container runtime is found whatever this machine has installed.
  const bin = path.join(scratch, "node-only-bin");
  mkdirSync(bin);
  symlinkSync(process.execPath, path.join(bin, "node"));
  const env = { PATH: bin, CLAUDE_CODE_OAUTH_TOKEN: "stand-in-sign-in", LOCAL_BASE_URL: "https://gateway.invalid", LOCAL_API_KEY: KEY, LOCAL_MODEL: "m", LOCAL_JUDGE_MODEL: "j" };
  const refused = /will not run it on this machine unasked\.\nNeither docker nor podman is on the PATH\. Install one, or pass --run-untrusted-code-on-host /;
  // The variable is the driver's note to the fake forge. Left set in an operator's shell, it grants nothing.
  for (const [name, given] of [["no variable", env], ["the variable set to host", { ...env, FAFF_E2E_UNTRUSTED_CODE: "host" }]] as const) {
    const run = spawnSync(process.execPath, [RUN_TS, "installed-run", "sequential", "--snapshot", source, "--output", path.join(scratch, "unasked")], { env: given, encoding: "utf8" });
    assert.deepEqual([run.status, run.stdout, existsSync(path.join(scratch, "unasked"))], [4, "", false], name);
    assert.match(run.stderr, refused, name);
    const scored = spawnSync(process.execPath, [RUN_TS, "score", "sequential", scratch], { env: given, encoding: "utf8" });
    assert.deepEqual([scored.status, scored.stdout], [4, ""], name);
    assert.match(scored.stderr, refused, name);
  }
  // Wrong arguments are still answered with the usage, which names the flag.
  const usage = spawnSync(process.execPath, [RUN_TS, "score", "sequential"], { env, encoding: "utf8" });
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /--run-untrusted-code-on-host/);
});
