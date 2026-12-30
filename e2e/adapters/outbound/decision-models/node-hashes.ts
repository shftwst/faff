// SHA-256 and SHA-512 by Node's crypto module.

import { createHash } from "node:crypto";
import type { Hashes } from "../../../domain/decision-models/hashes.ts";

export const NODE_HASHES: Hashes = Object.freeze({
  sha256Hex: (text: string): string => createHash("sha256").update(text, "utf8").digest("hex"),
  sha512: (bytes: Uint8Array): Uint8Array => new Uint8Array(createHash("sha512").update(bytes).digest()),
});
