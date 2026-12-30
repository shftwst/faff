// The two hash functions the study's rules need. They are passed in, so the rules stay free of the
// platform; the Node adapter supplies them.

import { CANONICAL, jsonText } from "../json/json-text.ts";
import type { DocumentValue } from "../json/document.ts";

export interface Hashes {
  /** SHA-256 of the text's UTF-8 bytes, in lower-case hex. */
  readonly sha256Hex: (text: string) => string;
  readonly sha512: (bytes: Uint8Array) => Uint8Array;
}

/** The identity of a value: the SHA-256 of its canonical JSON text (sorted keys, no spaces, characters unescaped). */
export const digestOf = (value: DocumentValue, hashes: Hashes): string => hashes.sha256Hex(jsonText(value, CANONICAL));
