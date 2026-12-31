// SHA-256 and SHA-512 by Node's crypto module: the digest the tracker records for an attachment,
// and the two hash functions the decision-model study's rules are handed.

import { createHash } from "node:crypto";
import type { TextDigest } from "../../../application/ports/outbound/text-digest.ts";
import type { Hashes } from "../../../domain/decision-models/hashes.ts";

export class NodeHashes implements TextDigest, Hashes {
  constructor() {
    Object.freeze(this);
  }

  sha256Hex(text: string): string {
    return createHash("sha256").update(text, "utf8").digest("hex");
  }

  sha256HexOfBytes(bytes: Uint8Array): string {
    return createHash("sha256").update(bytes).digest("hex");
  }

  sha512(bytes: Uint8Array): Uint8Array {
    return new Uint8Array(createHash("sha512").update(bytes).digest());
  }
}
