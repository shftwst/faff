import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { SETTING_NAMES, describeSettingsError, parseLocalModels, parseSettings } from "./settings.ts";

const settings = (values: Readonly<Record<string, string>>) => parseSettings(new Map(Object.entries(values)));
const errorOf = (values: Readonly<Record<string, string>>): string => settings(values).match({ ok: () => "parsed", err: describeSettingsError });

test("a host that sets nothing gets the defaults, and no baseline", () => {
  const read = settings({}).unwrapOr(() => assert.fail("the defaults did not parse"));
  assert.deepEqual(read.pairedModels, ["haiku", "sonnet"]);
  assert.deepEqual([read.pairedRepeats, read.pairedFanout, read.pairedLocalRepeats, read.weeklyDay, read.weeklyTokenCap, read.keepRuns], [3, 4, 10, 7, 80_000_000, 120]);
  assert.deepEqual([read.pairedOnlyOnChange, read.onlyOnChange, read.gatewaySet], [true, true, false]);
  assert.deepEqual([read.installedSequential, read.installedParallel, read.installedModel], ["weekly", "off", "claude-sonnet-5-5"]);
  assert.deepEqual(read.advisorySteps, ["workflow-suite-quick", "wave-sequential", "wave-parallel"]);
  assert.equal(read.baselineRef.isNothing() && read.baselineFile.isNothing() && read.labelModel.isNothing() && read.installedReviewModel.isNothing(), true);
  assert.deepEqual([read.ledgerGrowthLimit, read.labelThreshold, read.labelBudgetSeconds], [2, 0.8, 3600]);
});

test("a value that is set replaces its default, and an empty value does not", () => {
  const read = settings({ PAIRED_REPEATS: "5", ONLY_ON_CHANGE: "no", WAVE_SEQUENTIAL: "daily", BASELINE_REF: "abc", LABEL_MODEL: " ", LOCAL_BASE_URL: "http://gateway", PAIRED_LOCAL_MODELS: "qwen=served/qwen, deep=served/deep", LEDGER_GROWTH_LIMIT: "0.5" }).unwrapOr(() => assert.fail("did not parse"));
  assert.deepEqual([read.pairedRepeats, read.onlyOnChange, read.installedSequential, read.baselineRef.unwrapOr(""), read.gatewaySet, read.ledgerGrowthLimit], [5, false, "daily", "abc", true, 0.5]);
  assert.equal(read.labelModel.isNothing(), true);
  assert.deepEqual(read.pairedLocalModels, [{ name: "qwen", served: "served/qwen" }, { name: "deep", served: "served/deep" }]);
});

test("an empty PAIRED_MODELS turns the hosted models off", () => {
  assert.deepEqual(settings({ PAIRED_MODELS: "" }).map((read) => read.pairedModels).unwrapOr(() => ["unparsed"]), []);
});

test("every wrong value is refused with the setting's name", () => {
  assert.equal(errorOf({ PAIRED_REPEATS: "three" }), 'PAIRED_REPEATS takes a whole number of 1 or more, not "three"');
  assert.equal(errorOf({ PAIRED_FANOUT: "0" }), 'PAIRED_FANOUT takes a whole number of 1 or more, not "0"');
  assert.equal(errorOf({ LABEL_THRESHOLD: "high" }), 'LABEL_THRESHOLD takes a number of zero or more, not "high"');
  assert.equal(errorOf({ WAVE_PARALLEL: "monthly" }), 'WAVE_PARALLEL takes one of daily, weekly, off, not "monthly"');
  assert.equal(errorOf({ ONLY_ON_CHANGE: "true" }), 'ONLY_ON_CHANGE takes one of yes, no, not "true"');
  assert.equal(errorOf({ PAIRED_LOCAL_MODELS: "qwen" }), 'PAIRED_LOCAL_MODELS takes name=served-id pairs, comma separated, not "qwen"');
  assert.equal(parseLocalModels("a=,b=c").isErr(), true);
});

test("the launcher hands the suite's container exactly the variables the settings are read from", () => {
  const launcher = readFileSync(new URL("../../host/run-daily.sh", import.meta.url), "utf8");
  const listed = /SETTINGS=\(([^)]*)\)/.exec(launcher)?.[1]?.split(/\s+/).filter((name) => name !== "") ?? [];
  assert.deepEqual(listed, [...SETTING_NAMES]);
});
