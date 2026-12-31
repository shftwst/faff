import assert from "node:assert/strict";
import { test } from "node:test";
import type { CompareArmsRequest } from "../../../application/ports/inbound/compare-arms.ts";
import type { PreparePacketsRequest } from "../../../application/ports/inbound/prepare-packets.ts";
import type { RunArmRequest } from "../../../application/ports/inbound/run-arm.ts";
import type { VerifyHistoryRequest } from "../../../application/ports/inbound/verify-history.ts";
import type { Comparison } from "../../../domain/decision-models/comparison.ts";
import type { ArmIdentity } from "../../../domain/decision-models/arm.ts";
import { summarise } from "../../../domain/decision-models/statistics.ts";
import { decision, distribution } from "../../../domain/decision-models/testing/samples.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { DECISION_MODELS_USAGE, DecisionModelsCommand, type DecisionModelsUseCases } from "./decision-models-command.ts";

interface Requests {
  readonly prepare: PreparePacketsRequest[];
  readonly run: RunArmRequest[];
  readonly compare: CompareArmsRequest[];
  readonly verifyHistory: VerifyHistoryRequest[];
}

const ARM: ArmIdentity = { schema: 2, suite: "suite", provider: "external", model: "model-a", adapter: "adapter", adapterRevision: Maybe.nothing(), keyDigest: "key" };
const SUMMARY = summarise([{ expected: "supported", decision: decision("supported", { probabilities: distribution(1, 0, 0) }) }]);
const ROUTING = { firstStageRetained: 0, fallbackRequired: 1, retainedFraction: Maybe.some(0), firstStageFalseClearances: 0, pairedOutcome: SUMMARY };
const USAGE = { totalsOnSuccess: [{ name: "requests", value: 1 }], casesReportingEachCounter: [{ name: "requests", value: 1 }], recordedAttempts: 1, failedOrIncompleteAttempts: 0 };
const COMPARISON: Comparison = {
  a: ARM,
  b: { ...ARM, model: "model-b", adapterRevision: Maybe.some("r2") },
  threshold: 1,
  splits: [{ split: "holdout", panels: [{ name: "all", a: SUMMARY, b: SUMMARY, pairedCorrectness: [{ outcome: "both_correct", cases: 1 }] }], usageA: USAGE, usageB: USAGE, disagreementIds: ["café-1"], simulatedAThenB: ROUTING, simulatedBThenA: ROUTING }],
};

/** Use cases that note each request and succeed, unless a failure is given for one of them. */
const noting = (failing: Partial<DecisionModelsUseCases> = {}): { readonly command: DecisionModelsCommand; readonly requests: Requests } => {
  const requests: Requests = { prepare: [], run: [], compare: [], verifyHistory: [] };
  const useCases: DecisionModelsUseCases = {
    prepare: { execute: async (request) => (requests.prepare.push(request), Result.ok({ cases: 51 })) },
    run: { execute: async (request) => (requests.run.push(request), Result.ok({ completed: 51, attempts: 52 })) },
    compare: { execute: async (request) => (requests.compare.push(request), Result.ok(COMPARISON)) },
    verifyHistory: { execute: async (request) => (requests.verifyHistory.push(request), Result.ok({ cases: 33, excerpts: 58, commits: 9 })) },
    ...failing,
  };
  return { command: new DecisionModelsCommand(useCases, "/repo/verification/decision-models"), requests };
};

const usageErrorOf = (stderr: string): string => {
  assert.ok(stderr.startsWith(DECISION_MODELS_USAGE), stderr);
  return stderr.slice(DECISION_MODELS_USAGE.length);
};

test("prepare takes case files, a new folder and a seed, and prints the number of cases", async () => {
  const { command, requests } = noting();
  assert.deepEqual(await command.run(["prepare", "controls.json", "history-cases.json", "--out", "runs/frozen"]), { exitCode: 0, stdout: '{\n  "cases": 51\n}\n', stderr: "" });
  await command.run(["prepare", "--seed", "study-2", "--out", "runs/two", "private.json"]);
  assert.deepEqual(requests.prepare, [
    { corpusPaths: ["controls.json", "history-cases.json"], outFolder: "runs/frozen", seed: "review-decisions-v1" },
    { corpusPaths: ["private.json"], outFolder: "runs/two", seed: "study-2" },
  ]);
});

test("run takes the packets, the run file, the provider and the model, with defaults for the rest", async () => {
  const { command, requests } = noting();
  const base = ["run", "--packets", "p.json", "--out", "arm.json", "--provider", "jev", "--model", "jev-1.14.0"];
  assert.deepEqual(await command.run(base), { exitCode: 0, stdout: '{\n  "completed": 51,\n  "attempts": 52\n}\n', stderr: "" });
  await command.run(["run", "--packets", "p.json", "--out", "arm.json", "--provider", "external", "--model", "m", "--command", '["node","a.mjs"]', "--adapter-revision", "r2", "--timeout", "30", "--retry-failed"]);
  assert.deepEqual(requests.run, [
    { packetsPath: "p.json", outPath: "arm.json", provider: "jev", model: "jev-1.14.0", command: Maybe.nothing(), adapterRevision: Maybe.nothing(), timeoutSeconds: 180, retryFailed: false },
    { packetsPath: "p.json", outPath: "arm.json", provider: "external", model: "m", command: Maybe.some('["node","a.mjs"]'), adapterRevision: Maybe.some("r2"), timeoutSeconds: 30, retryFailed: true },
  ]);
});

test("compare prints the report with the Python field names, null for a rate with no denominator, and whole rates without a decimal point", async () => {
  const { command, requests } = noting();
  const output = await command.run(["compare", "--key", "key.json", "--a", "a.json", "--b", "b.json", "--split", "holdout", "--threshold", "1"]);
  assert.deepEqual(requests.compare, [{ keyPath: "key.json", aPath: "a.json", bPath: "b.json", threshold: 1, split: "holdout" }]);
  assert.equal(output.exitCode, 0);
  const report = JSON.parse(output.stdout);
  assert.deepEqual(Object.keys(report), ["a", "b", "threshold", "splits"]);
  assert.deepEqual(report.b, { schema: 2, suite: "suite", provider: "external", model: "model-b", adapter: "adapter", adapter_revision: "r2", key_digest: "key" });
  const holdout = report.splits.holdout;
  assert.deepEqual(Object.keys(holdout), ["panels", "usage_a", "usage_b", "disagreement_ids", "simulated_a_then_b", "simulated_b_then_a"]);
  assert.deepEqual(holdout.panels.all.a, {
    cases: 1, correct: 1, accuracy: 1, multiclass_brier: 0, cases_with_probabilities: 1,
    confusion_expected_by_predicted: { supported: { supported: 1, contradicted: 0, insufficient: 0 }, contradicted: { supported: 0, contradicted: 0, insufficient: 0 }, insufficient: { supported: 0, contradicted: 0, insufficient: 0 } },
    false_clearances: 0, false_clear_rate_among_unproved: null, error_rate_among_clearances: 0,
  });
  assert.deepEqual(holdout.panels.all.paired_correctness, { both_correct: 1 });
  assert.deepEqual(holdout.usage_a, { totals_on_success: { requests: 1 }, cases_reporting_each_counter: { requests: 1 }, recorded_attempts: 1, failed_or_incomplete_attempts: 0 });
  assert.deepEqual(Object.keys(holdout.simulated_a_then_b), ["first_stage_retained", "fallback_required", "retained_fraction", "first_stage_false_clearances", "paired_outcome"]);
  // A whole-valued rate is written 1 and 0, never 1.0 and 0.0, and text outside ASCII is escaped.
  assert.match(output.stdout, /"threshold": 1,\n/);
  assert.match(output.stdout, /"accuracy": 1,\n/);
  assert.match(output.stdout, /"retained_fraction": 0,\n/);
  assert.ok(!/\d\.0[,\n]/.test(output.stdout));
  assert.match(output.stdout, /"caf\\u00e9-1"/);
});

test("compare defaults to every split and a threshold of 0.9", async () => {
  const { command, requests } = noting();
  await command.run(["compare", "--key", "key.json", "--a", "a.json", "--b", "b.json"]);
  assert.deepEqual(requests.compare, [{ keyPath: "key.json", aPath: "a.json", bPath: "b.json", threshold: 0.9, split: "all" }]);
});

test("verify-history checks the data folder's own checkout unless another is named, and prints one line", async () => {
  const { command, requests } = noting();
  assert.deepEqual(await command.run(["verify-history"]), { exitCode: 0, stdout: "Verified 58 source excerpts for 33 cases at 9 commits.\n", stderr: "" });
  await command.run(["verify-history", "--repo", "/other/checkout"]);
  assert.deepEqual(requests.verifyHistory, [
    { dataFolder: "/repo/verification/decision-models", repository: "/repo/verification/decision-models" },
    { dataFolder: "/repo/verification/decision-models", repository: "/other/checkout" },
  ]);
});

test("wrong arguments exit 2 with the usage and the reason, and no use case is asked", async () => {
  const { command, requests } = noting();
  const refused: readonly (readonly [readonly string[], string])[] = [
    [[], "decision-models: error: choose one of prepare, run, compare, verify-history\n"],
    [["grade"], "decision-models: error: choose one of prepare, run, compare, verify-history\n"],
    [["prepare", "controls.json"], "decision-models: error: the following arguments are required: --out\n"],
    [["prepare", "--out", "runs/frozen"], "decision-models: error: the following arguments are required: corpora\n"],
    [["run", "--packets", "p.json"], "decision-models: error: the following arguments are required: --out, --provider, --model\n"],
    [["run", "--packets", "p.json", "--out", "o.json", "--provider", "chat", "--model", "m"], "decision-models: error: argument --provider: invalid choice: 'chat' (choose from jev, opus, openrouter-decisions, external)\n"],
    [["run", "--packets", "p.json", "--out", "o.json", "--provider", "jev", "--model", "m", "--timeout", "1.5"], "decision-models: error: argument --timeout: invalid int value: '1.5'\n"],
    [["compare", "--key", "k.json", "--a", "a.json"], "decision-models: error: the following arguments are required: --b\n"],
    [["compare", "--key", "k.json", "--a", "a.json", "--b", "b.json", "--split", "test"], "decision-models: error: argument --split: invalid choice: 'test' (choose from calibration, holdout, all)\n"],
    [["compare", "--key", "k.json", "--a", "a.json", "--b", "b.json", "--threshold", "high"], "decision-models: error: argument --threshold: invalid float value: 'high'\n"],
    [["compare", "--key", "k.json", "--a", "a.json", "--b", "b.json", "--threshold", "0x1"], "decision-models: error: argument --threshold: invalid float value: '0x1'\n"],
  ];
  for (const [args, reason] of refused) {
    const output = await command.run(args);
    assert.deepEqual([output.exitCode, output.stdout, usageErrorOf(output.stderr)], [2, "", reason], args.join(" "));
  }
  const unknownFlag = await command.run(["run", "--packets", "p.json", "--out", "o.json", "--provider", "jev", "--model", "m", "--verbose"]);
  assert.equal(unknownFlag.exitCode, 2);
  assert.match(usageErrorOf(unknownFlag.stderr), /^decision-models: error: .*--verbose/);
  assert.deepEqual(requests, { prepare: [], run: [], compare: [], verifyHistory: [] });
});

test("help prints the usage and exits 0", async () => {
  const { command } = noting();
  for (const flag of ["-h", "--help"]) assert.deepEqual(await command.run([flag]), { exitCode: 0, stdout: DECISION_MODELS_USAGE, stderr: "" });
});

test("a refusal exits 1 with the use case's own reason on standard error", async () => {
  const run = noting({ run: { execute: async () => Result.err({ kind: "run-file-of-another-arm", path: "arm.json", mismatch: { kind: "started-by-earlier-harness", schema: 1 } }) } });
  const resumed = await run.command.run(["run", "--packets", "p.json", "--out", "arm.json", "--provider", "jev", "--model", "jev-1.14.0"]);
  assert.deepEqual([resumed.exitCode, resumed.stdout], [1, ""]);
  assert.match(resumed.stderr, /^decision-models: arm\.json: the run file was started by another version of the harness \(arm schema 1; this harness writes 2\)\./);

  const prepare = noting({ prepare: { execute: async () => Result.err({ kind: "too-few-groups", groups: 1 }) } });
  assert.deepEqual(await prepare.command.run(["prepare", "one.json", "--out", "runs/new"]), { exitCode: 1, stdout: "", stderr: "decision-models: need at least two independent case groups; found 1\n" });

  const compare = noting({ compare: { execute: async () => Result.err({ kind: "answer-key-changed", arm: "b" }) } });
  assert.deepEqual(await compare.command.run(["compare", "--key", "k.json", "--a", "a.json", "--b", "b.json"]), { exitCode: 1, stdout: "", stderr: "decision-models: answer key has changed since run b was collected\n" });

  const history = noting({ verifyHistory: { execute: async () => Result.err({ kind: "evidence-not-upheld", cause: { kind: "wrong-blob", caseId: "h1", evidence: 2, path: "src/a.txt" } }) } });
  assert.deepEqual(await history.command.run(["verify-history"]), { exitCode: 1, stdout: "", stderr: "Historical evidence check failed: h1 E2: wrong blob for src/a.txt\n" });
});
