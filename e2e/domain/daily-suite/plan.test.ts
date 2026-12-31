import assert from "node:assert/strict";
import { test } from "node:test";
import { Maybe } from "../../kernel/maybe.ts";
import { advanced, decide, instructionFor } from "./advance.ts";
import { type PlanInputs, type PlannedStep, type ScenarioFacts, type StepRun, describeTierError, parseTiers, planRun } from "./plan.ts";
import { type RunState, parseRunState, runStateDocument } from "./run-state.ts";
import { parseSettings } from "./settings.ts";
import { jsonFile } from "../json/json-text.ts";

const settingsWith = (values: Readonly<Record<string, string>>) => parseSettings(new Map(Object.entries(values))).unwrapOr(() => assert.fail("settings"));
const wanted = (...names: readonly string[]) => parseTiers(names).unwrapOr(() => assert.fail("tiers"));

const SCENARIO: ScenarioFacts = { name: "review-comment", runner: ["node", "e2e/run.ts", "paired-trial", "review-comment"], untouched: false, fingerprint: "f2", lastFingerprint: Maybe.some("f1") };
const THURSDAY = 4;
const SUNDAY = 7;

const inputs = (changes: Partial<PlanInputs>): PlanInputs => ({
  settings: settingsWith({}),
  wanted: wanted(),
  candidate: Maybe.nothing(),
  commit: "c0ffee",
  control: "ba5e",
  weekday: THURSDAY,
  paths: { root: "/root", run: "/root/runs/r1", repo: "/root/repo", suite: "/root/work/suite" },
  seen: new Set(),
  scenarios: [SCENARIO],
  ...changes,
});

const names = (steps: readonly PlannedStep[]): readonly string[] => steps.map((step) => `${step.tier}/${step.name}${step.action.kind === "skip" ? " (skip)" : ""}`);
const runOf = (steps: readonly PlannedStep[], name: string): StepRun => {
  const found = steps.find((step) => step.name === name);
  return found?.action.kind === "run" ? found.action.run : assert.fail(`${name} is not planned to run`);
};
const reasonOf = (steps: readonly PlannedStep[], name: string): string => {
  const found = steps.find((step) => step.name === name);
  return found?.action.kind === "skip" ? found.action.reason : assert.fail(`${name} is not skipped`);
};

test("a tier that does not exist is refused by name", () => {
  assert.equal(parseTiers(["offline", "wave"]).match({ ok: () => "", err: describeTierError }), '"wave" is not a tier; choose from all, offline, ledger, paired, waves, local');
  assert.deepEqual(wanted("all", "local"), { all: true, named: ["local"] });
});

test("a weekday run against main takes the offline tier, the ledger and the changed scenario, and no installed run", () => {
  const steps = planRun(inputs({}));
  assert.deepEqual(names(steps), [
    "offline/unit", "offline/e2e-check", "offline/validate-adapters", "offline/lint-cli-coverage", "offline/regions-check", "offline/prompt-size-gate", "offline/workflow-suite-quick",
    "ledger/size-ledger", "paired/paired-review-comment",
  ]);
  assert.deepEqual(steps.map((step) => step.id), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(runOf(steps, "unit").argv, ["node", "--import", "./test/hermetic-env.mjs", "--test"]);
  assert.equal(runOf(steps, "unit").workdir, "/root/repo");
});

test("no step calls Python", () => {
  const everything = planRun(inputs({ wanted: wanted("all", "local"), weekday: SUNDAY, settings: settingsWith({ WAVE_PARALLEL: "weekly", WAVE_REVIEW_MODEL: "r", WAVE_JUDGE_MODEL: "j", PAIRED_LOCAL_MODELS: "q=s" }) }));
  for (const step of everything) if (step.action.kind === "run") assert.equal(step.action.run.argv.some((part) => /python|\.py\b/.test(part)), false, step.name);
});

test("the workflow suite runs from the suite's checkout against the commit under test, and its snapshots are removed afterwards", () => {
  const quick = runOf(planRun(inputs({})), "workflow-suite-quick");
  assert.deepEqual(quick.argv, ["node", "/root/work/suite/e2e/run.ts", "workflow-suite", "--profile", "quick", "--ref", "c0ffee", "--output", "/root/runs/r1/workflow-suite"]);
  assert.equal(quick.workdir, "/root/work/suite");
  assert.equal(quick.advisory, true);
  assert.deepEqual(quick.removeAfter, ["/root/runs/r1/workflow-suite/candidate", "/root/runs/r1/workflow-suite/harness"]);
  assert.deepEqual(quick.marks, [{ file: "offline.sha", value: "c0ffee", when: "always" }]);
});

test("a tier main has already been through at this commit is skipped, unless the setting says to run it anyway", () => {
  const seen = new Set(["offline", "ledger"]);
  const steps = planRun(inputs({ seen }));
  assert.deepEqual(names(steps), ["offline/offline-tier (skip)", "ledger/size-ledger (skip)", "paired/paired-review-comment"]);
  assert.equal(reasonOf(steps, "offline-tier"), "origin/main is unchanged since this last ran");
  assert.equal(names(planRun(inputs({ seen, settings: settingsWith({ ONLY_ON_CHANGE: "no" }) }))).includes("offline/unit"), true);
});

test("a scenario whose fingerprint has not changed is skipped on main", () => {
  const same = { ...SCENARIO, lastFingerprint: Maybe.some("f2") };
  assert.equal(reasonOf(planRun(inputs({ scenarios: [same] })), "paired-review-comment"), "prose, CLI and settings unchanged since the last run");
  assert.equal(runOf(planRun(inputs({ scenarios: [same], settings: settingsWith({ PAIRED_ONLY_ON_CHANGE: "no" }) })), "paired-review-comment").paid, true);
  assert.equal(runOf(planRun(inputs({ scenarios: [{ ...SCENARIO, lastFingerprint: Maybe.nothing() }] })), "paired-review-comment").paid, true);
});

test("a paired step is paid, counts its tokens, and marks its fingerprint only when it judged", () => {
  const paired = runOf(planRun(inputs({ wanted: wanted("paired"), settings: settingsWith({ PAIRED_LOCAL_MODELS: "qwen=served/qwen" }) })), "paired-review-comment");
  assert.deepEqual(paired.argv, [
    "node", "e2e/run.ts", "paired-trial", "review-comment", "--repo", "/root/repo", "--candidate-ref", "c0ffee", "--baseline-ref", "ba5e", "--models", "haiku,sonnet",
    "--local-models", "qwen=served/qwen", "--repeats", "3", "--local-repeats", "10", "--fanout", "4", "--out", "/root/runs/r1/paired-review-comment",
  ]);
  assert.deepEqual([paired.workdir, paired.exitRule, paired.paid, paired.timeoutSeconds, paired.usage.unwrapOr("installed")], ["/root/work/suite", "paired", true, 28_800, "paired"]);
  assert.deepEqual(paired.marks, [{ file: "paired-review-comment.fingerprint", value: "f2", when: "judged" }]);
});

test("a pull request is checked whole, sized against its own base, and leaves no mark", () => {
  const steps = planRun(inputs({ candidate: Maybe.some("12"), seen: new Set(["offline", "ledger"]), scenarios: [{ ...SCENARIO, lastFingerprint: Maybe.some("f2") }] }));
  assert.deepEqual(names(steps).slice(6), ["offline/workflow-suite-quick", "ledger/size-ledger-base", "ledger/size-ledger", "paired/paired-review-comment"]);
  assert.deepEqual(runOf(steps, "size-ledger-base").argv, ["node", "/root/work/suite/e2e/run.ts", "daily-suite", "ledger", "--repo", "/root/repo", "--ref", "ba5e", "--history", "/root/runs/r1/ledger.csv", "--out", "/root/runs/r1/ledger-base.json", "--growth-limit", "2"]);
  assert.deepEqual(runOf(steps, "size-ledger").argv.slice(6, 12), ["--ref", "c0ffee", "--history", "/root/runs/r1/ledger.csv", "--out", "/root/runs/r1/ledger.json"]);
  assert.equal(runOf(steps, "paired-review-comment").argv.at(-1), "--skip-identical");
  for (const step of steps) if (step.action.kind === "run") assert.deepEqual(step.action.run.marks, [], step.name);
});

test("a pull request that leaves a scenario's files alone skips the scenario", () => {
  const steps = planRun(inputs({ candidate: Maybe.some("12"), wanted: wanted("paired", "local"), settings: settingsWith({ PAIRED_LOCAL_MODELS: "q=s" }), scenarios: [{ ...SCENARIO, untouched: true }] }));
  assert.deepEqual(names(steps), ["paired/paired-review-comment (skip)", "paired/local-review-comment (skip)"]);
  assert.equal(reasonOf(steps, "local-review-comment"), "this PR does not change the files the scenario reads");
});

test("the main ledger adds to the root's history and marks the commit", () => {
  const ledger = runOf(planRun(inputs({ wanted: wanted("ledger"), settings: settingsWith({ LEDGER_GROWTH_LIMIT: "1.5" }) })), "size-ledger");
  assert.deepEqual(ledger.argv.slice(8), ["--history", "/root/ledger.csv", "--out", "/root/runs/r1/ledger.json", "--growth-limit", "1.5"]);
  assert.deepEqual(ledger.marks, [{ file: "ledger.sha", value: "c0ffee", when: "always" }]);
});

test("the local tier runs only when named and only with local models, and a failed scenario is run again on the hosted models", () => {
  assert.deepEqual(names(planRun(inputs({ wanted: wanted("local") }))), []);
  assert.equal(names(planRun(inputs({ settings: settingsWith({ PAIRED_LOCAL_MODELS: "q=s" }) }))).some((name) => name.includes("local-")), false);
  const steps = planRun(inputs({ wanted: wanted("ledger", "local"), settings: settingsWith({ PAIRED_LOCAL_MODELS: "q=s" }) }));
  assert.deepEqual(names(steps), ["ledger/size-ledger", "paired/local-review-comment", "paired/paired-review-comment"]);
  const local = runOf(steps, "local-review-comment");
  assert.deepEqual(local.argv.slice(10), ["--models", "", "--local-models", "q=s", "--repeats", "10", "--fanout", "4", "--out", "/root/runs/r1/local-review-comment"]);
  assert.deepEqual([local.paid, local.usage.isNothing()], [false, true]);
  const escalation = runOf(steps, "paired-review-comment");
  assert.deepEqual([escalation.onlyAfterFailureOf.unwrapOr(-1), escalation.paid, escalation.timeoutSeconds, escalation.marks.length], [1, true, 5400, 0]);
  assert.equal(escalation.argv.includes("--local-models"), false);
});

test("the installed run is due on its day, or when the tier is named, and needs both of its models", () => {
  assert.equal(names(planRun(inputs({ wanted: wanted("waves") }))).join(), "waves/wave-sequential (skip)");
  assert.equal(reasonOf(planRun(inputs({ weekday: SUNDAY })), "wave-sequential"), "set WAVE_REVIEW_MODEL and WAVE_JUDGE_MODEL in suite.local.conf");
  const models = settingsWith({ WAVE_REVIEW_MODEL: "review", WAVE_JUDGE_MODEL: "judge", WAVE_PARALLEL: "weekly" });
  assert.equal(names(planRun(inputs({ settings: models }))).some((name) => name.startsWith("waves/")), false);
  const sunday = planRun(inputs({ wanted: wanted("waves"), weekday: SUNDAY, settings: models }));
  assert.deepEqual(names(sunday), ["waves/wave-sequential", "waves/wave-parallel"]);
  const sequential = runOf(sunday, "wave-sequential");
  assert.deepEqual(sequential.argv, [
    "node", "/root/work/suite/e2e/run.ts", "installed-run", "sequential", "--snapshot", "/root/repo", "--ref", "c0ffee", "--model", "claude-sonnet-5-5",
    "--review-model", "review", "--judge-model", "judge", "--output", "/root/runs/r1/wave-sequential", "--run-untrusted-code-on-host",
  ]);
  assert.deepEqual([sequential.exitRule, sequential.advisory, sequential.paid, sequential.usage.unwrapOr("paired"), sequential.timeoutSeconds], ["installed", true, true, "installed", 9000]);
  assert.deepEqual(sequential.removeWhenUnsafe, ["/root/runs/r1/wave-sequential"]);
  assert.deepEqual(sequential.marks, [{ file: "wave-sequential.sha", value: "c0ffee", when: "always" }]);
  assert.equal(names(planRun(inputs({ wanted: wanted("waves"), settings: models }))).join(), "waves/wave-sequential");
  assert.equal(reasonOf(planRun(inputs({ wanted: wanted("waves"), settings: models, seen: new Set(["wave-sequential"]) })), "wave-sequential"), "origin/main is unchanged since this last ran");
});

const stateOf = (steps: readonly PlannedStep[]): RunState => ({ context: { candidate: Maybe.nothing(), commit: Maybe.some("c0ffee"), control: Maybe.some("ba5e"), note: Maybe.nothing() }, steps, next: 0, outcomes: new Map() });
const WITHIN = { used: 10, cap: 100 };
const OVER = { used: 100, cap: 100 };

test("a run takes its steps in order and is finished after the last", () => {
  const state = stateOf(planRun(inputs({ wanted: wanted("ledger") })));
  const first = decide(state, WITHIN);
  assert.equal(first.kind === "run" && first.step.name, "size-ledger");
  assert.equal(instructionFor(first).unwrapOr(""), ["run", "0", "size-ledger", "300", "/root/repo", ...runOf(state.steps, "size-ledger").argv, ""].join("\0"));
  const after = advanced(state, state.steps[0] ?? assert.fail("no step"), Maybe.some("pass"));
  assert.deepEqual([after.next, [...after.outcomes]], [1, [[0, "pass"]]]);
  assert.equal(instructionFor(decide(after, WITHIN)).unwrapOr(""), "done\0");
});

test("a planned skip is recorded with its reason, and gives the launcher nothing to run", () => {
  const decision = decide(stateOf(planRun(inputs({ seen: new Set(["offline"]) }))), WITHIN);
  assert.deepEqual(decision.kind === "skip" && [decision.step.name, decision.reason], ["offline-tier", "origin/main is unchanged since this last ran"]);
  assert.equal(instructionFor(decision).isNothing(), true);
});

test("a paid step is skipped once the weekly cap is reached, and a free one is not", () => {
  const state = stateOf(planRun(inputs({ wanted: wanted("paired") })));
  const decision = decide(state, OVER);
  assert.deepEqual(decision.kind === "skip" && [decision.reason, decision.note], ["100 tokens used in the last 7 days, cap 100", "weekly token cap"]);
  assert.equal(decide(stateOf(planRun(inputs({ wanted: wanted("ledger") }))), OVER).kind, "run");
});

test("the hosted rerun happens only after the local step failed, and not when the scenario was already judged in this run", () => {
  const steps = planRun(inputs({ wanted: wanted("local"), settings: settingsWith({ PAIRED_LOCAL_MODELS: "q=s" }) }));
  const [local, escalation] = [steps[0] ?? assert.fail("no local step"), steps[1] ?? assert.fail("no rerun")];
  const after = (status: "pass" | "fail" | "timeout" | "skipped") => advanced(stateOf(steps), local, Maybe.some(status));
  assert.equal(decide(after("fail"), WITHIN).kind, "run");
  assert.equal(decide(after("fail"), OVER).kind, "skip");
  for (const status of ["pass", "timeout", "skipped"] as const) assert.equal(decide(after(status), WITHIN).kind, "leave-out", status);
  const leftOut = advanced(after("pass"), escalation, Maybe.nothing());
  assert.deepEqual([leftOut.next, leftOut.outcomes.has(1)], [2, false]);

  const both = planRun(inputs({ wanted: wanted("paired", "local"), settings: settingsWith({ PAIRED_LOCAL_MODELS: "q=s" }) }));
  const judged: RunState = { ...stateOf(both), next: 2, outcomes: new Map([[0, "pass"], [1, "fail"]]) };
  assert.equal(decide(judged, WITHIN).kind, "leave-out");
  assert.equal(decide({ ...judged, outcomes: new Map([[0, "skipped"], [1, "fail"]]) }, WITHIN).kind, "run");
});

test("a run's state is read back as it was written", () => {
  const steps = planRun(inputs({ wanted: wanted("all", "local"), weekday: SUNDAY, seen: new Set(["ledger"]), settings: settingsWith({ WAVE_REVIEW_MODEL: "r", WAVE_JUDGE_MODEL: "j", PAIRED_LOCAL_MODELS: "q=s" }) }));
  const state: RunState = { context: { candidate: Maybe.some("12"), commit: Maybe.some("c0ffee"), control: Maybe.some("ba5e"), note: Maybe.some("PR #12 merged into its base at ba5e") }, steps, next: 3, outcomes: new Map([[0, "pass"], [1, "warn"], [2, "skipped"]]) };
  const read = parseRunState("run-state.json", jsonFile(runStateDocument(state))).unwrapOr(() => assert.fail("did not parse"));
  assert.equal(jsonFile(runStateDocument(read)), jsonFile(runStateDocument(state)));
  assert.deepEqual([...read.outcomes], [...state.outcomes]);
  assert.equal(read.context.note.unwrapOr(""), "PR #12 merged into its base at ba5e");
  const empty = parseRunState("run-state.json", jsonFile(runStateDocument({ ...stateOf([]), context: { candidate: Maybe.nothing(), commit: Maybe.nothing(), control: Maybe.nothing(), note: Maybe.nothing() } }))).unwrapOr(() => assert.fail("did not parse"));
  assert.equal(empty.context.commit.isNothing() && empty.steps.length === 0, true);
});

test("a state file that is damaged is an error that names what is wrong", () => {
  const kindOf = (text: string): string => parseRunState("run-state.json", text).match({ ok: () => "parsed", err: (error) => `${error.kind}${"field" in error ? ` ${error.field}` : ""}` });
  assert.equal(kindOf("{"), "not-json");
  assert.equal(kindOf("{}"), "missing-field next");
  assert.equal(kindOf('{"next":0,"outcomes":{"0":"maybe"},"steps":[]}'), "wrong-type outcomes");
  assert.equal(kindOf('{"next":0,"outcomes":{},"steps":[{"id":0,"tier":"t","name":"n"}]}'), "missing-field steps[0].run");
  assert.equal(kindOf('{"next":0,"outcomes":{},"steps":[{"id":0,"tier":"t","name":"n","run":{"timeout_seconds":1,"workdir":"/","argv":["x"],"exit_rule":"odd"}}]}'), "wrong-type steps[0].run.exit_rule");
});
