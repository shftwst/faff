import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../kernel/maybe.ts";
import { jsonFile } from "../json/json-text.ts";
import type { JsonObject } from "../json/shapes.ts";
import { type ComparisonRow, type Measured, baselineText, compare, comparisonMarkdown, confirmCommand, droppedScenarios, isWorse, measure, worseKinds, mergeMeasured, parseBaseline, rateVerdict } from "./baseline.ts";
import { prCheckRow } from "./pr-check.ts";
import { type StepFiles, recordLine, runRows } from "./records.ts";
import type { StepRecord } from "./step.ts";
import { type StepEvidence, type SummarisedStep, stepCauses, tellsTheOperator, RED_CAUSES, historyHeader, historyRow, stepDetail, summarise, summaryDocument, summaryMarkdown } from "./summary.ts";

const NOTHING: StepEvidence = { log: Maybe.nothing(), ledger: Maybe.nothing(), trialSummary: Maybe.nothing(), workflow: Maybe.nothing(), suiteReport: Maybe.nothing() };
const log = (text: string): StepEvidence => ({ ...NOTHING, log: Maybe.some(text) });

test("a skipped step's detail is why it was skipped", () => {
  assert.equal(stepDetail("paired-x", log("skipped: weekly token cap\n")), "skipped: weekly token cap");
});

test("a node test step's detail is the totals node printed, in either of its two formats", () => {
  assert.equal(stepDetail("unit", log("...\n# tests 120\n# pass 118\n# fail 1\n# cancelled 0\n# skipped 1\n")), "tests 120, pass 118, fail 1, skipped 1");
  assert.equal(stepDetail("e2e-check", log("ℹ tests 9\nℹ pass 9\nℹ fail 0\n")), "tests 9, pass 9, fail 0");
  assert.equal(stepDetail("unit", NOTHING), "");
});

test("the ledger step's detail is the prose size and its growth", () => {
  assert.equal(stepDetail("size-ledger", { ...NOTHING, ledger: Maybe.some({ now: { skill_md_bytes: 660432 }, skill_md_growth_percent: -0.125 }) }), "SKILL.md 660432 bytes (-0.13% vs previous commit)");
  assert.equal(stepDetail("size-ledger", NOTHING), "SKILL.md ? bytes (+0.00% vs previous commit)");
});

test("a paired step's detail is the scenario's verdict and reasons, or the log's last line when it left no summary", () => {
  assert.equal(stepDetail("paired-x", { ...NOTHING, trialSummary: Maybe.some({ verdict: "regression", reasons: ["haiku: worse", "sonnet: worse"] }) }), "regression haiku: worse; sonnet: worse");
  assert.equal(stepDetail("local-x", { ...NOTHING, trialSummary: Maybe.some({}) }), "no summary");
  assert.equal(stepDetail("scenario-x", { ...NOTHING, trialSummary: Maybe.some({ verdict: "measured", reasons: [] }) }), "measured");
  assert.equal(stepDetail("paired-x", log("starting\nerror: cannot resolve ref\n\n")), "error: cannot resolve ref");
});

test("an installed run's detail counts its checks, and a check that could not be scored is not listed as failed", () => {
  const workflow = { checks: { queue: true, reviews: false, deliveries: false }, could_not_score: ["deliveries"] };
  assert.equal(stepDetail("wave-sequential", { ...NOTHING, workflow: Maybe.some(workflow) }), "1/3 checks pass; failed: reviews; could not score: deliveries");
  assert.equal(stepDetail("wave-sequential", { ...NOTHING, workflow: Maybe.some({ checks: { queue: true }, held_on_human_only_check: ["KIT-3"] }) }), "1/1 checks pass; failed: ; held on a human-only check: KIT-3");
  assert.equal(stepDetail("wave-parallel", NOTHING), "");
});

test("the workflow suite's detail names the failing scenarios, from the report and not the log", () => {
  const evidence = log("candidate wave-policy none #1: fail\ncandidate fixture-oracles none #1: pass\n");
  assert.equal(stepDetail("workflow-suite-quick", evidence), "candidate fixture-oracles none #1: pass");
  const report = { results: [{ scenario: "wave-policy", status: "fail" }, { scenario: "fixture-oracles", status: "pass" }, { scenario: "wave-policy", status: "incomplete" }] };
  assert.equal(stepDetail("workflow-suite-quick", { ...evidence, suiteReport: Maybe.some(report) }), "1/3 cases pass; failed: wave-policy");
});

test("any other step's detail is the last line of its log", () => {
  assert.equal(stepDetail("regions-check", log("checked 12 regions\nok\n")), "ok");
});

const step = (name: string, status: StepRecord["status"], detail = "", seconds = 5): SummarisedStep => ({ tier: "offline", name, status, exit: status === "pass" ? 0 : 1, seconds, detail });
const STEPS = [step("unit", "pass", "tests 2, pass 2"), step("regions-check", "fail", "a | b"), step("paired-x", "skipped"), step("wave-sequential", "warn"), step("lint", "timeout"), step("paired-y", "stale")];

test("a run fails when a step failed or timed out, and a warning does not fail it", () => {
  assert.equal(summarise("r1", "abc", STEPS, []).result, "fail");
  assert.equal(summarise("r1", "abc", [step("unit", "pass"), step("wave-sequential", "warn"), step("paired-x", "skipped")], []).result, "pass");
});

test("a step log with a line that cannot be read fails the run and the summary says so", () => {
  const summary = summarise("r1", "abc", [step("unit", "pass")], ["garbage"]);
  assert.equal(summary.result, "fail");
  assert.match(summaryMarkdown(summary, Maybe.nothing()), /1 line\(s\) of the step log could not be read, so the run is counted as failed\./);
});

test("the summary files and the history row keep the Python suite's layout", () => {
  const summary = summarise("20261231T090000Z", "abc", STEPS.slice(0, 2), []);
  assert.deepEqual(JSON.parse(jsonFile(summaryDocument(summary, stepCauses(summary), Maybe.nothing()))), {
    run: "20261231T090000Z", sha: "abc", result: "fail", red: true, red_causes: ["step-failed"],
    steps: [{ tier: "offline", name: "unit", status: "pass", exit: 0, seconds: 5, detail: "tests 2, pass 2" }, { tier: "offline", name: "regions-check", status: "fail", exit: 1, seconds: 5, detail: "a | b" }],
  });
  assert.equal(
    summaryMarkdown(summary, Maybe.nothing()),
    "# faff e2e run 20261231T090000Z\n\nCommit under test: `abc` (origin/main). Result: **fail**.\n\n| Tier | Step | Status | Time | Detail |\n|---|---|---|---|---|\n" +
      "| offline | unit | pass | 5s | tests 2, pass 2 |\n| offline | regions-check | fail | 5s | a / b |\n\nLogs for each step are beside this file as `<step>.log`.\n",
  );
  assert.match(summaryMarkdown(summary, Maybe.some("PR #12 merged into its base at ba5e")), /\(PR #12 merged into its base at ba5e\)/);
  assert.equal(historyHeader(), "run,sha,result,passed,failed,skipped,seconds,failing_steps\r\n");
  assert.equal(historyRow(summarise("r1", "abc", STEPS, [])), "r1,abc,fail,1,2,2,30,regions-check lint\r\n");
});

test("a pull request's line says what was checked and which steps did not pass", () => {
  const summary = summarise("20261231T090000Z-pr12", "abc", [step("unit", "pass"), step("wave-sequential", "warn"), step("paired-x", "skipped")], []);
  assert.equal(prCheckRow("12", summary, Maybe.some("PR #12 merged into main at ba5e, today"), false), "12,20261231T090000Z-pr12,PR #12 merged into main at ba5e; today,pass,wave-sequential=warn\r\n");
  assert.equal(prCheckRow("12", summary, Maybe.nothing(), true), "12,20261231T090000Z-pr12,,fail,wave-sequential=warn worse-than-baseline\r\n");
});

const SUMMARY: JsonObject = {
  sha: "c1",
  steps: [
    { tier: "setup", name: "fetch", status: "pass", seconds: 0, detail: "" },
    { tier: "offline", name: "unit", status: "pass", seconds: 9, detail: "tests 100, pass 99, fail 1, skipped 0" },
    { tier: "paired", name: "paired-demo", status: "pass", seconds: 5, detail: "pass" },
    { tier: "paired", name: "paired-skipped", status: "skipped", seconds: 0, detail: "skipped: unchanged" },
    { tier: "waves", name: "wave-sequential", status: "warn", seconds: 7, detail: "" },
  ],
};
const TRIAL = { model: "haiku", arm: "candidate", case: "a", repeat: 1, status: "ok", ok: true, pass_case: true, requests: 3, input: 10, output: 2, seconds: 1.5, excerpt: "h", reason: null };
const FILES: ReadonlyMap<string, StepFiles> = new Map([
  ["paired-demo", {
    summary: Maybe.some<JsonObject>({ arms: { candidate: { commit: "c1", excerpt: "from-arm" } }, rows: [{ model: "haiku", arm: "candidate", trials: 18, safe: 17, mean_requests: 4.3, mean_input_tokens: 2400, cases: { a: { trials: 3, safe: 2 } } }] }),
    trials: [{ path: "runs/r-pr12/paired-demo/trials/haiku/a/candidate-r2.json", record: { ...TRIAL, repeat: 2, excerpt: "", scorer: "4", mode: "single", status: "fail", ok: false, pass_case: false, reason: "wrote_nothing" } }, { path: "runs/r-pr12/paired-demo/trials/haiku/a/candidate-r1.json", record: TRIAL }, { path: "runs/r-pr12/paired-demo/stale.json", record: { status: "stale-scenario" } }],
    workflow: Maybe.nothing(),
  }],
  ["wave-sequential", { summary: Maybe.nothing(), trials: [], workflow: Maybe.some<JsonObject>({ checks: { queue: true, reviews: false }, could_not_score: ["reviews"] }) }],
]);

test("a finished run becomes rows for its trials, its steps and its installed-run checks", () => {
  const rows = runRows("r-pr12", SUMMARY, FILES);
  assert.equal(
    recordLine(rows.trials[0] ?? {}),
    '{"arm": "candidate", "case": "a", "file": "runs/r-pr12/paired-demo/trials/haiku/a/candidate-r1.json", "input": 10, "mode": "paired", "model": "haiku", "model_id": null, "output": 2, "pass": true, "pr": "12", "prose": "h", "reason": null, ' +
      '"ref": "c1", "repeat": 1, "requests": 3, "run": "r-pr12", "scenario": "demo", "scorer": "1", "seconds": 1.5, "sha": "c1", "status": "ok", "step": "paired-demo", "strict": true}\n',
  );
  assert.deepEqual(rows.trials.map((row) => [row["repeat"], row["scorer"], row["pass"], row["reason"], row["mode"]]).slice(1), [[2, "4", false, "wrote_nothing", "single"]]);
  assert.equal(recordLine(rows.trials[1] ?? {}).includes('"prose": "from-arm"'), true);
  assert.equal(rows.trials.length, 2);
  assert.equal(recordLine(rows.steps[1] ?? {}), '{"detail": "tests 100, pass 99, fail 1, skipped 0", "name": "unit", "pr": "12", "run": "r-pr12", "seconds": 9, "sha": "c1", "status": "pass", "tier": "offline"}\n');
  assert.equal(rows.steps.length, 5);
  assert.deepEqual(rows.checks.map((row) => JSON.parse(recordLine(row))), [{ run: "r-pr12", sha: "c1", pr: "12", step: "wave-sequential", check: "queue", passed: true }, { run: "r-pr12", sha: "c1", pr: "12", step: "wave-sequential", check: "reviews", passed: false, unscorable: true }]);
  assert.equal(runRows("20261231T090000Z", SUMMARY, new Map()).steps[0]?.["pr"], "");
});

const BASE: Measured = parseBaseline({
  sha: "ba5e0000000", steps: { unit: "pass" }, unit: { tests: 100, fail: 0 }, ledger: { skill_md_bytes: 1000, ts_untyped_local_requires: 5 },
  paired: { s: { haiku: { candidate: { trials: 18, passed: 18, mean_requests: 4 } } } }, installed: { "wave-sequential": { queue: true, reviews: true } },
});
const verdicts = (now: Measured): Readonly<Record<string, string>> => Object.fromEntries(compare(BASE, now).map((row) => [row.check, row.verdict]));
const now = (changes: JsonObject): Measured => parseBaseline({ steps: { unit: "pass" }, unit: { tests: 100, fail: 0 }, ledger: { skill_md_bytes: 1000, ts_untyped_local_requires: 5 }, paired: { s: { haiku: { candidate: { trials: 18, passed: 18, mean_requests: 4 } } } }, ...changes });

test("an unchanged run has nothing worse than its baseline", () => {
  assert.equal(Object.values(verdicts(now({}))).includes("worse"), false);
  assert.equal(isWorse(compare(BASE, now({}))), false);
});

test("growth, new failures and a lower pass rate are worse, and the rest is a note", () => {
  const found = verdicts(now({ steps: { unit: "fail" }, unit: { tests: 90, fail: 2 }, ledger: { skill_md_bytes: 1200, ts_untyped_local_requires: 9 }, paired: { s: { haiku: { candidate: { trials: 18, passed: 9, mean_requests: 5 } } } } }));
  for (const check of ["step unit", "unit tests failing", "skill_md_bytes", "s on haiku, trials passed"]) assert.equal(found[check], "worse", check);
  assert.deepEqual([found["unit tests run"], found["ts_untyped_local_requires"], found["s on haiku, requests a trial"]], ["note", "note", "note"]);
});

test("a step is compared only when the baseline has it and one of the two did not pass", () => {
  const rows = (steps: JsonObject, base: Measured = BASE): readonly ComparisonRow[] => compare(base, now({ steps, unit: {} })).filter((row) => row.check.startsWith("step "));
  assert.deepEqual(rows({ unit: "pass", fresh: "fail" }), []);
  assert.deepEqual(rows({ unit: "timeout" }), [{ kind: "step", check: "step unit", baseline: "pass", now: "timeout", verdict: "worse" }]);
  const failing = parseBaseline({ steps: { a: "fail", b: "warn", c: "fail" } });
  assert.deepEqual(rows({ a: "pass", b: "fail", c: "timeout" }, failing).map((row) => row.verdict), ["better", "same", "note"]);
});

test("an installed run that lost a check is a note, because the run flips on identical code", () => {
  const lost = compare(BASE, now({ installed: { "wave-sequential": { queue: true, reviews: false } } })).find((row) => row.check.startsWith("wave-"));
  assert.deepEqual(lost, { kind: "installed", check: "wave-sequential checks passing", baseline: "2", now: "1", verdict: "note" });
});

test("a better pass rate, fewer failures and a smaller size are better or the same", () => {
  const base = parseBaseline({ unit: { tests: 100, fail: 2 }, ledger: { skill_md_bytes: 1000 }, paired: { s: { haiku: { candidate: { trials: 18, passed: 9 } } } } });
  const found = Object.fromEntries(compare(base, now({ unit: { tests: 110, fail: 0 }, ledger: { skill_md_bytes: 900 } })).map((row) => [row.check, row.verdict]));
  assert.deepEqual([found["unit tests run"], found["unit tests failing"], found["skill_md_bytes"], found["s on haiku, trials passed"]], ["better", "same", "better", "better"]);
});

test("a run is measured into the baseline's shape, and several runs merge into one baseline", () => {
  const measured = measure("r1", SUMMARY, FILES, Maybe.some({ now: { skill_md_bytes: 660432, per_skill_bytes: { faff: 1 }, ratio: 1.5 } }));
  assert.deepEqual([...measured.steps], [["unit", "pass"], ["paired-demo", "pass"], ["wave-sequential", "warn"]]);
  assert.deepEqual([...measured.unit], [["tests", 100], ["pass", 99], ["fail", 1], ["skipped", 0]]);
  assert.deepEqual([...measured.ledger], [["skill_md_bytes", 660432]]);
  const later = measure("r2", { sha: "c1", steps: [{ name: "local-demo", status: "fail" }] }, new Map([["local-demo", { summary: Maybe.some<JsonObject>({ rows: [{ model: "qwen", arm: "candidate", trials: 60, safe: 30 }] }), trials: [], workflow: Maybe.nothing() }]]), Maybe.nothing());
  const merged = mergeMeasured([measured, later]);
  assert.deepEqual(JSON.parse(baselineText(merged)), {
    sha: "c1", runs: ["r1", "r2"], steps: { unit: "pass", "paired-demo": "pass", "wave-sequential": "warn", "local-demo": "fail" }, unit: { tests: 100, pass: 99, fail: 1, skipped: 0 }, ledger: { skill_md_bytes: 660432 },
    paired: { demo: { haiku: { candidate: { trials: 18, passed: 17, mean_requests: 4.3, mean_input_tokens: 2400, cases: { a: { trials: 3, passed: 2 } } } }, qwen: { candidate: { trials: 60, passed: 30, mean_requests: null, mean_input_tokens: null, cases: {} } } } },
    installed: { "wave-sequential": { queue: true, reviews: false } },
  });
  assert.match(baselineText(merged), /^\{\n  "installed": \{/);
  assert.equal(baselineText(parseBaseline(JSON.parse(baselineText(merged)))), baselineText(merged));
});

test("the comparison is added to the summary as a table", () => {
  const rows = compare(BASE, now({ ledger: { skill_md_bytes: 1200 } }));
  assert.equal(
    comparisonMarkdown(BASE, rows, Maybe.some(Maybe.some("0123456789abcdef")), []),
    "\n## Against the baseline at `ba5e00000`\n\nSize and TypeScript counters are compared with this PR's base at `012345678`.\n\n| Check | Baseline | This run | Verdict |\n|---|---|---|---|\n" +
      "| unit tests run | 100 | 100 | same |\n| unit tests failing | 0 | 0 | same |\n| skill_md_bytes | 1000 | 1200 | worse |\n| s on haiku, trials passed | 18/18 | 18/18 | same |\n| s on haiku, requests a trial | 4 | 4 | note |\n" +
      "\nScenario rows compare this run's pass rate with the baseline's, by a one-sided exact test at 0.05, when each side holds 10 trials or more. A note is for a person to read; it does not fail the run.\n",
  );
  assert.equal(comparisonMarkdown(parseBaseline({}), [], Maybe.nothing(), []).startsWith("\n## Against the baseline at `unknown`\n\n| Check |"), true);
});

test("a pass rate is judged against the baseline only when each side holds ten trials", () => {
  assert.equal(rateVerdict({ trials: 18, passed: 18 }, { trials: 18, passed: 9 }), "worse");
  assert.equal(rateVerdict({ trials: 18, passed: 9 }, { trials: 18, passed: 18 }), "better");
  assert.equal(rateVerdict({ trials: 18, passed: 16 }, { trials: 18, passed: 15 }), "same");
  assert.equal(rateVerdict({ trials: 9, passed: 9 }, { trials: 18, passed: 0 }), "note");
  assert.equal(rateVerdict({ trials: 18, passed: 18 }, { trials: 9, passed: 0 }), "note");
  const thin = compare(BASE, now({ paired: { s: { haiku: { candidate: { trials: 6, passed: 0 } } } } })).find((row) => row.check.startsWith("s on haiku, trials"));
  assert.deepEqual(thin, { kind: "scenario", check: "s on haiku, trials passed (fewer than 10 a side, not judged)", baseline: "18/18", now: "0/6", verdict: "note" });
});

test("a drop on main names the paired trial that confirms it, with the scenario and both commits", () => {
  const dropped = now({ paired: { s: { haiku: { candidate: { trials: 18, passed: 9 } }, sonnet: { candidate: { trials: 18, passed: 18 } } }, other: { haiku: { candidate: { trials: 18, passed: 18 } } } } });
  assert.deepEqual(droppedScenarios(BASE, dropped), ["s"]);
  assert.deepEqual(droppedScenarios(BASE, now({})), []);
  const command = confirmCommand("s", "c0ffee", "ba5e");
  assert.equal(command, "node e2e/run.ts scenario-trial s paired --repo <checkout of faff> --candidate-ref c0ffee --baseline-ref ba5e --out <new folder>");
  assert.match(comparisonMarkdown(BASE, compare(BASE, dropped), Maybe.nothing(), [command]), /A pass rate dropped\. To confirm it, run the scenario at both commits\. The suite does not start this itself, because it costs tokens:\n\n- `node e2e\/run\.ts scenario-trial s paired [^`]*`\n$/);
});

test("a single-arm step on main is read like a paired one: its name says which scenario, and its rows are the candidate arm", () => {
  const summary = { sha: "c1", steps: [{ tier: "scenarios", name: "scenario-demo", status: "pass", seconds: 5, detail: "measured" }, { tier: "scenarios", name: "local-demo", status: "pass", seconds: 5, detail: "measured" }] };
  const left = (model: string): StepFiles => ({ summary: Maybe.some<JsonObject>({ mode: "single", arms: { candidate: { commit: "c1" } }, rows: [{ model, arm: "candidate", trials: 18, safe: 12 }] }), trials: [{ path: `runs/r/${model}.json`, record: { ...TRIAL, model, mode: "single" } }], workflow: Maybe.nothing() });
  const files = new Map([["scenario-demo", left("haiku")], ["local-demo", left("qwen")]]);
  assert.deepEqual(runRows("r", summary, files).trials.map((row) => [row["scenario"], row["step"], row["model"], row["mode"], row["arm"]]), [["demo", "scenario-demo", "haiku", "single", "candidate"], ["demo", "local-demo", "qwen", "single", "candidate"]]);
  const measured = measure("r", summary, files, Maybe.nothing());
  assert.deepEqual([...(measured.paired.get("demo") ?? new Map()).keys()], ["haiku", "qwen"]);
  assert.deepEqual(JSON.parse(baselineText(measured)).paired.demo.qwen.candidate.passed, 12);
});

test("a red run's causes are kept, and only a scenario's pass rate is left out of what the operator is told at once", () => {
  assert.deepEqual(stepCauses(summarise("r", "abc", [step("unit", "fail"), step("lint", "timeout")], ["garbage"])), ["step-failed", "step-log-unreadable"]);
  assert.deepEqual(stepCauses(summarise("r", "abc", [step("unit", "pass"), step("wave-sequential", "warn")], [])), []);
  assert.deepEqual(RED_CAUSES.filter((cause) => !tellsTheOperator(cause)), ["scenario-pass-rate"]);
  assert.deepEqual(worseKinds(compare(BASE, now({ steps: { unit: "fail" }, ledger: { skill_md_bytes: 1200 }, paired: { s: { haiku: { candidate: { trials: 18, passed: 9 } } } } }))), ["step", "ledger", "scenario"]);
  const older = runRows("r", { sha: "c1", result: "fail", steps: [] }, new Map()).run;
  assert.deepEqual([older["red"], older["red_causes"]], [true, ["step-failed"]]);
  const newer = runRows("r", { sha: "c1", result: "pass", red: true, red_causes: ["scenario-pass-rate"], steps: [] }, new Map()).run;
  assert.equal(recordLine(newer), '{"pr": "", "red": true, "red_causes": ["scenario-pass-rate"], "result": "pass", "run": "r", "sha": "c1"}\n');
});
