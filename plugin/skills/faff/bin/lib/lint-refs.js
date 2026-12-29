// ===========================================================================
// === region:factory — lint-refs — ban external-artifact refs (ticket tags / ADR citations / ===
// numbered ADR-file pointers) in prose the reader EXECUTES or PUBLICLY CONSUMES.
// Two enforced surfaces: docs/guide/** (the public user-guide surface, walked
// recursively) and plugin/skills/*/SKILL.md (runtime instruction prose, the literal
// per-skill manifest file — non-recursive, so contracts/ and examples/ under a skill
// dir stay exempt). docs/ outside docs/guide/ is allow-by-default (ADRs / specs /
// contributor guidance legitimately cite provenance); ADR records are exempt because
// `faff adr validate` REQUIRES their supersession back-refs. Within-prose anchors
// (gateway -> Section, sibling skill names like faff/SKILL.md) never match the
// patterns. This source file is not scanned, so its own refs are exempt.
// ===========================================================================

const fs = require("node:fs");
const path = require("node:path");
const { parseArgs, usageError } = require("./argv");
const LINT_REFS_SPEC = { flags: { "--root": { arity: 1 } } };
const { findRoot } = require("./shared-infra");

const REF_PATTERNS = [
  ["ticket", /\bFAFF-\d+\b/g],            // ticket tag, e.g. FAFF-238 (case-sensitive — a lowercase branch name is not a cite)
  ["adr-cite", /\bADR[-\s]?\d{3,4}\b/gi], // "ADR 0013" / "ADR 013" — canonical 3-4 digit form (ADRs are zero-padded to 4); a 1-2 digit "ADR 9" is not a project ADR id and is not flagged
  ["adr-ptr", /\b(?:docs|records)\/adr\/\d{1,4}[-\w]*/g], // numbered pointer only; both the default and this repo's configured layout
];

// Pure core: every external-artifact ref on one line, each { match, pattern }.
function refsInLine(line) {
  const hits = [];
  for (const [pattern, re] of REF_PATTERNS) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(line)) !== null) {
      hits.push({ match: m[0], pattern });
      if (m.index === re.lastIndex) re.lastIndex++; // zero-width guard
    }
  }
  return hits;
}

// Recursively collect *.md files under dir (sorted → deterministic order).
function markdownFilesUnder(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const name of fs.readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    const st = fs.lstatSync(full); // lstat, not stat — do NOT follow a symlinked dir out of the enforced surface
    if (st.isDirectory()) out.push(...markdownFilesUnder(full));
    else if (st.isFile() && name.endsWith(".md")) out.push(full);
  }
  return out;
}

const LINT_REFS_SURFACES = ["docs/guide"]; // recursive dir surface

// The enforced skills surface: the literal plugin/skills/<dir>/SKILL.md manifest file
// for each immediate child dir that has one — a NON-recursive enumeration, so it never
// descends into a skill's contracts/ or examples/ (which legitimately cite refs).
function skillManifestFiles(root) {
  const base = path.join(root, "plugin", "skills");
  if (!fs.existsSync(base)) return [];
  const out = [];
  for (const entry of fs.readdirSync(base).sort()) { // sorted → deterministic order
    const candidate = path.join(base, entry, "SKILL.md");
    if (fs.existsSync(candidate) && fs.lstatSync(candidate).isFile()) out.push(candidate);
  }
  return out;
}

// Human-readable name for the two enforced surfaces (per-violation FAIL lines are unchanged).
const ENFORCED_SURFACES_LABEL = "docs/guide/ + plugin/skills/*/SKILL.md";

function cmdLintRefs(args) {
  const { values, errors } = parseArgs(args, LINT_REFS_SPEC);
  if (errors.length) return usageError(errors, "usage: faff lint-refs [--root DIR]");
  const root = values["--root"] || findRoot();

  const scan = (file) => {
    const lines = fs.readFileSync(file, "utf8").split("\n");
    lines.forEach((line, i) => {
      for (const h of refsInLine(line)) {
        violations.push({ file: path.relative(root, file), line: i + 1, match: h.match });
      }
    });
  };

  const violations = [];
  for (const surface of LINT_REFS_SURFACES) {          // recursive dir walk (docs/guide/)
    for (const file of markdownFilesUnder(path.join(root, surface))) scan(file);
  }
  for (const file of skillManifestFiles(root)) scan(file); // skills surface (*/SKILL.md)

  if (violations.length) {
    for (const v of violations) console.log(`FAIL  ${v.file}:${v.line} ✗ ${v.match}`);
    process.stderr.write(`faff lint-refs: ${violations.length} external-artifact ref(s) in enforced prose (${ENFORCED_SURFACES_LABEL}) — inline the rule, drop the ref\n`);
    return 1;
  }
  console.log(`PASS  no external-artifact refs in enforced prose (${ENFORCED_SURFACES_LABEL})`);
  return 0;
}

module.exports = { LINT_REFS_SURFACES, REF_PATTERNS, cmdLintRefs, markdownFilesUnder, skillManifestFiles, refsInLine };
