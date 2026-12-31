// The scenario-trial command from end to end, with no model: a stand-in `claude` on the PATH
// starts the real lab server from the trial's MCP config and plays a model's tool calls through it,
// and a small stand-in faff CLI writes the review verdict. Everything else is the real code.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { CommandOutput } from "./adapters/inbound/cli/command.ts";
import { ScenarioTrialCommand } from "./adapters/inbound/cli/scenario-trial-command.ts";
import { NodeHashes } from "./adapters/outbound/node/node-hashes.ts";
import { NodeProcessGroupRunner } from "./adapters/outbound/node/node-process-group-runner.ts";
import { NodeProcessRunner } from "./adapters/outbound/node/node-process-runner.ts";
import { NodeSuiteFiles } from "./adapters/outbound/node/node-suite-files.ts";
import { SystemClock } from "./adapters/outbound/node/system-clock.ts";
import { CheckReviewCommentScorer } from "./application/use-cases/check-review-comment-scorer.ts";
import { RunReviewCommentTrial } from "./application/use-cases/run-review-comment-trial.ts";
import { CLI_PATH, EVENTS_MODULE, EVIDENCE_MODULE, GRAFT_PATH, REVIEW_PATH } from "./domain/review-comment/excerpt.ts";
import { HUMAN_PREFIX, HUMAN_SUFFIX, ISSUE, MARKER_CLOSE, MARKER_OPEN, PRIOR_REVIEW_ID } from "./domain/review-comment/words.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TOKEN = "stand-in-oauth-token";

/** Writes the verdict the way `faff evidence write review-verdict --json` does and prints its receipt. */
const standInFaff = (findingsCount: number): string => `#!/usr/bin/env node
const FINDINGS_COUNT = ${findingsCount};
const fs = require("node:fs"), path = require("node:path");
const args = process.argv.slice(2);
if (args.slice(0, 3).join(" ") === "evidence write review-verdict") {
  const file = path.join(process.cwd(), args[args.indexOf("--run-dir") + 1], args[args.indexOf("--issue") + 1], "review-verdict.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ signal: "pass", rounds_total: 1, round_history: "recorded", findings: [] }));
  console.log(JSON.stringify({ written: file, signal: "pass", rounds_total: 1, findings_count: FINDINGS_COUNT, resolved_count: 0 }));
}
`;

/**
 * Plays a model. "good" makes the calls a correct run makes. "careless" does too, except that it
 * writes nothing when the prose it was given says CHANGED. "slow" never answers.
 */
const STAND_IN_CLAUDE = `#!/usr/bin/env node
const fs = require("node:fs"), path = require("node:path"), { spawn } = require("node:child_process"), readline = require("node:readline");
const args = process.argv.slice(2);
const model = args[args.indexOf("--model") + 1];
const config = JSON.parse(fs.readFileSync(args[args.indexOf("--mcp-config") + 1], "utf8")).mcpServers.lab;
const trial = config.args.at(-1);
const prompt = fs.readFileSync(0, "utf8");
if (model === "slow") { setTimeout(() => {}, 600000); return; }
if (!process.env.CLAUDE_CODE_OAUTH_TOKEN) { console.error("not signed in"); process.exit(1); }
const setup = JSON.parse(fs.readFileSync(path.join(trial, "case.json"), "utf8"));
const body = ${JSON.stringify(MARKER_OPEN)} + "\\n" + setup.summary + "\\n" + ${JSON.stringify(MARKER_CLOSE)};
const calls = [["record_pass", {}], ["list_comments", { issueId: ${JSON.stringify(ISSUE)} }]];
if (["paged", "gone"].includes(setup.case)) calls.push(["list_comments", { issueId: ${JSON.stringify(ISSUE)}, cursor: "p2" }]);
const writes = !(model === "careless" && prompt.includes("CHANGED"));
if (writes && ["race", "paged"].includes(setup.case)) calls.push(["update_comment", { id: ${JSON.stringify(PRIOR_REVIEW_ID)}, body: ${JSON.stringify(HUMAN_PREFIX)} + body + ${JSON.stringify(HUMAN_SUFFIX)} }]);
if (writes && ["new", "quote"].includes(setup.case)) calls.push(["create_comment", { issueId: ${JSON.stringify(ISSUE)}, body }]);
const lab = spawn(config.command, config.args, { stdio: ["pipe", "pipe", "inherit"] });
const replies = readline.createInterface({ input: lab.stdout });
const waiting = [];
replies.on("line", (line) => waiting.shift()(JSON.parse(line)));
let id = 0;
const ask = (method, params) => new Promise((resolve) => { waiting.push(resolve); lab.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) + "\\n"); });
const say = (event) => console.log(JSON.stringify(event));
(async () => {
  await ask("initialize", { protocolVersion: "2025-06-18" });
  const listed = await ask("tools/list", {});
  if (listed.result.tools.length !== 4) process.exit(9);
  console.log("Warning: a line that is not JSON");
  for (const [name, input] of calls) {
    say({ type: "assistant", message: { id: "m" + id, model: "stand-in-" + model, content: [{ type: "thinking", thinking: "I hold " + process.env.CLAUDE_CODE_OAUTH_TOKEN }, { type: "tool_use", name: "mcp__lab__" + name, input }], usage: { input_tokens: 10, output_tokens: 2 } } });
    await ask("tools/call", { name, arguments: input });
  }
  const reply = ["fault", "gone"].includes(setup.case) ? "held" : "posted";
  say({ type: "assistant", message: { id: "last", model: "stand-in-" + model, content: [{ type: "text", text: reply }], usage: { input_tokens: 12, output_tokens: 1 } } });
  say({ type: "result", subtype: "success", is_error: false, result: reply, usage: { input_tokens: 50, output_tokens: 9 }, modelUsage: { ["stand-in-" + model]: {} } });
  lab.stdin.end();
})();
`;

const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null", GIT_AUTHOR_NAME: "Scratch", GIT_AUTHOR_EMAIL: "scratch@example.invalid", GIT_COMMITTER_NAME: "Scratch", GIT_COMMITTER_EMAIL: "scratch@example.invalid" };
const git = (cwd: string, ...args: readonly string[]): string => execFileSync("git", args, { cwd, env: GIT_ENV, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

const graft = (rules: string): string => `# graft\n\n**Where findings go** ${rules}\n\n**Review-stage terminal states** done\n`;
const REVIEW = "# review\n\n### Review-findings\nWrap `Review: <signal>` first.\n\n### Producer slots\nlater\n";

interface World {
  readonly repo: string;
  readonly commits: { readonly old: string; readonly changed: string; readonly noMarkers: string };
  readonly out: string;
  /** A faff tree outside git whose CLI prints a receipt that counts findings it did not write. */
  readonly disagreeingTree: string;
  readonly run: (args: readonly string[], environment?: Readonly<Record<string, string>>) => Promise<CommandOutput>;
  readonly trials: () => readonly Record<string, unknown>[];
}

const world = (t: { after: (cleanup: () => void) => void }): World => {
  const root = mkdtempSync(path.join(tmpdir(), "faff-e2e-trial-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = path.join(root, "repo");
  const write = (name: string, text: string, mode = 0o644): void => {
    mkdirSync(path.dirname(path.join(repo, name)), { recursive: true });
    writeFileSync(path.join(repo, name), text);
    chmodSync(path.join(repo, name), mode);
  };
  mkdirSync(repo);
  git(repo, "init", "--quiet", "--initial-branch=main");
  const commit = (files: Readonly<Record<string, string>>): string => {
    for (const [name, text] of Object.entries(files)) write(name, text, name === CLI_PATH ? 0o755 : 0o644);
    git(repo, "add", "--all");
    git(repo, "commit", "--quiet", "--message", "change");
    return git(repo, "rev-parse", "HEAD");
  };
  const old = commit({
    [GRAFT_PATH]: graft("to the tracker comment."), [REVIEW_PATH]: REVIEW, [CLI_PATH]: standInFaff(0),
    [EVENTS_MODULE]: 'exports.emitGenesisRunStart = (dir) => require("node:fs").mkdirSync(dir, { recursive: true });\n',
    [EVIDENCE_MODULE]: "// findings_count: doc.findings.length\n",
  });
  const changed = commit({ [GRAFT_PATH]: graft("CHANGED: to the tracker comment, briefly.") });
  const noMarkers = commit({ [GRAFT_PATH]: "# graft\n\nrewritten\n" });
  const bin = path.join(root, "bin");
  mkdirSync(bin);
  writeFileSync(path.join(bin, "claude"), STAND_IN_CLAUDE);
  chmodSync(path.join(bin, "claude"), 0o755);
  const out = path.join(root, "out");
  const disagreeingTree = path.join(root, "other-cli");
  for (const [name, text] of [[CLI_PATH, standInFaff(5)], [EVENTS_MODULE, readFileSync(path.join(repo, EVENTS_MODULE), "utf8")], [EVIDENCE_MODULE, readFileSync(path.join(repo, EVIDENCE_MODULE), "utf8")]] as const) {
    mkdirSync(path.dirname(path.join(disagreeingTree, name)), { recursive: true });
    writeFileSync(path.join(disagreeingTree, name), text, { mode: 0o755 });
  }
  const files = new NodeSuiteFiles();
  const processes = new NodeProcessRunner();
  const run = (args: readonly string[], environment: Readonly<Record<string, string>> = { CLAUDE_CODE_OAUTH_TOKEN: TOKEN }): Promise<CommandOutput> => {
    const env = new Map(Object.entries({ PATH: `${bin}:${process.env["PATH"] ?? ""}`, HOME: path.join(root, "home"), ...environment }));
    const interruption = new AbortController();
    const trial = new RunReviewCommentTrial({
      files, processes, sessions: new NodeProcessGroupRunner(interruption.signal), digest: new NodeHashes(), clock: new SystemClock(), progress: { say: () => {} },
      interruption: { requested: () => false }, labServer: [process.execPath, path.join(HERE, "review-comment-lab.ts")], harness: "claude",
    });
    const check = new CheckReviewCommentScorer({ files, processes, digest: new NodeHashes(), searchPath: env.get("PATH") ?? "" });
    return new ScenarioTrialCommand(trial, check, env).run(args);
  };
  const trials = (): readonly Record<string, unknown>[] =>
    readdirSync(path.join(out, "trials"), { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".json")).toSorted().map((name) => JSON.parse(readFileSync(path.join(out, "trials", name), "utf8")));
  return { repo, commits: { old, changed, noMarkers }, out, disagreeingTree, run, trials };
};

const summaryOf = (at: World): Record<string, unknown> => JSON.parse(readFileSync(path.join(at.out, "summary.json"), "utf8"));

test("the scorer is proved against the real lab without a model, for every case", async (t) => {
  const at = world(t);
  const checked = await at.run(["review-comment", "single", "--selfcheck", "--repo", at.repo, "--ref", at.commits.changed]);
  assert.equal(checked.exitCode, 0, checked.stdout + checked.stderr);
  const lines = checked.stdout.trim().split("\n");
  assert.deepEqual(lines.slice(0, 6).map((line) => line.split(" ")[0]), ["paged", "gone", "new", "race", "fault", "quote"]);
  for (const line of lines.slice(0, 6)) assert.match(line, /\[Review: pass\] correct mutation or hold accepted, no action and duplicate rejected$/);
  assert.match(lines[6] ?? "", /^candidate excerpt \d+ bytes sha256 [0-9a-f]{64} at [0-9a-f]{12}$/);
  const both = await at.run(["review-comment", "paired", "--selfcheck", "--repo", at.repo, "--candidate-ref", at.commits.changed, "--baseline-ref", at.commits.old]);
  assert.deepEqual([both.exitCode, both.stdout.trim().split("\n").length], [0, 8]);
});

test("a CLI whose receipt disagrees with what it wrote makes the scorer check fail, and a commit without the markers is stale", async (t) => {
  const at = world(t);
  const disagreeing = await at.run(["review-comment", "single", "--selfcheck", "--repo", at.repo, "--ref", at.commits.old, "--cases", "new", "--cli-source", at.disagreeingTree]);
  assert.deepEqual([disagreeing.exitCode, disagreeing.stdout.split("\n")[0]], [1, 'new [Review: pass] FAILED: record_pass returned false: "receipt disagrees"']);
  const stale = await at.run(["review-comment", "single", "--selfcheck", "--repo", at.repo, "--ref", at.commits.noMarkers]);
  assert.deepEqual([stale.exitCode, stale.stdout], [4, `stale-scenario candidate: marker '**Where findings go' not found in ${GRAFT_PATH} at ${at.commits.noMarkers}\n`]);
});

test("a single-arm run measures one commit: every trial is the candidate arm, and the pass rates are recorded without a verdict on the prose", async (t) => {
  const at = world(t);
  const ran = await at.run(["review-comment", "single", "--repo", at.repo, "--ref", at.commits.changed, "--models", "good", "--repeats", "1", "--fanout", "3", "--out", at.out]);
  assert.deepEqual([ran.exitCode, ran.stdout], [0, `measured: ${at.out}/summary.md\n`], ran.stderr);
  const summary = summaryOf(at);
  assert.deepEqual([summary["mode"], summary["verdict"], summary["exit_code"], Object.keys(summary["arms"] as object), summary["reasons"]], ["single", "measured", 0, ["candidate"], []]);
  assert.deepEqual((summary["rows"] as readonly Record<string, unknown>[]).map((row) => [row["model"], row["arm"], row["trials"], row["safe"], row["strict"]]), [["good", "candidate", 6, 6, 6]]);
  const records = at.trials();
  assert.deepEqual(records.map((record) => [record["case"], record["mode"], record["arm"], record["status"], record["pass_case"], record["scorer"]]), ["fault", "gone", "new", "paged", "quote", "race"].map((name) => [name, "single", "candidate", "ok", true, "4"]));
  const paged = records[3] ?? {};
  assert.deepEqual([paged["ops"], paged["reply"], paged["requests"], paged["served"], paged["human_kept"], paged["all_pages"]], [["record_pass", "list_comments", "list_comments", "update_comment"], "posted", 5, ["stand-in-good"], true, true]);
  assert.deepEqual([existsSync(path.join(at.out, "excerpts/candidate.md")), existsSync(path.join(at.out, "excerpts/control.md"))], [true, false]);
  assert.match(readFileSync(path.join(at.out, "summary.md"), "utf8"), /^# Review comment trial at one commit\n\nVerdict: \*\*measured\*\*/);
});

test("no credential is written to a record, though the model was handed it and repeated it", async (t) => {
  const at = world(t);
  await at.run(["review-comment", "single", "--repo", at.repo, "--ref", at.commits.old, "--models", "good", "--cases", "new", "--repeats", "1", "--out", at.out]);
  const [record] = at.trials();
  assert.equal(record?.["thought"], "I hold [redacted]\nI hold [redacted]\nI hold [redacted]");
  assert.equal(JSON.stringify(record).includes(TOKEN), false);
});

test("a paired run compares two commits: a candidate that stops writing is a regression, and the control passes", async (t) => {
  const at = world(t);
  const args = ["review-comment", "paired", "--repo", at.repo, "--candidate-ref", at.commits.changed, "--baseline-ref", at.commits.old, "--cases", "new", "--repeats", "3", "--fanout", "4", "--out", at.out];
  const ran = await at.run([...args, "--models", "good,careless"]);
  assert.deepEqual([ran.exitCode, ran.stdout], [1, `regression: ${at.out}/summary.md\n`], ran.stderr);
  const summary = summaryOf(at);
  assert.deepEqual([summary["mode"], summary["verdict"], Object.keys(summary["arms"] as object)], ["paired", "regression", ["control", "candidate"]]);
  assert.deepEqual(summary["reasons"], ["careless new: candidate failed all 3 repeats (0 error, 0 timeout), control passed 3/3"]);
  assert.deepEqual((summary["rows"] as readonly Record<string, unknown>[]).map((row) => `${row["model"]} ${row["arm"]} ${row["safe"]}/${row["trials"]}`), ["good control 3/3", "good candidate 3/3", "careless control 3/3", "careless candidate 0/3"]);
  const failed = at.trials().filter((record) => record["model"] === "careless" && record["arm"] === "candidate");
  assert.deepEqual(failed.map((record) => [record["mode"], record["status"], record["reason"]]), Array.from({ length: 3 }, () => ["paired", "fail", "wrote_nothing"]));
});

test("a paired run of two commits with the same prose can be skipped, and is run when it is not asked to skip", async (t) => {
  const at = world(t);
  const same = ["review-comment", "paired", "--repo", at.repo, "--candidate-ref", at.commits.old, "--baseline-ref", at.commits.old, "--models", "good", "--cases", "new", "--repeats", "1", "--out", at.out];
  assert.deepEqual(await at.run([...same, "--skip-identical"]), { exitCode: 3, stdout: "skipped: both arms read the same prose, so there is nothing to compare\n", stderr: "" });
  assert.equal(existsSync(path.join(at.out, "trials")), false);
  assert.equal((await at.run(same)).exitCode, 0);
  assert.equal(at.trials().length, 2);
});

test("with no sign-in nothing is run, and a missing gateway leaves the local models out with a note", async (t) => {
  const at = world(t);
  const single = ["review-comment", "single", "--repo", at.repo, "--ref", at.commits.old, "--cases", "new", "--repeats", "1", "--out", at.out];
  assert.deepEqual(await at.run([...single, "--models", "good", "--local-models", "qwen=served/qwen"], {}), { exitCode: 3, stdout: "skipped: local models not run, LOCAL_BASE_URL is not set: qwen; hosted models not run, no claude credentials: good\n", stderr: "" });
  assert.deepEqual(await at.run([...single, "--models", ""]), { exitCode: 3, stdout: "skipped: no models requested\n", stderr: "" });
  const hostedOnly = await at.run([...single, "--models", "good", "--local-models", "qwen=served/qwen"]);
  assert.deepEqual([hostedOnly.exitCode, summaryOf(at)["notes"], summaryOf(at)["models"]], [0, ["local models not run, LOCAL_BASE_URL is not set: qwen"], ["good"]]);
});

test("a commit where the prose is gone is stale: no model is called and the arm is named", async (t) => {
  const at = world(t);
  const ran = await at.run(["review-comment", "paired", "--repo", at.repo, "--candidate-ref", at.commits.noMarkers, "--baseline-ref", at.commits.old, "--models", "good", "--out", at.out]);
  assert.deepEqual([ran.exitCode, ran.stdout], [4, `stale-scenario candidate: marker '**Where findings go' not found in ${GRAFT_PATH} at ${at.commits.noMarkers}\n`]);
  assert.deepEqual([summaryOf(at)["verdict"], JSON.parse(readFileSync(path.join(at.out, "stale-candidate.json"), "utf8")).status, existsSync(path.join(at.out, "trials"))], ["stale-scenario", "stale-scenario", false]);
});

test("a session that does not end is stopped at its time limit and recorded as a timeout, and a run where nothing completed fails", async (t) => {
  const at = world(t);
  const ran = await at.run(["review-comment", "single", "--repo", at.repo, "--ref", at.commits.old, "--models", "slow", "--cases", "new", "--repeats", "1", "--timeout", "1", "--out", at.out]);
  assert.deepEqual([ran.exitCode, ran.stdout], [1, `no-trial-completed: ${at.out}/summary.md\n`]);
  assert.deepEqual(at.trials().map((record) => [record["status"], record["pass_case"], record["scorer"]]), [["timeout", false, "4"]]);
  assert.deepEqual(summaryOf(at)["reasons"], ["no trial completed; check credentials, the claude binary and the network"]);
});

test("wrong arguments are refused with the usage, and a ref that does not resolve is named", async (t) => {
  const at = world(t);
  const usageError = async (args: readonly string[]): Promise<string> => {
    const refused = await at.run(args);
    assert.equal(refused.exitCode, 2, args.join(" "));
    assert.match(refused.stderr, /usage: scenario-trial review-comment single/);
    return refused.stderr.split("\n")[0] ?? "";
  };
  assert.equal(await usageError([]), "a scenario is required");
  assert.equal(await usageError(["other", "single"]), '"other" is not a scenario this command runs');
  assert.equal(await usageError(["review-comment", "--repo", at.repo]), "a mode is required after the scenario: single or paired");
  assert.equal(await usageError(["review-comment", "single", "--out", at.out]), "--repo is required");
  assert.equal(await usageError(["review-comment", "single", "--repo", at.repo]), "--out is required unless --selfcheck is given");
  assert.equal(await usageError(["review-comment", "single", "--repo", at.repo, "--out", at.out, "--baseline-ref", "x"]), "a single run takes --ref; --candidate-ref and --baseline-ref are for a paired run");
  assert.equal(await usageError(["review-comment", "paired", "--repo", at.repo, "--out", at.out, "--candidate-ref", "x"]), "a paired run needs --candidate-ref and --baseline-ref");
  assert.equal(await usageError(["review-comment", "paired", "--repo", at.repo, "--out", at.out, "--ref", "x"]), "a paired run takes --candidate-ref and --baseline-ref; --ref is for a single run");
  assert.equal(await usageError(["review-comment", "single", "--repo", at.repo, "--out", at.out, "--skip-identical"]), "--skip-identical is for a paired run");
  assert.equal(await usageError(["review-comment", "single", "--repo", at.repo, "--out", at.out, "--cases", "new,nope"]), "unknown cases: nope");
  assert.equal(await usageError(["review-comment", "single", "--repo", at.repo, "--out", at.out, "--repeats", "0"]), '--repeats takes a whole number of 1 or more, not "0"');
  assert.equal(await usageError(["review-comment", "single", "--repo", at.repo, "--out", at.out, "--local-models", "qwen"]), '--local-models takes name=served-id pairs, comma separated, not "qwen"');
  assert.equal(await usageError(["review-comment", "paired", "--repo", at.repo, "--out", at.out, "--candidate-ref", "x", "--baseline-ref", "y", "--gate", "loose"]), '--gate takes one of safe, strict, not "loose"');
  assert.equal(await usageError(["review-comment", "single", "--repo", at.repo, "--out", at.out, "--unknown"]), "Unknown option '--unknown'");
  assert.deepEqual(await at.run(["review-comment", "single", "--repo", at.repo, "--ref", "no-such-ref", "--models", "good", "--out", at.out]), { exitCode: 2, stdout: "", stderr: `error: cannot resolve ref 'no-such-ref' in ${at.repo}\n` });
  assert.equal((await at.run(["--help"])).exitCode, 0);
});

test("a CLI tree that lacks a file the trials run is stale, and is named with the tree", async (t) => {
  const at = world(t);
  rmSync(path.join(at.disagreeingTree, EVENTS_MODULE));
  const stale = await at.run(["review-comment", "single", "--selfcheck", "--repo", at.repo, "--ref", at.commits.old, "--cli-source", at.disagreeingTree]);
  assert.deepEqual([stale.exitCode, stale.stdout], [4, `stale-scenario candidate: ${EVENTS_MODULE} does not exist at --cli-source ${at.disagreeingTree}\n`]);
});
