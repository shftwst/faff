// Test support: a placement for tests whose subject is something else.

import type { UntrustedCodePlacement } from "../placement.ts";

export const IN_A_TEST_CONTAINER: UntrustedCodePlacement = { where: "inner-container", basis: "docker answers and holds the image node:test" };
export const TEST_PLACEMENT_DOCUMENT = { where: "inner-container", basis: "docker answers and holds the image node:test" } as const;
