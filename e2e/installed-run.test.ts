// The installed-run and analyse commands, run as programs against real folders and real git, with a
// small program standing in for `claude` and another for `jq`. No agent harness and no model is started.

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { GATE_ANSWER, harnessCopy } from "./adapters/outbound/node/testing/harness-copy.ts";
import { ACCEPTS_EVERY_COMMAND, CHOICE_NOTE, NOTES_THE_CHOICE_FOR_THE_FORGE, REFUSES_TO_INSTALL, RUNS_A_SHORT_SESSION, program } from "./adapters/outbound/claude-code/testing/stand-in-claude.ts";

const KEY = "gateway-key-that-must-not-be-kept";

const scratch = mkdtempSync(path.join(tmpdir(), "faff-e2e-installed-"));
test.after(() => rmSync(scratch, { recursive: true, force: true }));

// The commands are started from a copy of this harness whose own faff is a stand-in, so each test
// chooses what the admission check answers. A container runtime that does not answer stands first
// on the PATH, so none is used whatever this machine has installed.
const RUN_TS = harnessCopy(path.join(scratch, "harness"));
const NO_DAEMON = 'echo "no daemon" >&2\nexit 1';
const BARE_MACHINE = { [GATE_ANSWER]: "not-contained" };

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

/** Runs the command on a machine that is no admitted cage, with the flag, `claude` and `jq` stand-ins first on the PATH, and its temporary files in a folder of the test's own. */
const installedRun = (name: string, claude: string, ...args: readonly string[]): Ended => {
  const bin = path.join(scratch, `${name}-bin`);
  const temp = path.join(scratch, `${name}-tmp`);
  const runFolder = path.join(scratch, name);
  program(bin, "claude", claude);
  program(bin, "jq", "exit 0");
  for (const runtime of ["docker", "podman"]) program(bin, runtime, NO_DAEMON);
  mkdirSync(temp, { recursive: true });
  const env = { PATH: `${bin}:${process.env["PATH"] ?? ""}`, TMPDIR: temp, CLAUDE_CODE_OAUTH_TOKEN: "stand-in-sign-in", LOCAL_BASE_URL: "https://gateway.invalid", LOCAL_API_KEY: KEY, LOCAL_MODEL: "env/review-model", LOCAL_JUDGE_MODEL: "env/judge-model", ...BARE_MACHINE };
  // The code a run here tests and scores is the fixture's own, so it runs in place at the test's word.
  const ended = spawnSync(process.execPath, [RUN_TS, "installed-run", ...args, "--snapshot", source, "--output", runFolder, "--run-untrusted-code-unsandboxed"], { env, encoding: "utf8" });
  return { status: ended.status, stdout: ended.stdout, stderr: ended.stderr, runFolder, temp };
};

const json = (folder: string, file: string) => JSON.parse(readFileSync(path.join(folder, file), "utf8"));
const score = (mode: string, folder: string) => spawnSync(process.execPath, [RUN_TS, "score", mode, folder, "--run-untrusted-code-unsandboxed"], { env: { ...process.env, PATH: `${path.join(scratch, "refused-bin")}:${process.env["PATH"] ?? ""}`, TMPDIR: path.join(scratch, "refused-tmp"), ...BARE_MACHINE }, encoding: "utf8" });

const everyFile = (folder: string): readonly string[] =>
  readdirSync(folder, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? (entry.name.endsWith(".git") ? [] : everyFile(path.join(folder, entry.name))) : entry.isFile() ? [path.join(folder, entry.name)] : []));

const OVERRIDDEN = {
  where: "operator-override",
  basis: "docker is on the PATH and does not answer (no daemon); faff container-check --gate refused it: this machine is not confirmed to be a container (no-signal); --run-untrusted-code-unsandboxed was passed",
};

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
    untrusted_code: OVERRIDDEN,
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
  const unsigned = { PATH: process.env["PATH"] ?? "", ...BARE_MACHINE, LOCAL_BASE_URL: "https://gateway.invalid", LOCAL_API_KEY: KEY, LOCAL_MODEL: "m", LOCAL_JUDGE_MODEL: "j" };
  const notSignedIn = spawnSync(process.execPath, [RUN_TS, "installed-run", "sequential", "--snapshot", source, "--output", path.join(scratch, "unsigned"), "--run-untrusted-code-unsandboxed"], { env: unsigned, encoding: "utf8" });
  assert.deepEqual([notSignedIn.status, notSignedIn.stdout, existsSync(path.join(scratch, "unsigned"))], [4, "", false]);
  assert.match(notSignedIn.stderr, /Set CLAUDE_CODE_OAUTH_TOKEN\.\n$/);
});

test("on a machine that is no admitted cage, the flag runs the code in place: the session is told so for the fake forge, and every report says it was the operator's override", () => {
  const ended = installedRun("flag-to-forge", NOTES_THE_CHOICE_FOR_THE_FORGE, "sequential");
  assert.equal(readFileSync(path.join(ended.runFolder, CHOICE_NOTE), "utf8"), "host", ended.stderr);
  assert.deepEqual(JSON.parse(ended.stdout).untrusted_code, OVERRIDDEN);
  assert.deepEqual(json(ended.runFolder, "invocation.json").untrusted_code, OVERRIDDEN);
  assert.deepEqual(JSON.parse(score("sequential", ended.runFolder).stdout).untrusted_code, OVERRIDDEN);
});

/** What a run with no flag needs in its environment, on a PATH where no container runtime answers. */
const unflagged = (name: string, gate: Readonly<Record<string, string>>) => {
  const bin = path.join(scratch, `${name}-bin`);
  program(bin, "claude", NOTES_THE_CHOICE_FOR_THE_FORGE);
  program(bin, "jq", "exit 0");
  for (const runtime of ["docker", "podman"]) program(bin, runtime, NO_DAEMON);
  const temp = path.join(scratch, `${name}-tmp`);
  mkdirSync(temp, { recursive: true });
  return { PATH: `${bin}:${process.env["PATH"] ?? ""}`, TMPDIR: temp, CLAUDE_CODE_OAUTH_TOKEN: "stand-in-sign-in", LOCAL_BASE_URL: "https://gateway.invalid", LOCAL_API_KEY: KEY, LOCAL_MODEL: "m", LOCAL_JUDGE_MODEL: "j", ...gate };
};

test("in a cage faff's own check admits, both commands run the code in place with no flag, and say on what basis", () => {
  const env = unflagged("admitted", { [GATE_ANSWER]: "admits" });
  const runFolder = path.join(scratch, "admitted");
  const admitted = { where: "admitted-cage", basis: "docker is on the PATH and does not answer (no daemon); faff container-check --gate passed: contained (dockerenv), no host engine socket" };
  const run = spawnSync(process.execPath, [RUN_TS, "installed-run", "sequential", "--snapshot", source, "--output", runFolder], { env, encoding: "utf8" });
  assert.deepEqual(JSON.parse(run.stdout).untrusted_code, admitted, run.stderr);
  assert.deepEqual(json(runFolder, "invocation.json").untrusted_code, admitted);
  assert.equal(readFileSync(path.join(runFolder, CHOICE_NOTE), "utf8"), "host");
  const scored = spawnSync(process.execPath, [RUN_TS, "score", "sequential", runFolder], { env, encoding: "utf8" });
  assert.deepEqual([scored.status, JSON.parse(scored.stdout).untrusted_code], [run.status, admitted], scored.stderr);
});

test("with no inner container, no admitted cage and no flag, neither command runs anything, and each names what was found, whatever the environment holds", () => {
  const found: readonly (readonly [Readonly<Record<string, string>>, RegExp])[] = [
    [{ [GATE_ANSWER]: "not-contained" }, /refused it: this machine is not confirmed to be a container \(no-signal\)\.\n/],
    [{ [GATE_ANSWER]: "host-socket" }, /refused it: a host engine socket is at \/var\/run\/docker\.sock\.\n/],
    [{}, /gave no verdict: the answer of faff container-check --gate --json is not JSON /],
  ];
  const ways = /\nGive it a container runtime \(start it\), or run it inside a cage that passes faff container-check --gate\. To run the code here all the same, with an emptied environment and no isolation, pass --run-untrusted-code-unsandboxed\.\n$/;
  for (const [gate, what] of found) {
    // The variable is the driver's note to the fake forge. Left set in an operator's shell, it grants nothing.
    for (const variable of [{}, { FAFF_E2E_UNTRUSTED_CODE: "host" }]) {
      const env = { ...unflagged("unasked", gate), ...variable };
      const name = JSON.stringify({ ...gate, ...variable });
      const run = spawnSync(process.execPath, [RUN_TS, "installed-run", "sequential", "--snapshot", source, "--output", path.join(scratch, "unasked")], { env, encoding: "utf8" });
      assert.deepEqual([run.status, run.stdout, existsSync(path.join(scratch, "unasked"))], [4, "", false], name);
      const scored = spawnSync(process.execPath, [RUN_TS, "score", "sequential", scratch], { env, encoding: "utf8" });
      assert.deepEqual([scored.status, scored.stdout], [4, ""], name);
      for (const stderr of [run.stderr, scored.stderr]) {
        assert.match(stderr, /will not run it with no sandbox around it unasked\.\nNo inner container can be started: docker is on the PATH and does not answer \(no daemon\)\.\nThis machine is not an admitted cage: faff container-check --gate /, name);
        assert.match(stderr, what, name);
        assert.match(stderr, ways, name);
      }
    }
  }
});

test("the flag's former name is a usage error that names the flag, for both commands, and nothing is run", () => {
  const env = unflagged("former-name", { [GATE_ANSWER]: "admits" });
  const named = /--run-untrusted-code-on-host is not a flag any more\. Pass --run-untrusted-code-unsandboxed: /;
  const run = spawnSync(process.execPath, [RUN_TS, "installed-run", "sequential", "--snapshot", source, "--output", path.join(scratch, "former-name"), "--run-untrusted-code-on-host"], { env, encoding: "utf8" });
  assert.deepEqual([run.status, run.stdout, existsSync(path.join(scratch, "former-name"))], [2, "", false]);
  assert.match(run.stderr, named);
  const scored = spawnSync(process.execPath, [RUN_TS, "score", "sequential", scratch, "--run-untrusted-code-on-host"], { env, encoding: "utf8" });
  assert.deepEqual([scored.status, scored.stdout], [2, ""]);
  assert.match(scored.stderr, named);
  // Wrong arguments are still answered with the usage, which names the flag.
  const usage = spawnSync(process.execPath, [RUN_TS, "score", "sequential"], { env, encoding: "utf8" });
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /\[--run-untrusted-code-unsandboxed\]/);
});
