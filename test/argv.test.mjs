// FAFF-576 — the shared fail-closed argv parser (bin/lib/argv.js).
// Exercises parseArgs across unknown-flag, missing-value, bad-enum, duplicate, repeatable,
// positional-arity, =-form, and sentinel cases (the table of cases below), plus the two
// verified-live WHY holes end-to-end through the real CLI (via runCli).

import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { runCli } from "./helpers/run-cli.mjs";

const require = createRequire(import.meta.url);
const argvMod = require(path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..", "plugin", "skills", "faff", "bin", "lib", "argv.js",
));
const { parseArgs, usageError } = argvMod;

// --- the table of cases: parseArgs called in process on each row, one test per row ---
const S = (flags, positionals) => ({ flags, positionals });
const cases = [
  // [name, argv, spec, expect{ codes?:[...], values?, positionals?, ok?:bool }]
  ["unknown-flag rejected",
    ["--status", "done", "--bogus-flag-xyz"],
    S({ "--status": { arity: 1 }, "--spec": { arity: 1 } }),
    { codes: ["unknown-flag"] }],
  ["missing-value: value-flag followed by another flag",
    ["--run-dir", "--json", "--level", "L3"],
    S({ "--run-dir": { arity: 1 }, "--json": { arity: 0 }, "--level": { arity: 1, enum: ["L1", "L2", "L3", "L4"] } }),
    { codes: ["missing-value"] }],
  ["missing-value: value-flag at end of args",
    ["--run-dir"],
    S({ "--run-dir": { arity: 1 } }),
    { codes: ["missing-value"] }],
  ["bad-enum names the accepted set",
    ["--level", "L9"],
    S({ "--level": { arity: 1, enum: ["L1", "L2", "L3", "L4"] } }),
    { codes: ["bad-enum"] }],
  ["duplicate non-repeatable flag rejected",
    ["--run-dir", "a", "--run-dir", "b"],
    S({ "--run-dir": { arity: 1 } }),
    { codes: ["duplicate-flag"] }],
  ["repeatable flag collects a list",
    ["--label", "a", "--label", "b", "--label", "c"],
    S({ "--label": { arity: 1, repeatable: true } }),
    { ok: true, values: { "--label": ["a", "b", "c"] } }],
  ["=-form value accepted",
    ["--run-dir=/tmp/x", "--json"],
    S({ "--run-dir": { arity: 1 }, "--json": { arity: 0 } }),
    { ok: true, values: { "--run-dir": "/tmp/x", "--json": true } }],
  ["=-form lets a value begin with --",
    ["--sig=--weird-value"],
    S({ "--sig": { arity: 1 } }),
    { ok: true, values: { "--sig": "--weird-value" } }],
  ["arity-0 flag given =value is bad-arity",
    ["--json=x"],
    S({ "--json": { arity: 0 } }),
    { codes: ["bad-arity"] }],
  ["-- sentinel: rest are positional",
    ["--", "--not-a-flag", "-x"],
    { flags: {}, positionals: { min: 0, max: null, name: "rest" } },
    { ok: true, positionals: ["--not-a-flag", "-x"] }],
  ["bare - is a positional, not a flag",
    ["-"],
    { flags: {}, positionals: { min: 1, max: 1, name: "stream" } },
    { ok: true, positionals: ["-"] }],
  ["alias resolves to canonical",
    ["-d", "opt-in"],
    S({ "--default": { arity: 1, aliases: ["-d"] } }),
    { ok: true, values: { "--default": "opt-in" } }],
  ["too-many-positionals when none declared",
    ["extra"],
    S({ "--json": { arity: 0 } }),
    { codes: ["too-many-positionals"] }],
  ["too-few-positionals under declared min",
    [],
    { flags: {}, positionals: { min: 1, max: 1, name: "key" } },
    { codes: ["too-few-positionals"] }],
  ["positional-taking command works (config get KEY)",
    ["get", "tracking.team_key"],
    { flags: { "--root": { arity: 1 } }, positionals: { min: 1, max: 2, name: "verb key" } },
    { ok: true, positionals: ["get", "tracking.team_key"] }],
  ["errors accumulate (not fail-fast)",
    ["--bogus1", "--level", "L9", "--bogus2"],
    S({ "--level": { arity: 1, enum: ["L1", "L2", "L3", "L4"] } }),
    { codes: ["unknown-flag", "bad-enum", "unknown-flag"] }],
  ["boolean flag present ⇒ true",
    ["--json"],
    S({ "--json": { arity: 0 } }),
    { ok: true, values: { "--json": true } }],
  ["value beginning with single - is accepted when not a declared flag",
    ["--now", "-5"],
    S({ "--now": { arity: 1 } }),
    { ok: true, values: { "--now": "-5" } }],
  ["greedy flag takes a --leading value (merge-args style)",
    ["--merge-args", "--squash --delete-branch", "--json"],
    S({ "--merge-args": { arity: 1, greedy: true }, "--json": { arity: 0 } }),
    { ok: true, values: { "--merge-args": "--squash --delete-branch", "--json": true } }],
  ["greedy flag with NO next token is still missing-value",
    ["--merge-args"],
    S({ "--merge-args": { arity: 1, greedy: true } }),
    { codes: ["missing-value"] }],
];

for (const [name, argv, spec, expect] of cases) {
  test(name, () => {
    const res = parseArgs(argv, spec);
    const gotCodes = res.errors.map((e) => e.code);
    if (expect.codes) {
      assert.equal(JSON.stringify(gotCodes), JSON.stringify(expect.codes));
    } else if (expect.ok) {
      assert.equal(res.errors.length, 0);
    }
    if (expect.values) {
      for (const k of Object.keys(expect.values)) {
        assert.equal(JSON.stringify(res.values[k]), JSON.stringify(expect.values[k]));
      }
    }
    if (expect.positionals) {
      assert.equal(JSON.stringify(res.positionals), JSON.stringify(expect.positionals));
    }
  });
}

// --- targeted parseArgs assertions per DONE (HOW behaviour) ---
test("unknown flag → unknown-flag error", () => {
  const r = parseArgs(["--status", "done", "--bogus-flag-xyz"], { flags: { "--status": { arity: 1 }, "--spec": { arity: 1 } } });
  assert.deepEqual(r.errors.map((e) => e.code), ["unknown-flag"]);
  assert.equal(r.errors[0].flag, "--bogus-flag-xyz");
});

test("arity-1 flag with --prefixed next token → missing-value", () => {
  const r = parseArgs(["--run-dir", "--json", "--level", "L3"], { flags: { "--run-dir": { arity: 1 }, "--json": { arity: 0 }, "--level": { arity: 1, enum: ["L1", "L2", "L3", "L4"] } } });
  assert.equal(r.errors[0].code, "missing-value");
  assert.equal(r.errors[0].flag, "--run-dir");
});

test("arity-1 flag at end of args → missing-value", () => {
  const r = parseArgs(["--run-dir"], { flags: { "--run-dir": { arity: 1 } } });
  assert.deepEqual(r.errors.map((e) => e.code), ["missing-value"]);
});

test("out-of-enum value → bad-enum naming the accepted set", () => {
  const r = parseArgs(["--level", "L9"], { flags: { "--level": { arity: 1, enum: ["L1", "L2", "L3", "L4"] } } });
  assert.equal(r.errors[0].code, "bad-enum");
  assert.match(r.errors[0].detail, /L1\|L2\|L3\|L4/);
});

test("duplicate of non-repeatable flag → duplicate-flag; repeatable collects a list", () => {
  const dup = parseArgs(["--run-dir", "a", "--run-dir", "b"], { flags: { "--run-dir": { arity: 1 } } });
  assert.ok(dup.errors.some((e) => e.code === "duplicate-flag"));
  const rep = parseArgs(["--label", "a", "--label", "b"], { flags: { "--label": { arity: 1, repeatable: true } } });
  assert.equal(rep.errors.length, 0);
  assert.deepEqual(rep.values["--label"], ["a", "b"]);
});

test("positional arity under/over declared {min,max} → errors; positional-taking works", () => {
  const spec = { flags: { "--root": { arity: 1 } }, positionals: { min: 1, max: 2, name: "verb key" } };
  assert.equal(parseArgs(["get", "tracking.team_key"], spec).errors.length, 0);
  assert.ok(parseArgs([], spec).errors.some((e) => e.code === "too-few-positionals"));
  assert.ok(parseArgs(["a", "b", "c"], spec).errors.some((e) => e.code === "too-many-positionals"));
});

test("errors accumulate across one pass (not fail-fast)", () => {
  const r = parseArgs(["--bogus1", "--level", "L9", "--bogus2"], { flags: { "--level": { arity: 1, enum: ["L1", "L2", "L3", "L4"] } } });
  assert.deepEqual(r.errors.map((e) => e.code), ["unknown-flag", "bad-enum", "unknown-flag"]);
});

test("--flag value and --flag=value both accepted; -- and - are sentinels", () => {
  assert.equal(parseArgs(["--run-dir", "/tmp/x"], { flags: { "--run-dir": { arity: 1 } } }).values["--run-dir"], "/tmp/x");
  assert.equal(parseArgs(["--run-dir=/tmp/x"], { flags: { "--run-dir": { arity: 1 } } }).values["--run-dir"], "/tmp/x");
  const sentinel = parseArgs(["--", "--not-a-flag"], { flags: {}, positionals: { min: 0, max: null } });
  assert.deepEqual(sentinel.positionals, ["--not-a-flag"]);
  const dash = parseArgs(["-"], { flags: {}, positionals: { min: 1, max: 1 } });
  assert.deepEqual(dash.positionals, ["-"]);
});

test("usageError returns 2", () => {
  // usageError writes to stderr; capture is not needed — assert the contract (returns 2).
  assert.equal(usageError([{ code: "unknown-flag", flag: "--x", detail: "unknown flag --x" }], "usage: faff x"), 2);
});

// --- the two verified-live WHY holes, end-to-end through the real CLI ---
test("WHY hole 1: `faff next --status done --spec high --bogus-flag-xyz` exits 2 naming the flag", () => {
  const { code, stderr } = runCli(["next", "--status", "done", "--spec", "high", "--bogus-flag-xyz"]);
  assert.equal(code, 2);
  assert.match(stderr, /--bogus-flag-xyz/);
});

test("WHY hole 2: `faff reconcile --run-dir --json --level L3` exits 2 with a missing-value for --run-dir", () => {
  const { code, stderr } = runCli(["reconcile", "--run-dir", "--json", "--level", "L3"]);
  assert.equal(code, 2);
  assert.match(stderr, /missing-value/);
  assert.match(stderr, /--run-dir/);
});

test("valid input unchanged: `faff eligible --label faff-automate --default opt-in` → exit 0, true", () => {
  const { code, stdout } = runCli(["eligible", "--label", "faff-automate", "--default", "opt-in"]);
  assert.equal(code, 0);
  assert.equal(stdout.trim(), "true");
});

// --- the completion gate: the registry-driven fuzz test (DoD §8 durability) ---
// Iterates every subcommand the CLI dispatches (COMMANDS, mirrored 1:1 by regions.js's
// REGION_MAP — that bijection is asserted by `regions selftest`) and asserts each REJECTS an
// unknown flag with a usage exit (2), never a silent fail-open (exit 0). This is the mechanical
// guard against a future subcommand regressing to the fail-open class FAFF-576 retired: a `--`-
// token that isn't a declared flag is unambiguously a flag, so a handler that ignores it (and
// proceeds/exits 0) is fail-open; a handler that routes through the shared parser exits 2.
// A bogus flag is rejected at parse time, before any I/O, so no fixture/positional is needed.
// Any subcommand that legitimately cannot participate would be listed in EXEMPT with a reason;
// today none are — every dispatched subcommand is fail-closed on unknown flags.
const regionsMod = require(path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..", "plugin", "skills", "faff", "bin", "lib", "regions.js",
));
const ALL_SUBCOMMANDS = Object.keys(regionsMod.REGION_MAP).sort();
const FUZZ_EXEMPT = new Map(); // subcommand -> reason (none today)

test("completion gate: every dispatched subcommand rejects an unknown flag (exit 2, never fail-open) — FAFF-576 DoD §8", () => {
  assert.ok(ALL_SUBCOMMANDS.length >= 70, `expected the full COMMANDS registry, got ${ALL_SUBCOMMANDS.length}`);
  const BOGUS = "--definitely-not-a-flag-xyz";
  const failOpen = [];
  const wrongExit = [];
  for (const cmd of ALL_SUBCOMMANDS) {
    if (FUZZ_EXEMPT.has(cmd)) continue;
    const { code } = runCli([cmd, BOGUS], { input: "" });
    if (code === 0) failOpen.push(cmd);                 // the retired bug: silently ignored the flag
    else if (code !== 2) wrongExit.push(`${cmd}(exit ${code})`); // errored, but not the usage-reject path
  }
  assert.deepEqual(failOpen, [], `fail-open (exit 0 on an unknown flag): ${failOpen.join(", ")}`);
  assert.deepEqual(wrongExit, [], `rejected but not via the usage exit (want 2): ${wrongExit.join(", ")}`);
});

// --- FAFF-772: guard the eval member's REGION_SELFTEST_ARGV entry ---
// The registry selftest sweep (`faff regions selftest`) spawns each member's stored argv
// verbatim — there is no runtime correction, so the table entry must already be the runnable
// form. `cmdEval` (eval-affected.js) rejects any first token other than "affected" (exit 2), so
// the only runnable invocation is ["eval", "affected", "--selftest"]; the historical entry
// ["eval", "--selftest"] is unrunnable and made the sweep FAIL unnoticed (no test asserted it,
// and CI runs only the governance region). Deep-equal the whole array so this fails on the
// historical wrong form and on any other drift (reordered tokens, a different sub-verb, a
// missing/extra flag) — not just a single-index check.
test("REGION_SELFTEST_ARGV['eval'] is the runnable sub-verb form — FAFF-772", () => {
  assert.deepEqual(
    regionsMod.REGION_SELFTEST_ARGV["eval"],
    ["eval", "affected", "--selftest"],
    "the eval member's selftest argv must be the sub-verb form; cmdEval rejects any first token != 'affected' (exit 2)",
  );
});
