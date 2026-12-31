// Reading a variable from the environment an adapter was handed. The composition root hands in the
// process's own (adapters/outbound/node/host-environment.ts); a test hands in stub values, so no
// test reads a real credential.

import { Maybe } from "../../../kernel/maybe.ts";

export type Environment = ReadonlyMap<string, string>;

/** A variable's value, when it is set to something. */
export const variable = (environment: Environment, name: string): Maybe<string> => Maybe.fromNullable(environment.get(name)).filter((value) => value !== "");
