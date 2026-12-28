// FAFF-491 — `faff background-fence --hook`: the PreToolUse fence on a self-backgrounded
// gate/test Bash call (registered by `hooks-ensure` — test/hooks-ensure.test.mjs covers the
// registration half). The two tables below run the pure matcher and the event decision
// in-process, one test per row. The later tests drive the real CLI's stdin shell:
// JSON.parse/degrade behaviour, the deny message, and the exit-code contract
// (2 = deny, 0 = allow/degrade).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { backgroundFenceDecision, matchesBackgroundedGate } from "../plugin/skills/faff/bin/lib/background-fence.js";

const CLI = join(dirname(fileURLToPath(import.meta.url)), "..", "plugin", "skills", "faff", "bin", "faff");

function runHook(event) {
  const input = event === undefined ? "" : JSON.stringify(event);
  const r = spawnSync("node", [CLI, "background-fence", "--hook"], { encoding: "utf8", input });
  return { code: r.status, out: (r.stdout ?? "").toString(), err: (r.stderr ?? "").toString() };
}

// [label, tool_name, command, run_in_background, wantMatch]: each row drives the pure matcher
// directly. Deny rows cover every gate-family shape, backgrounded; allow rows cover foreground
// runs, non-gate commands, other tools and non-boolean run_in_background; LIMITATION rows record
// the spellings the matcher does not catch.
const BACKGROUND_FENCE_SELFTEST_CASES = [
  // --- deny: every gate-family shape, backgrounded ---
  ["Bash node --test, backgrounded → deny", "Bash", "node --test", true, true],
  ["Bash node --test with extra args, backgrounded → deny", "Bash", "node --test --watch tests/", true, true],
  ["Bash faff gates run, backgrounded → deny", "Bash", "faff gates run --json", true, true],
  ["Bash quoted-variable ladder form, backgrounded → deny", "Bash", '"$faff" gates run --json', true, true],
  ["Bash npm test, backgrounded → deny", "Bash", "npm test", true, true],
  ["Bash npm run test, backgrounded → deny", "Bash", "npm run test", true, true],
  ["Bash npm run test:unit, backgrounded → deny", "Bash", "npm run test:unit", true, true],
  ["Bash npx vitest, backgrounded → deny", "Bash", "npx vitest run", true, true],
  ["Bash npx jest, backgrounded → deny", "Bash", "npx jest", true, true],
  ["Bash npx mocha, backgrounded → deny", "Bash", "npx mocha", true, true],
  ["Bash npx ava, backgrounded → deny", "Bash", "npx ava", true, true],
  ["Bash npx tap, backgrounded → deny", "Bash", "npx tap", true, true],
  ["Bash make test, backgrounded → deny", "Bash", "make test", true, true],
  ["Bash pytest, backgrounded → deny", "Bash", "pytest -x", true, true],
  ["Bash cargo test, backgrounded → deny", "Bash", "cargo test", true, true],
  ["Bash go test, backgrounded → deny", "Bash", "go test ./...", true, true],
  ["Bash path-prefixed node --test, backgrounded → deny", "Bash", "/usr/local/bin/node --test", true, true],
  // --- deny: FAFF-465 adversarial-review-invocation shapes, backgrounded ---
  ["Bash node review-call.mjs (literal path), backgrounded → deny", "Bash", "node plugin/skills/faffter-dark-adversarial-review/review-call.mjs --backends-json /tmp/b.json", true, true],
  ["Bash faff adversarial-backends, backgrounded → deny", "Bash", "faff adversarial-backends > /tmp/b.json", true, true],
  ["Bash quoted-variable faff adversarial-backends form, backgrounded → deny", "Bash", '"$faff" adversarial-backends > /tmp/b.json', true, true],
  // --- allow: foreground gate commands (the conjunction never fires on the command alone) ---
  ["Bash node --test, foreground (false) → allow", "Bash", "node --test", false, false],
  ["Bash node --test, foreground (absent) → allow", "Bash", "node --test", undefined, false],
  ["Bash faff gates run, foreground → allow", "Bash", "faff gates run --json", false, false],
  ["Bash npm test, foreground → allow", "Bash", "npm test", false, false],
  ["Bash node review-call.mjs, foreground → allow", "Bash", "node plugin/skills/faffter-dark-adversarial-review/review-call.mjs --backends-json /tmp/b.json", false, false],
  ["Bash faff adversarial-backends, foreground → allow", "Bash", "faff adversarial-backends > /tmp/b.json", false, false],
  // --- allow: backgrounded non-gate command ---
  ["Bash npm run dev, backgrounded → allow (not gate-family)", "Bash", "npm run dev", true, false],
  ["Bash a plain dev server, backgrounded → allow", "Bash", "python -m http.server 8000", true, false],
  ["Bash git status, backgrounded → allow", "Bash", "git status", true, false],
  // --- allow: an UNRELATED tool named/subcommanded "gates run" with no faff-referencing
  // token nearby (Phase-2 adversarial review finding: the un-anchored bare-pair match
  // over-collided with these) ---
  ["Bash bin/gates run-suite (unrelated tool), backgrounded → allow", "Bash", "bin/gates run-suite", true, false],
  ["Bash ./scripts/gates run-smoke-tests (unrelated tool), backgrounded → allow", "Bash", "./scripts/gates run-smoke-tests", true, false],
  // --- allow: non-Bash tool ---
  ["non-Bash tool_name → allow regardless of command/flag", "Read", "node --test", true, false],
  // --- allow: absent/non-boolean run_in_background (strict boolean check) ---
  ["Bash node --test, run_in_background is the string \"true\" → allow", "Bash", "node --test", "true", false],
  ["Bash node --test, run_in_background is 1 → allow", "Bash", "node --test", 1, false],
  ["Bash node --test, run_in_background is null → allow", "Bash", "node --test", null, false],
  // --- malformed input shapes the --hook shell can hand the matcher ---
  ["absent command → allow", "Bash", undefined, true, false],
  ["non-string command → allow", "Bash", 123, true, false],
  ["absent tool_name → allow", undefined, "node --test", true, false],
  // --- DOCUMENTED LIMITATION (recorded, not a defect): a regex token-sequence matcher,
  // not a shell parser, so a command that BREAKS a required token with quoting,
  // splicing, variable expansion, or command substitution is NOT caught. ---
  ["LIMITATION: string-spliced binary name → NOT caught", "Bash", 'n"o"de --test', true, false],
  ["LIMITATION: quoted flag → NOT caught", "Bash", 'node --"test"', true, false],
  ["LIMITATION: quoted npm test target → NOT caught", "Bash", 'npm run "test"', true, false],
  ["LIMITATION: command-substituted subcommand → NOT caught", "Bash", "npm $(echo run) test", true, false],
  // DOCUMENTED LIMITATION (FAFF-465, expected by design; the spec's own recorded carve-out): the real
  // SKILL.md invocation resolves the script via a shell variable (`node "$REVIEW_SPAWN" ... -- node
  // "$REVIEW_CALL" ...`); the literal command text never contains the substring "review-call.mjs", only
  // the opaque variable name, so this pattern (unlike the "faff gates run" anchor, whose `"$faff"` form
  // DOES contain the literal substring "faff") cannot catch it. Layers 1+2 (fence-independent foreground
  // posture prose + validate-adapters anchor-phrase lint) remain the belt for this one shape.
  ["LIMITATION: variable-spliced node \"$REVIEW_CALL\" invocation → NOT caught", "Bash", 'node "$REVIEW_SPAWN" --deadline "$deadline" -- node "$REVIEW_CALL" --backends-json "$backends_json"', true, false],
  // DOCUMENTED LIMITATION (Phase-2 adversarial review finding, accepted; safe-direction
  // over-match, never under-catch): the node --test pattern scans the whole command line
  // for a whitespace/`=`-bounded --test token, so a node SCRIPT that happens to take its
  // OWN --test flag (unrelated to Node's built-in test runner) is also denied when
  // backgrounded. Costs an unnecessary foreground run for that rare shape; never lets an
  // actual `node --test` invocation through backgrounded: the failure mode this fence
  // exists for.
  ["LIMITATION: node script.js --test (script's own flag, not node's test runner) → also denied (safe-direction over-match)", "Bash", "node script.js --test", true, true],
  ["LIMITATION: node -e \"...review-call.mjs...\" (filename only mentioned in a string literal, not invoked) → also denied (safe-direction over-match)", "Bash", "node -e \"console.log('review-call.mjs')\" --some-flag", true, true],
  // --- FAFF-530: Monitor arm: a gate/test command run under Monitor is denied
  // REGARDLESS of run_in_background (Monitor is background-by-construction, so
  // there is no run_in_background conjunct on this arm). ---
  ["Monitor node --test → deny", "Monitor", "node --test", undefined, true],
  ["Monitor pytest → deny", "Monitor", "pytest -x", undefined, true],
  ["Monitor quoted-variable ladder form → deny", "Monitor", '"$faff" gates run --json', undefined, true],
  ["Monitor npm test, run_in_background present-and-false → still deny (no conjunct)", "Monitor", "npm test", false, true],
  ["Monitor go test → deny", "Monitor", "go test ./...", undefined, true],
  ["Monitor node review-call.mjs (literal path) → deny", "Monitor", "node plugin/skills/faffter-dark-adversarial-review/review-call.mjs --backends-json /tmp/b.json", undefined, true],
  ["Monitor faff adversarial-backends → deny", "Monitor", "faff adversarial-backends > /tmp/b.json", undefined, true],
  // --- Monitor allow: a poll-loop (the parallel executor's await-all shape), a
  // log tail, and non-gate commands are never denied. ---
  ["Monitor await-all poll loop → allow (not gate-family)", "Monitor", "until test -f .faff/runs/r1/done; do :; done", undefined, false],
  ["Monitor tail -f log watch → allow", "Monitor", "tail -f .faff/runs/r1/build.log", undefined, false],
  ["Monitor npm run dev → allow (not gate-family)", "Monitor", "npm run dev", undefined, false],
  // --- Monitor malformed/ws-mode shapes → allow (fail-safe, mirrors Bash arm) ---
  ["Monitor absent command → allow", "Monitor", undefined, undefined, false],
  ["Monitor non-string command (ws-mode) → allow", "Monitor", 123, undefined, false],
  ["Monitor empty-string command → allow", "Monitor", "", undefined, false],
];

for (const [label, toolName, command, runInBackground, want] of BACKGROUND_FENCE_SELFTEST_CASES) {
  test(label, () => {
    assert.equal(matchesBackgroundedGate(toolName, command, runInBackground), want);
  });
}

// [label, event, wantMatch]: each row folds a full PreToolUse event through backgroundFenceDecision,
// including the malformed or absent tool_input shapes the --hook shell can hand it.
const eventCases = [
  ["well-formed deny event", { tool_name: "Bash", tool_input: { command: "node --test", run_in_background: true } }, true],
  ["well-formed allow event (foreground)", { tool_name: "Bash", tool_input: { command: "node --test", run_in_background: false } }, false],
  ["well-formed allow event (non-gate, backgrounded)", { tool_name: "Bash", tool_input: { command: "npm run dev", run_in_background: true } }, false],
  ["tool_input missing → allow", { tool_name: "Bash" }, false],
  ["tool_input non-object → allow", { tool_name: "Bash", tool_input: "node --test" }, false],
  ["null event → allow", null, false],
  // FAFF-530: Monitor event-shape cases: a well-formed deny event, and a
  // ws-mode event with no command → allow (fail-safe).
  ["Monitor well-formed deny event", { tool_name: "Monitor", tool_input: { command: "node --test" } }, true],
  ["Monitor ws-mode event (no command) → allow", { tool_name: "Monitor", tool_input: { ws: "wss://x" } }, false],
];

for (const [label, event, want] of eventCases) {
  test(`event: ${label}`, () => {
    assert.equal(backgroundFenceDecision(event), want);
  });
}

test("denies a backgrounded node --test call: exit 2, stderr names the foreground remedy", () => {
  const r = runHook({ tool_name: "Bash", tool_input: { command: "node --test", run_in_background: true } });
  assert.equal(r.code, 2);
  assert.equal(r.out, "", "no stdout — the deny message is on stderr only");
  assert.match(r.err, /faff background-fence/);
  assert.match(r.err, /FOREGROUND/, "names the foreground remedy");
  assert.match(r.err, /never end a turn/i, "names the never-end-a-turn rule");
});

test("denies the ladder's quoted-variable form ('\"$faff\" gates run'), backgrounded", () => {
  const r = runHook({ tool_name: "Bash", tool_input: { command: '"$faff" gates run --json', run_in_background: true } });
  assert.equal(r.code, 2);
});

test("the bundled graft verification runs only in the foreground", () => {
  const command = '"$faff" graft verify-build --worktree . --issue EX-3 --spec spec.md';
  for (const tool_name of ["Bash", "Monitor"]) {
    assert.equal(runHook({ tool_name, tool_input: { command, run_in_background: true } }).code, 2);
  }
  assert.equal(runHook({ tool_name: "Bash", tool_input: { command } }).code, 0);
});

test("the code-review wrapper runs only in the foreground", () => {
  const command = 'node "${CLAUDE_PLUGIN_ROOT}/skills/faffter-dark-adversarial-review/review-spawn.mjs" code-review --base origin/main --diff file';
  for (const tool_name of ["Bash", "Monitor"]) {
    assert.equal(runHook({ tool_name, tool_input: { command, run_in_background: true } }).code, 2);
  }
  assert.equal(runHook({ tool_name: "Bash", tool_input: { command } }).code, 0);
});

test("denies npm test / npx vitest / pytest / cargo test / go test, backgrounded", () => {
  for (const command of ["npm test", "npx vitest run", "pytest -x", "cargo test", "go test ./..."]) {
    const r = runHook({ tool_name: "Bash", tool_input: { command, run_in_background: true } });
    assert.equal(r.code, 2, `expected deny for: ${command}`);
  }
});

test("allows the same gate commands in the foreground (run_in_background false or absent)", () => {
  const explicit = runHook({ tool_name: "Bash", tool_input: { command: "node --test", run_in_background: false } });
  assert.equal(explicit.code, 0);
  assert.equal(explicit.err, "");
  const absent = runHook({ tool_name: "Bash", tool_input: { command: "node --test" } });
  assert.equal(absent.code, 0);
  assert.equal(absent.err, "");
});

test("allows a backgrounded non-gate command (e.g. a dev server)", () => {
  const r = runHook({ tool_name: "Bash", tool_input: { command: "npm run dev", run_in_background: true } });
  assert.equal(r.code, 0);
  assert.equal(r.err, "");
});

test("allows a non-Bash tool_name regardless of command content or run_in_background", () => {
  const r = runHook({ tool_name: "Read", tool_input: { command: "node --test", run_in_background: true } });
  assert.equal(r.code, 0);
});

test("allows a non-boolean run_in_background (e.g. the string \"true\") — strict boolean check", () => {
  const r = runHook({ tool_name: "Bash", tool_input: { command: "node --test", run_in_background: "true" } });
  assert.equal(r.code, 0);
});

test("degrades to exit 0 on malformed JSON (never blocks on a parse failure)", () => {
  const r = spawnSync("node", [CLI, "background-fence", "--hook"], { encoding: "utf8", input: "not json at all" });
  assert.equal(r.status, 0);
  assert.equal((r.stderr ?? "").toString(), "");
});

test("degrades to exit 0 on empty stdin (never blocks on nothing to read)", () => {
  const r = spawnSync("node", [CLI, "background-fence", "--hook"], { encoding: "utf8", input: "" });
  assert.equal(r.status, 0);
});

test("degrades to exit 0 on closed/absent stdin (no `input` option at all)", () => {
  const r = spawnSync("node", [CLI, "background-fence", "--hook"], { encoding: "utf8", input: "" });
  assert.equal(r.status, 0);
});

test("tolerates an unrecognised --root DIR flag (probeServes always passes one)", () => {
  const r = spawnSync("node", [CLI, "background-fence", "--hook", "--root", "/does/not/exist"], {
    encoding: "utf8", input: JSON.stringify({ tool_name: "Bash", tool_input: { command: "npm run dev", run_in_background: true } }),
  });
  assert.equal(r.status, 0);
});

// FAFF-530 — the Monitor arm: a gate/test command run under the Monitor tool is
// background-by-construction, so it is denied regardless of run_in_background, with
// its own remedy naming a FOREGROUND Bash call. The parallel executor's Monitor
// poll-loops / log-tails (non-gate commands) are never denied.
test("denies a gate/test command run under Monitor: exit 2, stderr names the foreground-Bash remedy", () => {
  const r = runHook({ tool_name: "Monitor", tool_input: { command: "node --test --watch tests/" } });
  assert.equal(r.code, 2);
  assert.equal(r.out, "", "no stdout — the deny message is on stderr only");
  assert.match(r.err, /faff background-fence/);
  assert.match(r.err, /Monitor/, "names Monitor as the wrong tool");
  assert.match(r.err, /FOREGROUND Bash/, "names the foreground-Bash remedy");
});

test("denies pytest / the quoted-ladder form under Monitor (no run_in_background conjunct)", () => {
  for (const command of ["pytest -x", '"$faff" gates run --json', "npm test"]) {
    const r = runHook({ tool_name: "Monitor", tool_input: { command } });
    assert.equal(r.code, 2, `expected deny for Monitor: ${command}`);
  }
});

test("allows a Monitor await-all poll loop / log tail (non-gate commands) — the orchestrator posture is untouched", () => {
  const poll = runHook({ tool_name: "Monitor", tool_input: { command: "until test -f .faff/runs/r1/done; do :; done" } });
  assert.equal(poll.code, 0);
  assert.equal(poll.err, "");
  const tail = runHook({ tool_name: "Monitor", tool_input: { command: "tail -f .faff/runs/r1/build.log" } });
  assert.equal(tail.code, 0);
});

test("allows a Monitor event with no/ws-mode command (fail-safe)", () => {
  assert.equal(runHook({ tool_name: "Monitor", tool_input: { ws: "wss://x" } }).code, 0);
  assert.equal(runHook({ tool_name: "Monitor", tool_input: {} }).code, 0);
});

test("no --hook is a usage error (exit 2, names the --hook form)", () => {
  const r = spawnSync("node", [CLI, "background-fence"], { encoding: "utf8" });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--hook/);
});
