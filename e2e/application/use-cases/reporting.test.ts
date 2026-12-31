// The use cases behind the gauges, the weekly roll-ups and the off-host copy. The copy is run
// against a real local bare repository with the git on this machine.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { FixedClock } from "../../adapters/outbound/memory/fixed-clock.ts";
import { MemoryMetricsSink } from "../../adapters/outbound/memory/memory-metrics-sink.ts";
import { MemorySuiteFiles } from "../../adapters/outbound/memory/memory-suite-files.ts";
import { ScriptedLabelGateway } from "../../adapters/outbound/memory/scripted-label-gateway.ts";
import { ScriptedProcessRunner } from "../../adapters/outbound/memory/scripted-process-runner.ts";
import { NodeProcessRunner } from "../../adapters/outbound/node/node-process-runner.ts";
import { NodeSuiteFiles } from "../../adapters/outbound/node/node-suite-files.ts";
import type { CopyOutcome } from "../../domain/daily-suite/off-host.ts";
import { parseSettings } from "../../domain/daily-suite/settings.ts";
import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { describeDailyRunError } from "../ports/inbound/daily-run.ts";
import { CopyOffHost } from "./copy-off-host.ts";
import { FinishDailyRun } from "./finish-daily-run.ts";
import { WriteMetrics } from "./write-metrics.ts";
import { WriteRollups } from "./write-rollups.ts";

const THURSDAY = Date.UTC(2026, 11, 31, 9, 0, 0);
const SUNDAY = Date.UTC(2027, 0, 3, 9, 0, 0);
const ROOT = "/root";
const settingsWith = (values: Readonly<Record<string, string>>) => parseSettings(new Map(Object.entries(values))).unwrapOr(() => assert.fail("settings"));
const lines = (...rows: readonly object[]): string => rows.map((row) => `${JSON.stringify(row)}\n`).join("");

const STORE = {
  "/root/records/runs.jsonl": lines(
    { run: "20261222T090000Z", sha: "c0", pr: "", result: "pass", red: false, red_causes: [], tiers: [] },
    { run: "20261230T090000Z", sha: "c1", pr: "", result: "fail", red: true, red_causes: ["step-failed"], tiers: [] },
    { run: "20261231T060000Z", sha: "c1", pr: "", result: "pass", red: false, red_causes: [], tiers: ["local"] },
  ),
  "/root/records/steps.jsonl": lines({ run: "20261230T090000Z", sha: "c1", pr: "", tier: "offline", name: "unit", status: "fail", seconds: 5, detail: "" }),
  "/root/records/trials.jsonl": lines(
    { run: "20261231T060000Z", sha: "c1", pr: "", scenario: "demo", model: "qwen", arm: "candidate", case: "a", status: "ok", pass: true, scorer: "4", ref: "c1" },
    { run: "20261231T060000Z", sha: "c1", pr: "", scenario: "demo", model: "qwen", arm: "candidate", case: "a", status: "fail", pass: false, scorer: "4", ref: "c1" },
  ),
  "/root/usage.csv": "run,step,tokens\r\n20261230T090000Z,scenario-demo,700\r\n20261201T090000Z,scenario-demo,9\r\n",
  "/root/ledger.csv": "date,sha,skill_md_bytes,skill_md_lines,skills_markdown_bytes,cli_lib_ts_files,cli_lib_js_files,cli_lib_bytes,test_files,legacy_js_modules,ts_untyped_local_requires,ts_files_naming_claude\r\n2026-12-30,c1,1234,1,1,1,1,1,1,1,1,1\r\n",
  "/root/findings/latest.json": JSON.stringify({ findings: [{ class: "R" }] }),
};

const NO_PROCESSES = new ScriptedProcessRunner((command) => assert.fail(`${command.program} was started`));

// ---------------------------------------------------------------------------------------------
// The gauges
// ---------------------------------------------------------------------------------------------

test("the gauges are read out of the record store and left in the folder the settings name", async () => {
  const sink = new MemoryMetricsSink();
  const written = await new WriteMetrics(new MemorySuiteFiles(STORE), sink, new FixedClock(THURSDAY)).execute({ root: ROOT, folder: Maybe.some("/var/metrics/"), tokenCap: 5000, baseline: Maybe.nothing() });
  assert.equal(written.unwrapOr(() => Maybe.nothing<string>()).unwrapOr(""), "/var/metrics/faff-e2e.prom");
  const text = sink.published.get("/var/metrics/faff-e2e.prom") ?? "";
  for (const line of [
    'faff_e2e_last_run_red{cadence="daily"} 1',
    'faff_e2e_last_run_red_cause{cadence="daily",cause="step-failed"} 1',
    `faff_e2e_last_green_run_timestamp_seconds{cadence="daily"} ${Date.UTC(2026, 11, 22, 9) / 1000}`,
    'faff_e2e_last_run_red{cadence="local"} 0',
    'faff_e2e_scenario_last_pass_rate{scenario="demo",model="qwen"} 0.5',
    "faff_e2e_tokens_used_last_7_days 700",
    "faff_e2e_tokens_weekly_cap 5000",
    'faff_e2e_open_findings{class="R"} 1',
    'faff_e2e_ledger{counter="skill_md_bytes"} 1234',
  ]) {
    assert.equal(text.includes(`\n${line}\n`), true, line);
  }
  assert.equal(text.includes("faff_e2e_baseline_timestamp_seconds"), false);
});

test("with no folder set nothing is written", async () => {
  const sink = new MemoryMetricsSink();
  const written = await new WriteMetrics(new MemorySuiteFiles(STORE), sink, new FixedClock(THURSDAY)).execute({ root: ROOT, folder: Maybe.nothing(), tokenCap: 5000, baseline: Maybe.nothing() });
  assert.deepEqual([written.unwrapOr(() => Maybe.some("error")).isNothing(), sink.published.size], [true, 0]);
});

const RUN = "/root/runs/20261231T090000Z";
const GREEN_RUN = { [`${RUN}/steps.tsv`]: "setup\tfetch\tpass\t0\t0\noffline\tunit\tpass\t0\t5\n", [`${RUN}/unit.log`]: "# tests 3\n# pass 3\n# fail 0\n" };

const finishing = (now: number, files: Readonly<Record<string, string>>, run = RUN) => {
  const memory = new MemorySuiteFiles(files);
  const sink = new MemoryMetricsSink();
  const useCase = new FinishDailyRun({ files: memory, gateway: new ScriptedLabelGateway(() => Result.err({ kind: "http-status", status: 500 })), clock: new FixedClock(now), metrics: sink, processes: NO_PROCESSES });
  return { memory, sink, finish: async (settings: Readonly<Record<string, string>> = {}) => (await useCase.execute({ root: ROOT, run, settings: settingsWith(settings) })).unwrapOr((error) => assert.fail(describeDailyRunError(error))) };
};

test("finishing a run leaves the gauges, with the run that has just finished in them, and a baseline's time when one is named", async () => {
  const { memory, sink, finish } = finishing(THURSDAY, { ...GREEN_RUN, "/root/host/baselines/2026-12-27-abc.json": JSON.stringify({ sha: "abc" }) });
  const finished = await finish({ METRICS_DIR: "/var/metrics", BASELINE_FILE: "2026-12-27-abc.json" });
  assert.deepEqual([finished.red, finished.afterwards], [false, []]);
  const text = sink.published.get("/var/metrics/faff-e2e.prom") ?? "";
  assert.equal(text.includes(`faff_e2e_last_run_timestamp_seconds{cadence="daily"} ${THURSDAY / 1000}\n`), true);
  assert.equal(text.includes('faff_e2e_last_run_red{cadence="daily"} 0\n'), true);
  assert.equal(text.includes(`faff_e2e_baseline_timestamp_seconds ${Date.UTC(2026, 11, 27) / 1000}\n`), true);
  assert.match(memory.text(`${RUN}/records.log`), /\ngauges: written to \/var\/metrics\/faff-e2e\.prom\n/);
});

test("with METRICS_DIR not set a run leaves no gauges and says nothing of them", async () => {
  const { memory, sink, finish } = finishing(THURSDAY, GREEN_RUN);
  await finish();
  assert.deepEqual([sink.published.size, memory.text(`${RUN}/records.log`).includes("gauges")], [0, false]);
});

test("gauges that cannot be written are reported beside the run and never change its result", async () => {
  const { memory, sink, finish } = finishing(THURSDAY, GREEN_RUN);
  sink.missingFolders.add("/var/metrics");
  const finished = await finish({ METRICS_DIR: "/var/metrics" });
  assert.deepEqual([finished.red, finished.causes, finished.afterwards], [false, [], ["the gauges were not written: /var/metrics/faff-e2e.prom could not be written (no such folder)"]]);
  assert.equal(JSON.parse(memory.text(`${RUN}/summary.json`)).result, "pass");
});

// ---------------------------------------------------------------------------------------------
// The weekly roll-ups
// ---------------------------------------------------------------------------------------------

test("every week of the store is rolled up, and latest.md is the newest week's", async () => {
  const memory = new MemorySuiteFiles(STORE);
  const rolledUp = (await new WriteRollups(memory).execute({ root: ROOT })).unwrapOr((error) => assert.fail(describeDailyRunError(error)));
  assert.deepEqual(rolledUp, { folder: "/root/rollups", weeks: ["2026-W49", "2026-W52", "2026-W53"] });
  assert.deepEqual([...memory.files.keys()].filter((file) => file.startsWith("/root/rollups/")).toSorted(), ["2026-W49", "2026-W52", "2026-W53"].flatMap((week) => [`/root/rollups/${week}.json`, `/root/rollups/${week}.md`]).concat("/root/rollups/latest.md").toSorted());
  assert.equal(memory.text("/root/rollups/latest.md"), memory.text("/root/rollups/2026-W53.md"));
  assert.match(memory.text("/root/rollups/2026-W53.md"), /\| 2 \| 1 \| 1 \| 1 \| 1 \| 0 \|/);
  assert.equal(JSON.parse(memory.text("/root/rollups/2026-W53.json")).tokens.total, 700);
  const before = new Map(memory.files);
  await new WriteRollups(memory).execute({ root: ROOT });
  assert.deepEqual(new Map(memory.files), before);
  assert.deepEqual((await new WriteRollups(new MemorySuiteFiles()).execute({ root: ROOT })).unwrapOr(() => assert.fail("an empty store")).weeks, []);
});

test("a run against main writes the roll-ups on the weekly day, with its own rows in them, and on no other day", async () => {
  const sundayRun = "/root/runs/20270103T090000Z";
  const onTheDay = finishing(SUNDAY, { [`${sundayRun}/steps.tsv`]: GREEN_RUN[`${RUN}/steps.tsv`] }, sundayRun);
  await onTheDay.finish();
  assert.match(onTheDay.memory.text(`${sundayRun}/records.log`), /\nroll-ups: 1 week\(s\) written to \/root\/rollups\n/);
  assert.equal(JSON.parse(onTheDay.memory.text("/root/rollups/2026-W53.json")).runs.total, 1);
  const anotherDay = finishing(THURSDAY, GREEN_RUN);
  await anotherDay.finish();
  assert.deepEqual([anotherDay.memory.files.has("/root/rollups/latest.md"), anotherDay.memory.text(`${RUN}/records.log`).includes("roll-ups")], [false, false]);
  const moved = finishing(THURSDAY, GREEN_RUN);
  await moved.finish({ WEEKLY_DAY: "4" });
  assert.equal(moved.memory.files.has("/root/rollups/latest.md"), true);
  const pullRequest = "/root/runs/20270103T090000Z-pr7";
  const forAPullRequest = finishing(SUNDAY, { [`${pullRequest}/steps.tsv`]: GREEN_RUN[`${RUN}/steps.tsv`] }, pullRequest);
  await forAPullRequest.finish();
  assert.equal(forAPullRequest.memory.files.has("/root/rollups/latest.md"), false);
});

// ---------------------------------------------------------------------------------------------
// The off-host copy
// ---------------------------------------------------------------------------------------------

const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null", GIT_AUTHOR_NAME: "Scratch", GIT_AUTHOR_EMAIL: "scratch@example.invalid", GIT_COMMITTER_NAME: "Scratch", GIT_COMMITTER_EMAIL: "scratch@example.invalid" };
const git = (cwd: string, ...args: readonly string[]): string => execFileSync("git", args, { cwd, env: GIT_ENV, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

const PLANTED_KEY = `sk-ant-${"a1B2".repeat(6)}`;

/** A suite's root on disk with every kind of file a host holds, a bare repository to copy to, and the clone the launcher would have made. */
const host = (t: { after: (cleanup: () => void) => void }) => {
  const base = mkdtempSync(path.join(tmpdir(), "faff-e2e-offhost-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, "faff-e2e");
  const write = (name: string, text: string): void => {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), text);
  };
  for (const [name, text] of Object.entries(STORE)) write(name.slice("/root/".length), text);
  write("records/ingested.txt", "20261231T090000Z\n");
  write("history.csv", "run,sha,result\r\n");
  write("findings/latest.md", "# findings\n");
  write("rollups/2026-W53.md", "# roll-up\n");
  write("rollups/2026-W53.json", "{}\n");
  write("state/ledger.sha", "c1\n");
  write("suite.local.conf", "NOTIFY_CMD=true\n");
  write("local-models.env", `LOCAL_API_KEY=${PLANTED_KEY}\n`);
  write("runs/20261231T090000Z/summary.json", "{}\n");
  write("runs/20261231T090000Z/home/.claude.json", `{"token": "${PLANTED_KEY}"}\n`);
  write("runs/20261231T090000Z/unit.log", "log\n");
  const remote = path.join(base, "data.git");
  git(base, "init", "--quiet", "--bare", "--initial-branch=main", remote);
  git(base, "clone", "--quiet", remote, path.join(root, "offhost"));
  const copy = (changes: { readonly repository?: string; readonly path?: string } = {}) =>
    new CopyOffHost(new NodeSuiteFiles(), new NodeProcessRunner()).execute({ root, run: path.join(root, "runs", "20261231T090000Z"), repository: Maybe.some(changes.repository ?? remote), path: changes.path ?? "daily-suite/cilab" });
  const push = (): string => git(path.join(root, "offhost"), "push", "--quiet", "origin", "HEAD");
  return { root, remote, write, copy, push, pushed: (): readonly string[] => git(remote, "ls-tree", "-r", "--name-only", "HEAD").split("\n").filter((name) => name !== "") };
};

const kindOf = (outcome: Result<CopyOutcome, { readonly kind: string }>): string => outcome.match({ ok: (done) => done.kind, err: (error) => `error: ${error.kind}` });

const COPIED = ["findings/latest.json", "findings/latest.md", "history.csv", "ledger.csv", "records/runs.jsonl", "records/steps.jsonl", "records/trials.jsonl", "rollups/2026-W53.json", "rollups/2026-W53.md", "usage.csv"];

test("the copy commits the named files and nothing else, and a push takes them to the repository", async (t) => {
  const at = host(t);
  const copied = (await at.copy()).unwrapOr((error) => assert.fail(describeDailyRunError(error)));
  assert.deepEqual([copied.kind, copied.kind === "committed" && copied.files], ["committed", 10]);
  at.push();
  // No run folder, home folder, state mark, settings file or key file is among them.
  assert.deepEqual(at.pushed(), COPIED.map((name) => `daily-suite/cilab/${name}`));
  assert.equal(git(at.remote, "show", "HEAD:daily-suite/cilab/records/runs.jsonl"), readFileSync(path.join(at.root, "records/runs.jsonl"), "utf8").trim());
  assert.equal(git(at.remote, "log", "--all", "--patch").includes("sk-ant-"), false);
  assert.deepEqual([git(at.remote, "log", "-1", "--format=%an <%ae> %s"), git(at.remote, "log", "-1", "--format=%G?")], ["faff-e2e <faff-e2e@localhost> daily suite: 10 file(s) after run 20261231T090000Z", "N"]);
});

test("a copy with nothing new commits nothing, and a later run's rows make a second commit", async (t) => {
  const at = host(t);
  await at.copy();
  assert.equal(kindOf(await at.copy()), "unchanged");
  assert.equal(git(path.join(at.root, "offhost"), "rev-list", "--count", "HEAD"), "1");
  at.write("records/runs.jsonl", `${readFileSync(path.join(at.root, "records/runs.jsonl"), "utf8")}{"run": "20270101T090000Z"}\n`);
  assert.equal(kindOf(await at.copy()), "committed");
  at.push();
  assert.equal(git(at.remote, "rev-list", "--count", "HEAD"), "2");
  assert.match(git(at.remote, "show", "HEAD:daily-suite/cilab/records/runs.jsonl"), /20270101T090000Z/);
});

test("what the repository already holds is left alone, and only the copy's own folder is committed", async (t) => {
  const at = host(t);
  const clone = path.join(at.root, "offhost");
  writeFileSync(path.join(clone, "notes.md"), "kept\n");
  git(clone, "add", "notes.md");
  git(clone, "commit", "--quiet", "--message", "the operator's own file");
  writeFileSync(path.join(clone, "stray.txt"), "not the suite's\n");
  await at.copy({ path: "daily-suite" });
  at.push();
  assert.deepEqual(at.pushed(), [...COPIED.map((name) => `daily-suite/${name}`), "notes.md"]);
});

test("a file that holds what looks like a credential stops the copy before anything is written", async (t) => {
  const at = host(t);
  at.write("records/trials.jsonl", `{"run": "20261231T090000Z", "reason": "${PLANTED_KEY}"}\n`);
  const refused = await at.copy();
  assert.equal(refused.match({ ok: () => "", err: describeDailyRunError }), "records/trials.jsonl holds what looks like an Anthropic key, so nothing was copied");
  assert.equal(existsSync(path.join(at.root, "offhost", "daily-suite")), false);
  assert.equal(git(path.join(at.root, "offhost"), "status", "--porcelain"), "");
});

test("the copy is refused when the clone is missing, is of another repository, or the address holds a password", async (t) => {
  const at = host(t);
  assert.equal(kindOf(await at.copy({ repository: "https://user:hunter2@example.invalid/data.git" })), "error: off-host-address-holds-credential");
  const elsewhere = await at.copy({ repository: "git@example.invalid:someone/other.git" });
  assert.equal(elsewhere.match({ ok: () => "", err: describeDailyRunError }), `${at.root}/offhost is a clone of ${at.remote}, and OFFHOST_REPO names git@example.invalid:someone/other.git; move the clone away and the launcher makes a new one`);
  rmSync(path.join(at.root, "offhost"), { recursive: true, force: true });
  assert.equal(kindOf(await at.copy()), "error: off-host-clone-missing");
  assert.equal(existsSync(path.join(at.root, "offhost")), false);
});

test("with no repository named the copy is skipped, starts no program, and the run's log says so", async () => {
  const skipped = await new CopyOffHost(new MemorySuiteFiles(STORE), NO_PROCESSES).execute({ root: ROOT, run: RUN, repository: Maybe.nothing(), path: "daily-suite" });
  assert.equal(kindOf(skipped), "not-configured");
  const { memory, finish } = finishing(THURSDAY, GREEN_RUN);
  await finish();
  assert.match(memory.text(`${RUN}/records.log`), /\noff-host copy: skipped: not configured\n/);
});

test("a copy that cannot be made is reported beside the run and never changes its result", async () => {
  const memory = new MemorySuiteFiles(GREEN_RUN);
  const useCase = new FinishDailyRun({ files: memory, gateway: new ScriptedLabelGateway(() => Result.err({ kind: "http-status", status: 500 })), clock: new FixedClock(THURSDAY), metrics: new MemoryMetricsSink(), processes: NO_PROCESSES });
  const finished = (await useCase.execute({ root: ROOT, run: RUN, settings: settingsWith({ OFFHOST_REPO: "git@example.invalid:someone/data.git" }) })).unwrapOr((error) => assert.fail(describeDailyRunError(error)));
  assert.deepEqual([finished.red, finished.afterwards.length], [false, 1]);
  assert.match(finished.afterwards[0] ?? "", /^the off-host copy was not made: \/root\/offhost is not a clone of the repository/);
});
