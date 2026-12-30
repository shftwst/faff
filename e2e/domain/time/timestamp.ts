// The time of a call, as the fakes write it: ISO 8601 in UTC to the microsecond, with the fraction
// left out when it is zero. The Python fakes wrote the same text, and the scorer reads it as an Instant.

export type Timestamp = string;

/** `epochMs` is milliseconds since the Unix epoch and may carry a fraction. */
export const timestampOf = (epochMs: number): Timestamp => {
  const wholeSeconds = Math.floor(epochMs / 1000);
  const microseconds = Math.floor((epochMs - wholeSeconds * 1000) * 1000);
  const toTheSecond = new Date(wholeSeconds * 1000).toISOString().slice(0, 19);
  return microseconds === 0 ? `${toTheSecond}+00:00` : `${toTheSecond}.${String(microseconds).padStart(6, "0")}+00:00`;
};
