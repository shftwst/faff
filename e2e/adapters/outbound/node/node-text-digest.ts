// SHA-256 by Node's crypto module.

import { createHash } from "node:crypto";
import type { TextDigest } from "../../../application/ports/outbound/text-digest.ts";

export class NodeTextDigest implements TextDigest {
  constructor() {
    Object.freeze(this);
  }

  sha256Hex(text: string): string {
    return createHash("sha256").update(text, "utf8").digest("hex");
  }
}
