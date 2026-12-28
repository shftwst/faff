// === region:shared-infra — argv — FAFF-576: the shared fail-closed flag parser ===
// argv.js — the shared fail-closed flag parser for the faff CLI (FAFF-576).
//
// The faff CLI was fail-closed on flag *values* (closed enums everywhere) but fail-open
// on the *flags themselves*: every handler scanned `args.indexOf(flag)` and took the next
// array element as the value. That scan has two blind spots — an unknown flag is never
// looked for (so a typo'd `--recover`/`--not-eligible` is a silent no-op), and `args[i+1]`
// is taken with no check that a value is actually there (so `--run-dir --json` binds the
// string "--json" as the run-dir and silently drops --json).
//
// This module closes both in one place: each subcommand declares which flags it accepts and
// each flag's arity (a CommandSpec); `parseArgs` validates against that declaration and an
// unknown flag or a missing value is a loud exit 2 (via `usageError`) instead of a silent
// guess. The parser is PURE (no I/O, no process.exit) so a test can exercise it
// directly; the handler owns the exit.
//
// Sibling of shared-infra.js in the shared-primitive tier (one module per concern, FAFF-441).

"use strict";

// ---------------------------------------------------------------------------
// Types (documented; JS carries no static shape)
//
// FlagSpec:    { arity: 0|1, enum?: string[], repeatable?: boolean, aliases?: string[], greedy?: boolean }
//   greedy:    arity-1 only — consume the next token as the value UNCONDITIONALLY, even when it
//              begins with "--" (for a flag whose value is itself a flag-string, e.g. merge-gate's
//              `--merge-args "--squash --delete-branch"`). The missing-value guard still fires when
//              there is no next token at all. Absent/false ⇒ the default "--"-successor = missing-value rule.
// CommandSpec: { flags: { [canonicalFlag: string]: FlagSpec },
//                positionals?: { min: number, max: number|null, name?: string } }
// ParseResult: { values: { [flag]: string | string[] | true }, positionals: string[], errors: ParseError[] }
// ParseError:  { code, flag?, detail }
//   code ∈ unknown-flag | missing-value | bad-enum | duplicate-flag | bad-arity
//            | too-many-positionals | too-few-positionals
// ---------------------------------------------------------------------------

// Resolve a token's flag name (canonical or alias) to its canonical name + spec.
// Returns { canonical, spec } or null when the name is not declared.
function resolveFlag(name, spec) {
  const flags = spec.flags || {};
  if (Object.prototype.hasOwnProperty.call(flags, name)) return { canonical: name, spec: flags[name] };
  for (const canonical of Object.keys(flags)) {
    const aliases = flags[canonical].aliases;
    if (Array.isArray(aliases) && aliases.includes(name)) return { canonical, spec: flags[canonical] };
  }
  return null;
}

// Is `tok` a token that must NOT be consumed as an arity-1 flag's value?
// Per spec §3 Missing-value detection: a value never begins with "--" in this CLI's
// vocabulary (issue ids, paths, ISO dates, closed enums, gitkeys), so a "--"-prefixed
// successor is unambiguously the next flag. A single-dash token is treated as not-a-value
// only when it actually resolves to a declared short flag/alias (so a lone "-" stdin
// sentinel or an unusual "-"-leading value is still accepted as a value).
function looksLikeNextFlag(tok, spec) {
  if (tok === undefined) return true;
  if (tok.startsWith("--")) return true;
  if (tok.startsWith("-") && tok !== "-") {
    const bare = tok.split("=")[0];
    return resolveFlag(bare, spec) !== null;
  }
  return false;
}

/**
 * Parse argv against a CommandSpec. Pure: returns a ParseResult, never exits, never does I/O.
 * Accumulates ALL errors in one pass (not fail-fast) so one invocation reports every problem.
 *
 * @param {string[]} argv  the handler's args (already peeled of the subcommand name)
 * @param {object}   spec  CommandSpec
 * @returns {{values: object, positionals: string[], errors: object[]}}
 */
function parseArgs(argv, spec) {
  spec = spec || {};
  const values = {};
  const positionals = [];
  const errors = [];
  const seen = Object.create(null); // canonical flag -> times seen (duplicate detection)

  let i = 0;
  while (i < argv.length) {
    const tok = argv[i];

    // Explicit end-of-flags sentinel: everything after is positional.
    if (tok === "--") {
      for (let j = i + 1; j < argv.length; j++) positionals.push(argv[j]);
      break;
    }

    // Bare "-" (stdin convention) is a positional, never a flag.
    if (tok.startsWith("-") && tok !== "-") {
      // Split on the first "=" for the `--flag=value` escape hatch.
      const eq = tok.indexOf("=");
      const name = eq === -1 ? tok : tok.slice(0, eq);
      const inlineValue = eq === -1 ? null : tok.slice(eq + 1);

      const resolved = resolveFlag(name, spec);
      if (!resolved) {
        errors.push({ code: "unknown-flag", flag: name, detail: `unknown flag ${name}` });
        i++;
        continue;
      }
      const canonical = resolved.canonical;
      const decl = resolved.spec;

      seen[canonical] = (seen[canonical] || 0) + 1;
      if (seen[canonical] > 1 && !decl.repeatable) {
        errors.push({ code: "duplicate-flag", flag: canonical, detail: `flag ${canonical} given more than once` });
        // keep parsing to collect all errors + still record the value below
      }

      if (decl.arity === 0) {
        if (inlineValue !== null) {
          errors.push({ code: "bad-arity", flag: canonical, detail: `flag ${canonical} takes no value` });
        }
        values[canonical] = true;
        i++;
        continue;
      }

      // arity 1
      let value = inlineValue;
      if (value === null) {
        const next = argv[i + 1];
        // A `greedy` flag takes the next token even when it begins with "--" (its value is itself a
        // flag-string); the only missing-value case for it is no next token at all.
        const noValue = decl.greedy ? (next === undefined) : looksLikeNextFlag(next, spec);
        if (noValue) {
          errors.push({ code: "missing-value", flag: canonical, detail: `flag ${canonical} requires a value` });
          i++;
          continue;
        }
        value = next;
        i += 2;
      } else {
        i++;
      }

      if (Array.isArray(decl.enum) && !decl.enum.includes(value)) {
        errors.push({ code: "bad-enum", flag: canonical, detail: `${value} not in ${decl.enum.join("|")}` });
      }

      if (decl.repeatable) {
        if (!Array.isArray(values[canonical])) values[canonical] = [];
        values[canonical].push(value);
      } else {
        values[canonical] = value;
      }
      continue;
    }

    // Positional (including bare "-").
    positionals.push(tok);
    i++;
  }

  // Positional arity.
  const pos = spec.positionals;
  if (pos) {
    if (typeof pos.min === "number" && positionals.length < pos.min) {
      errors.push({ code: "too-few-positionals", detail: `expected at least ${pos.min} ${pos.name || "argument(s)"}, got ${positionals.length}` });
    }
    if (pos.max !== null && typeof pos.max === "number" && positionals.length > pos.max) {
      errors.push({ code: "too-many-positionals", detail: `expected at most ${pos.max} ${pos.name || "argument(s)"}, got ${positionals.length}` });
    }
  } else if (positionals.length > 0) {
    errors.push({ code: "too-many-positionals", detail: `unexpected argument(s): ${positionals.join(" ")}` });
  }

  return { values, positionals, errors };
}

/**
 * FAFF-628 — the shared unconditional-requiredness enforcer. A dispatch module's
 * migrated required-flag checks route through this so the declaration (the SURFACE's
 * `required_flags` list) and the enforcement are the same object — the guard's
 * flag-layer assertions and the live CLI can never drift apart.
 *
 * @param {object} values             parseArgs' ParseResult.values
 * @param {object} subcommandSurface  the SURFACE's per-subcommand record — { required_flags: string[] }
 * @param {string} verb               the top-level verb (for the message)
 * @param {string} sub                the subcommand (for the message)
 * @returns {string|null} the stderr-ready error message, or null when every required flag is present
 */
function requireFlags(values, subcommandSurface, verb, sub) {
  const required = (subcommandSurface && Array.isArray(subcommandSurface.required_flags)) ? subcommandSurface.required_flags : [];
  for (const flag of required) {
    // == null (not === undefined) so callers that normalise an absent parseArgs value to `null`
    // via their own get() helper (a common CLI pattern in this codebase) are still caught —
    // parseArgs itself only ever produces `undefined` for an absent flag, never `null`.
    if (values[flag] == null) return `faff ${verb} ${sub}: ${flag} is required`;
  }
  return null;
}

function formatError(e) {
  if (e.flag) return `${e.code}: ${e.detail}`;
  return `${e.code}: ${e.detail}`;
}

/**
 * Emit the accumulated parse errors + the command's usage line to stderr and return 2.
 * The single exit path handlers call on a non-empty `errors` list.
 *
 * @param {object[]} errors  ParseError[]
 * @param {string}   usage   the command's usage line
 * @returns {number} 2
 */
function usageError(errors, usage) {
  for (const e of errors || []) process.stderr.write(`faff: ${formatError(e)}\n`);
  if (usage) process.stderr.write(`${usage.endsWith("\n") ? usage : usage + "\n"}`);
  return 2;
}

module.exports = { parseArgs, usageError, resolveFlag, looksLikeNextFlag, requireFlags };
