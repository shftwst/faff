// Gathers what a program writes to one of its streams, to be read as text once the program has
// ended. With a limit it keeps that many bytes and then asks for the program to be stopped.

import type { Maybe } from "../../../kernel/maybe.ts";
import type { Tap } from "./supervise-child.ts";

export interface Collector {
  readonly tap: Tap;
  readonly text: () => string;
}

export const collector = (limitBytes: Maybe<number>): Collector => {
  const chunks: Buffer[] = [];
  let kept = 0;
  const tap: Tap = (chunk) => {
    const room = limitBytes.map((limit) => limit - kept).unwrapOr(chunk.length);
    const taken = chunk.length <= room ? chunk : chunk.subarray(0, Math.max(room, 0));
    chunks.push(taken);
    kept += taken.length;
    return taken.length < chunk.length ? "enough" : "more";
  };
  return { tap, text: () => Buffer.concat(chunks).toString("utf8") };
};
