// ===========================================================================
// === region:factory — merge-fence — FAFF-434: the PreToolUse fence on raw `gh pr merge`. ===
// The mechanical, testable replacement for a hand-added inline settings.json
// stopgap: a PreToolUse hook that DENIES any Bash tool call whose command
// matches a raw `gh pr merge` invocation, naming `faff merge-gate` — the sole
// sanctioned merge path (FAFF-350) — as the remedy. Shaped exactly like
// runcheck/prepcheck's --hook split: a pure matcher over
// (tool_name, command), plus a thin stdin shell. merge-gate's own merge is a
// spawnSync CHILD PROCESS, never a Bash tool call, so the fence never sees it
// (the tool_name==="Bash" scoping is the whole interlock — no allowlist needed).
// ===========================================================================

// PURE: does this (tool_name, command) pair invoke a raw `gh pr merge`? A `gh`
// token — allowing a leading path prefix (`/usr/bin/gh`) or a leading env-var
// prefix (`FOO=1 gh`), since either still resolves to the same binary — followed
// by `pr`, then `merge`, with any whitespace between; trailing flags are free.
// Deliberately narrow: `git merge` (no `pr`), `gh pr view`, `gh pr checkout` (no
// `merge`) all fall through un-denied. Left boundary excludes only a preceding
// WORD character (so "ghost" — no whitespace between "gh" and "ost" — never
// matches the required `\s+` after "gh" anyway; the boundary's real job is
// rejecting a "gh" that is itself part of a longer identifier, e.g. "xgh"), and
// deliberately permits "/", ".", "-" immediately before "gh" — a path prefix
// (`/usr/bin/gh`) is exactly the case this fence must still catch.
//
// LIMITATION (by design): a token-sequence regex, not a shell parser — a command
// that BREAKS the `gh`·`pr`·`merge` run with quoting/splicing/variable/substitution
// (`gh pr "merge"`, `gh pr $MERGE`) is NOT matched. This is the OUTERMOST guard-rail
// against the naive/literal form, never the merge-security boundary (that is
// merge-gate-as-sole-path + forge branch-protection, ADR 0043). test/merge-fence.test.mjs
// pins this boundary explicitly with LIMITATION allow-cases; a shell-aware matcher is
// deliberately out of scope for this fence (chasing every spelling would only give a
// false sense of a guarantee a regex cannot provide).

const fs = require("node:fs");
const { spawnSync } = require("node:child_process");
const { gitRemoteEmpty, resolveLocalBase } = require("./merge-gate");

function matchesRawGhMerge(toolName, command) {
  if (toolName !== "Bash") return false;
  if (typeof command !== "string" || command.length === 0) return false;
  return /(^|[^\w])gh\s+pr\s+merge(\s|$)/.test(command);
}

// ===========================================================================
// === FAFF-526: matchesRawLocalBaseMerge — the no-remote-gated local sibling of matchesRawGhMerge. ===
// On a repo with NO configured remote, `faff merge-gate --local` (this same fence's sanctioned
// escape valve, invisible here as a spawnSync child process) is meant to be the ONLY path that
// lands code on the base branch. This matcher makes that mechanical: it denies the raw base-
// branch MUTATION spellings (`git merge <feature>` while sitting ON the base branch, `git
// update-ref refs/heads/<base>`, `git push . HEAD:<base>`) — but it NEVER denies base-branch
// CONSUMPTION (`git merge <base>` run FROM a feature branch, a legitimate update).
//
// Activation is gated on CONFIRMED remote-absence (gitRemoteEmpty === true, shared verbatim with
// merge-gate.js's own bypass-guard and `resolveLocalBase` so both name the same base branch for a
// given repo, spec §6 assumption). An INDETERMINATE remote read (git unreachable, cwd not a repo)
// or an unresolvable base branch (no --base equivalent here, and neither main nor master exists)
// resolves to a definite non-match — this is a NEW enforcement surface, so ambiguity fails toward
// dormant, never toward a surprise deny on an ambiguous repo. On any remote-backed repo the whole
// matcher is a no-op: existing `matchesRawGhMerge` behaviour stays byte-identical (regression-pinned
// in test/merge-fence.test.mjs).
//
// LIMITATION (same stance as matchesRawGhMerge, FAFF-434): a token-sequence regex, not a shell
// parser. A command that BREAKS the required tokens with quoting/splicing/variable/substitution
// is NOT caught. The real boundary is "`faff merge-gate --local` is the only sanctioned path", not
// this regex — it is the outermost guard-rail against the naive/literal form.
// ===========================================================================

function gitQuiet(cwd, args, timeout = 5000) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", timeout });
  if (r.error || r.status !== 0) return null;
  return (r.stdout || "").trim();
}

function currentBranchForFence(cwd) {
  const b = gitQuiet(cwd, ["rev-parse", "--abbrev-ref", "HEAD"]);
  return b && b !== "HEAD" ? b : null; // detached HEAD => no meaningful "current branch"
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// `git merge <ref>` — a landing attempt. Excludes the conflict-resolution subcommands
// --abort/--continue/--quit, which never land new commits onto the current branch.
function matchesGitMergeLandingCommand(command) {
  if (!/(^|[^\w])git\s+merge\b/.test(command)) return false;
  if (/git\s+merge\s+(--abort|--continue|--quit)\b/.test(command)) return false;
  return true;
}

// `git update-ref refs/heads/<base> …` — a direct base-ref move.
function matchesUpdateRefBase(command, base) {
  return new RegExp(`(^|[^\\w])git\\s+update-ref\\s+refs/heads/${escapeRegExp(base)}\\b`).test(command);
}

// `git push <local-target> HEAD:<base>` (`.`, another local path, or any non-URL target) — a
// local push whose refspec lands HEAD directly onto the base ref.
function matchesLocalPushToBase(command, base) {
  return new RegExp(`(^|[^\\w])git\\s+push\\s+\\S+\\s+HEAD:${escapeRegExp(base)}\\b`).test(command);
}

function matchesRawLocalBaseMerge(command, cwd) {
  if (typeof command !== "string" || command.length === 0) return false;
  if (typeof cwd !== "string" || cwd.length === 0) return false;
  if (gitRemoteEmpty(cwd) !== true) return false; // remote present, OR indeterminate => dormant
  const base = resolveLocalBase(cwd, null);
  if (!base) return false; // no resolvable base branch => nothing to protect yet

  if (matchesUpdateRefBase(command, base)) return true;
  if (matchesLocalPushToBase(command, base)) return true;
  if (matchesGitMergeLandingCommand(command)) {
    // Deny only when landing INTO the base branch (current branch IS base) — base-branch
    // MUTATION. A `git merge <base>` run FROM a feature branch (current branch != base) is
    // base-branch CONSUMPTION, a legitimate update, and falls through to `false` below.
    return currentBranchForFence(cwd) === base;
  }
  return false;
}

// The deny message for the local-base variant — points at the SAME sanctioned remedy as the
// gh-merge fence, so a denied command always names one consistent escape valve.
const LOCAL_BASE_FENCE_DENY_MESSAGE =
  "faff merge-fence: raw base-branch mutation is not the sanctioned merge path on a no-remote repo — route this merge through " +
  "`faff merge-gate --local` (the sole sanctioned path). If you are a human operator, run merge-gate yourself " +
  "in a real terminal.\n";

// The single-line stderr deny message — names `faff merge-gate` as the sanctioned
// remedy (never just "denied"), plus the human-operator escape hatch (run
// merge-gate yourself in a real terminal, mirroring merge-gate's own human-only
// flag fencing, FAFF-375).
const MERGE_FENCE_DENY_MESSAGE =
  "faff merge-fence: raw gh pr merge is not the sanctioned merge path — route this merge through " +
  "`faff merge-gate` (the sole sanctioned path). If you are a human operator, run merge-gate yourself " +
  "in a real terminal.\n";

// Fold a parsed PreToolUse event down into a full deny decision — {deny, message}. Checks
// matchesRawGhMerge FIRST (a pure check, no cwd needed); FAFF-526's matchesRawLocalBaseMerge is
// checked only for a Bash command carrying a string command AND the event's own `cwd` (never a
// caller-supplied override — the hook event is the sole cwd source, mirroring the WorktreeCreate
// hook's own event.cwd convention). A non-object event, missing tool_input, or an absent/
// non-string cwd all resolve to a definite non-match rather than throwing — the --hook shell's
// JSON.parse already fail-safes a malformed event to exit 0 before this is ever called with a
// non-null event.
function mergeFenceDecisionDetail(event) {
  if (event === null || typeof event !== "object") return { deny: false, message: null };
  const toolInput = event.tool_input;
  const command = toolInput && typeof toolInput === "object" ? toolInput.command : undefined;
  if (matchesRawGhMerge(event.tool_name, command)) return { deny: true, message: MERGE_FENCE_DENY_MESSAGE };
  if (event.tool_name === "Bash" && typeof command === "string" && typeof event.cwd === "string" && event.cwd
      && matchesRawLocalBaseMerge(command, event.cwd)) {
    return { deny: true, message: LOCAL_BASE_FENCE_DENY_MESSAGE };
  }
  return { deny: false, message: null };
}

// PURE boolean wrapper — preserves the original matcher-only decision shape for existing callers.
function mergeFenceDecision(event) {
  return mergeFenceDecisionDetail(event).deny;
}

const { parseArgs, usageError } = require("./argv");
// --root is accepted-and-ignored: hooks-ensure's probeServes always invokes
// `<sub> --hook --root <probeRoot>`, so --root must be a declared no-op, never a usage error.
const MERGE_FENCE_SPEC = { flags: { "--hook": { arity: 0 }, "--root": { arity: 1 } } };

function cmdMergeFence(args) {
  const { values, errors } = parseArgs(args, MERGE_FENCE_SPEC);
  if (errors.length) return usageError(errors, "faff merge-fence: use --hook (reads a PreToolUse JSON event on stdin)");
  if (!values["--hook"]) {
    process.stderr.write("faff merge-fence: use --hook (reads a PreToolUse JSON event on stdin)\n");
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
  const { deny, message } = mergeFenceDecisionDetail(event);
  if (!deny) return 0;
  process.stderr.write(message);
  return 2;
}

module.exports = { LOCAL_BASE_FENCE_DENY_MESSAGE, MERGE_FENCE_DENY_MESSAGE, cmdMergeFence, matchesGitMergeLandingCommand, matchesLocalPushToBase, matchesRawGhMerge, matchesRawLocalBaseMerge, matchesUpdateRefBase, mergeFenceDecision, mergeFenceDecisionDetail };
