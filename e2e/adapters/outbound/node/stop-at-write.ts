// Loaded into a program of a journey before its own code (node --import), to stop the program dead
// around one of its writes. It is how a journey shows what faff leaves when it is killed between two
// records that belong together.
//
// The fault is described in JOURNEY_STOP_AT, as JSON: { pathEndsWith, occurrence, when }. A write is
// counted when the program asks Node's synchronous file calls to write, append, rename, copy or link
// to a path that ends with `pathEndsWith`, or closes a file it opened there for writing. On the
// write numbered `occurrence` the program is killed with SIGKILL, before the write (`when` "before")
// or after it ("after"), and one line is first added to the file named in JOURNEY_STOP_MARKER.
// Nothing is flushed and no exit handler runs, as when the machine loses power.
//
// Each process counts for itself, so a program faff starts counts its own writes from 1. Writes made
// through promises, streams or another program (git) are not seen.

import fs from "node:fs";

interface StopAt {
  readonly pathEndsWith: string;
  readonly occurrence: number;
  readonly when: "before" | "after";
}

const readSpec = (): StopAt | undefined => {
  const text = process.env["JOURNEY_STOP_AT"];
  if (text === undefined || text === "") return undefined;
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null) return undefined;
    const { pathEndsWith, occurrence, when } = parsed as Record<string, unknown>;
    if (typeof pathEndsWith !== "string" || typeof occurrence !== "number" || (when !== "before" && when !== "after")) return undefined;
    return { pathEndsWith, occurrence, when };
  } catch {
    return undefined;
  }
};

const spec = readSpec();
const marker = process.env["JOURNEY_STOP_MARKER"];

if (spec !== undefined && marker !== undefined && marker !== "") {
  const append = fs.appendFileSync.bind(fs);
  let seen = 0;

  const stop = (target: string): void => {
    append(marker, `${JSON.stringify({ pid: process.pid, path: target, occurrence: spec.occurrence, when: spec.when })}\n`);
    process.kill(process.pid, "SIGKILL");
    // SIGKILL cannot be caught, and this thread may run a moment longer before it lands.
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10_000);
  };

  const named = (target: unknown): string => (typeof target === "string" ? target : target instanceof URL || Buffer.isBuffer(target) ? String(target) : "");

  const isTheWrite = (target: string): boolean => {
    if (target === "" || !target.endsWith(spec.pathEndsWith)) return false;
    seen += 1;
    return seen === spec.occurrence;
  };

  // Node makes some of these calls out of others (an append is a write with a flag), so only the call the program itself made is counted.
  let inside = false;

  /** Wraps a file call so that it is stopped around the write to the path at `pathArgument`. */
  const guarded = <Args extends unknown[], Returned>(call: (...args: Args) => Returned, pathArgument: number): ((...args: Args) => Returned) =>
    (...args: Args): Returned => {
      if (inside) return call(...args);
      const target = named(args[pathArgument]);
      const hit = isTheWrite(target);
      if (hit && spec.when === "before") stop(target);
      inside = true;
      try {
        const returned = call(...args);
        if (hit) stop(target);
        return returned;
      } finally {
        inside = false;
      }
    };

  fs.writeFileSync = guarded(fs.writeFileSync.bind(fs), 0) as typeof fs.writeFileSync;
  fs.appendFileSync = guarded(fs.appendFileSync.bind(fs), 0) as typeof fs.appendFileSync;
  fs.renameSync = guarded(fs.renameSync.bind(fs), 1) as typeof fs.renameSync;
  fs.copyFileSync = guarded(fs.copyFileSync.bind(fs), 1) as typeof fs.copyFileSync;
  fs.linkSync = guarded(fs.linkSync.bind(fs), 1) as typeof fs.linkSync;

  // A file opened for writing counts as one write, made when it is closed.
  const openedForWriting = new Map<number, string>();
  const open = fs.openSync.bind(fs);
  const close = fs.closeSync.bind(fs);
  const writes = (flags: unknown): boolean => (typeof flags === "string" ? /[wa+]/.test(flags) : typeof flags === "number" && (flags & (fs.constants.O_WRONLY | fs.constants.O_RDWR)) !== 0);

  fs.openSync = ((...args: Parameters<typeof fs.openSync>): number => {
    if (inside) return open(...args);
    const target = named(args[0]);
    const counted = writes(args[1]) && isTheWrite(target);
    if (counted && spec.when === "before") stop(target);
    const descriptor = open(...args);
    if (counted) openedForWriting.set(descriptor, target);
    return descriptor;
  }) as typeof fs.openSync;

  fs.closeSync = ((descriptor: number): void => {
    close(descriptor);
    const target = openedForWriting.get(descriptor);
    if (target !== undefined) stop(target);
  }) as typeof fs.closeSync;
}
