// FAFF-1556; Sentry treats a returned member as verified only because both bundled executors run
// `faff dispatch verify-member --record` for each return, and treats a chain's later members as
// waiting only because a chain's worker builds them in order. Plain string checks over the skill files.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const SKILLS = join(dirname(fileURLToPath(import.meta.url)), "..", "plugin", "skills");
const read = (...p) => readFileSync(join(SKILLS, ...p), "utf8");
const PARALLEL = read("faffter-dark-concurrency-parallel", "SKILL.md");
const SEQUENTIAL = read("faffter-noon-concurrency-sequential", "SKILL.md");
const L4 = read("faff", "references", "l4.md");

const lineWith = (text, needle) => {
  const found = text.split("\n").filter((l) => l.includes(needle));
  assert.ok(found.length > 0, `no line contains: ${needle}`);
  return found;
};

test("the parallel executor runs verify-member --record on each subagent return", () => {
  assert.ok(lineWith(PARALLEL, "On each subagent return").some((l) => l.includes("faff dispatch verify-member --record")));
});

test("the sequential executor runs verify-member --record for each returned member", () => {
  assert.ok(lineWith(SEQUENTIAL, "Per-issue evidence verify").some((l) => l.includes("faff dispatch verify-member --record")));
});

test("obligation 6 says both bundled executors add --record", () => {
  assert.ok(lineWith(L4, "Both bundled executors add `--record`").some((l) => l.includes("faff dispatch verify-member")));
});

test("the collision-group line says member N+1 starts only after member N reaches a terminal state", () => {
  assert.ok(lineWith(PARALLEL, "**Collision groups**").some((l) => l.includes("member N+1 starts only after member N reaches a terminal state")));
});

test("the member-park procedure verifies a returned worker's members before parking", () => {
  const line = lineWith(PARALLEL, "**Confirm the member boundary first**")[0];
  assert.match(line, /if the member's subagent has returned, verify its members \(obligation 6\) and re-run the checkpoint; park only if the verdict still names it/);
  assert.match(line, /\*\*Never\*\* interrupt a subagent that is actually still running/);
});
