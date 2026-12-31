// The order Python's `random.Random(seed).shuffle(items)` gives for a text seed: CPython's seeding
// of the Mersenne Twister (MT19937) from the seed's bytes, its 32-bit output, its way of drawing a
// whole number below a bound, and its shuffle. Packets are presented in this order, so stored
// studies depend on it staying exact.

import { Maybe } from "../../kernel/maybe.ts";

const STATE_SIZE = 624;
const MIDDLE = 397;
const WORD_BYTES = 4;

// The generator's words are kept in a buffer of fixed size and read through a DataView, whose
// reads and writes always give a number. A position outside the buffer is a bug in this file, and
// the view raises a RangeError for it where an array would hand back nothing.
const wordsOfLength = (count: number): DataView => new DataView(new ArrayBuffer(count * WORD_BYTES));
const wordAt = (words: DataView, index: number): number => words.getUint32(index * WORD_BYTES);
/** Keeps the low 32 bits of `value`, as a 32-bit register does. */
const setWord = (words: DataView, index: number, value: number): void => words.setUint32(index * WORD_BYTES, value);

const wordsOf = (values: readonly number[]): DataView => {
  const words = wordsOfLength(values.length);
  values.forEach((value, index) => setWord(words, index, value));
  return words;
};

/**
 * The 32-bit words CPython seeds the generator with: the seed's UTF-8 bytes followed by their
 * SHA-512, read as one big-endian whole number and cut into words, lowest word first.
 */
export const seedWords = (seed: string, sha512: (bytes: Uint8Array) => Uint8Array): readonly number[] => {
  const text = new TextEncoder().encode(seed);
  const bytes = Uint8Array.from([...text, ...sha512(text)]);
  const view = new DataView(bytes.buffer);
  const words: number[] = [];
  for (let end = bytes.length; end > 0; end -= WORD_BYTES) {
    let word = 0;
    for (let at = Math.max(0, end - WORD_BYTES); at < end; at += 1) word = word * 256 + view.getUint8(at);
    words.push(word);
  }
  while (words.length > 1 && words.at(-1) === 0) words.pop();
  return words;
};

/** MT19937's `init_by_array`. */
const initialState = (seedKey: readonly number[]): DataView => {
  const key = wordsOf(seedKey);
  const state = wordsOfLength(STATE_SIZE);
  setWord(state, 0, 19650218);
  for (let at = 1; at < STATE_SIZE; at += 1) {
    const before = wordAt(state, at - 1);
    setWord(state, at, Math.imul(1812433253, before ^ (before >>> 30)) + at);
  }
  let i = 1;
  let j = 0;
  for (let round = Math.max(STATE_SIZE, seedKey.length); round > 0; round -= 1) {
    const before = wordAt(state, i - 1);
    setWord(state, i, (wordAt(state, i) ^ Math.imul(before ^ (before >>> 30), 1664525)) + wordAt(key, j) + j);
    i += 1;
    j += 1;
    if (i >= STATE_SIZE) {
      setWord(state, 0, wordAt(state, STATE_SIZE - 1));
      i = 1;
    }
    if (j >= seedKey.length) j = 0;
  }
  for (let round = STATE_SIZE - 1; round > 0; round -= 1) {
    const before = wordAt(state, i - 1);
    setWord(state, i, (wordAt(state, i) ^ Math.imul(before ^ (before >>> 30), 1566083941)) - i);
    i += 1;
    if (i >= STATE_SIZE) {
      setWord(state, 0, wordAt(state, STATE_SIZE - 1));
      i = 1;
    }
  }
  setWord(state, 0, 0x80000000);
  return state;
};

/** The generator's stream of 32-bit numbers. The state is private to one stream. */
const numbersFrom = (state: DataView): (() => number) => {
  let next = STATE_SIZE;
  const regenerate = (): void => {
    for (let at = 0; at < STATE_SIZE; at += 1) {
      const mixed = (wordAt(state, at) & 0x80000000) | (wordAt(state, (at + 1) % STATE_SIZE) & 0x7fffffff);
      setWord(state, at, wordAt(state, (at + MIDDLE) % STATE_SIZE) ^ (mixed >>> 1) ^ (mixed & 1 ? 0x9908b0df : 0));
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

/**
 * The items in the order Python's seeded shuffle leaves them. The shuffle swaps positions, not
 * items: the positions are whole numbers in a buffer of the list's length, and each item is then
 * read once, at the position that ended in its place. The positions are the list's own, so every
 * one of them holds an item.
 */
export const pythonShuffled = (items: readonly string[], seed: string, sha512: (bytes: Uint8Array) => Uint8Array): readonly string[] => {
  const draw = numbersFrom(initialState(seedWords(seed, sha512)));
  const positions = wordsOf(items.map((_, index) => index));
  for (let last = items.length - 1; last > 0; last -= 1) {
    const chosen = below(last + 1, draw);
    const moved = wordAt(positions, last);
    setWord(positions, last, wordAt(positions, chosen));
    setWord(positions, chosen, moved);
  }
  return Maybe.values(items.map((_, index) => Maybe.fromNullable(items[wordAt(positions, index)])));
};
