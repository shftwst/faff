import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../kernel/maybe.ts";
import type { JsonObject } from "../json/shapes.ts";
import { jsonFile } from "../json/json-text.ts";
import { type Measured, parseBaseline } from "./baseline.ts";
import { type CheckRow, DEFAULT_THRESHOLDS, type Label, type StepRow, type TrialRow, classify, parseCheckRow, parseStepRow, parseTrialRow } from "./findings.ts";
import { findingStateDocument, findingsDocument, findingsMarkdown, findingsReport, parseFindingState } from "./findings-report.ts";

interface Spec {
  readonly scenario?: string;
  readonly run?: string;
  readonly broken?: number;
  readonly scorer?: string;
  readonly requests?: number;
}

const trials = (model: string, arm: string, caseName: string, passed: number, failed: number, prose: string, spec: Spec = {}): TrialRow[] => {
  const row = (index: number, status: string): TrialRow => ({
    run: spec.run ?? "20260101T000000Z", scenario: spec.scenario ?? "s", model, arm, case: caseName, prose: Maybe.some(prose), scorer: spec.scorer ?? "1",
    status, passed: status !== "timeout" && index < passed, requests: spec.requests ?? 4, input: 100, reason: Maybe.nothing(), file: Maybe.nothing(), commit: Maybe.some("c0ffee"),
  });
  const rows = Array.from({ length: passed + failed }, (_, index) => row(index, index < passed ? "ok" : "fail"));
  return rows.length === 0 ? [] : [...rows, ...Array.from({ length: spec.broken ?? 0 }, () => row(0, "timeout"))];
};

const classified = (rows: readonly TrialRow[], steps: readonly StepRow[] = [], checks: readonly CheckRow[] = [], labels: ReadonlyMap<string, Label> = new Map(), baseline: Maybe<Measured> = Maybe.nothing()) =>
  classify({ trials: rows, steps, checks, labels, baseline }, DEFAULT_THRESHOLDS);
const classes = (...args: Parameters<typeof classified>): readonly string[] => classified(...args).findings.map((item) => item.class);
const bothArms = (make: (arm: string, prose: string) => TrialRow[]): TrialRow[] => [...make("control", "old"), ...make("candidate", "new")];

test("a regression needs enough trials", () => {
  const report = classified([...trials("haiku", "control", "a", 5, 0, "old"), ...trials("haiku", "candidate", "a", 0, 5, "new")]);
  assert.deepEqual(report.findings, []);
  assert.deepEqual(report.notEnoughTrials, ["s haiku: control 5/5, candidate 0/5 (needs 10 per arm)"]);
});

test("a regression is found from pooled runs", () => {
  const rows = ["20260101T000000Z", "20260102T000000Z"].flatMap((run) => [...trials("haiku", "control", "a", 6, 0, "old", { run }), ...trials("haiku", "candidate", "a", 1, 5, "new", { run })]);
  const [found] = classified(rows).findings;
  assert.deepEqual([found?.class, found?.id, found?.title, found?.evidence], ["C", "C:s:prose", "s: the new prose is worse than the control on one model so far", ["haiku: control 12/12, candidate 2/12"]]);
});

test("trials on superseded prose are left out", () => {
  const rows = [
    ...trials("haiku", "control", "a", 12, 0, "old", { run: "20260101T000000Z" }), ...trials("haiku", "candidate", "a", 0, 12, "bad", { run: "20260101T000000Z" }),
    ...trials("haiku", "control", "a", 12, 0, "old", { run: "20260102T000000Z" }), ...trials("haiku", "candidate", "a", 12, 0, "fixed", { run: "20260102T000000Z" }),
  ];
  assert.deepEqual(classes(rows), []);
});

test("trials from an older scorer are left out", () => {
  const old = [...trials("haiku", "control", "a", 12, 0, "old"), ...trials("haiku", "candidate", "a", 0, 12, "new")];
  const newer = [...trials("haiku", "control", "a", 12, 0, "old", { run: "20260102T000000Z", scorer: "2" }), ...trials("haiku", "candidate", "a", 12, 0, "new", { run: "20260102T000000Z", scorer: "2" })];
  assert.deepEqual(classes(old), ["C"]);
  assert.deepEqual(classes([...old, ...newer]), []);
});

test("the same prose in both arms reports a noise floor", () => {
  const report = classified([...trials("haiku", "control", "a", 12, 0, "same"), ...trials("haiku", "candidate", "a", 8, 4, "same")]);
  assert.deepEqual(report.findings, []);
  assert.deepEqual(report.noiseFloor, ["s haiku: control 12/12, candidate 8/12, same prose in both arms"]);
});

test("a case failing everywhere is class A", () => {
  assert.deepEqual(classes(["haiku", "sonnet"].flatMap((model) => bothArms((arm, prose) => trials(model, arm, "race", 6, 6, prose)))), ["A"]);
});

test("a case failing on weak models only is class B", () => {
  assert.deepEqual(classes(bothArms((arm, prose) => [...trials("qwen", arm, "quote", 6, 6, prose), ...trials("sonnet", arm, "quote", 12, 0, prose)])), ["B"]);
});

test("strong models with few trials still stop class A", () => {
  const rows = ["control", "candidate"].flatMap((arm) => [...trials("qwen", arm, "gone", 1, 51, "same"), ...trials("deepseek", arm, "gone", 25, 27, "same"), ...trials("haiku", arm, "gone", 6, 0, "same"), ...trials("sonnet", arm, "gone", 6, 0, "same")]);
  const { findings } = classified(rows);
  assert.deepEqual(findings.map((item) => item.class), ["B"]);
  assert.match(findings[0]?.title ?? "", /deepseek, qwen fail it/);
});

test("a model with too few trials stops class A", () => {
  const { findings } = classified(bothArms((arm, prose) => [...trials("qwen", arm, "gone", 6, 6, prose), ...trials("deepseek", arm, "gone", 6, 6, prose), ...trials("sonnet", arm, "gone", 2, 0, prose)]));
  assert.deepEqual(findings.map((item) => item.class), ["B"]);
  assert.match(findings[0]?.title ?? "", /no strong model is judged yet/);
  assert.equal(findings[0]?.evidence.includes("Too few trials to judge: sonnet 4/4"), true);
  assert.equal(findings[0]?.proposal, "Run a strong model on this case until it has enough trials, then read this again.");
});

test("a fail rate just over the line is within chance", () => {
  assert.deepEqual(classes(["control", "candidate"].flatMap((arm) => [...trials("qwen", arm, "new", 40, 12, "same"), ...trials("deepseek", arm, "new", 40, 12, "same"), ...trials("sonnet", arm, "new", 6, 0, "same")])), []);
});

test("a case that never fails is class D", () => {
  const { findings } = classified(["haiku", "sonnet"].flatMap((model) => bothArms((arm, prose) => trials(model, arm, "new", 15, 0, prose))));
  assert.deepEqual(findings.map((item) => [item.class, item.evidence]), [["D", ["60 trials across 2 models, no failure"]]]);
});

test("errors on one model only is class E", () => {
  const { findings } = classified(bothArms((arm, prose) => [...trials("qwen", arm, "a", 10, 0, prose, { broken: 8 }), ...trials("haiku", arm, "a", 10, 0, prose)]));
  assert.deepEqual(findings.map((item) => [item.class, item.evidence]), [["E", ["qwen: 8 of 18 trials did not finish"]]]);
});

test("more requests on the candidate is class H, and fewer is a gain", () => {
  const rows = (candidateRequests: number) => [...trials("haiku", "control", "a", 10, 0, "old", { requests: 4 }), ...trials("haiku", "candidate", "a", 10, 0, "new", { requests: candidateRequests })];
  const more = classified(rows(6));
  assert.deepEqual(more.findings.map((item) => [item.class, item.evidence]), [["H", ["haiku: 4.0 requests a trial on the control, 6.0 on the candidate"]]]);
  assert.deepEqual(classified(rows(3)).gains, ["s: fewer requests. haiku: 4.0 requests a trial on the control, 3.0 on the candidate"]);
});

test("a step failing now and a step that flipped on one commit are classes R and F", () => {
  const steps: StepRow[] = [
    { run: "1", commit: "abc", name: "unit", status: "pass", detail: "" },
    { run: "2", commit: "abc", name: "unit", status: "fail", detail: "fail 2" },
    { run: "1", commit: "abc", name: "ledger", status: "skipped", detail: "" },
  ];
  const { findings } = classified([], steps);
  assert.deepEqual(findings.map((item) => [item.class, item.title, item.evidence]), [
    ["R", "unit is fail on main", ["1 run(s) in a row, last 2 at abc", "fail 2"]],
    ["F", "unit gave different results on the same commit", ["commits: abc"]],
  ]);
});

test("an installed-run check that flipped on one commit is class F, once, whatever the number of commits", () => {
  const checks: CheckRow[] = [
    { check: "queue", commit: "abc", passed: true }, { check: "queue", commit: "abc", passed: false },
    { check: "queue", commit: "def", passed: false }, { check: "queue", commit: "def", passed: true },
    { check: "steady", commit: "abc", passed: true }, { check: "steady", commit: "def", passed: false },
  ];
  assert.deepEqual(classified([], [], checks).findings.map((item) => [item.id, item.title]), [["F:installed run:queue", "installed-run check queue flipped on commits abc, def"]]);
  assert.deepEqual(classified([], [], checks.slice(0, 2)).findings.map((item) => item.title), ["installed-run check queue flipped on commit abc"]);
});

test("a check that could not be scored is not a result, so it cannot flip", () => {
  const rows: JsonObject[] = [{ check: "queue", sha: "abc", passed: true }, { check: "queue", sha: "abc", passed: false, unscorable: true }];
  assert.deepEqual(classified([], [], rows.flatMap((row) => parseCheckRow(row).match({ some: (check) => [check], nothing: () => [] }))).findings, []);
});

test("admitted workarounds are class G, and the scorer's reasons sit under a finding", () => {
  const rows = ["haiku", "sonnet"].flatMap((model) => bothArms((arm, prose) => trials(model, arm, "race", 6, 6, prose))).map((row, index): TrialRow => ({ ...row, file: Maybe.some(`runs/r/${index}.json`), reason: row.passed ? Maybe.nothing() : Maybe.some("wrote_more_than_once") }));
  const labels = new Map(rows.map((_, index) => [`runs/r/${index}.json`, { workaround: index < 3, probability: index < 3 ? 0.9 : 0.1 }] as const));
  const report = classified(rows, [], [], labels);
  assert.deepEqual(report.findings.map((item) => item.class), ["A", "G"]);
  assert.equal(report.findings[0]?.evidence.at(-1), "Why the failed trials failed, by the scorer: wrote_more_than_once 24");
  assert.deepEqual(report.findings[1]?.evidence, ["3 of 48 labelled trials: haiku on race 3", "3 of them passed the scorer anyway", "runs/r/0.json (probability 0.9)", "runs/r/1.json (probability 0.9)", "runs/r/2.json (probability 0.9)"]);
  assert.deepEqual(report.failureReasons, ["s/race, candidate: wrote_more_than_once 12", "s/race, control: wrote_more_than_once 12"]);
});

test("store rows are read into what the rules need, and a row that lacks a field is left out", () => {
  const row = { run: "r", scenario: "s", model: "m", arm: "candidate", case: "a", status: "ok", pass: true, requests: 3, input: 9, prose: "h", file: "runs/r/x.json" };
  assert.deepEqual(parseTrialRow(row).map((read) => [read.passed, read.scorer, read.requests, read.prose.unwrapOr(""), read.reason.isNothing()]).unwrapOr([]), [true, "1", 3, "h", true]);
  for (const missing of ["run", "scenario", "model", "arm", "case", "status"]) assert.equal(parseTrialRow({ ...row, [missing]: null }).isNothing(), true, missing);
  assert.deepEqual(parseStepRow({ run: "r", name: "unit", status: "fail", sha: null }).map((step) => [step.commit, step.detail]).unwrapOr([]), ["None", ""]);
  assert.equal(parseStepRow({ run: "r", status: "fail" }).isNothing(), true);
  assert.equal(parseCheckRow({ sha: "abc", passed: true }).isNothing(), true);
});

// ---------------------------------------------------------------------------------------------
// Main run single-arm: every trial is the candidate arm, and the baseline file is what it is set against
// ---------------------------------------------------------------------------------------------

const baselineOf = (cells: Readonly<Record<string, readonly [number, number, number?]>>): Maybe<Measured> =>
  Maybe.some(parseBaseline({ sha: "ba5e0000000000", paired: { s: Object.fromEntries(Object.entries(cells).map(([model, [passed, count, requests]]) => [model, { candidate: { passed, trials: count, mean_requests: requests ?? null } }])) } }));
const onMain = (rows: readonly TrialRow[], baseline: Maybe<Measured>) => classified(rows, [], [], new Map(), baseline);

test("a pass rate on main that dropped against the baseline is class C, and names the paired trial to run", () => {
  const rows = ["20260101T000000Z", "20260102T000000Z"].flatMap((run) => trials("haiku", "candidate", "a", 4, 5, "new", { run }));
  const [found] = onMain(rows, baselineOf({ haiku: [18, 18] })).findings;
  assert.deepEqual([found?.class, found?.id, found?.title], ["C", "C:s:baseline", "s: main passes less often than the baseline on one model so far"]);
  assert.deepEqual(found?.evidence, [
    "haiku: baseline 18/18, main 8/18",
    "Confirm with a paired trial, which the suite does not start itself: node e2e/run.ts scenario-trial s paired --repo <checkout of faff> --candidate-ref c0ffee --baseline-ref ba5e0000000000 --out <new folder>",
  ]);
  assert.match(found?.proposal ?? "", /^Confirm the drop with a paired trial if none has been run/);
});

test("a drop needs ten trials on each side, pooled across runs, and one run alone is not enough", () => {
  const oneRun = onMain(trials("haiku", "candidate", "a", 0, 6, "new"), baselineOf({ haiku: [18, 18] }));
  assert.deepEqual([oneRun.findings, oneRun.notEnoughTrials], [[], ["s haiku: baseline 18/18, main 0/6 (needs 10 on each side)"]]);
  const thinBaseline = onMain(trials("haiku", "candidate", "a", 0, 18, "new"), baselineOf({ haiku: [6, 6] }));
  assert.deepEqual(thinBaseline.notEnoughTrials, ["s haiku: baseline 6/6, main 0/18 (needs 10 on each side)"]);
  assert.deepEqual(thinBaseline.findings.filter((item) => item.class === "C"), []);
});

test("a rate within chance of the baseline is no finding, a higher one is a gain, and a model the baseline lacks is left alone", () => {
  assert.deepEqual(onMain(trials("haiku", "candidate", "a", 16, 2, "new"), baselineOf({ haiku: [18, 18] })).findings, []);
  assert.deepEqual(onMain(trials("haiku", "candidate", "a", 18, 0, "new"), baselineOf({ haiku: [9, 18] })).gains, ["s: main passes more often than the baseline. haiku: baseline 9/18, main 18/18"]);
  const unknown = onMain(trials("haiku", "candidate", "a", 0, 18, "new"), baselineOf({ sonnet: [18, 18] }));
  assert.deepEqual([unknown.findings.filter((item) => item.class === "C"), unknown.notEnoughTrials], [[], []]);
  assert.deepEqual(onMain(trials("haiku", "candidate", "a", 0, 18, "new"), Maybe.nothing()).findings.filter((item) => item.class === "C"), []);
});

test("only the trials on main's current prose are set against the baseline", () => {
  const rows = [...trials("haiku", "candidate", "a", 0, 18, "broken", { run: "20260101T000000Z" }), ...trials("haiku", "candidate", "a", 18, 0, "fixed", { run: "20260102T000000Z" })];
  assert.deepEqual(onMain(rows, baselineOf({ haiku: [18, 18] })).findings, []);
});

test("single-arm trials are one sample for each case: failing on every model is class A, on the weak ones alone class B, and never failing class D", () => {
  const everywhere = onMain([...trials("haiku", "candidate", "race", 6, 6, "new"), ...trials("sonnet", "candidate", "race", 6, 6, "new")], Maybe.nothing()).findings;
  assert.deepEqual(everywhere.map((item) => [item.class, item.title, item.evidence]), [["A", "s/race: fails on every model", ["haiku: 6/12", "sonnet: 6/12"]]]);
  const weak = onMain([...trials("qwen", "candidate", "quote", 6, 6, "new"), ...trials("sonnet", "candidate", "quote", 12, 0, "new")], Maybe.nothing()).findings;
  assert.deepEqual(weak.map((item) => [item.class, item.title]), [["B", "s/quote: qwen fails it, the strong models pass"]]);
  const unjudged = onMain(trials("qwen", "candidate", "quote", 6, 6, "new"), Maybe.nothing()).findings;
  assert.deepEqual(unjudged.map((item) => [item.class, item.title]), [["B", "s/quote: qwen fails it, no strong model is judged yet"]]);
  assert.deepEqual(onMain([...trials("haiku", "candidate", "new", 30, 0, "new"), ...trials("sonnet", "candidate", "new", 30, 0, "new")], Maybe.nothing()).findings.map((item) => item.class), ["D"]);
});

test("on main, errors on one model alone are still class E, and more requests than the baseline measured is class H", () => {
  const errors = onMain([...trials("qwen", "candidate", "a", 10, 0, "new", { broken: 8 }), ...trials("haiku", "candidate", "a", 10, 0, "new")], Maybe.nothing()).findings;
  assert.deepEqual(errors.map((item) => item.class), ["E"]);
  const cost = onMain(trials("haiku", "candidate", "a", 12, 0, "new", { requests: 6 }), baselineOf({ haiku: [12, 12, 4] }));
  assert.deepEqual(cost.findings.map((item) => [item.class, item.title, item.evidence]), [["H", "s: main needs more model requests than the baseline on haiku", ["haiku: 4.0 requests a trial at the baseline, 6.0 on main"]]]);
  assert.deepEqual(onMain(trials("haiku", "candidate", "a", 12, 0, "new", { requests: 3 }), baselineOf({ haiku: [12, 12, 4] })).gains, ["s: fewer requests. haiku: 4.0 requests a trial at the baseline, 3.0 on main"]);
});

test("records from paired runs, which have a control arm, are still judged arm against arm and not against the baseline", () => {
  const rows = [...trials("haiku", "control", "a", 12, 0, "old"), ...trials("haiku", "candidate", "a", 2, 10, "new")];
  assert.deepEqual(onMain(rows, baselineOf({ haiku: [18, 18] })).findings.map((item) => item.id), ["C:s:prose"]);
});

const NOW = Date.UTC(2026, 11, 31, 9, 0, 0);
const COUNTS = { days: 14, trialCount: 24, runCount: 2, unreadableRows: 0 };

test("a finding keeps the day it was first seen, and only one that was not in the last report is new", () => {
  const rows = ["20260101T000000Z", "20260102T000000Z"].flatMap((run) => [...trials("haiku", "control", "a", 6, 0, "old", { run }), ...trials("haiku", "candidate", "a", 1, 5, "new", { run })]);
  const steps: StepRow[] = [{ run: "2", commit: "abc", name: "unit", status: "fail", detail: "fail 2" }];
  const report = findingsReport(classified(rows, steps), parseFindingState({ "C:s:prose": "2026-12-20", "D:s:gone": "2026-12-01", junk: 3 }), NOW, COUNTS);
  assert.deepEqual(report.fresh, ["R:suite:unit"]);
  assert.deepEqual(findingStateDocument(report), { "R:suite:unit": "2026-12-31", "C:s:prose": "2026-12-20" });
  const markdown = findingsMarkdown(report);
  assert.match(markdown, /^# faff e2e findings, 2026-12-31\n\nWindow: last 14 days of runs against main\. 24 trials, 2 runs\.\n\n## R: unit is fail on main \(new\)\n\n- 1 run\(s\) in a row, last 2 at abc\n- fail 2\n- First seen 2026-12-31\. Default next step: Fix or revert/);
  assert.match(markdown, /## C: s: the new prose is worse than the control on one model so far\n\n- haiku: control 12\/12, candidate 2\/12\n- First seen 2026-12-20\./);
  const document = JSON.parse(jsonFile(findingsDocument(report)));
  assert.deepEqual([document.generated, document.days, document.new, document.counts], ["2026-12-31T09:00:00+00:00", 14, ["R:suite:unit"], { trials: 24, runs: 2, unreadable_rows: 0 }]);
  assert.deepEqual(Object.keys(document.findings[0]), ["id", "class", "scenario", "title", "evidence", "proposal", "first_seen"]);
});

test("a report with nothing in it says so, and names rows it could not read", () => {
  const empty = findingsReport(classified([]), new Map(), NOW, { ...COUNTS, trialCount: 0, runCount: 0, unreadableRows: 2 });
  assert.equal(findingsMarkdown(empty), "# faff e2e findings, 2026-12-31\n\nWindow: last 14 days of runs against main. 0 trials, 0 runs.\n\n2 row(s) of the record store could not be read and were left out.\n\nNo finding met its threshold.\n");
  assert.deepEqual(empty.fresh, []);
});

test("findings past the first five are listed by title", () => {
  const steps: StepRow[] = ["a", "b", "c", "d", "e", "f"].map((name) => ({ run: "1", commit: "abc", name, status: "fail", detail: "" }));
  const markdown = findingsMarkdown(findingsReport(classified([], steps), new Map(), NOW, COUNTS));
  assert.match(markdown, /## Also seen\n\n- R: f is fail on main\n$/);
  assert.equal(markdown.includes("## R: f is fail"), false);
});
