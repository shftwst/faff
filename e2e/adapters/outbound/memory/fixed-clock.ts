// A clock that always shows the same time, for tests.

import type { Clock } from "../../../application/ports/outbound/clock.ts";

export class FixedClock implements Clock {
  readonly #epochMs: number;

  constructor(epochMs: number) {
    this.#epochMs = epochMs;
    Object.freeze(this);
  }

  now(): number {
    return this.#epochMs;
  }
}
