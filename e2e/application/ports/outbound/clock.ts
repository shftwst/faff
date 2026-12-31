// Time is passed in, so the same evidence always scores the same and tests choose the time.

export interface Clock {
  /** Milliseconds since the Unix epoch. */
  now(): number;
}
