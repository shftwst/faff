// Python behaviour the decision-model study depends on: error names that are written into run
// files, dictionary subscripts that fail on a missing key, truthiness, and the seeded shuffle.

import { createHash } from "node:crypto";

export type Dict = Record<string, any>;

export class ValueError extends Error {
  name = "ValueError";
}

export class KeyError extends Error {
  name = "KeyError";
}

export class JSONDecodeError extends ValueError {
  name = "JSONDecodeError";
}

/** An error whose `name` is the Python exception name the run file records. */
export function named_error(name: string, message: string): Error {
  const error = new Error(message);
  error.name = name;
  return error;
}

export function is_dict(value: unknown): value is Dict {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** `container[key]` on a Python dict: a missing key is an error, not undefined. */
export function item(container: unknown, key: string): any {
  if (!is_dict(container)) throw new TypeError(`cannot read ${JSON.stringify(key)} from a value that is not an object`);
  if (!Object.hasOwn(container, key)) throw new KeyError(`'${key}'`);
  return container[key];
}

/** Python truthiness: empty strings, lists and objects are false. */
export function truthy(value: unknown): boolean {
  if (Array.isArray(value)) return value.length > 0;
  if (is_dict(value)) return Object.keys(value).length > 0;
  return Boolean(value);
}

export function loads(text: unknown): any {
  if (typeof text !== "string") throw new TypeError("the JSON document must be text");
  try {
    return JSON.parse(text);
  } catch (failure) {
    throw new JSONDecodeError(failure instanceof Error ? failure.message : "invalid JSON");
  }
}

/** `math.isclose(a, b, abs_tol=...)` with Python's default relative tolerance. */
export function isclose(a: number, b: number, abs_tol: number): boolean {
  return Math.abs(a - b) <= Math.max(1e-9 * Math.max(Math.abs(a), Math.abs(b)), abs_tol);
}

export function same_members(values: Iterable<string>, expected: Iterable<string>): boolean {
  const left = new Set(values);
  const right = new Set(expected);
  return left.size === right.size && [...left].every((value) => right.has(value));
}

/** `str.splitlines()`: Python splits on more than "\n", and drops no text but the final break. */
export function splitlines(text: string): string[] {
  const lines = text.split(/\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/);
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

const N = 624;
const M = 397;

/** CPython's `random.Random(seed)` for a string seed, far enough to reproduce `shuffle`. */
export class Random {
  mt = new Uint32Array(N);
  index = N;

  constructor(seed: string) {
    // CPython seeds from the big-endian integer of seed bytes followed by their SHA-512,
    // handed to the generator as 32-bit words, lowest word first.
    const text = Buffer.from(seed, "utf8");
    const bytes = Buffer.concat([text, createHash("sha512").update(text).digest()]);
    const key: number[] = [];
    for (let end = bytes.length; end > 0; end -= 4) {
      let word = 0;
      for (let i = Math.max(0, end - 4); i < end; i++) word = word * 256 + bytes[i]!;
      key.push(word);
    }
    while (key.length > 1 && key[key.length - 1] === 0) key.pop();
    this.init_by_array(key);
  }

  init_genrand(seed: number): void {
    const mt = this.mt;
    mt[0] = seed;
    for (let i = 1; i < N; i++) mt[i] = Math.imul(1812433253, mt[i - 1]! ^ (mt[i - 1]! >>> 30)) + i;
    this.index = N;
  }

  init_by_array(key: number[]): void {
    const mt = this.mt;
    this.init_genrand(19650218);
    let i = 1;
    let j = 0;
    for (let k = Math.max(N, key.length); k > 0; k--) {
      mt[i] = (mt[i]! ^ Math.imul(mt[i - 1]! ^ (mt[i - 1]! >>> 30), 1664525)) + key[j]! + j;
      i++;
      j++;
      if (i >= N) {
        mt[0] = mt[N - 1]!;
        i = 1;
      }
      if (j >= key.length) j = 0;
    }
    for (let k = N - 1; k > 0; k--) {
      mt[i] = (mt[i]! ^ Math.imul(mt[i - 1]! ^ (mt[i - 1]! >>> 30), 1566083941)) - i;
      i++;
      if (i >= N) {
        mt[0] = mt[N - 1]!;
        i = 1;
      }
    }
    mt[0] = 0x80000000;
  }

  genrand_uint32(): number {
    const mt = this.mt;
    if (this.index >= N) {
      for (let k = 0; k < N; k++) {
        const y = (mt[k]! & 0x80000000) | (mt[(k + 1) % N]! & 0x7fffffff);
        mt[k] = mt[(k + M) % N]! ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0);
      }
      this.index = 0;
    }
    let y = mt[this.index++]!;
    y ^= y >>> 11;
    y ^= (y << 7) & 0x9d2c5680;
    y ^= (y << 15) & 0xefc60000;
    y ^= y >>> 18;
    return y >>> 0;
  }

  /** A whole number below `n`, for `n` under 2**32, by CPython's rejection method. */
  randbelow(n: number): number {
    const bits = 32 - Math.clz32(n);
    let r = this.genrand_uint32() >>> (32 - bits);
    while (r >= n) r = this.genrand_uint32() >>> (32 - bits);
    return r;
  }

  shuffle<T>(values: T[]): void {
    for (let i = values.length - 1; i > 0; i--) {
      const j = this.randbelow(i + 1);
      [values[i], values[j]] = [values[j]!, values[i]!];
    }
  }
}
