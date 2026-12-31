// What faff leaves in the repository about a ticket's spec: the marker prep writes once the spec is
// attached to the ticket, and the copy of the spec the build captured when it started.

import type { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import { parseDocument } from "../json/parse.ts";
import type { ParseError } from "../json/parse-error.ts";
import { aBoolean, aText } from "../json/shapes.ts";

/** .faff/prep/<ticket>.json */
export interface PrepMarker {
  readonly issue: Maybe<string>;
  /** Whether prep recorded the spec as attached. Nothing when the marker has no such field. */
  readonly attached: Maybe<boolean>;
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

/** Text exactly as the bytes spell it: a byte order mark is kept, and bytes that are not UTF-8 give an error. */
const decodeStrictly = (bytes: Uint8Array): Result<string, unknown> => Result.attempt(() => new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes));

/** Describes the bytes of a captured spec, given their SHA-256. */
export const capturedSpecOf = (bytes: Uint8Array, sha256: string): CapturedSpec => ({ byteLength: bytes.byteLength, sha256, text: decodeStrictly(bytes).toMaybe() });

export interface SpecRecords {
  readonly prepMarker: Maybe<PrepMarker>;
  readonly capturedSpec: Maybe<CapturedSpec>;
}

export const parsePrepMarker = (source: string, text: string): Result<PrepMarker, ParseError> =>
  parseDocument(source, text).andThen((fields) =>
    Result.struct({
      issue: fields.optional("issue", aText),
      attached: fields.optional("attached", aBoolean),
      specSha256: fields.optional("spec_sha256", aText),
      commentId: fields.optional("comment_id", aText),
    }),
  );
