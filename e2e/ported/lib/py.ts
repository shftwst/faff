// Helpers that reproduce the Python behaviour the harnesses relied on, so text a model reads
// (the fake tracker's and fake forge's JSON) and the timestamps the scorer compares stay the same.

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

function escapeAscii(text: string): string {
  return text.replace(/[\u007f-￿]/g, (ch) => "\\u" + ch.charCodeAt(0).toString(16).padStart(4, "0"));
}

export interface DumpOptions {
  indent?: number;
  sortKeys?: boolean;
  /** Python's default is true: non-ASCII characters are written as \uXXXX. */
  ensureAscii?: boolean;
  /** Python's default is [", ", ": "], or [",", ": "] when indent is set. */
  separators?: [string, string];
}

/** `json.dumps` with Python's spacing: `{"a": 1, "b": [1, 2]}`. Numbers print as JavaScript prints them, so a Python float such as 1.0 must be handled by the caller. */
export function dumps(value: unknown, options: DumpOptions = {}): string {
  const { indent, sortKeys = false, ensureAscii = true } = options;
  const [itemSep, keySep] = options.separators ?? [indent === undefined ? ", " : ",", ": "];
  const text = (s: string) => (ensureAscii ? escapeAscii(JSON.stringify(s)) : JSON.stringify(s));
  const walk = (v: unknown, depth: number): string => {
    if (v === null || v === undefined) return "null";
    if (typeof v === "boolean") return v ? "true" : "false";
    if (typeof v === "number") {
      if (Number.isNaN(v)) return "NaN";
      if (!Number.isFinite(v)) return v > 0 ? "Infinity" : "-Infinity";
      return String(v);
    }
    if (typeof v === "string") return text(v);
    const pad = indent === undefined ? "" : "\n" + " ".repeat(indent * (depth + 1));
    const end = indent === undefined ? "" : "\n" + " ".repeat(indent * depth);
    if (Array.isArray(v)) {
      if (!v.length) return "[]";
      return "[" + pad + v.map((x) => walk(x, depth + 1)).join(itemSep + pad) + end + "]";
    }
    let keys = Object.keys(v as object).filter((k) => (v as Record<string, unknown>)[k] !== undefined);
    if (sortKeys) keys = keys.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    if (!keys.length) return "{}";
    return "{" + pad + keys.map((k) => text(k) + keySep + walk((v as Record<string, unknown>)[k], depth + 1)).join(itemSep + pad) + end + "}";
  };
  return walk(value, 0);
}

/** Seconds since the epoch for an ISO 8601 string that carries a time zone, else null. Mirrors `datetime.fromisoformat` on Python 3.11 closely enough for the receipts the harnesses write. */
export function stamp(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,6})\d*)?)?(Z|[+-]\d{2}:?\d{2}(?::\d{2})?)$/.exec(value.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, s = "0", frac = "", zone] = m;
  const base = Date.UTC(+y!, +mo! - 1, +d!, +h!, +mi!, +s);
  if (Number.isNaN(base)) return null;
  let offset = 0;
  if (zone !== "Z") {
    const z = /^([+-])(\d{2}):?(\d{2})/.exec(zone!)!;
    offset = (z[1] === "-" ? -1 : 1) * (+z[2]! * 3600 + +z[3]! * 60);
  }
  return base / 1000 - offset + (frac ? Number("0." + frac) : 0);
}

/** Python's `datetime.now(timezone.utc).isoformat()`, to the microsecond: `2026-12-30T10:00:00.123456+00:00`. */
export function utcNowIso(now: () => number = () => performance.timeOrigin + performance.now()): string {
  const ms = now();
  const whole = Math.floor(ms / 1000);
  const micros = Math.floor((ms - whole * 1000) * 1000);
  const iso = new Date(whole * 1000).toISOString().slice(0, 19);
  return micros ? `${iso}.${String(micros).padStart(6, "0")}+00:00` : `${iso}+00:00`;
}

/** Read and parse a JSON file, or return the fallback when it is missing or malformed. */
export async function readJson<T>(path: string, fallback: T): Promise<T> {
  const { readFile } = await import("node:fs/promises");
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch {
    return fallback;
  }
}
