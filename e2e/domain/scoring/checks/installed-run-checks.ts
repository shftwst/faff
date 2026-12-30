// Every check for an installed run, in the order a report lists them.

import type { Mode } from "../../scenario/mode.ts";
import { type Scenario, builtTickets } from "../../scenario/scenario.ts";
import { blockedWorkChecks } from "./blocked-work.ts";
import { concurrencyChecks } from "./concurrency.ts";
import { deliveryChecks } from "./delivery.ts";
import { discoveredScopeChecks } from "./discovered-scope.ts";
import { ledgerChecks } from "./ledger.ts";
import { prepBuildOrderChecks } from "./prep-build-order.ts";
import { queueDiscoveryChecks } from "./queue-discovery.ts";
import { reviewChecks } from "./reviews.ts";
import { runShapeChecks } from "./run-shape.ts";
import { specChecks } from "./specs.ts";
import type { RunCheck } from "./support.ts";

export const installedRunChecks = (scenario: Scenario, mode: Mode): readonly RunCheck[] => {
  const built = builtTickets(scenario, mode);
  return [
    ...runShapeChecks(scenario),
    ...ledgerChecks(scenario, built),
    ...queueDiscoveryChecks(scenario),
    ...prepBuildOrderChecks(scenario, built),
    ...deliveryChecks(scenario, built),
    ...specChecks(scenario, built),
    ...reviewChecks(scenario, built),
    ...discoveredScopeChecks(scenario),
    ...blockedWorkChecks(scenario),
    ...concurrencyChecks(mode, built),
  ];
};
