// ===========================================================================
// === region:factory — gitignore-ensure — FAFF-67: idempotently, non-destructively add faff's local ===
// artifacts to two ignore files. The project's root .gitignore gets no faff lines (FAFF-1302
// moved the config files under .faff/); a committed .faff/.gitignore (FAFF-1299) gets every
// rule about paths under .faff/. Append-only: never reorders, deduplicates, rewrites, or removes
// any existing line. A run against already-correct files is a clean no-op
// (byte-identical). Single source of truth for the pattern sets, so the future config
// writer (FAFF-5) and bootstrap skill (FAFF-6) reach the same sets.
// FAFF-1299: a deeper .gitignore wins over a shallower one, so faff governs .faff/ from
// inside it. Every .faff/.gitignore pattern is anchored with a leading `/` (an
// unanchored `*` matches at every depth and would re-ignore the files inside
// `anchors/`), with `/*` before every negation. The ignore is `/*` (contents), never a
// bare `.faff/`: a directory ignore makes git skip the subtree, so no carve-out inside
// it could ever apply. .faff/.gitignore must be COMMITTED for the rules to reach
// another clone; `--local` writes only .git/info/exclude and creates neither file.
// A root line spelled `.faff/` (or any other spelling on the hazard list) blocks the
// rules inside .faff/; the writer never rewrites it and warns with the `.faff/*` fix.
// FAFF-1301: `faff config check` reports the same line (and an absent or uncommitted
// .faff/.gitignore) as a read-only posture finding on every later run.
// ===========================================================================

const fs = require("node:fs");
const path = require("node:path");
const { findRoot, resolveInfoExcludeFile } = require("./shared-infra");

// FAFF-1302: the root set is empty. faff's config files live under `.faff/`, so every
// rule about them is in `.faff/.gitignore` and faff adds nothing to the project's own
// root `.gitignore`. This command is append-only: it NEVER removes an existing line, so a
// repo onboarded earlier keeps its `.faffrc` lines; a newly onboarded repo never gets them.
const FAFF_GITIGNORE_PATTERNS = [];

// FAFF-1299: every rule about paths under `.faff/`, written to the committed
// `.faff/.gitignore` (a deeper ignore file beats the root one). Every pattern is
// anchored with a leading `/`: an unanchored `*` matches at every depth and would
// re-ignore the files INSIDE `anchors/` after `!/anchors/` re-included the directory.
// `/*` ignores only direct children (so git still descends, which lets the negations
// work) and must precede every negation. `!/.gitignore` keeps this file committable.
// The file must be committed for the rules to reach another clone.
const FAFF_DIR_GITIGNORE_PATTERNS = [
  "/*",              // direct children of .faff/ only
  "!/.gitignore",    // this file itself
  "!/anchors/",      // FAFF-568: committed tamper-evidence anchor subtree
  "!/templates/",    // FAFF-1300: template overrides
  "!/decisions.md",  // committable once created
  "!/conventions.md", // NOT the gitignored conventions.json cache (FAFF-1068)
  "!/config.yaml",   // FAFF-1302: the committed base config (config.local.yaml stays ignored by `/*`)
  "!/config.example.yaml", // FAFF-1302: the committed template
];

// FAFF-1299, FAFF-1301: root ignore spellings that defeat the carve-outs above. Four
// prefix forms (bare, `/`, `**/`, `/**/`) crossed with four directory-scope shapes.
// Exact spellings only, stored trailing-slash-folded (a written `.faff/` and `.faff`
// compare equal; `.faff/**/` folds onto `.faff/**`); deliberately no glob evaluation.
// The family of equivalent globs is unbounded (`.faff/*/*/**`, `.faff/**/**`), so those
// are a pinned, accepted gap. Adding a spelling needs a row in the real-git oracle in
// test/config-two-file.test.mjs and one in the hazard cases in test/gitignore-ensure.test.mjs.
const FAFF_GITIGNORE_DIR_HAZARD_PATTERNS = [
  // Full hazard: git skips the whole subtree, so .faff/.gitignore is never read.
  ".faff",
  "/.faff",
  "**/.faff",
  "/**/.faff",
  // Partial hazard: .faff/.gitignore is read, but files nested under re-included
  // directories stay ignored.
  ".faff/**",
  "/.faff/**",
  "**/.faff/**",
  "/**/.faff/**",
  ".faff/*/**",
  "/.faff/*/**",
  "**/.faff/*/**",
  "/**/.faff/*/**",
  ".faff/**/*",
  "/.faff/**/*",
  "**/.faff/**/*",
  "/**/.faff/**/*",
];

// FAFF-1301: the correct spellings. `.faff/*` ignores direct children only, so git still
// descends and the carve-outs work.
const FAFF_GITIGNORE_DIR_CLEAN_PATTERNS = [
  ".faff/*",
  "/.faff/*",
  "**/.faff/*",
  "/**/.faff/*",
];

// FAFF-1062: the `--local` counterpart, targeting `.git/info/exclude` (a per-checkout,
// never-committed ignore file every git repo already has) instead of the committable
// `.gitignore`. Because THIS target is personal-only, `.faff/` is ignored wholesale with
// no carve-outs: a personal exclude file has no committed subtree to protect, and a
// directory-shaped exclusion wins over `.faff/.gitignore`, so the base config is covered too.
const FAFF_GITIGNORE_PATTERNS_LOCAL = [
  ".faff/",
];
const GITIGNORE_HEADER = "# faff local artifacts (added by `faff gitignore-ensure`)";

function stripTrailingSlash(s) {
  return s.replace(/\/+$/, "");
}

// Literal match with trailing-slash normalisation, skipping blanks/comments.
// Deliberately NOT a full gitignore-semantics evaluator (globs, negation,
// anchoring) — over-matching risks failing to add a needed pattern.
function gitignoreHasPattern(pattern, lines) {
  const norm = stripTrailingSlash(pattern);
  for (const line of lines) {
    const t = line.trim();
    if (t === "" || t.startsWith("#")) continue;
    if (stripTrailingSlash(t) === norm) return true;
  }
  return false;
}

function foldedIgnoreLines(text) {
  if (typeof text !== "string") return [];
  const out = [];
  for (const line of text.split("\n")) {
    const t = line.trim();
    if (t === "" || t.startsWith("#")) continue;
    out.push({ line: t, folded: stripTrailingSlash(t) });
  }
  return out;
}

// Pure: offending trimmed lines of a root ignore file, in file order.
function gitignoreDirHazardLines(text) {
  return foldedIgnoreLines(text)
    .filter(({ folded }) => FAFF_GITIGNORE_DIR_HAZARD_PATTERNS.includes(folded))
    .map(({ line }) => line);
}

// Pure: does the file say anything about the `.faff` directory, wrongly or rightly?
function gitignoreMentionsFaffDir(text) {
  if (gitignoreDirHazardLines(text).length > 0) return true;
  return foldedIgnoreLines(text).some(({ folded }) => FAFF_GITIGNORE_DIR_CLEAN_PATTERNS.includes(folded));
}

// FAFF-1309: catch-all spellings measured to match every depth AND direct children —
// "deep" in the spec's vocabulary. Placed above a correctly-ordered block they kill
// only the two SUBTREE carve-outs (`!/anchors/`, `!/templates/`); placed below, they
// kill all seven. `/*` (below, separately) is the ANCHORED catch-all faff itself always
// writes — direct children only, so it is positional for every carve-out alike.
const FAFF_DIR_DEEP_CATCHALLS = ["*", "**", "/**", "**/*", "**/**", "/**/*"];
const FAFF_DIR_ANCHORED_CATCHALL = "/*";

// FAFF-1309: reads lines the way git does for THIS purpose — trailing whitespace and a
// trailing CR stripped (git strips both), leading whitespace left untouched (git treats
// it as significant: "  *" is not a catch-all). Deliberately NOT `foldedIgnoreLines`,
// which `.trim()`s (would wrongly fire on a healthy file carrying a leading-whitespace
// line) and carries no line numbers (this predicate's whole point is naming the
// offending line). Returns `[]` for anything that is not a string.
function faffDirIgnoreLinesWithNumbers(text) {
  if (typeof text !== "string") return [];
  const out = [];
  const raw = text.split("\n");
  for (let i = 0; i < raw.length; i++) {
    const stripped = raw[i].replace(/\s+$/, ""); // trailing whitespace AND a trailing CR
    if (stripped === "" || stripped.startsWith("#")) continue;
    out.push({ number: i + 1, text: stripped });
  }
  return out;
}

// FAFF-1309: does `P`'s deep-repair pair (P itself, folded, AND P-without-trailing-slash
// + "/**", exact) both sit below `lastDeep`? Both halves are required — `!/anchors/**`
// alone leaves the subtree ignored (git never descends to consult it without a plain
// `!/anchors/` below the catch-all too) — and both must sit below the catch-all, since a
// plain negation ABOVE a deep catch-all is itself already overridden by it.
function faffDirDeepRepaired(P, lastDeep, lines) {
  const base = stripTrailingSlash(P);
  const pair = `${base}/**`;
  const hasBase = lines.some((l) => l.number > lastDeep.number && stripTrailingSlash(l.text) === base);
  const hasPair = lines.some((l) => l.number > lastDeep.number && l.text === pair);
  return hasBase && hasPair;
}

// FAFF-1309: a pure function over the TEXT of a written `.faff/.gitignore`, asking
// whether git's last-matching-rule precedence leaves any of faff's own carve-out
// negations (FAFF_DIR_GITIGNORE_PATTERNS' seven `!`-prefixed lines) dead — shadowed by
// a later catch-all the file also carries. This is a property of the FINAL file, never
// of what one run appended: a repo that brought its own `!/anchors/` then `/*` is dead
// even though `gitignoreEnsure`'s dedupe appends nothing about either line.
//
// Subtree carve-outs (`!/anchors/`, `!/templates/`) are judged against the presence of
// ANY deep catch-all anywhere in the file (position-independent — a deep spelling
// matches every depth, so it doesn't matter where it sits relative to the negation);
// every other carve-out (the five FILE carve-outs, and a subtree carve-out with no deep
// catch-all present) is judged positionally against the highest-numbered direct-matching
// catch-all (`/*` or any deep spelling, each of which also matches direct children).
// Negations are compared with the writer's own `stripTrailingSlash` folding (a seeded
// `!/anchors` without its trailing slash still counts — exactly the shape this ticket is
// named for); catch-alls are compared unfolded (`/*/` is measurably not `/*`).
// Returns rows in FAFF_DIR_GITIGNORE_PATTERNS order, each `{ negation, catch_all,
// catch_all_line_number, kind }` with `kind` one of "deep" | "positional".
function shadowedFaffDirNegations(text) {
  const lines = faffDirIgnoreLinesWithNumbers(text);
  const deep = lines.filter((l) => FAFF_DIR_DEEP_CATCHALLS.includes(l.text));
  const anchored = lines.filter((l) => l.text === FAFF_DIR_ANCHORED_CATCHALL);
  if (deep.length === 0 && anchored.length === 0) return [];
  const lastDeep = deep.length > 0 ? deep[deep.length - 1] : null;
  const direct = [...deep, ...anchored].sort((a, b) => a.number - b.number);
  const lastDirect = direct[direct.length - 1];

  const result = [];
  for (const P of FAFF_DIR_GITIGNORE_PATTERNS) {
    if (!P.startsWith("!")) continue;
    const normP = stripTrailingSlash(P);
    const occurrences = lines.filter((l) => stripTrailingSlash(l.text) === normP);
    if (occurrences.length === 0) continue;
    const lastP = occurrences[occurrences.length - 1];

    if (P.endsWith("/") && lastDeep && !faffDirDeepRepaired(P, lastDeep, lines)) {
      result.push({ negation: P, catch_all: lastDeep.text, catch_all_line_number: lastDeep.number, kind: "deep" });
    } else if (lastDirect.number > lastP.number) {
      result.push({ negation: P, catch_all: lastDirect.text, catch_all_line_number: lastDirect.number, kind: "positional" });
    }
  }
  return result;
}

// FAFF-1309: the per-row hand fix. Every arm was applied literally to a seeded dead
// file in a throwaway repo and re-measured (section 3 of the spec); three wordings are
// deliberately never used because each was measured to leave a dead file: "delete the
// earlier negation" (removes the only carve-out when the negation occurs once), "move
// the catch-all above the negations" applied to a deep spelling (a deep catch-all
// matches every depth regardless of where it sits — moving it up still leaves the
// subtree dead, now silently), and "respell the line as `/*` in place" for a below-block
// deep catch-all (the respelled `/*` still sits below every carve-out).
function shadowedFaffDirRowMessage(row) {
  const remedy = row.kind === "deep"
    ? `delete the \`${row.catch_all}\` line (line ${row.catch_all_line_number}), or replace it with \`/*\` placed above every carve-out`
    : `move the \`${row.catch_all}\` (line ${row.catch_all_line_number}) above every carve-out, or add \`${row.negation}\` again below it`;
  return `\`${row.negation}\` is shadowed by \`${row.catch_all}\` on line ${row.catch_all_line_number} — ${remedy}`;
}

// FAFF-1309: one warning naming the file and every shadowed carve-out, kept separate
// from `hazardWarning` (that builder is root-file specific — it names `<root>/.gitignore`
// and always closes "change `<line>` to `.faff/*`", neither true of a fault inside
// `.faff/.gitignore`). One message per dead file, not one per row — matches how the
// root-file hazard finding already collapses several offending lines into one message.
function shadowedFaffDirWarning(root, rows) {
  const target = path.join(root, ".faff", ".gitignore");
  const lines = rows.map((r) => `  - ${shadowedFaffDirRowMessage(r)}`);
  return `warning: ${target} leaves ${rows.length === 1 ? "a carve-out" : "carve-outs"} dead — git's last matching rule shadows the negation(s) below:\n${lines.join("\n")}`;
}

function buildGitignoreAppendBlock(raw, missing) {
  const parts = [];
  if (raw !== "" && !raw.endsWith("\n")) parts.push("\n"); // finish a no-EOL last line
  if (raw.trim() !== "") parts.push("\n");                  // one blank separator line
  parts.push(GITIGNORE_HEADER + "\n");
  for (const p of missing) parts.push(p + "\n");
  return parts.join("");
}

function ensureOneTarget(target, patterns) {
  const existed = fs.existsSync(target);
  const raw = existed ? fs.readFileSync(target, "utf8") : "";
  const lines = raw.split("\n");
  const missing = patterns.filter((p) => !gitignoreHasPattern(p, lines));
  const already = patterns.filter((p) => gitignoreHasPattern(p, lines));
  if (missing.length === 0) {
    return { path: target, created: false, added: [], already };
  }
  const block = buildGitignoreAppendBlock(raw, missing);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, raw + block);
  return { path: target, created: !existed, added: missing, already };
}

function hazardWarning(root, line) {
  return `warning: ${path.join(root, ".gitignore")} has an ignore line \`${line}\` covering the .faff directory.\n` +
    "Git will not read .faff/.gitignore, or will keep ignoring files under the directories\n" +
    "it re-includes, so faff's committed anchors are invisible.\n" +
    `Fix by hand: change \`${line}\` to \`.faff/*\`.`;
}

// FAFF-1062: `--local` writes only `.git/info/exclude` — FAFF-1385: resolved through
// git's own `--git-path` plumbing (`resolveInfoExcludeFile`), never a hand-built
// `<root>/.git/info/exclude` join, so this works identically from a linked worktree
// (where `.git` is a file, not a directory) and a main checkout. Outside a git repo
// there is no exclude file to own: write nothing and signal `no_repo` up to the
// command layer rather than fabricating a stray `.git/info/exclude` tree. Standard
// mode writes the root `.gitignore` and (FAFF-1299) `.faff/.gitignore`, then warns
// about hazardous root lines — untouched by this change.
function gitignoreEnsure(root, local = false) {
  if (local) {
    const target = resolveInfoExcludeFile(root);
    if (target === null) {
      return { path: null, no_repo: true, created: false, added: [], already: [], faff_dir: null, warnings: [] };
    }
    const result = ensureOneTarget(target, FAFF_GITIGNORE_PATTERNS_LOCAL);
    return { ...result, no_repo: false, faff_dir: null, warnings: [] };
  }
  const rootTarget = path.join(root, ".gitignore");
  const result = ensureOneTarget(rootTarget, FAFF_GITIGNORE_PATTERNS);
  const faffDir = ensureOneTarget(path.join(root, ".faff", ".gitignore"), FAFF_DIR_GITIGNORE_PATTERNS);
  const rootRaw = fs.existsSync(rootTarget) ? fs.readFileSync(rootTarget, "utf8") : "";
  const warnings = gitignoreDirHazardLines(rootRaw).map((line) => hazardWarning(root, line));
  // FAFF-1309: read back the `.faff/.gitignore` text this run just left on disk — the
  // verdict is a property of the FINAL file, not of what this run appended (a repo that
  // already read `!/anchors/` then `/*` is dead even though dedupe appended neither
  // line this run) — and warn once if any carve-out faff promises is shadowed.
  const faffDirRaw = fs.existsSync(faffDir.path) ? fs.readFileSync(faffDir.path, "utf8") : "";
  const shadowed = shadowedFaffDirNegations(faffDirRaw);
  if (shadowed.length > 0) warnings.push(shadowedFaffDirWarning(root, shadowed));
  return { ...result, faff_dir: faffDir, warnings };
}

const { parseArgs, usageError } = require("./argv");
const GITIGNORE_ENSURE_SPEC = { flags: { "--json": { arity: 0 }, "--root": { arity: 1 }, "--local": { arity: 0 } } };

function describeTarget(target) {
  if (!target.added.length && !target.already.length) return `${target.path} needs no faff lines (nothing in this target's pattern set)`;
  if (!target.added.length) return `${target.path} — already ignores faff's local artifacts (no change)`;
  const verb = target.created ? "created" : "updated";
  return `${verb} ${target.path} — added: ${target.added.join(", ")}`;
}

function cmdGitignoreEnsure(args) {
  const { values, errors } = parseArgs(args, GITIGNORE_ENSURE_SPEC);
  if (errors.length) return usageError(errors, "usage: faff gitignore-ensure [--root DIR] [--local] [--json]");
  const root = values["--root"] || findRoot();
  const asJson = !!values["--json"];
  const local = !!values["--local"];

  let result;
  try {
    result = gitignoreEnsure(root, local);
  } catch (e) {
    process.stderr.write(`faff gitignore-ensure: ${e.message}\n`);
    return 2;
  }

  if (result.no_repo) {
    if (asJson) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log("not a git repository — no .git/info/exclude to update; wrote nothing");
    }
    return 0;
  }

  if (asJson) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(describeTarget(result));
    if (result.faff_dir) console.log(describeTarget(result.faff_dir));
    for (const w of result.warnings) console.log(w);
  }
  return 0;
}


module.exports = { FAFF_DIR_DEEP_CATCHALLS, FAFF_DIR_GITIGNORE_PATTERNS, FAFF_GITIGNORE_DIR_CLEAN_PATTERNS, FAFF_GITIGNORE_DIR_HAZARD_PATTERNS, FAFF_GITIGNORE_PATTERNS, FAFF_GITIGNORE_PATTERNS_LOCAL, GITIGNORE_HEADER, buildGitignoreAppendBlock, cmdGitignoreEnsure, gitignoreDirHazardLines, gitignoreEnsure, gitignoreHasPattern, gitignoreMentionsFaffDir, shadowedFaffDirNegations, shadowedFaffDirWarning, stripTrailingSlash };
