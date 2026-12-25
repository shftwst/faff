// FAFF-341. Graft resolves the review loop bound once. The reviewer judges the current diff.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runCli } from "./helpers/run-cli.mjs";
import {
  resolveReviewIterationCap,
} from "../plugin/skills/faff/bin/lib/review-iteration-cap.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..");
const GRAFT_SKILL = join(REPO, "plugin", "skills", "faff-graft", "SKILL.md");
const REVIEW_SKILL = join(REPO, "plugin", "skills", "faffter-noon-review", "SKILL.md");

test("resolveReviewIterationCap: the canonical 1/3/5/10 table, case-insensitive", () => {
  assert.equal(resolveReviewIterationCap("low").cap, 1);
  assert.equal(resolveReviewIterationCap("medium").cap, 3);
  assert.equal(resolveReviewIterationCap("high").cap, 5);
  assert.equal(resolveReviewIterationCap("full").cap, 10);
  assert.equal(resolveReviewIterationCap("HIGH").cap, 5, "case-insensitive");
  assert.equal(resolveReviewIterationCap("  full  ").cap, 10, "trims whitespace");
});

test("resolveReviewIterationCap: unrecognised/absent appetite fails loud, names the legal set", () => {
  const bad = resolveReviewIterationCap("bogus");
  assert.ok(bad.error, "unrecognised appetite must error, never silently default");
  assert.match(bad.error, /low \| medium \| high \| full/);
  const absent = resolveReviewIterationCap(undefined);
  assert.ok(absent.error, "absent appetite must error");
  assert.match(absent.error, /low \| medium \| high \| full/);
  const empty = resolveReviewIterationCap("");
  assert.ok(empty.error, "empty-string appetite must error");
});

const REVIEW_ITERATION_CAP_CASES = [
  ["low", 1],
  ["medium", 3],
  ["high", 5],
  ["full", 10],
  ["HIGH", 5], // case-insensitive
];

for (const [appetite, want] of REVIEW_ITERATION_CAP_CASES) {
  test(`appetite=${appetite} → cap ${want}`, () => {
    const res = resolveReviewIterationCap(appetite);
    assert.equal(res.cap, want);
  });
}

test("unrecognised appetite fails loud", () => {
  const bad = resolveReviewIterationCap("bogus");
  assert.ok(bad.error);
});

test("unrecognised appetite names the legal set", () => {
  const bad = resolveReviewIterationCap("bogus");
  assert.ok(bad.error.includes("low | medium | high | full"));
});

test("absent appetite fails loud", () => {
  const absent = resolveReviewIterationCap(undefined);
  assert.ok(absent.error);
});

test("absent appetite names the legal set", () => {
  const absent = resolveReviewIterationCap(undefined);
  assert.ok(absent.error.includes("low | medium | high | full"));
});

test("faff review-iteration-cap --appetite <x> prints the cap on stdout, exit 0", () => {
  for (const [appetite, want] of [["low", "1"], ["medium", "3"], ["high", "5"], ["full", "10"]]) {
    const r = runCli(["review-iteration-cap", "--appetite", appetite]);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.stdout.trim(), want, appetite);
  }
});

test("faff review-iteration-cap --appetite high → 5 (the shipped default; NOT the old hardcoded 3)", () => {
  const r = runCli(["review-iteration-cap", "--appetite", "high"]);
  assert.equal(r.code, 0);
  assert.equal(r.stdout.trim(), "5");
});

test("faff review-iteration-cap: unrecognised appetite exits 2, names the legal set, nothing on stdout", () => {
  const r = runCli(["review-iteration-cap", "--appetite", "bogus"]);
  assert.equal(r.code, 2);
  assert.equal(r.stdout.trim(), "", "no value on stdout for an invalid appetite");
  assert.match(r.stderr, /low \| medium \| high \| full/);
});

test("faff review-iteration-cap: absent --appetite exits 2, names the legal set, nothing on stdout", () => {
  const r = runCli(["review-iteration-cap"]);
  assert.equal(r.code, 2);
  assert.equal(r.stdout.trim(), "");
  assert.match(r.stderr, /low \| medium \| high \| full/);
});

// --- Drift guard (DoD "From HOW (drift guard)") -----------------------------------------

test("drift guard: faff-graft/SKILL.md carries no bare per-appetite review-loop integer", () => {
  const body = readFileSync(GRAFT_SKILL, "utf8");
  // The exact drift this ticket removes: a hardcoded "cap at N iterations" for the review
  // fail→fix→review loop. Any reintroduction of this phrase — with a bare digit — is the
  // regression the ticket exists to prevent.
  assert.doesNotMatch(
    body,
    /cap at \d+ iterations?/i,
    "faff-graft/SKILL.md must not restate a bare per-appetite review-iteration integer — " +
      "it must resolve the cap via `faff review-iteration-cap`, never state one (FAFF-341)",
  );
  // Positive assertion: the loop's fail branch actually names the resolver as the cap source.
  assert.match(
    body,
    /faff review-iteration-cap/,
    "faff-graft/SKILL.md's Step 9 review loop must resolve the cap via `faff review-iteration-cap`",
  );
});

test("the reviewer leaves the iteration limit to graft at every appetite", () => {
  const body = readFileSync(REVIEW_SKILL, "utf8");
  const appetite = body.split("\n## Appetite integration\n")[1]?.split("\n## ")[0];
  assert.ok(appetite, "the review rubric needs the appetite guidance");
  assert.match(appetite, /Graft .*`faff review-iteration-cap --appetite <appetite>`/);
  assert.doesNotMatch(appetite, /\b\d+\b/, "only the resolver supplies the limits");
  assert.doesNotMatch(body, /\b\d+\s+(?:iterations?|fix[- ]cycles?|retries)\b|iterations? before escalation/i);
});
