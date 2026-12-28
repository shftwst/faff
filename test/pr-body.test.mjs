// FAFF-214 — plugin/skills/faff/bin/lib/pr-body.js: the deterministic PR-body
// citation-hygiene sanitizer/checker. Linear's GitHub integration auto-transitions
// any tracker-recognisable identifier it finds in a PR body — including a sibling
// issue the body only CITES, not targets — so this is the single prevention point:
// only the target issue may keep a Linear-recognisable ASCII identifier in the
// final bytes, as the sole closing `Closes <TARGET-ID>` line.
//
// Exercises: the pure functions directly, the committed fixtures (repeated target
// in AC text, sibling in a link destination, multiple prefixes, no siblings +
// idempotence, inline/fenced code), the real CLI subprocess (stdin/stdout/exit),
// malformed input, checker failures, and, per FAFF-214 section 4, that the
// faff-graft Step 9b block's git-only no-op guard textually precedes the sanitizer
// invocation, so the documented no-op cannot silently disappear.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import path from "node:path";
import { runCli, repoRoot } from "./helpers/run-cli.mjs";

const require = createRequire(import.meta.url);
const mod = require(path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..", "plugin", "skills", "faff", "bin", "lib", "pr-body.js",
));
const { sanitizePrBody, checkPrBody, PrBodyError } = mod;

const FIXTURES_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "fixtures", "pr-body");
const readFixture = (name, ext) => fs.readFileSync(path.join(FIXTURES_DIR, `${name}.${ext}.md`), "utf8");

// --- the cases moved from the module's former self-test (FAFF-1419): pure, no filesystem, tracker or network ---
const PR_BODY_SANITIZE_CASES = [
  {
    name: "target-only prose, no siblings",
    target: "FAFF-900",
    input: "See FAFF-900 for details.\n",
    expect: "See FAFF‑900 for details.\n\nCloses FAFF-900\n",
  },
  {
    name: "repeated target + siblings, target neutralized everywhere but the closing line",
    target: "FAFF-900",
    input: "Fixes FAFF-900. Related: FAFF-19 and FAFF-82. Also FAFF-900 again.\n",
    expect: "Fixes FAFF‑900. Related: FAFF‑19 and FAFF‑82. Also FAFF‑900 again.\n\nCloses FAFF-900\n",
  },
  {
    name: "sibling inside a Markdown link destination is percent-encoded, label text is not",
    target: "FAFF-900",
    input: "See [related](https://linear.app/team/issue/OPS-42/slug) for context.\n",
    expect: "See [related](https://linear.app/team/issue/OPS%2D42/slug) for context.\n\nCloses FAFF-900\n",
  },
  {
    name: "multiple prefixes across prose and fenced code",
    target: "FAFF-900",
    input: "Siblings: FAFF-19, OPS-42, APP7-3.\n\n```\ntest FAFF-19 output\n```\n",
    expect: "Siblings: FAFF‑19, OPS‑42, APP7‑3.\n\n```\ntest FAFF‑19 output\n```\n\nCloses FAFF-900\n",
  },
  {
    name: "idempotent: re-sanitizing an already-sanitized body is a no-op",
    target: "FAFF-900",
    // Fed as a two-step case below (see the test loop).
    input: "Body with sibling FAFF-19.\n",
    expect: null, // computed via double-application in the test
  },
];

for (const c of PR_BODY_SANITIZE_CASES) {
  test(c.name, () => {
    if (c.expect === null) {
      const once = sanitizePrBody(c.input, c.target);
      const twice = sanitizePrBody(once, c.target);
      assert.equal(twice, once);
    } else {
      assert.equal(sanitizePrBody(c.input, c.target), c.expect);
    }
  });
}

const PR_BODY_CHECK_CASES = [
  { name: "valid: sanitized single-target body", target: "FAFF-900", input: "Prose FAFF‑900.\n\nCloses FAFF-900\n", ok: true },
  { name: "invalid: missing target", target: "FAFF-900", input: "No target here.\n", ok: false },
  { name: "invalid: target appears twice", target: "FAFF-900", input: "FAFF-900 and again FAFF-900.\n", ok: false },
  { name: "invalid: sibling token remains", target: "FAFF-900", input: "Cites FAFF-19.\n\nCloses FAFF-900\n", ok: false },
  { name: "invalid: no trailing newline", target: "FAFF-900", input: "Prose.\n\nCloses FAFF-900", ok: false },
  { name: "invalid: closing line not final", target: "FAFF-900", input: "Closes FAFF-900\n\nmore text\n", ok: false },
];

for (const c of PR_BODY_CHECK_CASES) {
  test(c.name, () => {
    assert.equal(checkPrBody(c.input, c.target).ok, c.ok);
  });
}

test("malformed target refused by sanitize", () => {
  assert.throws(() => sanitizePrBody("x\n", "not-a-target"), PrBodyError);
});
test("malformed target refused by check", () => {
  assert.throws(() => checkPrBody("x\n", "not-a-target"), PrBodyError);
});

// --- committed fixtures: sanitize(input) === expected, byte-for-byte ---
const FIXTURE_NAMES = ["repeated-target", "link-destination", "multiple-prefixes", "no-siblings", "code-blocks"];

for (const name of FIXTURE_NAMES) {
  test(`fixture ${name}: sanitize(input) matches expected`, () => {
    const input = readFixture(name, "input");
    const expected = readFixture(name, "expected");
    assert.equal(sanitizePrBody(input, "FAFF-900"), expected);
  });

  test(`fixture ${name}: check(expected) passes`, () => {
    const expected = readFixture(name, "expected");
    assert.deepEqual(checkPrBody(expected, "FAFF-900"), { ok: true, violations: [] });
  });

  test(`fixture ${name}: sanitize is idempotent — sanitize(expected) === expected`, () => {
    const expected = readFixture(name, "expected");
    assert.equal(sanitizePrBody(expected, "FAFF-900"), expected);
  });
}

// --- fixture-specific content assertions (the rules the fixtures exist to prove) ---
test("repeated-target: exactly one ASCII target occurrence, in the closing line", () => {
  const out = sanitizePrBody(readFixture("repeated-target", "input"), "FAFF-900");
  const asciiOccurrences = out.match(/\bFAFF-900\b/g) || [];
  assert.equal(asciiOccurrences.length, 1);
  assert.ok(out.trimEnd().endsWith("Closes FAFF-900"));
  assert.match(out, /FAFF‑900/); // U+2011 form for the earlier/prose mentions
});

test("link-destination: sibling hyphen is percent-encoded inside the URL, raw key is gone", () => {
  const out = sanitizePrBody(readFixture("link-destination", "input"), "FAFF-900");
  assert.match(out, /https:\/\/linear\.app\/team\/issue\/OPS%2D42\/slug/);
  assert.doesNotMatch(out, /OPS-42/);
});

test("multiple-prefixes: every non-target prefix converts, regardless of shape", () => {
  const out = sanitizePrBody(readFixture("multiple-prefixes", "input"), "FAFF-900");
  assert.match(out, /FAFF‑19/);
  assert.match(out, /OPS‑42/);
  assert.match(out, /APP7‑3/);
  assert.doesNotMatch(out, /\bFAFF-19\b|\bOPS-42\b|\bAPP7-3\b/);
});

test("code-blocks: inline code and fenced code sibling mentions both convert", () => {
  const out = sanitizePrBody(readFixture("code-blocks", "input"), "FAFF-900");
  assert.match(out, /`FAFF‑19`/);
  assert.match(out, /command output referencing FAFF‑82/);
});

// --- malformed target ---
test("sanitize throws PrBodyError on a malformed target", () => {
  assert.throws(() => sanitizePrBody("body\n", "not-a-target"), PrBodyError);
});
test("check throws PrBodyError on a malformed target", () => {
  assert.throws(() => checkPrBody("body\n", "not-a-target"), PrBodyError);
});

// --- checker failures (each broken rule, one at a time) ---
test("check fails: target missing entirely", () => {
  const r = checkPrBody("No target here.\n", "FAFF-900");
  assert.equal(r.ok, false);
  assert.ok(r.violations.some((v) => v.rule === "missing-target"));
});
test("check fails: target occurs more than once", () => {
  const r = checkPrBody("FAFF-900 and again FAFF-900.\n", "FAFF-900");
  assert.equal(r.ok, false);
  assert.ok(r.violations.some((v) => v.rule === "target-count"));
});
test("check fails: a sibling token remains", () => {
  const r = checkPrBody("Cites FAFF-19.\n\nCloses FAFF-900\n", "FAFF-900");
  assert.equal(r.ok, false);
  assert.ok(r.violations.some((v) => v.rule === "sibling-token-present"));
});
test("check fails: no trailing newline", () => {
  const r = checkPrBody("Prose.\n\nCloses FAFF-900", "FAFF-900");
  assert.equal(r.ok, false);
  assert.ok(r.violations.some((v) => v.rule === "trailing-newline"));
});
test("check violation diagnostics never echo body content", () => {
  const r = checkPrBody("Cites FAFF-19 about a secret rollout plan.\n\nCloses FAFF-900\n", "FAFF-900");
  const dump = JSON.stringify(r);
  assert.doesNotMatch(dump, /secret rollout plan/);
});

// --- the CLI seam: exactly as faff-graft Step 9b invokes it ---
test("CLI sanitize reads stdin, writes stdout, exits 0", () => {
  const r = runCli(["pr-body", "sanitize", "--target", "FAFF-900"], { input: "See FAFF-900 and FAFF-19.\n" });
  assert.equal(r.code, 0);
  assert.equal(r.stdout, "See FAFF‑900 and FAFF‑19.\n\nCloses FAFF-900\n");
});
test("CLI check exits 0 on a valid sanitized body", () => {
  const r = runCli(["pr-body", "check", "--target", "FAFF-900"], { input: "See FAFF‑900 and FAFF‑19.\n\nCloses FAFF-900\n" });
  assert.equal(r.code, 0);
  assert.deepEqual(JSON.parse(r.stdout), { ok: true, violations: [] });
});
test("CLI check exits 1 on an unsanitized body (sibling still ASCII)", () => {
  const r = runCli(["pr-body", "check", "--target", "FAFF-900"], { input: "Cites FAFF-19.\n\nCloses FAFF-900\n" });
  assert.equal(r.code, 1);
  const parsed = JSON.parse(r.stdout);
  assert.equal(parsed.ok, false);
});
test("CLI exits 2 on a malformed --target", () => {
  const r = runCli(["pr-body", "sanitize", "--target", "nope"], { input: "x\n" });
  assert.equal(r.code, 2);
});
test("CLI exits 2 on a missing --target", () => {
  const r = runCli(["pr-body", "sanitize"], { input: "x\n" });
  assert.equal(r.code, 2);
});
test("CLI exits 2 on an unknown mode", () => {
  const r = runCli(["pr-body", "frobnicate", "--target", "FAFF-900"], { input: "x\n" });
  assert.equal(r.code, 2);
});
test("CLI sanitize round-trip on the repeated-target fixture matches the committed expected file", () => {
  const input = readFixture("repeated-target", "input");
  const expected = readFixture("repeated-target", "expected");
  const r = runCli(["pr-body", "sanitize", "--target", "FAFF-900"], { input });
  assert.equal(r.code, 0);
  assert.equal(r.stdout, expected);
});

// --- FAFF-214 §4, re-pointed by FAFF-1416: the faff-graft Step 9b block's git-only no-op guard must
// textually precede the PR-open call, so the documented no-op cannot silently disappear or be
// reordered behind it. The sanitize → check → create sequence now runs inside `faff pr open`, and
// test/pr-open.test.mjs pins it (body-unsafe stops before anything outward; the CLI-level case checks
// the bytes `gh pr create` receives). ---
test("faff-graft SKILL.md Step 9b: the git-only no-op guard precedes the faff pr open call", () => {
  const skillPath = path.join(repoRoot, "plugin", "skills", "faff-graft", "SKILL.md");
  const text = fs.readFileSync(skillPath, "utf8");

  const stepStart = text.indexOf("**Step 9b: Open the PR");
  assert.ok(stepStart >= 0, "Step 9b heading not found in faff-graft/SKILL.md");
  // Bound the search to the Step 9b section (up to the next "**Step" heading).
  const nextHeading = text.indexOf("\n**Step ", stepStart + 1);
  const section = nextHeading === -1 ? text.slice(stepStart) : text.slice(stepStart, nextHeading);

  const gitOnlyIdx = section.search(/Git-only mode[^.]*no-op[^.]*composes no PR body/);
  const openIdx = section.indexOf("faff\" pr open --run-dir");
  assert.ok(gitOnlyIdx >= 0, "git-only no-op guard sentence not found in Step 9b");
  assert.ok(openIdx >= 0, "faff pr open invocation not found in Step 9b");
  assert.ok(gitOnlyIdx < openIdx, "git-only no-op guard must precede the faff pr open call");
  assert.ok(section.includes('--base "${base#origin/}"'), "pass the forge branch name from the resolved review ref");
  assert.match(section, /--body-file/);
  assert.doesNotMatch(section, /pr-body sanitize --target/, "Step 9b no longer runs the sanitizer itself");
});

test('partial delivery reference is opt-in, idempotent and keeps exactly one related target', () => {
  const options={closing:false};
  const raw='Work for FAFF-900 and sibling FAFF-19.\n\nCloses FAFF-900\n';
  const body=sanitizePrBody(raw,'FAFF-900',options);
  assert.equal(body,'Work for FAFF‑900 and sibling FAFF‑19.\n\nRelated to FAFF-900\n');
  assert.equal(sanitizePrBody(body,'FAFF-900',options),body);
  assert.equal(checkPrBody(body,'FAFF-900',options).ok,true);
  assert.equal(checkPrBody(body,'FAFF-900').ok,false,'legacy checker still requires closing reference');
  assert.equal(checkPrBody(sanitizePrBody(raw,'FAFF-900'),'FAFF-900',options).ok,false);
  assert.equal(checkPrBody(body.replace('FAFF‑19','FAFF-19'),'FAFF-900',options).ok,false);
  assert.equal(checkPrBody(body+'\nCloses FAFF-900\n','FAFF-900',options).ok,false);
  assert.equal(sanitizePrBody(body,'FAFF-900'),'Work for FAFF‑900 and sibling FAFF‑19.\n\nCloses FAFF-900\n');
});
