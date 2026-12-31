// Test support: an environment of stub values, so no test reads a real credential.

import type { Environment } from "../environment.ts";

export const environmentOf = (variables: Readonly<Record<string, string>>): Environment => new Map(Object.entries(variables));
