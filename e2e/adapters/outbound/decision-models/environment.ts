// The environment variables an adapter may read. The composition root hands in the process's own;
// a test hands in stub values, so no test reads a real credential.

import { Maybe } from "../../../kernel/maybe.ts";

export type Environment = Readonly<Record<string, string | undefined>>;

/** A variable's value, when it is set to something. */
export const variable = (environment: Environment, name: string): Maybe<string> => Maybe.fromNullable(environment[name]).filter((value) => value !== "");
