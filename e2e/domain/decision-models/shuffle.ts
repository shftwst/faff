// The order Python's `random.Random(seed).shuffle(items)` gives for a text seed: CPython's seeding
// of the Mersenne Twister (MT19937) from the seed's bytes, its 32-bit output, its way of drawing a
// whole number below a bound, and its shuffle. Packets are presented in this order, so stored
// studies depend on it staying exact.

const STATE_SIZE = 624;
const MIDDLE = 397;

const wordAt = (words: Uint32Array | readonly number[], index: number): number => words[index] ?? 0;

/**
 * The 32-bit words CPython seeds the generator with: the seed's UTF-8 bytes followed by their
 * SHA-512, read as one big-endian whole number and cut into words, lowest word first.
 */
export const seedWords = (seed: string, sha512: (bytes: Uint8Array) => Uint8Array): readonly number[] => {
  const text = new TextEncoder().encode(seed);
  const bytes = Uint8Array.from([...text, ...sha512(text)]);
  const words: number[] = [];
  for (let end = bytes.length; end > 0; end -= 4) {
    let word = 0;
    for (let at = Math.max(0, end - 4); at < end; at += 1) word = word * 256 + (bytes[at] ?? 0);
    words.push(word);
  }
  while (words.length > 1 && words.at(-1) === 0) words.pop();
  return words;
};

/** MT19937's `init_by_array`. */
const initialState = (key: readonly number[]): Uint32Array => {
  const state = new Uint32Array(STATE_SIZE);
  state[0] = 19650218;
  for (let at = 1; at < STATE_SIZE; at += 1) {
    const before = wordAt(state, at - 1);
    state[at] = Math.imul(1812433253, before ^ (before >>> 30)) + at;
  }
  let i = 1;
  let j = 0;
  for (let round = Math.max(STATE_SIZE, key.length); round > 0; round -= 1) {
    const before = wordAt(state, i - 1);
    state[i] = (wordAt(state, i) ^ Math.imul(before ^ (before >>> 30), 1664525)) + wordAt(key, j) + j;
    i += 1;
    j += 1;
    if (i >= STATE_SIZE) {
      state[0] = wordAt(state, STATE_SIZE - 1);
      i = 1;
    }
    if (j >= key.length) j = 0;
  }
  for (let round = STATE_SIZE - 1; round > 0; round -= 1) {
    const before = wordAt(state, i - 1);
    state[i] = (wordAt(state, i) ^ Math.imul(before ^ (before >>> 30), 1566083941)) - i;
    i += 1;
    if (i >= STATE_SIZE) {
      state[0] = wordAt(state, STATE_SIZE - 1);
      i = 1;
    }
  }
  state[0] = 0x80000000;
  return state;
};

/** The generator's stream of 32-bit numbers. The state is private to one stream. */
const numbersFrom = (state: Uint32Array): (() => number) => {
  let next = STATE_SIZE;
  const regenerate = (): void => {
    for (let at = 0; at < STATE_SIZE; at += 1) {
      const mixed = (wordAt(state, at) & 0x80000000) | (wordAt(state, (at + 1) % STATE_SIZE) & 0x7fffffff);
      state[at] = wordAt(state, (at + MIDDLE) % STATE_SIZE) ^ (mixed >>> 1) ^ (mixed & 1 ? 0x9908b0df : 0);
    }
    next = 0;
  };
  return () => {
    if (next >= STATE_SIZE) regenerate();
    let number = wordAt(state, next);
    next += 1;
    number ^= number >>> 11;
    number ^= (number << 7) & 0x9d2c5680;
    number ^= (number << 15) & 0xefc60000;
    number ^= number >>> 18;
    return number >>> 0;
  };
};

/** A whole number below `bound`, for a bound from 1 to 2**32, by CPython's method: draw as many bits as the bound has and draw again while the number is too large. */
const below = (bound: number, draw: () => number): number => {
  const unusedBits = Math.clz32(bound);
  for (;;) {
    const candidate = draw() >>> unusedBits;
    if (candidate < bound) return candidate;
  }
};

/** The items in the order Python's seeded shuffle leaves them. */
export const pythonShuffled = (items: readonly string[], seed: string, sha512: (bytes: Uint8Array) => Uint8Array): readonly string[] => {
  const draw = numbersFrom(initialState(seedWords(seed, sha512)));
  const order = [...items];
  for (let last = order.length - 1; last > 0; last -= 1) {
    const chosen = below(last + 1, draw);
    const moved = order[last] ?? "";
    order[last] = order[chosen] ?? "";
    order[chosen] = moved;
  }
  return order;
};
