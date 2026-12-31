// The machine's clock, to better than a millisecond.

import type { Clock } from "../../../application/ports/outbound/clock.ts";

export class SystemClock implements Clock {
  constructor() {
    Object.freeze(this);
  }

  now(): number {
    return performance.timeOrigin + performance.now();
  }
}
