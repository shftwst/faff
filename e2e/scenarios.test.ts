// Every folder under e2e/scenarios is a scenario the daily suite will run, so each is held to the
// contract in e2e/scenarios/README.md.

import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { README_FILE, SCENARIO_FILE, SOURCE_HEADING, WATCH_FILE, parseScenario, parseWatchList } from "./domain/daily-suite/scenario.ts";
import { MODES } from "./domain/paired-trial/trial-plan.ts";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPOSITORY = path.dirname(HERE);
const SCENARIOS = path.join(HERE, "scenarios");
const folders = readdirSync(SCENARIOS, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);

test("there is a scenario, and each has a runner, a watch list and a README that names its source", () => {
  assert.equal(folders.includes("review-comment"), true);
  for (const name of folders) {
    const read = (file: string): string => readFileSync(path.join(SCENARIOS, name, file), "utf8");
    const scenario = parseScenario(`${name}/${SCENARIO_FILE}`, read(SCENARIO_FILE)).unwrapOr((error) => assert.fail(`${name}: ${error.kind}`));
    assert.equal(parseWatchList(read(WATCH_FILE)).length > 0, true, `${name} watches nothing, so it would never run again`);
    assert.equal(read(README_FILE).includes(`\n${SOURCE_HEADING}\n`), true, `${name}'s README names no source`);
    for (const code of scenario.code) assert.equal(existsSync(path.join(REPOSITORY, code)), true, `${name} names code that is not there: ${code}`);
    assert.equal(scenario.runner.some((part) => /python|\.py$/.test(part)), false, `${name} runs Python`);
  }
});

test("each scenario's runner is a command of run.ts that takes both modes", async () => {
  const { SCENARIO_TRIAL } = await import("./compose-scenario-trial.ts");
  for (const name of folders) {
    const { runner } = parseScenario(name, readFileSync(path.join(SCENARIOS, name, SCENARIO_FILE), "utf8")).unwrapOr(() => assert.fail(name));
    assert.deepEqual(runner, ["node", "e2e/run.ts", SCENARIO_TRIAL.name, name]);
    for (const mode of MODES) assert.equal(SCENARIO_TRIAL.usage.includes(`scenario-trial ${name} ${mode} `), true, `${name} ${mode}`);
  }
});
