// Identifiers that count up from 1 under a prefix, so a test knows each id in advance.

import type { IdSource } from "../../../application/ports/outbound/id-source.ts";

export class CountingIdSource implements IdSource {
  readonly #prefix: string;
  #drawn = 0;

  constructor(prefix: string) {
    this.#prefix = prefix;
  }

  fresh(): string {
    this.#drawn += 1;
    return `${this.#prefix}-${this.#drawn}`;
  }
}
