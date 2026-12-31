import assert from "node:assert/strict";
import { test } from "node:test";
import { jsonFile } from "../json/json-text.ts";
import type { JsonObject } from "../json/shapes.ts";
import { ledgerHeader, ledgerRows } from "./ledger.ts";
import { pooledGates, pooledRuns, pooledSteps, pooledTrials, usageRows } from "./pooled-records.ts";
import { type RollupInputs, TREND_MIN, compared, rollupOf, weekStartOf, weeksIn } from "./rollup.ts";
import { RULE, rollupDocument, rollupMarkdown } from "./rollup-report.ts";

// 2026-W53 runs from Monday 28 December 2026 to Sunday 3 January 2027.
const W53 = Date.UTC(2026, 11, 28);
const W52 = Date.UTC(2026, 11, 21);

const run = (name: string, changes: Readonly<Record<string, unknown>> = {}): JsonObject => ({ run: name, sha: "c1", pr: "", result: "pass", red: false, red_causes: [], tiers: [], ...changes });
const step = (runName: string, name: string, status: string): JsonObject => ({ run: runName, sha: "c1", pr: "", tier: "waves", name, status, seconds: 1, detail: "" });
const gate = (runName: string, check: string, passed: boolean, changes: Readonly<Record<string, unknown>> = {}): JsonObject => ({ run: runName, sha: "c1", pr: "", step: "wave-sequential", check, passed, ...changes });
const trials = (runName: string, model: string, passed: number, failed: number, changes: Readonly<Record<string, unknown>> = {}): readonly JsonObject[] =>
  Array.from({ length: passed + failed }, (_, index) => ({ run: runName, sha: "c1", pr: "", scenario: "demo", model, arm: "candidate", case: "a", status: index < passed ? "ok" : "fail", pass: index < passed, scorer: "4", ref: "c1", ...changes }));
const usage = (runName: string, stepName: string, tokens: number): ReadonlyMap<string, string> => new Map([["run", runName], ["step", stepName], ["tokens", String(tokens)]]);
const ledger = (rows: readonly (readonly [string, string, number])[]): string => ledgerHeader() + rows.map(([date, sha, bytes]) => `${date},${sha},${bytes},1,${bytes * 2},1,1,500,1,7,0,0\r\n`).join("");

const inputs = (given: { readonly runs?: readonly JsonObject[]; readonly steps?: readonly JsonObject[]; readonly trials?: readonly JsonObject[]; readonly gates?: readonly JsonObject[]; readonly usage?: readonly ReadonlyMap<string, string>[]; readonly ledger?: string }): RollupInputs => {
  const steps = pooledSteps(given.steps ?? []);
  return { runs: pooledRuns(given.runs ?? [], steps), steps, trials: pooledTrials(given.trials ?? []), gates: pooledGates(given.gates ?? []), usage: usageRows(given.usage ?? []), ledger: ledgerRows(given.ledger ?? "") };
};

test("a week runs from Monday to Sunday in UTC, and every week the store holds a row for is rolled up", () => {
  assert.equal(weekStartOf(Date.UTC(2026, 11, 31, 9)), W53);
  assert.equal(weekStartOf(Date.UTC(2027, 0, 3, 23, 59)), W53);
  assert.equal(weekStartOf(Date.UTC(2026, 11, 27, 23, 59)), W52);
  const store = inputs({ runs: [run("20261231T090000Z")], trials: trials("20261222T090000Z", "haiku", 1, 0), usage: [usage("20261130T090000Z", "wave-sequential", 5)] });
  assert.deepEqual(weeksIn(store), [Date.UTC(2026, 10, 30), W52, W53]);
  assert.deepEqual([rollupOf(store, W53).week, rollupOf(store, W53).from, rollupOf(store, W53).to], ["2026-W53", "2026-12-28", "2027-01-03"]);
});

test("a week counts its runs by cadence and its reds by cause, with pass-rate reds apart from deterministic ones", () => {
  const week = rollupOf(
    inputs({
      runs: [
        run("20261228T090000Z"),
        run("20261229T060000Z", { tiers: ["local"] }),
        run("20261229T090000Z", { red: true, red_causes: ["scenario-pass-rate"] }),
        run("20261230T090000Z", { red: true, red_causes: ["step-failed", "scenario-pass-rate"] }),
        run("20261231T090000Z", { red: true, red_causes: ["worse-than-baseline"] }),
        run("20261227T090000Z", { red: true, red_causes: ["step-failed"] }),
        run("20261231T100000Z-pr5", { pr: "5", red: true, red_causes: ["step-failed"] }),
      ],
      steps: [step("20270102T090000Z", "unit", "fail")],
    }),
    W53,
  );
  assert.deepEqual(week.runs, {
    total: 6, daily: 5, local: 1, red: 4, deterministicRed: 3, passRateOnlyRed: 1, fromSteps: 1,
    byCause: [["step-failed", 2], ["step-log-unreadable", 0], ["baseline-unreadable", 0], ["worse-than-baseline", 1], ["scenario-pass-rate", 2]],
  });
});

test("a week holds each model's pass rate with its trial count, the installed runs and their gates, the tokens and the ledger's change", () => {
  const week = rollupOf(
    inputs({
      trials: [...trials("20261229T090000Z", "haiku", 4, 2), ...trials("20261230T090000Z", "haiku", 2, 0), ...trials("20261229T060000Z", "qwen", 1, 9), { ...trials("20261229T060000Z", "qwen", 0, 1)[0], status: "timeout" }, ...trials("20261222T090000Z", "haiku", 0, 5)],
      steps: [step("20270103T090000Z", "wave-sequential", "warn"), step("20261229T090000Z", "wave-sequential", "skipped")],
      gates: [gate("20270103T090000Z", "queue", true), gate("20270103T090000Z", "reviews", false), gate("20270103T090000Z", "merge", false, { unscorable: true }), gate("20261227T090000Z", "queue", false)],
      usage: [usage("20261229T090000Z", "scenario-demo", 100), usage("20270103T090000Z", "wave-sequential", 900), usage("20261230T090000Z-pr4", "scenario-demo", 50), usage("20261227T090000Z", "wave-sequential", 7)],
      ledger: ledger([["2026-12-20", "c0", 1000], ["2026-12-29", "c1", 1010], ["2026-12-31", "c2", 1050], ["2027-01-04", "c3", 9999]]),
    }),
    W53,
  );
  assert.deepEqual(week.passRates, [{ scenario: "demo", model: "haiku", trials: 8, passed: 6, errors: 0 }, { scenario: "demo", model: "qwen", trials: 10, passed: 1, errors: 1 }]);
  assert.deepEqual(week.installed.map((each) => [each.run, each.step, each.status, each.pass, each.fail, each.unscorable]), [["20270103T090000Z", "wave-sequential", "warn", 1, 1, 1]]);
  assert.deepEqual(week.gates.map((each) => [each.check, each.pass, each.fail, each.unscorable]), [["merge", 0, 0, 1], ["queue", 1, 0, 0], ["reviews", 0, 1, 0]]);
  assert.deepEqual([week.tokens, week.tokensByStep], [1050, [["scenario-demo", 150], ["wave-sequential", 900]]]);
  assert.equal(week.ledgerCommits, 2);
  assert.deepEqual(week.ledger.map((row) => [row.counter, row.before.unwrapOr(-1), row.after]), [["skill_md_bytes", 1000, 1050], ["skills_markdown_bytes", 2000, 2100], ["cli_lib_bytes", 500, 500], ["legacy_js_modules", 7, 7]]);
  assert.deepEqual(rollupOf(inputs({ ledger: ledger([["2026-12-29", "c1", 1010]]) }), W53).ledger[0]?.before.isNothing(), true);
});

test("a move is stated only when both sides hold enough outcomes and the gap is beyond chance, in either direction", () => {
  assert.equal(TREND_MIN, 10);
  assert.deepEqual([compared("x", { good: 2, of: 9 }, { good: 40, of: 40 }).move, compared("x", { good: 2, of: 10 }, { good: 9, of: 9 }).move], ["too-few", "too-few"]);
  const down = compared("x", { good: 4, of: 12 }, { good: 36, of: 40 });
  assert.deepEqual([down.move, down.chance.map((chance) => chance < 0.025).unwrapOr(false)], ["down", true]);
  assert.equal(compared("x", { good: 36, of: 40 }, { good: 4, of: 12 }).move, "up");
  const steady = compared("x", { good: 9, of: 12 }, { good: 34, of: 40 });
  assert.deepEqual([steady.move, steady.chance.isNothing()], ["steady", true]);
  // A gap that one direction alone would pass at 0.05 is not stated: the two directions share the 0.05.
  assert.equal(compared("x", { good: 7, of: 12 }, { good: 35, of: 40 }).move, "steady");
});

test("the trend compares a week with the four before it, within one scorer version, and gives the tokens of each week", () => {
  const store = inputs({
    runs: [...Array.from({ length: 12 }, (_, index) => run(`202612${28 + (index % 4)}T${String(index).padStart(2, "0")}0000Z`, index < 6 ? { red: true, red_causes: ["step-failed"] } : {})), ...Array.from({ length: 20 }, (_, index) => run(`202612${String(1 + index).padStart(2, "0")}T090000Z`))],
    trials: [
      ...trials("20261229T090000Z", "haiku", 4, 8),
      ...trials("20261215T090000Z", "haiku", 18, 2),
      ...trials("20261208T090000Z", "haiku", 18, 2),
      ...trials("20261124T090000Z", "haiku", 0, 30),
      ...trials("20261222T090000Z", "haiku", 0, 6, { scorer: "3" }),
      ...trials("20261229T090000Z", "sonnet", 3, 0),
      ...trials("20261222T090000Z", "sonnet", 30, 0),
    ],
    gates: [gate("20270103T090000Z", "queue", true), gate("20261227T090000Z", "queue", false)],
    usage: [usage("20261229T090000Z", "scenario-demo", 500), usage("20261222T090000Z", "scenario-demo", 400), usage("20261201T090000Z", "scenario-demo", 100), usage("20261123T090000Z", "scenario-demo", 77)],
  });
  const { trend } = rollupOf(store, W53);
  // The week of 24 November is five weeks back, and the trials another scorer judged are left out.
  assert.deepEqual(trend.passRates.map((row) => [row.subject, row.now, row.before, row.move, row.otherScorer]), [
    ["demo on haiku", { good: 4, of: 12 }, { good: 36, of: 40 }, "down", 6],
    ["demo on sonnet", { good: 3, of: 3 }, { good: 30, of: 30 }, "too-few", 0],
  ]);
  assert.deepEqual([trend.runs.now, trend.runs.before, trend.runs.move], [{ good: 6, of: 12 }, { good: 20, of: 20 }, "down"]);
  assert.deepEqual([trend.gates, trend.gatesWithTooFew], [[], 1]);
  assert.deepEqual([trend.tokensNow, trend.tokensBefore], [500, [100, 0, 0, 400]]);
});

test("the noise is how far one commit's results spread over the runs that tried it, and which gates flipped on one commit", () => {
  const store = inputs({
    trials: [
      ...trials("20261229T060000Z", "qwen", 2, 8),
      ...trials("20261229T120000Z", "qwen", 7, 3),
      ...trials("20261222T060000Z", "qwen", 5, 5),
      ...trials("20261229T060000Z", "deepseek", 8, 2),
      ...trials("20261229T120000Z", "deepseek", 8, 2),
      ...trials("20261229T090000Z", "haiku", 3, 0),
      ...trials("20261230T090000Z", "haiku", 3, 0, { ref: "c2" }),
      ...trials("20261101T060000Z", "qwen", 0, 10),
    ],
    gates: [
      gate("20261227T090000Z", "queue", true), gate("20270103T090000Z", "queue", false),
      gate("20261227T090000Z", "reviews", true), gate("20270103T090000Z", "reviews", true),
      gate("20261227T090000Z", "merge", true), gate("20270103T090000Z", "merge", false, { unscorable: true }),
      gate("20261227T090000Z", "labels", true), gate("20270103T090000Z", "labels", false, { sha: "c2" }),
    ],
  });
  const { noise } = rollupOf(store, W53);
  assert.deepEqual(noise.passRates, [
    { scenario: "demo", model: "qwen", commit: "c1", runs: 3, trials: 30, passed: 14, lowest: 0.2, highest: 0.7 },
    { scenario: "demo", model: "deepseek", commit: "c1", runs: 2, trials: 20, passed: 16, lowest: 0.8, highest: 0.8 },
  ]);
  assert.equal(noise.gatesRepeated, 2);
  assert.deepEqual(noise.gatesFlipped, [{ step: "wave-sequential", check: "queue", commit: "c1", pass: 1, fail: 1 }]);
});

test("the report states the rule, keeps DeepSeek and Qwen on their own rows, and is written the same from the same rows", () => {
  const store = inputs({
    runs: [run("20261229T090000Z", { red: true, red_causes: ["scenario-pass-rate"] })],
    steps: [step("20270103T090000Z", "wave-sequential", "pass"), step("20261220T090000Z", "unit", "fail")],
    trials: [...trials("20261229T060000Z", "qwen", 2, 8), ...trials("20261229T120000Z", "qwen", 7, 3), ...trials("20261229T060000Z", "deepseek", 8, 2), ...trials("20261222T060000Z", "qwen", 9, 1)],
    gates: [gate("20270103T090000Z", "queue", true), gate("20270103T090000Z", "a|b", false)],
    usage: [usage("20261229T090000Z", "scenario-demo", 500)],
    ledger: ledger([["2026-12-20", "c0", 1000], ["2026-12-29", "c1", 990]]),
  });
  const week = rollupOf(store, W53);
  const markdown = rollupMarkdown(week);
  assert.match(markdown, /^# faff e2e roll-up, 2026-W53\n\n2026-12-28 to 2027-01-03 \(UTC\), runs against main\./);
  assert.equal(markdown.includes(`\n${RULE}\n`), true);
  assert.equal(RULE, "A move is stated only when this week and the 4 weeks before each hold at least 10 outcomes and a one-sided Fisher exact test puts the chance of the gap below 0.025 in that direction. Pass rates are compared within one scorer version.");
  assert.equal(markdown.includes("| demo | deepseek | 8 | 10 | 80% | 0 |\n| demo | qwen | 9 | 20 | 45% | 0 |"), true);
  assert.equal(markdown.includes("| Runs | Daily | Local tier | Red | Red on a deterministic cause | Red on a pass rate alone |\n|---|---|---|---|---|---|\n| 2 | 2 | 0 | 1 | 0 | 1 |"), true);
  assert.equal(markdown.includes("1 run(s) are from before runs.jsonl was kept."), true);
  assert.equal(markdown.includes("| demo on qwen | 9/20 (45%) | 9/10 (90%) | down (chance 0.0"), true);
  assert.equal(markdown.includes("| demo on deepseek | 8/10 (80%) | 0/0 (none) | too few to say (10 needed on each side) |"), true);
  assert.equal(markdown.includes("| skill_md_bytes | 1000 | 990 | -10 |"), true);
  assert.equal(markdown.includes("| a/b | wave-sequential | 0 | 1 | 0 |"), true);
  assert.equal(markdown.includes("| demo | qwen | c1 | 3 | 18/30 (60%) | 20% | 90% |"), true);
  assert.equal(markdown.includes("Tokens: 500 this week; 0, 0, 0, 0 in the 4 weeks before, oldest first."), true);
  assert.equal(/—|\bundefined\b|\bNaN\b|\[object/.test(markdown), false);
  const document = JSON.parse(jsonFile(rollupDocument(week)));
  assert.deepEqual([document.week, document.runs.red_by_cause["scenario-pass-rate"], document.trend.rule, document.pass_rates.length, document.noise.pass_rates[0].lowest], ["2026-W53", 1, { weeks: 4, min_outcomes: 10, alpha: 0.05 }, 2, 0.2]);
  assert.equal(jsonFile(rollupDocument(rollupOf(store, W53))), jsonFile(rollupDocument(week)));
  const empty = rollupMarkdown(rollupOf(inputs({}), W53));
  for (const line of ["No trial ran.", "No installed run judged anything.", "No commit was measured.", "No commit was tried by more than one run."]) assert.equal(empty.includes(line), true, line);
});
