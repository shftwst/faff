// Describes the bytes of a captured spec: their digest, and their text when they are UTF-8.

import { Result } from "../../kernel/result.ts";
import type { CapturedSpec } from "../../domain/evidence/spec-records.ts";

const HEX_DIGITS = 2;

const hex = (bytes: Uint8Array): string => Array.from(bytes, (byte) => byte.toString(16).padStart(HEX_DIGITS, "0")).join("");

/** Text exactly as the bytes spell it: a byte order mark is kept, and bytes that are not UTF-8 give Nothing. */
const decodeStrictly = (bytes: Uint8Array): Result<string, unknown> => Result.attempt(() => new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes));

export const describeCapturedSpec = async (bytes: Uint8Array): Promise<CapturedSpec> => ({
  byteLength: bytes.byteLength,
  sha256: hex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))),
  text: decodeStrictly(bytes).toMaybe(),
});
