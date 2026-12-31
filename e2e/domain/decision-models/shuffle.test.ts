import assert from "node:assert/strict";
import { test } from "node:test";
import { pythonShuffled, seedWords } from "./shuffle.ts";
import { HASHES } from "./testing/samples.ts";

const numbered = (count: number): readonly string[] => Array.from({ length: count }, (_, index) => String(index).padStart(2, "0"));

// Each order below is what CPython 3.11.2 printed for
//   items = [f"{i:02d}" for i in range(n)]; random.Random(seed).shuffle(items)
// on 2026-12-30. They cover the default seed, an empty seed, a seed outside ASCII and a seed longer
// than one hash block.
const KNOWN_ORDERS: readonly (readonly [string, readonly string[]])[] = [
  ["review-decisions-v1", ["03", "09", "06", "04", "01", "07", "05", "00", "08", "02"]],
  ["test", ["03", "04", "00", "01", "02", "06", "05"]],
  ["", ["02", "00", "04", "01", "03"]],
  ["ünï-çödé-✓", ["05", "03", "06", "10", "04", "01", "11", "00", "09", "08", "02", "07"]],
  [
    "a".repeat(200),
    ["26", "20", "08", "24", "23", "28", "12", "30", "31", "27", "07", "05", "00", "10", "13", "29", "25", "32", "09", "22", "18", "17", "15", "14", "06", "21", "16", "02", "01", "03", "11", "19", "04"],
  ],
];

test("the seeded shuffle gives the orders CPython gives", () => {
  for (const [seed, order] of KNOWN_ORDERS) assert.deepEqual(pythonShuffled(numbered(order.length), seed, HASHES.sha512), order, `seed ${JSON.stringify(seed.slice(0, 20))}`);
});

test("the shuffle leaves its input as it was and loses no item", () => {
  const items = numbered(40);
  const shuffled = pythonShuffled(items, "test", HASHES.sha512);
  assert.deepEqual(items, numbered(40));
  assert.deepEqual([...shuffled].sort(), items);
  assert.notDeepEqual(shuffled, items);
});

test("lists of none and of one come back as they are", () => {
  assert.deepEqual(pythonShuffled([], "test", HASHES.sha512), []);
  assert.deepEqual(pythonShuffled(["only"], "test", HASHES.sha512), ["only"]);
});

test("the seed becomes 32-bit words: its bytes and their SHA-512 as one number, lowest word first", () => {
  const words = seedWords("test", HASHES.sha512);
  // 4 bytes of seed and 64 of hash make 17 words; the highest holds the seed's own bytes, "test".
  assert.equal(words.length, 17);
  assert.equal(words.at(-1), 0x74657374);
  const hash = HASHES.sha512(new TextEncoder().encode("test"));
  assert.equal(words[0], new DataView(hash.buffer, hash.byteOffset).getUint32(60));
});
