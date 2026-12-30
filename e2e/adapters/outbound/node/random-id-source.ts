// Fresh identifiers as random UUIDs.

import { randomUUID } from "node:crypto";
import type { IdSource } from "../../../application/ports/outbound/id-source.ts";

export class RandomIdSource implements IdSource {
  constructor() {
    Object.freeze(this);
  }

  fresh(): string {
    return randomUUID();
  }
}
