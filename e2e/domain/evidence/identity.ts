// identity.json: the commit the fixture repository was seeded at, before faff changed anything.

import type { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { parseDocument } from "../json/parse.ts";
import type { ParseError } from "../json/parse-error.ts";
import { aText } from "../json/shapes.ts";

export interface Identity {
  readonly seed: Maybe<string>;
}

export const parseIdentity = (source: string, text: string): Result<Identity, ParseError> =>
  parseDocument(source, text).andThen((fields) => Result.struct({ seed: fields.optional("seed", aText) }));
