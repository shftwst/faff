// What faff leaves in the repository about a ticket's spec: the marker prep writes once the spec is
// attached to the ticket, and the copy of the spec the build captured when it started.

import type { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { parseDocument } from "./json.ts";
import type { ParseError } from "./parse-error.ts";
import { aBoolean, aText } from "./shapes.ts";

/** .faff/prep/<ticket>.json */
export interface PrepMarker {
  readonly issue: Maybe<string>;
  readonly attached: boolean;
  readonly specSha256: Maybe<string>;
  /** The tracker comment or attachment that holds the spec. */
  readonly commentId: Maybe<string>;
}

/** .faff/graft/<ticket>/captured-spec.md. `text` is Nothing when the bytes are not UTF-8, so they can equal no tracker text. */
export interface CapturedSpec {
  readonly byteLength: number;
  readonly sha256: string;
  readonly text: Maybe<string>;
}

export interface SpecRecords {
  readonly prepMarker: Maybe<PrepMarker>;
  readonly capturedSpec: Maybe<CapturedSpec>;
}

export const parsePrepMarker = (source: string, text: string): Result<PrepMarker, ParseError> =>
  parseDocument(source, text).andThen((fields) =>
    Result.struct({
      issue: fields.optional("issue", aText),
      attached: fields.optional("attached", aBoolean).map((attached) => attached.unwrapOr(false)),
      specSha256: fields.optional("spec_sha256", aText),
      commentId: fields.optional("comment_id", aText),
    }),
  );
