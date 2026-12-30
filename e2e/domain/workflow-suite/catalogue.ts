// The catalogue of workflow scenarios as data. Each scenario names one workflow contract and the
// kind of run that shows whether it holds.

import type { Mode } from "../scenario/mode.ts";

interface ScenarioFields {
  readonly id: string;
  readonly description: string;
  /** Files the revision under test must hold for the scenario to apply to it, relative to the repository root. */
  readonly requires: readonly string[];
}

/** A group of faff's own test files, run with node:test against the revision under test. */
export interface ContractsScenario extends ScenarioFields {
  readonly kind: "contracts";
  readonly files: readonly string[];
}

/** The tests of the disposable tracker, forge and scorer. No model is started. */
export interface FixtureTestsScenario extends ScenarioFields {
  readonly kind: "fixture-tests";
}

/** A whole installed run through an agent harness and a model. */
export interface InstalledScenario extends ScenarioFields {
  readonly kind: "installed";
  readonly mode: Mode;
}

export type Scenario = ContractsScenario | FixtureTestsScenario | InstalledScenario;

export const SCENARIO_KINDS = ["contracts", "fixture-tests", "installed"] as const;

export type ScenarioKind = (typeof SCENARIO_KINDS)[number];

export interface Catalogue {
  readonly scenarios: readonly Scenario[];
  /** Workflows the suite does not cover, printed in every report. */
  readonly coverageGaps: readonly string[];
}
