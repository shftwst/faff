// Test support: small scenarios and catalogues.

import type { Catalogue, ContractsScenario, FixtureTestsScenario, InstalledScenario } from "../catalogue.ts";

export const contracts = (id: string, more: Partial<ContractsScenario> = {}): ContractsScenario => ({
  kind: "contracts",
  id,
  description: `what ${id} shows`,
  files: [`test/${id}.test.mjs`],
  requires: [],
  ...more,
});

export const fixtureTests = (id: string): FixtureTestsScenario => ({ kind: "fixture-tests", id, description: `what ${id} shows`, requires: [] });

export const installed = (id: string, mode: InstalledScenario["mode"]): InstalledScenario => ({ kind: "installed", id, description: `what ${id} shows`, requires: [], mode });

export const CATALOGUE: Catalogue = {
  scenarios: [contracts("reviews"), fixtureTests("fixtures"), installed("sequential-run", "sequential"), installed("parallel-run", "parallel")],
  coverageGaps: ["hosted trackers"],
};
