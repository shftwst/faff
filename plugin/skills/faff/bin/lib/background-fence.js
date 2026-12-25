// ===========================================================================
// === region:factory — background-fence — FAFF-491: the PreToolUse fence on a self-backgrounded gate command. ===
// A build/graft subagent that runs its own gate/test command (`node --test`,
// `faff gates run`, `npm test`, …) with `run_in_background: true` and then ends
// its turn strands the build mid-flight — nothing resumes it until heartbeat
// staleness (900s) flags the run for a human/ground-truth recovery. Two live
// occurrences (FAFF-466, FAFF-446) show the graft-prose prohibition alone is
// not enough (a third occurrence recurred even with an inline, ticket-naming
// warning in the dispatch prompt). This is the mechanical, PROBE-GATED third
// layer: a PreToolUse hook that DENIES a Bash tool call whose command matches
// a known gate-family shape AND whose run_in_background is the strict boolean
// true. Shaped exactly like merge-fence (FAFF-434): a pure matcher over
// (tool_name, command, run_in_background), plus a thin stdin shell.
// ===========================================================================

const fs = require("node:fs");

// PURE: does this command look like a gate/test-family invocation? A
// deliberately narrow set of token shapes — the ones actually observed
// (`node --test`, the Step 7.5 ladder's `"$faff" gates run`) plus the common
// repo-declared test runners the ladder discovers (`faff gates discover`):
// npm test / npm run test*, npx vitest|jest|mocha|ava|tap, make test, pytest,
// cargo test, go test — plus (FAFF-465) the adversarial-review invocation shapes
// (`node .../review-call.mjs`, `faff adversarial-backends`): the graft Step-9
// Phase-2 backend call is exactly the self-backgrounded stall shape this fence
// exists for. Each pattern tolerates a leading path/env/quote/variable
// prefix on the BINARY token (mirroring merge-fence's `(^|[^\w])` boundary —
// any non-word character, including `/`, `"`, `$`, `=`, transparently precedes
// the token), because the failure mode observed in practice IS the quoted-
// variable ladder invocation (`"$faff" gates run`). The `gates run` pair
// requires a nearby `faff`-referencing token (see the pattern's own comment) —
// an un-anchored bare-pair match was found, in Phase-2 adversarial review, to
// collide with any unrelated tool invoked as `<name> run` where the name
// contains "gates" (e.g. a project's own `gates run-suite` script).
//
// LIMITATION (by design, same stance as merge-fence): a token-sequence regex,
// not a shell parser — a command that BREAKS a required token with quoting,
// string-splicing, variable expansion, or command substitution (`n"o"de
// --test`, `npm run "test"`, `node --"test"`) is NOT matched. This is the
// OUTERMOST guard-rail against the naive/literal form, never the full-coverage
// boundary; the tests pin these honestly as LIMITATION allow-cases.
const GATE_FAMILY_PATTERNS = [
  // faff gates run — the Step 7.5 ladder invocation. Requires a `faff`-referencing
  // token (case-insensitive substring "faff" — bare, path-prefixed, or the ladder's
  // own quoted/variable form `"$faff"`) immediately before "gates run", rather than
  // matching the bare token pair anywhere: an adversarial-review finding (FAFF-491
  // Phase 2) showed the un-anchored form over-matches an UNRELATED tool named
  // `gates` invoked as `gates run` (e.g. `bin/gates run-suite`, a project's own
  // `./scripts/gates run-smoke-tests`) — "gates run" is two common English words,
  // a much higher collision risk than merge-fence's near-unique `gh pr merge`.
  /(^|[^\w])\S*faff\S*\s+gates\s+run\b/i,
  /(^|[^\w])\S*faff\S*\s+graft\s+verify-build\b/i,
  // node --test
  /(^|[^\w])node\b[^\n]*(^|\s)--test(\s|=|$)/,
  // npm test / npm run test*
  /(^|[^\w])npm\s+(test\b|run\s+test[\w:-]*)/,
  // npx vitest|jest|mocha|ava|tap
  /(^|[^\w])npx\s+(vitest|jest|mocha|ava|tap)\b/,
  // make test
  /(^|[^\w])make\s+test\b/,
  // pytest
  /(^|[^\w])pytest\b/,
  // cargo test
  /(^|[^\w])cargo\s+test\b/,
  // go test
  /(^|[^\w])go\s+test\b/,
  // node <path>/review-call.mjs — the FAFF-465 adversarial-review-invocation extension: the graft
  // Step-9 slot's Phase-2 backend call is exactly the self-backgrounded-gate stall shape this fence
  // exists for (a build subagent backgrounded this same helper and re-launched it across a stall).
  // Matches a literal mention of the filename anywhere after `node`, tolerating a leading path
  // (`plugin/skills/.../review-call.mjs`, `$REVIEW_CALL` only when it LITERALLY resolves to the
  // filename text — see the LIMITATION note below for the shell-variable form the real SKILL.md
  // invocation actually uses).
  // DOCUMENTED LIMITATION (Phase-2 adversarial review finding, accepted — safe-direction over-match,
  // never under-catch, mirrors the `node script.js --test` case above): the `[^\n]*` gap between
  // `node` and the filename scans the WHOLE rest of the line, so a command whose arguments merely
  // MENTION the filename as a string literal (e.g. `node -e "console.log('review-call.mjs')"`) is
  // also denied when backgrounded, even though it never invokes the helper. Costs an unnecessary
  // foreground run for that rare shape; never lets an actual `node .../review-call.mjs` invocation
  // through backgrounded — the failure mode this fence exists for.
  /(^|[^\w])node\b[^\n]*review-call\.mjs\b/,
  /(^|[^\w])node\b[^\n]*review-spawn\.mjs["']?\s+code-review\b/,
  // faff adversarial-backends — the FAFF-465 backend-assembly companion invoked immediately before the
  // review call. Requires a `faff`-referencing token immediately before "adversarial-backends" (mirrors
  // the "faff gates run" anchor above — an un-anchored bare-word match risks colliding with an unrelated
  // tool's own "adversarial-backends" subcommand).
  /(^|[^\w])\S*faff\S*\s+adversarial-backends\b/i,
];

function matchesGateFamily(command) {
  return GATE_FAMILY_PATTERNS.some((re) => re.test(command));
}

// PURE: the fence's whole decision, over two tool arms (FAFF-530):
//   • Bash: keys on the CONJUNCTION — a gate-family command alone (foreground)
//     is never denied, and a backgrounded non-gate command (a dev server, a
//     Monitor loop) is never denied. run_in_background is checked STRICTLY
//     against the boolean `true`: absent, `false`, or any non-boolean (e.g. the
//     string `"true"`) all resolve to allow — the harness serialises a genuine
//     JSON boolean for this field, so anything else is not the failure mode this
//     fence exists for, and fail-safe is allow.
//   • Monitor: background-BY-CONSTRUCTION (it streams a long-running command's
//     output and hands control back), so there is NO run_in_background conjunct —
//     a gate/test command run under Monitor is exactly the self-backgrounded-gate
//     stall this fence exists for. A build subagent that runs `node --test` (or the
//     Step-7.5 ladder) via Monitor and ends its turn strands the build the same way
//     the backgrounded-Bash form does. Only the gate-family membership + a non-empty
//     string command are required; a Monitor poll-loop / log-tail (non-gate command)
//     is never denied, and a malformed/`ws`-mode event with no string command
//     fail-safes to allow.
// Any other tool (Read, an Agent dispatch, …) is never the fence's business — the
// hook cannot distinguish a build subagent's Agent call from the orchestrator's
// deliberate backgrounded dispatch, so it never fences it (spec §2, out of scope).
function matchesBackgroundedGate(toolName, command, runInBackground) {
  if (toolName === "Bash") {
    if (runInBackground !== true) return false;
    if (typeof command !== "string" || command.length === 0) return false;
    return matchesGateFamily(command);
  }
  if (toolName === "Monitor") {
    if (typeof command !== "string" || command.length === 0) return false;
    return matchesGateFamily(command);
  }
  return false;
}

// The single-line stderr deny message — names the foreground remedy (never
// just "denied"), plus the human-operator escape hatch (merge-fence FAFF-375
// style: a human intentionally backgrounding this runs it in a real terminal).
const BACKGROUND_FENCE_DENY_MESSAGE =
  "faff background-fence: a gate/test command must run in the FOREGROUND — never `run_in_background: true`, and never " +
  "end a turn with a background job in flight. Re-issue this command in the foreground with a generous timeout " +
  "(chunk/poll across successive foreground calls if it risks exceeding the tool's max timeout — never background it). " +
  "If you are a human operator intentionally backgrounding this, run it yourself in a real terminal.\n";

// FAFF-530: the Monitor arm's own remedy. Monitor is background-by-construction,
// so the fix is not "un-background it" (there is no foreground Monitor) but "run
// the gate/test as a foreground Bash call" — Monitor is for event streams, never a
// gate run. Names the foreground-Bash remedy, same single-line stderr shape.
const BACKGROUND_FENCE_MONITOR_DENY_MESSAGE =
  "faff background-fence: a gate/test command must NOT run under Monitor — Monitor is background-by-construction and " +
  "ending a turn on it strands the build. Run the gate/test as a FOREGROUND Bash call instead (chunk/poll across " +
  "successive foreground calls if it risks exceeding the tool's max timeout); Monitor is for event streams, never a gate run. " +
  "If you are a human operator intentionally doing this, run the command yourself in a real terminal.\n";

// PURE: fold a parsed PreToolUse event down to the matcher's three inputs. A
// non-object event, or one missing tool_input, resolves to a definite
// non-match rather than throwing — the --hook shell's JSON.parse already
// fail-safes a malformed event to exit 0 before this is ever called with a
// non-null event.
function backgroundFenceDecision(event) {
  if (event === null || typeof event !== "object") return false;
  const toolInput = event.tool_input;
  const command = toolInput && typeof toolInput === "object" ? toolInput.command : undefined;
  const runInBackground = toolInput && typeof toolInput === "object" ? toolInput.run_in_background : undefined;
  return matchesBackgroundedGate(event.tool_name, command, runInBackground);
}

const { parseArgs, usageError } = require("./argv");
// --root is accepted-and-ignored: hooks-ensure's probeServes always invokes
// `<sub> --hook --root <probeRoot>`, so --root must be a declared no-op, never a usage error.
const BACKGROUND_FENCE_SPEC = { flags: { "--hook": { arity: 0 }, "--root": { arity: 1 } } };

function cmdBackgroundFence(args) {
  const { values, errors } = parseArgs(args, BACKGROUND_FENCE_SPEC);
  if (errors.length) return usageError(errors, "faff background-fence: use --hook (reads a PreToolUse JSON event on stdin)");
  if (!values["--hook"]) {
    process.stderr.write("faff background-fence: use --hook (reads a PreToolUse JSON event on stdin)\n");
    return 2;
  }
  // --root DIR is accepted-and-ignored: the fence is a pure stdin-in decision, no
  // filesystem read — but hooks-ensure's probeServes always invokes `<sub> --hook
  // --root <probeRoot>`, so an unrecognised --root must never become a usage error
  // (that would make probeServes misclassify a perfectly-served bin as unserved).
  let raw;
  try { raw = fs.readFileSync(0, "utf8"); } catch { return 0; } // no/closed stdin → never block
  if (!raw || !raw.trim()) return 0; // empty stdin → never block
  let event;
  try { event = JSON.parse(raw); } catch { return 0; } // malformed JSON → never block
  if (!backgroundFenceDecision(event)) return 0;
  // Pick the per-arm remedy (FAFF-530): Monitor gets the "run it as a foreground
  // Bash call" wording; Bash keeps the "never run_in_background" wording.
  const msg = event && event.tool_name === "Monitor"
    ? BACKGROUND_FENCE_MONITOR_DENY_MESSAGE
    : BACKGROUND_FENCE_DENY_MESSAGE;
  process.stderr.write(msg);
  return 2;
}

module.exports = { BACKGROUND_FENCE_DENY_MESSAGE, BACKGROUND_FENCE_MONITOR_DENY_MESSAGE, GATE_FAMILY_PATTERNS, backgroundFenceDecision, cmdBackgroundFence, matchesBackgroundedGate, matchesGateFamily };
