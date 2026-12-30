// run-ledger.json: the orchestrator's own account of a run, kept up to date as the run goes.

import type { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { parseDocument } from "../json/parse.ts";
import type { ParseError } from "../json/parse-error.ts";
import { aText, aTextList, aTextMap, anInteger } from "../json/shapes.ts";

export interface Ledger {
  readonly runId: Maybe<string>;
  /** Ticket keys the run took on. Nothing when the ledger has no such field, which is not the same as an empty list. */
  readonly admitted: Maybe<readonly string[]>;
  /** How each admitted ticket ended, by ticket key. Nothing when the ledger has no such field. */
  readonly outcomes: Maybe<ReadonlyMap<string, string>>;
  readonly discoveredScopeFiled: Maybe<number>;
  readonly stopReason: Maybe<string>;
  readonly ownerStatus: Maybe<string>;
  /** The release of faff that minted the run, which builds since 0.45.0 write as `owner.faff_version`. */
  readonly faffVersion: Maybe<string>;
}

export const parseLedger = (source: string, text: string): Result<Ledger, ParseError> =>
  parseDocument(source, text).andThen((fields) =>
    Result.struct({
      runId: fields.optional("run_id", aText),
      admitted: fields.optional("admitted", aTextList),
      outcomes: fields.optional("outcomes", aTextMap),
      discoveredScopeFiled: fields.optional("discovered_scope_filed", anInteger),
      stopReason: fields.optional("stop_reason", aText),
      ownerStatus: fields.optionalWithin("owner", "status", aText),
      faffVersion: fields.optionalWithin("owner", "faff_version", aText),
    }),
  );
