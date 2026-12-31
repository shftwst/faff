// The plan of a run: which cases run, in what order, with what command and time limit. Planning
// reads the selected scenarios and the options and starts nothing. Folders in a plan are relative
// to the run folder.

import { unreachable } from "../../kernel/defect.ts";
import { Maybe } from "../../kernel/maybe.ts";
import type { Mode } from "../scenario/mode.ts";
import type { Scenario } from "./catalogue.ts";

/** The snapshot of the commit whose test files every arm is held to. */
export const HARNESS_FOLDER = "harness";
/** The folder of test files copied from the harness into each arm, so both arms run one set of assertions. */
export const SHARED_TESTS_FOLDER = "test";

export type TestReader = "node-tap" | "python-unittest";

/** A file a case cannot run without. `missingMeans` says what its absence shows. */
export interface NeededFile {
  readonly folder: string;
  readonly path: string;
  readonly missingMeans: "revision-lacks-support" | "scenario-tests-missing";
}

export type CaseStep =
  | {
      readonly kind: "test-run";
      readonly reader: TestReader;
      readonly program: string;
      readonly args: readonly string[];
      readonly workingFolder: string;
      /** The test files named on the command line, so a file that ran no test of its own can be told from one that did. */
      readonly testFiles: readonly string[];
    }
  | { readonly kind: "installed-run"; readonly mode: Mode; readonly model: string; readonly snapshotFolder: string; readonly harnessFolder: string; readonly artefactsFolder: string };

export interface PlannedCase {
  readonly scenario: string;
  readonly arm: string;
  /** The model of an installed run. A test run uses none. */
  readonly model: Maybe<string>;
  readonly trial: number;
  /** Where the case keeps its log, its result and its artefacts. */
  readonly folder: string;
  readonly needs: readonly NeededFile[];
  readonly step: CaseStep;
  readonly timeoutMs: number;
}

export interface SuitePlan {
  readonly arms: readonly string[];
  readonly cases: readonly PlannedCase[];
  /** One sentence for the report on what the selected scenarios can and cannot show. */
  readonly scope: string;
}

export interface PlanOptions {
  readonly arms: readonly string[];
  readonly models: readonly string[];
  readonly repeat: number;
  readonly timeoutMs: number;
}

// The fixture tests are still the Python ones under test/beep-boop-e2e, so they are started with Python's own runner.
const FIXTURE_TESTS_FOLDER = "test/beep-boop-e2e";

const stepFor = (scenario: Scenario, arm: string, model: Maybe<string>, folder: string): CaseStep => {
  switch (scenario.kind) {
    case "contracts":
      return {
        kind: "test-run",
        reader: "node-tap",
        program: "node",
        args: ["--import", "./test/hermetic-env.mjs", "--test", "--test-reporter=tap", ...scenario.files],
        workingFolder: arm,
        testFiles: scenario.files,
      };
    case "fixture-tests":
      return { kind: "test-run", reader: "python-unittest", program: "python3", args: ["-m", "unittest", "discover", "-s", FIXTURE_TESTS_FOLDER], workingFolder: HARNESS_FOLDER, testFiles: [] };
    case "installed":
      return { kind: "installed-run", mode: scenario.mode, model: model.unwrapOr(""), snapshotFolder: arm, harnessFolder: HARNESS_FOLDER, artefactsFolder: `${folder}/artifacts` };
    default:
      return unreachable(scenario, "stepFor");
  }
};

const needsOf = (scenario: Scenario, arm: string): readonly NeededFile[] => [
  ...scenario.requires.map((path): NeededFile => ({ folder: arm, path, missingMeans: "revision-lacks-support" })),
  ...(scenario.kind === "contracts" ? scenario.files.map((path): NeededFile => ({ folder: HARNESS_FOLDER, path, missingMeans: "scenario-tests-missing" })) : []),
];

const trialsUpTo = (count: number): readonly number[] => Array.from({ length: count }, (_, index) => index + 1);

/** Later trials take the arms in the opposite order, so neither revision always runs first. */
const armsForTrial = (arms: readonly string[], trial: number): readonly string[] => (trial % 2 === 1 ? arms : arms.toReversed());

const casesOf = (scenario: Scenario, options: PlanOptions): readonly PlannedCase[] => {
  const live = scenario.kind === "installed";
  const models: readonly Maybe<string>[] = live ? options.models.map((model) => Maybe.some(model)) : [Maybe.nothing()];
  return models.flatMap((model, modelIndex) =>
    trialsUpTo(live ? options.repeat : 1).flatMap((trial) =>
      armsForTrial(options.arms, trial).map((arm): PlannedCase => {
        const folder = `cases/${scenario.id}/${modelIndex}/${trial}/${arm}`;
        return { scenario: scenario.id, arm, model, trial, folder, needs: needsOf(scenario, arm), step: stepFor(scenario, arm, model, folder), timeoutMs: options.timeoutMs };
      }),
    ),
  );
};

const scopeOf = (scenarios: readonly Scenario[]): string =>
  scenarios.some((scenario) => scenario.kind === "installed") ? "installed workflows plus deterministic checks" : "deterministic checks only; installed model workflows are untested";

export const planSuite = (scenarios: readonly Scenario[], options: PlanOptions): SuitePlan => ({
  arms: options.arms,
  cases: scenarios.flatMap((scenario) => casesOf(scenario, options)),
  scope: scopeOf(scenarios),
});

/**
 * The environment a case's command starts in: the host's, with a scratch folder of its own for
 * temporary files, commit signing off (fixtures make their own commits and never need the
 * operator's key), and no trace of an enclosing node:test run.
 */
export const caseEnvironment = (host: ReadonlyMap<string, string>, scratchFolder: string): Readonly<Record<string, string>> => ({
  ...Object.fromEntries([...host].filter(([name]) => name !== "NODE_TEST_CONTEXT")),
  GIT_CONFIG_COUNT: "1",
  GIT_CONFIG_KEY_0: "commit.gpgSign",
  GIT_CONFIG_VALUE_0: "false",
  TMPDIR: scratchFolder,
});
