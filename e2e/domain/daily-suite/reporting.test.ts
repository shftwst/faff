import assert from "node:assert/strict";
import { test } from "node:test";
import type { JsonObject } from "../json/shapes.ts";
import { jsonFile } from "../json/json-text.ts";
import { Maybe } from "../../kernel/maybe.ts";
import { parseBaseline } from "./baseline.ts";
import { labelRow } from "./labels.ts";
import { METRICS_FILE, METRIC_FAMILIES, type MetricsInputs, baselineTime, prometheusText, samples } from "./metrics.ts";
import { COMMIT_IDENTITY, COPIED_CSV, commitMessage, credentialIn, describeCopyOutcome, holdsCredential, isCopied } from "./off-host.ts";
import { cadenceOf, installedRuns, pooledGates, pooledRuns, pooledSteps, pooledTrials, tallyOf, usageRows } from "./pooled-records.ts";
import { RECORD_FIELDS, RECORD_STREAMS, type StepFiles, recordLine, runRows } from "./records.ts";
import { describeSettingsError, parseSettings } from "./settings.ts";
import { RED_CAUSES, stepCauses, summarise, summaryDocument } from "./summary.ts";

const NOW = Date.UTC(2026, 11, 31, 12, 0, 0);

// ---------------------------------------------------------------------------------------------
// The rows
// ---------------------------------------------------------------------------------------------

const TRIAL_RECORD = { model: "haiku", model_id: "claude-haiku", arm: "candidate", case: "a", repeat: 1, status: "ok", reason: "", pass_case: true, ok: true, requests: 4, input: 100, output: 20, seconds: 9, excerpt: "h", scorer: "4", mode: "single" };

const FULL_RUN = (): ReturnType<typeof runRows> => {
  const summary = {
    sha: "c1", result: "pass", red: false, red_causes: [], tiers: ["local"],
    steps: [{ tier: "scenarios", name: "scenario-demo", status: "pass", seconds: 5, detail: "measured" }, { tier: "waves", name: "wave-sequential", status: "warn", seconds: 9, detail: "1/2" }],
  };
  const files = new Map<string, StepFiles>([
    ["scenario-demo", { summary: Maybe.some<JsonObject>({ arms: { candidate: { commit: "c1", excerpt: "h" } } }), trials: [{ path: "runs/r/scenario-demo/trials/haiku/a/candidate-r1.json", record: TRIAL_RECORD }], workflow: Maybe.nothing() }],
    ["wave-sequential", { summary: Maybe.nothing(), trials: [], workflow: Maybe.some<JsonObject>({ checks: { queue: true, reviews: false }, could_not_score: ["reviews"] }) }],
  ]);
  return runRows("20261231T090000Z", summary, files);
};

test("the field lists hold every field a row is written with, so a query that names a listed field names a real one", () => {
  const rows = FULL_RUN();
  const written = (documents: readonly object[]): readonly string[] => [...new Set(documents.flatMap((document) => Object.keys(document)))].toSorted();
  assert.deepEqual(written([rows.run]), RECORD_FIELDS.runs.toSorted());
  assert.deepEqual(written(rows.steps), RECORD_FIELDS.steps.toSorted());
  assert.deepEqual(written(rows.trials), RECORD_FIELDS.trials.toSorted());
  assert.deepEqual(written(rows.checks), RECORD_FIELDS.checks.toSorted());
  assert.deepEqual(written([labelRow({ file: "f", run: "r" }, "tev", 0.9, 0.8)]), RECORD_FIELDS.labels.toSorted());
  assert.deepEqual(Object.keys(RECORD_FIELDS), [...RECORD_STREAMS]);
});

test("a run's row says which tiers the launcher asked for, and a summary from before that was kept gives a row without them", () => {
  const summary = summarise("20261231T090000Z", "c1", [], []);
  const withTiers = JSON.parse(jsonFile(summaryDocument(summary, stepCauses(summary), Maybe.some(["local"]))));
  assert.deepEqual(withTiers.tiers, ["local"]);
  assert.equal("tiers" in JSON.parse(jsonFile(summaryDocument(summary, stepCauses(summary), Maybe.nothing()))), false);
  assert.equal(recordLine(runRows("20261231T090000Z", withTiers, new Map()).run), '{"pr": "", "red": false, "red_causes": [], "result": "pass", "run": "20261231T090000Z", "sha": "c1", "tiers": ["local"]}\n');
  assert.equal("tiers" in runRows("r", { sha: "c1", result: "pass", steps: [] }, new Map()).run, false);
});

test("a run is of the local cadence only when the local tier alone was named", () => {
  assert.deepEqual([cadenceOf(Maybe.some(["local"])), cadenceOf(Maybe.some([])), cadenceOf(Maybe.some(["local", "ledger"])), cadenceOf(Maybe.some(["all"])), cadenceOf(Maybe.nothing())], ["local", "daily", "daily", "daily", "daily"]);
});

const run = (name: string, changes: Readonly<Record<string, unknown>> = {}): JsonObject => ({ run: name, sha: "c1", pr: "", result: "pass", red: false, red_causes: [], tiers: [], ...changes });
const step = (runName: string, name: string, status: string, pr = ""): JsonObject => ({ run: runName, sha: "c0", pr, tier: "offline", name, status, seconds: 1, detail: "" });
const trial = (runName: string, model: string, passed: boolean, changes: Readonly<Record<string, unknown>> = {}): JsonObject => ({ run: runName, sha: "c1", pr: "", scenario: "demo", model, arm: "candidate", case: "a", status: passed ? "ok" : "fail", pass: passed, scorer: "4", ref: "c1", ...changes });
const gate = (runName: string, check: string, changes: Readonly<Record<string, unknown>> = {}): JsonObject => ({ run: runName, sha: "c1", pr: "", step: "wave-sequential", check, passed: true, ...changes });

test("runs are pooled from runs.jsonl, and a run with step rows alone is read from them", () => {
  const steps = pooledSteps([step("20261220T090000Z", "unit", "pass"), step("20261220T090000Z", "lint", "timeout"), step("20261221T090000Z", "unit", "pass"), step("20261231T090000Z", "unit", "fail"), step("20261222T090000Z-pr4", "unit", "fail", "4"), step("no-time", "unit", "fail")]);
  const runs = pooledRuns([run("20261231T090000Z", { red: true, red_causes: ["scenario-pass-rate", "not-a-cause"], tiers: ["local"] }), run("20261230T090000Z-pr9", { pr: "9", red: true, red_causes: ["step-failed"] }), run("not-a-run")], steps);
  assert.deepEqual(runs.map((each) => [each.run, each.cadence, each.causes, each.fromSteps]), [
    ["20261220T090000Z", "daily", ["step-failed"], true],
    ["20261221T090000Z", "daily", [], true],
    ["20261231T090000Z", "local", ["scenario-pass-rate"], false],
  ]);
  assert.equal(runs[0]?.began, Date.UTC(2026, 11, 20, 9, 0, 0));
});

test("only trials at the commit under test are pooled, and a trial that did not run to a verdict is an error", () => {
  const trials = pooledTrials([trial("20261231T090000Z", "haiku", true), trial("20261231T090000Z", "haiku", false), trial("20261231T090000Z", "haiku", false, { status: "timeout" }), trial("20261231T090000Z", "haiku", true, { arm: "control" }), trial("20261231T090000Z-pr3", "haiku", true, { pr: "3" })]);
  assert.deepEqual(tallyOf(trials), { trials: 2, passed: 1, errors: 1 });
});

test("a gate that could not be scored is kept apart from one that failed, and a skipped installed step is not an installed run", () => {
  const gates = pooledGates([gate("20261231T090000Z", "queue"), gate("20261231T090000Z", "reviews", { passed: false }), gate("20261231T090000Z", "merge", { passed: false, unscorable: true }), gate("20261231T090000Z-pr3", "queue", { pr: "3" })]);
  assert.deepEqual(gates.map((each) => [each.check, each.outcome]), [["queue", "pass"], ["reviews", "fail"], ["merge", "unscorable"]]);
  const steps = pooledSteps([step("20261231T090000Z", "wave-sequential", "warn"), step("20261230T090000Z", "wave-sequential", "skipped"), step("20261231T090000Z", "unit", "pass")]);
  assert.deepEqual(installedRuns(steps).map((each) => [each.run, each.step, each.status]), [["20261231T090000Z", "wave-sequential", "warn"]]);
  assert.deepEqual(usageRows([new Map([["run", "20261231T090000Z-pr3"], ["step", "wave-sequential"], ["tokens", "90"]]), new Map([["run", "x"], ["tokens", "1"]]), new Map([["run", "20261231T090000Z"], ["tokens", "many"]])]).map((row) => [row.step, row.tokens]), [["wave-sequential", 90]]);
});

// ---------------------------------------------------------------------------------------------
// The gauges
// ---------------------------------------------------------------------------------------------

const INPUTS = (): MetricsInputs => {
  const steps = pooledSteps([]);
  return {
    now: NOW,
    runs: pooledRuns(
      [
        run("20261229T090000Z"),
        run("20261230T090000Z", { red: true, red_causes: ["step-failed", "scenario-pass-rate"] }),
        run("20261231T060000Z", { tiers: ["local"] }),
        run("20261231T090000Z", { red: true, red_causes: ["scenario-pass-rate"] }),
      ],
      steps,
    ),
    trials: pooledTrials([
      trial("20261230T090000Z", "haiku", true),
      trial("20261231T090000Z", "haiku", true),
      trial("20261231T090000Z", "haiku", false),
      trial("20261231T090000Z", "haiku", false, { status: "error" }),
      trial("20261231T060000Z", "qwen", false),
      trial("20261231T060000Z", "deepseek", true),
      trial("20261201T090000Z", "retired", true),
    ]),
    gates: pooledGates([gate("20261220T090000Z", "queue", { passed: false }), gate("20261227T090000Z", "queue"), gate("20261227T090000Z", "reviews", { passed: false }), gate("20261227T090000Z", "merge", { passed: false, unscorable: true })]),
    tokensUsed: 1200,
    tokenCap: 80_000_000,
    findings: Maybe.some<JsonObject>({ findings: [{ class: "C" }, { class: "B" }, { class: "B" }] }),
    baselineAt: Maybe.some(Date.UTC(2026, 11, 27)),
    ledger: Maybe.some({ skill_md_bytes: 1000, skill_md_lines: 10, skills_markdown_bytes: 2000, cli_lib_ts_files: 3, cli_lib_js_files: 4, cli_lib_bytes: 5000, test_files: 6, legacy_js_modules: 7, ts_untyped_local_requires: 8, ts_files_naming_claude: 9 }),
  };
};

const valueOf = (text: string, series: string): string => text.split("\n").find((line) => line.startsWith(`${series} `))?.slice(series.length + 1) ?? "absent";

test("the gauges say when each cadence last ran and was last green, and why its newest run is red", () => {
  const text = prometheusText(samples(INPUTS()));
  assert.equal(valueOf(text, "faff_e2e_written_timestamp_seconds"), String(NOW / 1000));
  assert.equal(valueOf(text, 'faff_e2e_last_run_timestamp_seconds{cadence="daily"}'), String(Date.UTC(2026, 11, 31, 9) / 1000));
  assert.equal(valueOf(text, 'faff_e2e_last_green_run_timestamp_seconds{cadence="daily"}'), String(Date.UTC(2026, 11, 29, 9) / 1000));
  assert.equal(valueOf(text, 'faff_e2e_last_run_timestamp_seconds{cadence="local"}'), String(Date.UTC(2026, 11, 31, 6) / 1000));
  assert.deepEqual([valueOf(text, 'faff_e2e_last_run_red{cadence="daily"}'), valueOf(text, 'faff_e2e_last_run_red{cadence="local"}')], ["1", "0"]);
  assert.deepEqual(RED_CAUSES.map((cause) => valueOf(text, `faff_e2e_last_run_red_cause{cadence="daily",cause="${cause}"}`)), ["0", "0", "0", "0", "1"]);
  assert.deepEqual([valueOf(text, 'faff_e2e_last_run_trials{cadence="daily"}'), valueOf(text, 'faff_e2e_last_run_trials{cadence="local"}')], ["3", "2"]);
});

test("a pass rate is the newest run's for each scenario and model, each model apart, and a model not run for two weeks is left out", () => {
  const text = prometheusText(samples(INPUTS()));
  assert.equal(valueOf(text, 'faff_e2e_scenario_last_pass_rate{scenario="demo",model="haiku"}'), "0.5");
  assert.deepEqual([valueOf(text, 'faff_e2e_scenario_last_trials{scenario="demo",model="haiku"}'), valueOf(text, 'faff_e2e_scenario_last_trial_errors{scenario="demo",model="haiku"}')], ["2", "1"]);
  assert.deepEqual([valueOf(text, 'faff_e2e_scenario_last_pass_rate{scenario="demo",model="qwen"}'), valueOf(text, 'faff_e2e_scenario_last_pass_rate{scenario="demo",model="deepseek"}')], ["0", "1"]);
  assert.equal(valueOf(text, 'faff_e2e_scenario_last_run_timestamp_seconds{scenario="demo",model="qwen"}'), String(Date.UTC(2026, 11, 31, 6) / 1000));
  assert.equal(text.includes("retired"), false);
  // Every trial of the one run ended in an error: there is no rate to give, and the errors are still counted.
  const broken = prometheusText(samples({ ...INPUTS(), trials: pooledTrials([trial("20261231T090000Z", "haiku", false, { status: "error" })]) }));
  assert.deepEqual([valueOf(broken, 'faff_e2e_scenario_last_pass_rate{scenario="demo",model="haiku"}'), valueOf(broken, 'faff_e2e_scenario_last_trial_errors{scenario="demo",model="haiku"}')], ["absent", "1"]);
});

test("the gauges carry the installed run's gates, the tokens against the cap, the findings by class, the baseline's time and the ledger", () => {
  const text = prometheusText(samples(INPUTS()));
  assert.equal(valueOf(text, 'faff_e2e_installed_last_run_timestamp_seconds{mode="sequential"}'), String(Date.UTC(2026, 11, 27, 9) / 1000));
  assert.deepEqual(["pass", "fail", "unscorable"].map((outcome) => valueOf(text, `faff_e2e_installed_last_gates{mode="sequential",outcome="${outcome}"}`)), ["1", "1", "1"]);
  assert.deepEqual([valueOf(text, "faff_e2e_tokens_used_last_7_days"), valueOf(text, "faff_e2e_tokens_weekly_cap")], ["1200", "80000000"]);
  assert.deepEqual(["R", "C", "B", "D"].map((cls) => valueOf(text, `faff_e2e_open_findings{class="${cls}"}`)), ["0", "1", "2", "0"]);
  assert.equal(valueOf(text, "faff_e2e_baseline_timestamp_seconds"), String(Date.UTC(2026, 11, 27) / 1000));
  assert.deepEqual([valueOf(text, 'faff_e2e_ledger{counter="skill_md_bytes"}'), valueOf(text, 'faff_e2e_ledger{counter="legacy_js_modules"}')], ["1000", "7"]);
});

test("a gauge whose source is absent is left out, never written as zero", () => {
  const text = prometheusText(samples({ ...INPUTS(), runs: [], trials: [], gates: [], findings: Maybe.nothing(), baselineAt: Maybe.nothing(), ledger: Maybe.nothing() }));
  assert.deepEqual(text.split("\n").filter((line) => line !== "" && !line.startsWith("#")).map((line) => line.split(" ")[0]), ["faff_e2e_written_timestamp_seconds", "faff_e2e_tokens_used_last_7_days", "faff_e2e_tokens_weekly_cap"]);
});

test("the text is what a textfile collector reads: one help and one type line for each family, known names and labels, and escaped label values", () => {
  const all = samples(INPUTS());
  const text = prometheusText(all);
  const families = new Map(METRIC_FAMILIES.map((family) => [family.name, family]));
  for (const each of all) assert.deepEqual(each.labels.map(([name]) => name), families.get(each.name)?.labels, each.name);
  assert.equal(METRIC_FAMILIES.every((family) => /^faff_e2e_[a-z0-9_]+$/.test(family.name) && family.help !== ""), true);
  for (const family of METRIC_FAMILIES) assert.deepEqual([text.split(`# HELP ${family.name} `).length, text.split(`# TYPE ${family.name} gauge\n`).length], [2, 2], family.name);
  const sample = /^[a-z_0-9]+(\{[a-z_]+="(?:[^"\\\n]|\\["\\n])*"(,[a-z_]+="(?:[^"\\\n]|\\["\\n])*")*\})? -?[0-9.e+-]+$/;
  assert.deepEqual(text.split("\n").filter((line) => line !== "" && !line.startsWith("#") && !sample.test(line)), []);
  assert.equal(text.endsWith("\n"), true);
  const odd = prometheusText([{ name: "faff_e2e_ledger", labels: [["counter", 'a"b\\c\nd']], value: 1 }, { name: "faff_e2e_ledger", labels: [["counter", "x"]], value: Number.NaN }]);
  assert.equal(odd.split("\n")[2], 'faff_e2e_ledger{counter="a\\"b\\\\c\\nd"} 1');
  assert.equal(odd.includes("NaN"), false);
  assert.equal(METRICS_FILE.endsWith(".prom"), true);
});

test("a baseline's time is its newest run's, and the day in its file name when it names no run", () => {
  const captured = parseBaseline({ sha: "c1", runs: ["20261226T090000Z", "20261227T093000Z", "odd"] });
  assert.equal(baselineTime("2026-12-01-abc.json", captured).unwrapOr(0), Date.UTC(2026, 11, 27, 9, 30));
  assert.equal(baselineTime("2026-12-27-0e864dbc9-pr-sizes-only.json", parseBaseline({ sha: "c1" })).unwrapOr(0), Date.UTC(2026, 11, 27));
  assert.equal(baselineTime("base.json", parseBaseline({})).isNothing(), true);
});

// ---------------------------------------------------------------------------------------------
// The settings and the off-host copy's rules
// ---------------------------------------------------------------------------------------------

const settings = (values: Readonly<Record<string, string>>) => parseSettings(new Map(Object.entries(values)));

test("the gauges and the off-host copy are off until they are set", () => {
  const off = settings({}).unwrapOr(() => assert.fail("the defaults did not parse"));
  assert.deepEqual([off.metricsFolder.isNothing(), off.offHostRepository.isNothing(), off.offHostPath], [true, true, "daily-suite"]);
  const on = settings({ METRICS_DIR: " /var/lib/metrics ", OFFHOST_REPO: "git@github.com:someone/data.git", OFFHOST_PATH: "daily-suite/cilab" }).unwrapOr(() => assert.fail("did not parse"));
  assert.deepEqual([on.metricsFolder.unwrapOr(""), on.offHostRepository.unwrapOr(""), on.offHostPath], ["/var/lib/metrics", "git@github.com:someone/data.git", "daily-suite/cilab"]);
  for (const path of ["../elsewhere", "/absolute", "a//b", ".git/hooks", "a/.hidden", "a/../b"]) {
    assert.equal(settings({ OFFHOST_PATH: path }).match({ ok: () => "parsed", err: describeSettingsError }), `OFFHOST_PATH takes a folder inside the repository, such as daily-suite/cilab, not "${path}"`);
  }
});

test("the copy takes the record files, the csv files, the findings and the roll-ups, and nothing else", () => {
  const taken = ["records/runs.jsonl", "records/steps.jsonl", "records/checks.jsonl", "records/trials.jsonl", "records/labels.jsonl", ...COPIED_CSV, "findings/latest.md", "findings/latest.json", "findings/2026-W53.md", "findings/state.json", "rollups/2026-W53.json", "rollups/latest.md"];
  assert.deepEqual(taken.filter((path) => !isCopied(path)), []);
  const left = [
    "runs/20261231T090000Z/summary.json", "runs/20261231T090000Z/home/.claude.json", "latest/summary.md", "suite.local.conf", "local-models.env", "worklab-ca.crt", ".lock",
    "state/ledger.sha", "records/ingested.txt", "records/other.jsonl", "records/deeper/runs.jsonl", "findings/deeper/x.md", "findings/notes.txt", "rollups/.hidden.md", "offhost/.git/config",
    "host/suite.conf", "repo/.git/config", "work/suite/e2e/run.ts", "history.csv.bak", "records", "findings", "", "../records/runs.jsonl", "records/../suite.local.conf",
  ];
  assert.deepEqual(left.filter(isCopied), []);
});

test("text with the shape of a credential is told from a row, and an address with a password in it from one without", () => {
  const row = '{"case": "a", "prose": "0e864dbc9a3f", "reason": "wrote_nothing", "run": "20261231T090000Z", "sha": "0e864dbc91c1f0e8a9d0"}';
  assert.equal(credentialIn(row).isNothing(), true);
  const shapes: readonly (readonly [string, string])[] = [
    ["an Anthropic key", `sk-ant-${"a1B2".repeat(6)}`],
    ["a GitHub token", `ghp_${"a1B2".repeat(9)}`],
    ["a GitHub token", `github_pat_${"a1B2_".repeat(8)}`],
    ["an OpenRouter key", `sk-or-v1-${"a1b2".repeat(8)}`],
    ["a private key", "-----BEGIN OPENSSH PRIVATE KEY-----"],
    ["a bearer token", `Authorization: Bearer ${"a1B2".repeat(8)}`],
  ];
  for (const [name, text] of shapes) assert.equal(credentialIn(`${row}\n{"said": "${text}"}`).unwrapOr("none"), name);
  assert.deepEqual(["https://user:hunter2@example.org/data.git", "https://x-access-token:abc@github.com/a/b.git"].map(holdsCredential), [true, true]);
  assert.deepEqual(["git@github.com:someone/data.git", "ssh://git@github.com/someone/data.git", "https://github.com/someone/data.git", "/srv/git/data.git"].map(holdsCredential), [false, false, false, false]);
});

test("a copy is committed as the suite, unsigned, and says in one line how it ended", () => {
  assert.deepEqual(COMMIT_IDENTITY, ["-c", "user.name=faff-e2e", "-c", "user.email=faff-e2e@localhost", "-c", "commit.gpgsign=false"]);
  assert.equal(commitMessage("20261231T090000Z", 12), "daily suite: 12 file(s) after run 20261231T090000Z");
  assert.equal(describeCopyOutcome({ kind: "not-configured" }), "off-host copy: skipped: not configured");
  assert.equal(describeCopyOutcome({ kind: "unchanged", files: 9 }), "off-host copy: 9 file(s) copied, nothing new to commit");
  assert.equal(describeCopyOutcome({ kind: "committed", files: 9, commit: "0123456789abcdef" }), "off-host copy: 9 file(s) copied and committed as 012345678; the launcher pushes it");
});
