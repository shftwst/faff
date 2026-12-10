// ===========================================================================
// === region:factory — adr — architecture decision records (FAFF-16). Deterministic mechanics over the ===
// repo's configurable append-only ADR log: number / scaffold / list / validate.
// The judgement (is a decision significant? record it?) stays with the human in faff-prep;
// this command owns only the mechanical parts. Append-only: `new` never overwrites.
// FAFF-199 (ADR L4): adds an optional Provenance field (human|loop, default human — the
// harder-to-supersede tier) + the `admit` two-gate action, porting ADR 0022's PRDR pattern onto
// the ADR axis so the loop may supersede its OWN loop-provenance ADRs under a deterministic gate.
// `supersede`/`recordSupersede` stay authority-blind — enforcement lives only in `admit`.
// ===========================================================================

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawnSync } = require("node:child_process");
const { parseArgs, requireFlags, usageError } = require("./argv");
const { cmdPromotionSource, promotionSourceSpec } = require("./adr-promotion");
const ADR_SPEC = { flags: {
  "--accept-on-merge": { arity: 0 }, "--check": { arity: 0 }, "--base": { arity: 1 }, "--json": { arity: 0 }, "--self": { arity: 0 }, "--selftest": { arity: 0 },
  "--actor": { arity: 1 }, "--by": { arity: 1 }, "--challenge": { arity: 1 }, "--date": { arity: 1 },
  "--exclude": { arity: 1 }, "--file": { arity: 1 }, "--initiative": { arity: 1 }, "--issue": { arity: 1 },
  "--lineage-supersessions": { arity: 1 }, "--provenance": { arity: 1 }, "--ref-scope": { arity: 1 },
  "--root": { arity: 1 }, "--status": { arity: 1 }, "--supersedes-provenance": { arity: 1 },
  "--thrash-max": { arity: 1 }, "--title": { arity: 1 }, "--to": { arity: 1 },
}, positionals: { min: 0, max: null, name: "verb selector" } };
// FAFF-628 — the declared grammar `faff cli-surface --json` aggregates + the drift-guard's
// flag-layer assertions read. Only the unconditional checks the handler already enforces are
// declared — a conditional/positional-selector check (accept/admit's <selector>, --actor's
// enum) stays ad-hoc in the handler (see FAFF-628 spec §2 OUT OF SCOPE).
const ADR_SURFACE = {
  kind: "subcommand_dispatch",
  spec: [ADR_SPEC, promotionSourceSpec],
  subcommands: {
    "next-number": { required_flags: [] },
    list: { required_flags: [] },
    "live-decisions": { required_flags: [] },
    validate: { required_flags: [] },
    accept: { required_flags: [] },
    finalize: { required_flags: ["--base", "--issue"] },
    new: { required_flags: ["--title"] },
    supersede: { required_flags: ["--by"] },
    admit: { required_flags: [] },
    renumber: { required_flags: ["--to"] },
    "extract-intent": { required_flags: [] },
    "promotion-source": { required_flags: [] },
    format: { required_flags: [] },
  },
};
// FAFF-199: PRDR_ACTORS/PRDR_SUPERSEDES are reused verbatim (aliased) — the actor/supersedes
// vocabularies are identical across the ADR and PRDR admission axes (design principle: share
// enum constants where identical, don't fork a byte-identical enum under a new name).
const { PRDR_ACTORS: ADR_ACTORS, PRDR_SUPERSEDES: ADR_SUPERSEDES, computeAdrAdmission, computeAdrAdmissionVerdict } = require("./contract-defs");
const { schemaCheck } = require("./contract-engine");
const { DEFAULTS, loadConfig, resolveAdrDocsPath, resolveAdrSupersededDocsPath, resolveTemplatesPath, resetTemplatesDeprecationNotice, TEMPLATES_DEPRECATED_REL, TEMPLATES_DEPRECATED_MSG, TEMPLATES_SHADOWED_MSG } = require("./config");
const { dig, findRoot } = require("./shared-infra");
const { readField } = require("./fields");

const ADR_STATUSES = ["Proposed", "Accepted", "Superseded", "Deprecated", "Rejected"];
const ADR_PROVENANCES = ["human", "loop"];
const ADR_FILE_RE = /^(\d{4})-(.+)\.md$/;

function adrDir(root) { return path.join(root, resolveAdrDocsPath(root, loadConfig(root)[0], false)); }

// FAFF-1048: where a superseded ADR comes to rest — the configured
// `tracking.adr_superseded_docs_path`, else the active ADR dir itself. The target is no longer a
// fixed child and no longer contained by construction: a configured value can point anywhere the
// five other docs-path keys can, and (by operator decision) is not containment-checked, uniform
// with `tracking.adr_docs_path`. When it resolves to the active dir (the unset default) there is
// nowhere to move to, so a supersession stays in-place; setting it elsewhere is what relocates.
function supersededDir(root) { return path.join(root, resolveAdrSupersededDocsPath(root, loadConfig(root)[0], false)); }

// FAFF-1048: the identity a directory is deduped/compared by. `path.join`/`path.resolve` collapse
// a leading `./`, a trailing slash, doubled separators, interior `..`, and a relative-vs-absolute
// spelling; a SYMLINKED spelling is the one equivalence they cannot, so resolve it via realpath.
// The try/catch is load-bearing, not defensive: a configured superseded dir legitimately does not
// exist until the first relocation creates it, and realpathSync throws on a missing path.
function resolvedDirKey(d) {
  const abs = path.resolve(d);
  try { return fs.realpathSync(abs); } catch { return abs; }
}
function samePath(a, b) { return resolvedDirKey(a) === resolvedDirKey(b); }

function adrSlug(title) {
  return String(title).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "adr";
}

// FAFF-968: the deterministic section-locator behind `faff adr extract-intent` — graft Step 4b's
// git-only fallback channel for the `## ADR promotion intent` block when no tracker comment
// carries it. Case-insensitive on the heading text, leading-`#`-level tolerant (matches `#`
// through `######`); the section runs to the next heading at the SAME OR SHALLOWER level, or to
// end-of-blob. Section-location only — it does NOT parse individual decision entries (the two
// producers — architecture-proposal per-entry, prep tail-step title+section — emit different
// per-entry shapes; entry enumeration stays with the existing LLM read in Step 4b). Pure: no fs
// write, no tracker, no network, no git. Returns null when no such heading is present.
function extractAdrPromotionIntent(text) {
  const lines = String(text).split(/\r?\n/);
  const headingRe = /^(#{1,6})\s+(.+?)\s*$/;
  let startIdx = -1;
  let startLevel = 0;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(headingRe);
    if (m && m[2].trim().toLowerCase() === "adr promotion intent") {
      startIdx = i;
      startLevel = m[1].length;
      break;
    }
  }
  if (startIdx === -1) return null;
  let endIdx = lines.length;
  for (let i = startIdx + 1; i < lines.length; i++) {
    const m = lines[i].match(headingRe);
    if (m && m[1].length <= startLevel) { endIdx = i; break; }
  }
  return lines.slice(startIdx, endIdx).join("\n").replace(/\s+$/, "") + "\n";
}

// The metadata-field reader is shared with prd.js / prdr.js / decisions.js and lives in one home
// (./fields readField, FAFF-850). `adrField` stays a thin, still-exported alias so importers
// (prd.js, prdr.js) are untouched; the regex — and the blank-field fix — live in that one place.
const adrField = readField;

function adrRecord(file, text) {
  const m = file.match(ADR_FILE_RE);
  const title = text.match(/^#\s*ADR\s+\d+\s*[—\-]\s*(.+)$/mi);
  return {
    number: parseInt(m[1], 10), num: m[1], slug: m[2], file,
    title: title ? title[1].trim() : null,
    status: adrField(text, "Status"), date: adrField(text, "Date"),
    provenance: adrField(text, "Provenance") || "human",
  };
}

function listAdrs(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).sort().filter(file => ADR_FILE_RE.test(file))
    .map(file => adrRecord(file, fs.readFileSync(path.join(dir, file), "utf8")))
    .sort((a, b) => a.number - b.number);
}

// FAFF-1042: `root` is OPTIONAL — when supplied, the number space spans active ∪ superseded (a
// moved superseded ADR's number is never reused); omitted (legacy call shape), it stays dir-only.
function adrNextNumber(dir, root) {
  const list = root ? listAdrsAcross([dir, supersededDir(root)]) : listAdrs(dir);
  const max = list.reduce((m, a) => Math.max(m, a.number), 0);
  return String(max + 1).padStart(4, "0");
}

// FAFF-1042: concatenate `listAdrs` over each existing dir, tagging every entry with its
// containing `dir` (absolute), sorted by (num, file) so numbering/gap logic stays stable
// across the union. A non-existent dir (no superseded dir yet) contributes nothing — `listAdrs`
// already returns [] for a missing directory.
// FAFF-1048: DEDUPLICATE by resolved-path identity. Callers pass `[dir, supersededDir(root)]`,
// and under the collapsed default (unset key) those are the SAME directory — without this, that
// call would scan it twice and report a duplicate number and a spurious gap for every ADR, which
// blocks every ADR-carrying PR at graft's merge guard. Dedupe by identity (not position), first
// spelling wins, so a surviving record keeps `dir: <the active dir>` — the spelling `recordSupersede`
// (`oldA.dir`) and `adrRenumber` (`source.dir`) already hold. The union is still returned when the
// directories genuinely differ (the distinct case).
function listAdrsAcross(dirs) {
  const out = [];
  const seen = new Set();
  for (const d of dirs) {
    const key = resolvedDirKey(d);
    if (seen.has(key)) continue;
    seen.add(key);
    for (const a of listAdrs(d)) out.push({ ...a, dir: d });
  }
  return out.sort((a, b) => (a.number - b.number) || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
}

// FAFF-197: canonical supersession refs. OLD carries `Status: Superseded by ADR-NNNN`;
// NEW carries `Supersedes: ADR-MMMM`. These extract the referenced number (zero-padded), and
// match ONLY the canonical form — freeform legacy lines ("Supersedes / unblocks: FAFF-77",
// a "Feeds:" line) are not matched, so the existing hand-written ADRs are never flagged.
//
// FAFF-245: parameterised by record `prefix` ("ADR" | "PRDR") so the PRDR record mechanic
// reuses the exact supersession ref-parsers verbatim (no fork). The `adr*` names below are
// thin, behaviour-preserving wrappers; `prdr` calls the core with prefix "PRDR".
function recordSupersededBy(status, prefix) {
  const m = status && status.match(new RegExp(`^Superseded\\s+by\\s+${prefix}[-\\s]?(\\d{1,4})\\b`, "i"));
  return m ? m[1].padStart(4, "0") : null;
}
// ALL canonical `Supersedes: <prefix>-NNNN` refs (a colon must follow "Supersedes" → legacy
// "Supersedes / unblocks: FAFF-77" is not matched). A Set, because one record may consolidate
// several predecessors (multiple Supersedes lines) — returning only the first would false-fail validate.
function recordSupersedesSet(text, prefix) {
  const out = new Set();
  for (const m of text.matchAll(/^[\s>*-]*Supersedes[ \t*]*:[ \t*]*([^\n]+)$/gim)) {
    const r = m[1].match(new RegExp(`\\b${prefix}[-\\s]?(\\d{1,4})\\b`, "i"));
    if (r) out.add(r[1].padStart(4, "0"));
  }
  return out;
}
function adrSupersededBy(status) { return recordSupersededBy(status, "ADR"); }
function adrSupersedesSet(text) { return recordSupersedesSet(text, "ADR"); }

// FAFF-245: the symmetric supersession back-reference check, parameterised by `prefix`. Both
// `adrValidate` and `prdrValidate` call this — the "reuse the symmetric validator" mandate.
// `records` = listAdrs/listPrdrs output; `texts` = Map(num → file text). Returns problem strings.
function recordSupersessionProblems(records, texts, prefix) {
  const problems = [];
  const byNum = new Map(records.map((a) => [a.num, a]));
  for (const a of records) {
    const supBy = recordSupersededBy(a.status, prefix);   // a: "Superseded by <prefix>-<supBy>"
    if (supBy) {
      if (!byNum.has(supBy)) problems.push(`${a.file}: superseded by missing ${prefix}-${supBy}`);
      else if (!recordSupersedesSet(texts.get(supBy), prefix).has(a.num)) problems.push(`${a.file}: asymmetric supersession — ${prefix}-${supBy} does not record "Supersedes: ${prefix}-${a.num}"`);
    }
    for (const sup of recordSupersedesSet(texts.get(a.num), prefix)) {   // a may supersede several predecessors
      if (!byNum.has(sup)) problems.push(`${a.file}: supersedes missing ${prefix}-${sup}`);
      else if (recordSupersededBy(byNum.get(sup).status, prefix) !== a.num) problems.push(`${a.file}: asymmetric supersession — ${prefix}-${sup} not marked "Superseded by ${prefix}-${a.num}"`);
    }
  }
  return problems;
}

// FAFF-245: the supersede WRITE — the one place the CLI edits an existing record (Status value +
// one idempotent Supersedes line). Parameterised by `prefix` so `adr` and `prdr` share it exactly
// (mirror `adr supersede` verbatim — a pure mechanical linker, NO actor/authority concept). Pure
// except the two fs.writeFileSync; returns { code, out, err } for the caller to surface.
// FAFF-1042: `supersededDir` is an OPTIONAL trailing param — absent/null/"" (the PRDR call path,
// whose `records` never carry `.dir`) stays byte-identical to pre-change behaviour. When set (the
// ADR supersede path always passes it now), the OLD file relocates into it as part of this same
// write, AFTER both back-ref edits so the relocated file already carries its correct Status.
// FAFF-1048: the same-dir guard is a resolved-path equality (samePath), not a string compare, so
// the collapsed default (superseded dir === active dir, possibly under a symlinked spelling) is a
// no-op move rather than a spurious "already exists" refusal.
function recordSupersede(dir, root, records, oldTok, newTok, prefix, supersededDir) {
  if (!oldTok || !newTok) return { code: 2, out: "", err: `usage: faff ${prefix.toLowerCase()} supersede <old> --by <new>\n` };
  const rel = path.relative(root, dir) || dir;
  const resolve = (tok) => {
    const d = String(tok).match(/^(\d{1,4})/);
    return d ? records.find((a) => a.num === d[1].padStart(4, "0")) || null : null;
  };
  const oldA = resolve(oldTok), newA = resolve(newTok);
  if (!oldA) return { code: 1, out: "", err: `faff ${prefix.toLowerCase()} supersede: no ${prefix} matching "${oldTok}" in ${rel}\n` };
  if (!newA) return { code: 1, out: "", err: `faff ${prefix.toLowerCase()} supersede: no ${prefix} matching "${newTok}"\n` };
  if (oldA.num === newA.num) return { code: 1, out: "", err: `faff ${prefix.toLowerCase()} supersede: a ${prefix} cannot supersede itself\n` };
  const already = recordSupersededBy(oldA.status, prefix);
  if (already) return { code: 1, out: "", err: `faff ${prefix.toLowerCase()} supersede: ${prefix}-${oldA.num} is already superseded by ${prefix}-${already}\n` };

  // OLD: replace the Status VALUE only (preserve the "- **Status:** " prefix); body untouched.
  // Shared-primitive path-join fallback (load-bearing for PRDR parity): `a.dir || dir` resolves
  // to the plain active-dir join whenever a record lacks `.dir` (every PRDR record, and every ADR
  // record from `listAdrs` rather than `listAdrsAcross`) — never a regression on that path.
  let oldPath = path.join(oldA.dir || dir, oldA.file);
  const oldText = fs.readFileSync(oldPath, "utf8")
    .replace(/^([\s>*-]*\*{0,2}Status[ \t*]*:[ \t*]*).*$/mi, `$1Superseded by ${prefix}-${newA.num}`);
  fs.writeFileSync(oldPath, oldText);

  // NEW: add "- **Supersedes:** <prefix>-<old>" once (idempotent), after the Status line.
  const newPath = path.join(newA.dir || dir, newA.file);
  let newText = fs.readFileSync(newPath, "utf8");
  if (!recordSupersedesSet(newText, prefix).has(oldA.num)) {   // idempotent + supports multiple predecessors
    const supLine = `- **Supersedes:** ${prefix}-${oldA.num}`;
    newText = /^[\s>*-]*\*{0,2}Status[\s*]*:/mi.test(newText)
      ? newText.replace(/^([\s>*-]*\*{0,2}Status[\s*]*:.*)$/mi, `$1\n${supLine}`)
      : newText.replace(new RegExp(`^(#\\s*${prefix}.*)$`, "mi"), `$1\n\n${supLine}`);
    fs.writeFileSync(newPath, newText);
  }

  // FAFF-1042: optional relocation — move the OLD file into `supersededDir`, never taken on the
  // PRDR call path (which omits the argument). A no-op when the file is already there (re-superseding
  // an already-moved chain) — never a self-move, never an overwrite attempt on its own current path.
  if (supersededDir) {
    const oldDir = oldA.dir || dir;
    if (!samePath(oldDir, supersededDir)) {
      fs.mkdirSync(supersededDir, { recursive: true });
      const target = path.join(supersededDir, oldA.file);
      if (fs.existsSync(target)) return { code: 1, out: "", err: `faff ${prefix.toLowerCase()} supersede: ${target} already exists — refusing to overwrite (append-only)\n` };
      fs.renameSync(oldPath, target);
      oldPath = target;   // reported path reflects the move
    }
  }
  return { code: 0, out: `${oldPath}\n${newPath}\n`, err: "" };
}

// Returns a list of problem strings (empty = valid). Lenient by design so the existing
// hand-written ADRs pass: a field must be PRESENT and Status must START WITH a known word.
// FAFF-1042: `root` is OPTIONAL — when supplied, validation spans active ∪ superseded (whenever
// the superseded dir exists and differs from the active dir; the collapsed default dedups to one
// scan). A repo holding moved records must validate correctly whatever the configured superseded
// location is — the read never depends on any write control. Omitted (legacy call shape), stays
// dir-only, byte-identical.
function adrValidate(dir, root) {
  const sdir = root ? supersededDir(root) : null;
  const adrs = sdir ? listAdrsAcross([dir, sdir]) : listAdrs(dir);
  const problems = [];
  const texts = new Map();
  for (const a of adrs) {
    const text = fs.readFileSync(path.join(a.dir || dir, a.file), "utf8");
    texts.set(a.num, text);
    const titleM = text.match(/^#\s*ADR\s+(\d+)\s*[—\-]\s*.+$/mi);
    if (!titleM) problems.push(`${a.file}: missing '# ADR NNNN — Title' heading`);
    else if (parseInt(titleM[1], 10) !== a.number) problems.push(`${a.file}: heading number ADR ${titleM[1]} != filename ${a.num}`);
    if (!a.status) problems.push(`${a.file}: missing Status field`);
    else if (!ADR_STATUSES.some((s) => new RegExp(`^${s}`, "i").test(a.status))) problems.push(`${a.file}: Status "${a.status.slice(0, 30)}" must start with one of ${ADR_STATUSES.join("|")}`);
    if (!a.date) problems.push(`${a.file}: missing Date field`);
    // FAFF-199: legacy-lenient — Provenance is NEVER required (unlike PRDR, born with it; the 66
    // existing ADRs carry none and must keep validating clean). `a.provenance` is already
    // read-time-defaulted to "human" by listAdrs, so this only ever fires on a genuinely present,
    // out-of-enum value (e.g. "Provenance: robot").
    if (!ADR_PROVENANCES.some((p) => new RegExp(`^${p}$`, "i").test(a.provenance.trim()))) problems.push(`${a.file}: Provenance "${a.provenance.slice(0, 30)}" must be one of ${ADR_PROVENANCES.join("|")}`);
  }
  // FAFF-368: a duplicate number names EVERY colliding filename (one message per number),
  // so both the CI backstop and the graft merge-guard can identify which files collide
  // without a second scan. `listAdrs` is already read; grouping is free.
  const byNum = new Map();
  for (const a of adrs) { if (!byNum.has(a.num)) byNum.set(a.num, []); byNum.get(a.num).push(a.file); }
  for (const [num, files] of byNum) {
    if (files.length > 1) problems.push(`duplicate ADR number ${num} — ${files.join(", ")}`);
  }
  const seen = new Set(adrs.map((a) => a.number));
  for (let i = 1; i <= adrs.length; i++) {
    if (!seen.has(i)) problems.push(`numbering gap: ADR ${String(i).padStart(4, "0")} missing (expected contiguous 0001..${String(adrs.length).padStart(4, "0")})`);
  }
  // FAFF-197: canonical supersession back-references must resolve + be symmetric, BOTH directions.
  // FAFF-245: shared, prefix-parameterised — `prdrValidate` calls the same helper.
  problems.push(...recordSupersessionProblems(adrs, texts, "ADR"));
  return problems;
}

// FAFF-342 (Part B): advisory-only coherence hint — an Accepted ADR whose body cites a
// still-Proposed ADR as a deciding reference. STRICTLY NOT a `problems` entry: advisories never
// enter the problem list and never change adr validate's exit code (gating Accepted-cites-Proposed
// would break CI on legitimately-in-flight ADRs). Pure: (adrs, texts) -> string[].
// Self-references, citations of Superseded/Rejected ADRs, and unknown refs produce no line;
// a duplicate (accepted, proposed) pair in one body emits at most one line.
function computeAdrAdvisories(adrs, texts) {
  const statusByNum = new Map(adrs.map((a) => [a.num, a.status || ""]));
  const advisories = [];
  for (const a of adrs) {
    if (!/^Accepted/i.test(a.status || "")) continue;
    const text = texts.get(a.num) || "";
    const seen = new Set();
    const re = /\bADR-(\d{4})\b/g;
    let m;
    while ((m = re.exec(text)) !== null) {
      const cited = m[1];
      if (cited === a.num) continue;                              // self-reference
      const st = statusByNum.get(cited);
      if (st === undefined) continue;                             // unknown ref
      if (!/^Proposed/i.test(st)) continue;                       // only a Proposed foundation triggers
      if (seen.has(cited)) continue;                              // de-dup per (accepted, proposed) pair
      seen.add(cited);
      advisories.push(`advisory: ADR-${a.num} (Accepted) cites ADR-${cited} (Proposed)`);
    }
  }
  return advisories;
}

// Thin dir-reading wrapper (mirrors adrValidate's read shape); the pure core is computeAdrAdvisories.
function adrAdvisories(dir) {
  const adrs = listAdrs(dir);
  const texts = new Map();
  for (const a of adrs) texts.set(a.num, fs.readFileSync(path.join(dir, a.file), "utf8"));
  return computeAdrAdvisories(adrs, texts);
}

// FAFF-368: rewrite canonical supersession refs that POINT AT `oldNum` → `newNum`, in one
// file's text. Mirrors the canonical forms `recordSupersededBy`/`recordSupersedesSet` match
// ("Superseded by <prefix>-NNNN" status value; "Supersedes: <prefix>-NNNN") so a freeform
// legacy line ("Supersedes / unblocks: FAFF-77") is never rewritten. Number-tolerant: a ref
// written "ADR-43" or "ADR-0043" both re-point when they resolve to oldNum. Pure string→string.
function renumberRefsTo(text, oldNum, newNum, prefix) {
  const target = parseInt(oldNum, 10);
  const repl = (pre, n, whole) => (parseInt(n, 10) === target ? pre + newNum : whole);
  return text
    .replace(new RegExp(`(\\bSuperseded\\s+by\\s+${prefix}[-\\s]?)(\\d{1,4})\\b`, "gi"), (m, pre, n) => repl(pre, n, m))
    .replace(new RegExp(`(^[\\s>*-]*Supersedes[ \\t*]*:[ \\t*]*.*?\\b${prefix}[-\\s]?)(\\d{1,4})\\b`, "gim"), (m, pre, n) => repl(pre, n, m));
}

// FAFF-368: the merge-time collision-repair primitive. Move ONE ADR file to a free number,
// fix its heading, fix in-`refScope` back-refs to it, and re-validate — atomically enough that
// a failure leaves no half-renamed tree (the rename is applied only AFTER the target slot is
// confirmed free). git-agnostic (pure `fs`, parity with `new`/`supersede`); graft stages the
// rename with `git add -A` so git records it by similarity. Returns { code, out, err }.
//   selector  an ADR filename OR a bare number (a duplicated bare number is REJECTED —
//             ambiguous under exactly the collision this addresses; pass the filename).
//   target    a 1–4 digit number OR the literal "next" (→ adrNextNumber against the tree).
//   refScope  filenames (basenames or repo-relative) within which back-refs to the moved
//             number may be rewritten. The moved file is always in scope for its own heading.
//
// FAFF-1042: `root` is OPTIONAL (inserted before `selector` — legacy 4-arg callers keep working
// by passing `undefined`/omitting it only if every downstream union-aware call also tolerates
// that; this codebase's only callers are updated in the same change). When supplied, selector
// resolution, occupied-target/contiguity checks, and back-ref rewriting all span active ∪
// superseded — a move+renumber sequence must never assign a number a superseded ADR still holds,
// and a superseded partner's back-ref must still be re-pointed when its active successor moves.
// The moved file itself is always renumbered WITHIN its own directory (`source.dir`) — renumber
// never relocates a file across the active/superseded boundary, only `supersede` does that.
function adrRenumber(dir, root, selector, target, refScope) {
  const sdir = root ? supersededDir(root) : null;
  const adrs = sdir ? listAdrsAcross([dir, sdir]) : listAdrs(dir);
  // 1–2. resolve selector → source
  let source = adrs.find((a) => a.file === selector);
  if (!source) {
    if (/^\d{1,4}$/.test(String(selector || ""))) {
      const num = String(selector).padStart(4, "0");
      const matches = adrs.filter((a) => a.num === num);
      if (matches.length > 1) return { code: 1, out: "", err: `faff adr renumber: ambiguous: ${num} is duplicated in the tree — pass a filename\n` };
      if (matches.length === 0) return { code: 1, out: "", err: `faff adr renumber: no ADR ${num}\n` };
      source = matches[0];
    } else {
      return { code: 1, out: "", err: `faff adr renumber: no ADR matching "${selector}"\n` };
    }
  }
  const sourceDir = source.dir || dir;
  // 3. resolve target
  let newNum;
  if (target === "next") newNum = adrNextNumber(dir, root);
  else if (/^\d{1,4}$/.test(String(target || ""))) newNum = String(target).padStart(4, "0");
  else return { code: 2, out: "", err: `faff adr renumber: --to must be a 4-digit number or "next"\n` };
  // 3c. never move onto an occupied slot (confirm free BEFORE any rename — no partial move)
  if (adrs.some((a) => a.file !== source.file && a.num === newNum)) return { code: 1, out: "", err: `faff adr renumber: target ADR ${newNum} is occupied\n` };
  // 3d. no-op
  const oldPath = path.join(sourceDir, source.file);
  if (newNum === source.num) return { code: 0, out: `${oldPath} -> ${oldPath}\n`, err: "" };

  const oldNum = source.num;
  const newFile = `${newNum}-${source.slug}.md`;
  const newPath = path.join(sourceDir, newFile);   // stays within its own dir — renumber never crosses active/superseded
  // ref-scope: normalise to basenames and keep ONLY real ADR filenames (matching ADR_FILE_RE) —
  // never read/rewrite a non-ADR path handed in, so an arbitrary or traversed entry can neither
  // corrupt an unrelated file nor escape the configured ADR directory (basename + ADR-shape bound the blast radius to
  // this-PR ADRs, upholding the spec's "never touch main's untouched files" invariant). The moved
  // file is always in scope for its own heading/refs.
  const scope = new Set((refScope || []).map((f) => path.basename(String(f).trim())).filter((f) => ADR_FILE_RE.test(f)));
  scope.add(source.file);

  // 5. rewrite source text: heading always; its own canonical self-refs to oldNum (in-scope).
  let srcText = fs.readFileSync(oldPath, "utf8")
    .replace(/^(#\s*ADR\s+)(\d+)(\s*[—\-])/mi, (m, pre, n, post) => (parseInt(n, 10) === parseInt(oldNum, 10) ? `${pre}${newNum}${post}` : m));
  if (scope.has(source.file)) srcText = renumberRefsTo(srcText, oldNum, newNum, "ADR");
  // 6. move: write the new file, then remove the old path (atomic-enough; target confirmed free above).
  fs.writeFileSync(newPath, srcText);
  fs.rmSync(oldPath);
  // 7. rewrite in-scope OTHER files' back-refs that point at the moved number — resolved via the
  // union list so a superseded-dir partner (or an active one) is found at its actual containing dir.
  for (const a of adrs) {
    if (!scope.has(a.file) || a.file === source.file) continue;
    const p = path.join(a.dir || dir, a.file);
    if (!fs.existsSync(p)) continue;
    const before = fs.readFileSync(p, "utf8");
    const after = renumberRefsTo(before, oldNum, newNum, "ADR");
    if (after !== before) fs.writeFileSync(p, after);
  }
  // 8–9. re-validate (over the same union); never claim success on a red tree.
  const problems = adrValidate(dir, root);
  if (problems.length) return { code: 1, out: "", err: problems.map((p) => `FAIL  ${p}`).join("\n") + "\n" };
  // 10. success
  return { code: 0, out: `${oldPath} -> ${newPath}\n`, err: "" };
}

// === FAFF-1085: repo-specific ADR format resolution. One resolver both writers reach (ADR-0128 ===
// — resolve via the CLI, never hand-read the file). Activation is FILE PRESENCE, mirroring the
// committed `<type>.md` ticket-template surface (create.md): a repo opts in by committing
// `adr.md` in the templates directory `faff config templates-path` resolves (FAFF-1300); absent
// resolves silently to Nygard (byte-identical, the
// regression floor); present-but-empty/heading-less/unreadable degrades to Nygard and LOGS the
// skip (never blocks). No `adr_format` convention key — the section list lives in exactly one
// place, the template file itself.
const GENERIC_PLACEHOLDER = "_TODO: ..._";

// The built-in default — reproduces adrTemplate()'s three verbatim per-section placeholders, so
// a Nygard resolution scaffolds byte-identical to today's output by construction.
function nygardDefault() {
  return {
    format: "nygard",
    sections: [
      { name: "Context", placeholder: "_TODO: what forces this decision._" },
      { name: "Decision", placeholder: "_TODO: the decision, stated forward._" },
      { name: "Consequences", placeholder: "_TODO: what this constrains downstream._" },
    ],
    decision_section: "Decision",
    source: "default",
    template_path: null,
    degraded: false,
    notes: null,
  };
}

// Ordered level-2 (`## `) heading names — the SAME tier-2 heading-extraction rule create.md's
// override-file reader uses: headings define the field/section list, in order; body text under
// a heading is the repo's own author guidance and is ignored here.
function extractLevel2Headings(text) {
  const names = [];
  const re = /^##[ \t]+(.+?)[ \t]*$/gm;
  let m;
  while ((m = re.exec(text))) names.push(m[1]);
  return names;
}

const adrTemplateDegradeMsg = (rel) => `faff adr format: ${rel} is empty or has no level-2 headings; using the Nygard default`;
const adrTemplateNoDecisionMsg = (rel) => `faff adr format: ${rel} has no \`## Decision\` heading; L3 contradiction-detection disabled for this repo`;

// Resolve the repo's ADR format — read-only, always returns a value (Nygard is the floor,
// mirroring `faff conventions get`'s always-exit-0-with-a-value contract). No `root` (an internal
// caller that never had one to thread, e.g. a bare `adrLiveDecisions(dir, excludeId)` selftest
// call) resolves to Nygard directly rather than crashing on an unresolvable path.
function resolveAdrFormat(root) {
  if (!root) return nygardDefault();
  const templateRel = resolveTemplatesPath(root, loadConfig(root)[0], false) + "/adr.md";
  const templatePath = path.join(root, templateRel);
  let text;
  try {
    text = fs.readFileSync(templatePath, "utf8");
  } catch (e) {
    if (e && e.code === "ENOENT") return nygardDefault();   // absent — the clean silent default
    const degradeMsg = adrTemplateDegradeMsg(templateRel);
    process.stderr.write(degradeMsg + "\n");   // present but unreadable
    return { ...nygardDefault(), degraded: true, notes: degradeMsg };
  }
  const names = extractLevel2Headings(text);
  if (names.length === 0) {
    const degradeMsg = adrTemplateDegradeMsg(templateRel);
    process.stderr.write(degradeMsg + "\n");
    return { ...nygardDefault(), degraded: true, notes: degradeMsg };
  }
  const sections = names.map((name) => ({ name, placeholder: GENERIC_PLACEHOLDER }));
  const decision_section = names.includes("Decision") ? "Decision" : null;
  let notes = null;
  if (decision_section === null) {
    notes = adrTemplateNoDecisionMsg(templateRel);
    process.stderr.write(notes + "\n");
  }
  return { format: "template", sections, decision_section, source: "template", template_path: templateRel, degraded: false, notes };
}

function adrTemplate({ num, title, date, issue, initiative, status, provenance, acceptOnMerge }, resolved_format = nygardDefault()) {
  // FAFF-199: mirror prdrTemplate's field order (Status, Provenance, Date) — default "human", the
  // harder-to-supersede tier (fail-safe direction; the loop passes --provenance loop explicitly).
  const lines = [`# ADR ${num} — ${title}`, "", `- **Status:** ${status || "Proposed"}`, `- **Provenance:** ${provenance || "human"}`, `- **Date:** ${date}`];
  if (issue) lines.push(`- **Issue:** ${issue}`);
  if (acceptOnMerge) lines.push(`- **Acceptance:** Implementation merge`);
  if (initiative) lines.push(`- **Initiative:** ${initiative}`);
  lines.push("");
  // FAFF-1085: drive the section list from the resolved format (Nygard by default — byte-identical
  // to the previous hardcoded three-section emit) instead of three literal Nygard strings.
  for (const { name, placeholder } of resolved_format.sections) {
    lines.push(`## ${name}`, "", placeholder, "");
  }
  return lines.join("\n");
}

// === FAFF-546: `faff adr accept` + `adrGitTier` — the ADR-axis mirror of FAFF-463's PRDR pair, ===
// deliberately NARROWER than `prdrAccept`: no --actor/--admit-verdict/branch-landing. The verb is
// a plain Status-field edit. Graft finalises explicitly marked implementation ADRs before
// review; acceptance becomes effective when the reviewed implementation reaches its target.
// `git` shell-outs are local to this module (mirrors prdr.js's own local git/gitOk/gitOut — no
// shared git helper exists yet; duplicating the same three-liner beats a premature shared module).
const git = (root, a) => spawnSync("git", ["-C", root, ...a], { encoding: "utf8" });
const gitOk = (root, a) => git(root, a).status === 0;
const gitOut = (root, a) => { const r = git(root, a); return r.status === 0 ? (r.stdout || "").trim() : null; };

// Git-awareness tier (FAFF-546, mirrors prdrGitTier verbatim in shape): P: FAIL accepted-uncommitted,
// NOTE proposed-uncommitted. `adr.validate_git`: auto (default; degrades to silent outside a git work
// tree) | off. Presence-only elsewhere; tracked-ness is a shape fact, not content. Returns
// { fails: string[], notes: string[] }.
function adrGitTier(dir, root, cfg) {
  const mode = (cfg && cfg["adr.validate_git"]) || DEFAULTS["adr.validate_git"];
  if (mode === "off") return { fails: [], notes: [] };
  if (!gitOk(root, ["rev-parse", "--is-inside-work-tree"])) return { fails: [], notes: [] };
  const fails = [], notes = [];
  for (const a of listAdrs(dir)) {
    const rel = path.relative(root, path.join(dir, a.file)) || a.file;
    const tracked = gitOk(root, ["ls-files", "--error-unmatch", "--", rel]);
    const modified = !!gitOut(root, ["status", "--porcelain", "--", rel]);
    const st = a.status || "";
    if (/^Accepted/i.test(st) && (!tracked || modified)) fails.push(`${a.file}: accepted-uncommitted — Status Accepted but the file is untracked-or-modified vs HEAD`);
    else if (/^Proposed/i.test(st) && !tracked) notes.push(`${a.file}: proposed-uncommitted — a Proposed record not yet tracked (the legitimate authoring state)`);
  }
  return { fails, notes };
}

// `faff adr accept <selector>` — the SOLE writer of `Status: Accepted` on the ADR axis (FAFF-546).
// A plain, mechanical, authority-blind field edit: no git add/commit, no branch, no actor. Reuses
// `recordSupersede`'s exact Status-line regex so there is only one Status-mutation code path.
// Selector resolution mirrors `adrRenumber`'s: exact filename match, else a bare number (a
// duplicated bare number is refused — ambiguous, pass a filename). Idempotent on already-`Accepted`
// (exit 0, no write); refuses (exit 2) on any other current Status (Superseded/Deprecated/Rejected/
// malformed) — accept only ever performs the Proposed → Accepted transition, never overwrites a
// supersession (or any other terminal) marker.
function adrAccept(dir, selector) {
  const adrs = listAdrs(dir);
  let rec = adrs.find((a) => a.file === selector);
  if (!rec) {
    if (/^\d{1,4}$/.test(String(selector || ""))) {
      const num = String(selector).padStart(4, "0");
      const matches = adrs.filter((a) => a.num === num);
      if (matches.length > 1) return { code: 2, out: "", err: `faff adr accept: ambiguous: ${num} is duplicated in the tree — pass a filename\n` };
      if (matches.length === 0) return { code: 2, out: "", err: `faff adr accept: no ADR ${num}\n` };
      rec = matches[0];
    } else {
      return { code: 2, out: "", err: `faff adr accept: no ADR matching "${selector}"\n` };
    }
  }
  const status = rec.status || "";
  const filePath = path.join(dir, rec.file);
  if (/^Accepted/i.test(status)) return { code: 0, out: `${filePath}\n`, err: "" };   // idempotent no-op
  if (!/^Proposed/i.test(status)) {
    return { code: 2, out: "", err: `faff adr accept: ADR-${rec.num} Status is "${(status.split(/[ (.]/)[0] || status || "?")}" — accept only flips Proposed to Accepted, never overwrites a supersession or other terminal marker\n` };
  }
  const text = fs.readFileSync(filePath, "utf8")
    .replace(/^([\s>*-]*\*{0,2}Status[ \t*]*:[ \t*]*).*$/mi, "$1Accepted");
  fs.writeFileSync(filePath, text);
  return { code: 0, out: `${filePath}\n`, err: "" };
}

// FAFF-198 (ADR L3): deterministic mechanics around the `detect_contradictions` LLM seam.
// These are the plumbing the seam sits inside — input assembly + offer-routing — kept here so
// they are unit-tested (`adr --selftest`) and the seam stays the only non-deterministic step.

// The decision section's body: everything from its heading to the next "## " heading (or EOF).
// Trimmed. `decision_section` names the heading to read (default "Decision", the Nygard name);
// FAFF-1085: a null `decision_section` (a template with no Decision-equivalent) returns "" without
// even attempting a match — the seam then sees empty input for that ADR, never a crash. Returns ""
// when the named heading is absent from the text. This is what the seam reads per-ADR.
function adrDecisionBody(text, decision_section = "Decision") {
  if (decision_section == null) return "";
  const escaped = decision_section.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = text.match(new RegExp(`^##\\s+${escaped}\\s*$([\\s\\S]*?)(?=^##\\s+)`, "mi"))   // up to the next "## " heading
    || text.match(new RegExp(`^##\\s+${escaped}\\s*$([\\s\\S]*)$`, "mi"));                  // …or to EOF when it is last
  return m ? m[1].replace(/^\s+|\s+$/g, "") : "";
}

// Assemble `live_adr_decisions` — the candidate set the new ADR is checked against:
// every LIVE (non-superseded) ADR except the new one, each with its decision-section body read.
// Pure read; no write, no seam call. `excludeId` is the just-created ADR's id (zero-padded).
// FAFF-1085: `root` resolves the repo's ADR format ONCE (nygardDefault when absent — see
// resolveAdrFormat) and threads its `decision_section` into every adrDecisionBody call, so a
// template with no Decision-equivalent degrades every candidate to an empty seam input rather
// than crashing (the seam already tolerates empty input — see adrDecisionBody above).
function adrLiveDecisions(dir, excludeId, root, base = null) {
  const { acceptanceState, acceptanceTarget, targetAdrRecords } = require("./adr-finalize");
  const target = root ? acceptanceTarget(root, base) : null;
  const exclude = excludeId ? String(excludeId).match(/^(\d{1,4})/)?.[1].padStart(4, "0") : null;
  const decisionSection = resolveAdrFormat(root).decision_section;
  const out = [], governing = new Map();
  function row(a, text, source) {
    const rel = path.relative(root || dir, path.join(dir, a.file)).split(path.sep).join("/");
    return { adr: a.num, title: a.title || a.slug || null, decision: adrDecisionBody(text, decisionSection),
      provenance: a.provenance, status: a.status, source,
      ...acceptanceState(root || dir, rel, text, a.status, target) };
  }
  if (target) {
    for (const { file, text } of targetAdrRecords(root, dir, target)) {
      const a = adrRecord(file, text);
      if (!/^Accepted\b/i.test(a.status || "") || a.num === exclude) continue;
      governing.set(file, text);
      out.push(row(a, text, "target"));
    }
  }
  for (const a of listAdrs(dir)) {
    if (/^(Superseded|Rejected|Deprecated)\b/i.test(a.status || "") || a.num === exclude) continue;
    const text = fs.readFileSync(path.join(dir, a.file), "utf8");
    if (governing.get(a.file) === text) continue;
    out.push(row(a, text, "working-tree"));
  }
  return out.sort((a, b) => Number(a.adr) - Number(b.adr));
}

// The offer-routing decision table (HOW §4): given the runtime context and a per-ADR seam
// Result, return the action graft takes. PURE — it decides, it does not write. The supersede
// WRITE only ever follows an interactive "supersede" choice; autonomous never returns "supersede".
//   inputs:  { interactive: bool, mode: "off"|"surface"|"offer", contradicts: bool, appetite?: str }
//   returns: { route: "skip-detection"|"no-conflict"|"surface"|"offer"|"record",
//              offer_supersede: bool, auto_supersede: false (always), record_for_wtf: bool,
//              surface_prominently?: bool }
function adrOfferRoute({ interactive, mode, contradicts, appetite }) {
  const base = { offer_supersede: false, auto_supersede: false, record_for_wtf: false };
  if (mode === "off") return { route: "skip-detection", ...base };
  if (!contradicts) return { route: "no-conflict", ...base };
  if (interactive) {
    // surface mode: informational only, no supersede prompt; offer mode: full 3-way.
    if (mode === "surface") return { route: "surface", ...base };
    return { route: "offer", ...base, offer_supersede: true };
  }
  // Autonomous: NEVER auto-supersede at any appetite (hard floor). Record for /faff-wtf and proceed.
  // Appetite grades only how prominently the candidate is surfaced, never whether-to-write.
  const surface_prominently = appetite === "high" || appetite === "full";
  return { route: "record", ...base, record_for_wtf: true, surface_prominently };
}

function cmdAdr(args) {
  if (args[0] === "promotion-source") {
    return cmdPromotionSource(args.slice(1), extractAdrPromotionIntent);
  }
  if (args.includes("--selftest")) return adrSelftest();
  const parsed = parseArgs(args, ADR_SPEC);
  if (parsed.errors.length) return usageError(parsed.errors, "usage: faff adr <new|list|validate|supersede|renumber|live-decisions|next-number|accept|finalize|extract-intent|promotion-source|format> [flags]");
  const get = (f) => (parsed.values[f] === undefined ? null : parsed.values[f]);
  const action = args[0];
  const root = get("--root") || findRoot();
  const dir = adrDir(root);

  if (action === "finalize") {
    const { finalizeAdrs } = require("./adr-finalize");
    const result = finalizeAdrs(root, get("--base"), get("--issue"), args.includes("--check"));
    console.log(JSON.stringify(result));
    if (result.error) process.stderr.write(`faff adr finalize: ${result.error}\n`);
    return result.code;
  }

  if (action === "next-number") { process.stdout.write(adrNextNumber(dir, root) + "\n"); return 0; }

  if (action === "list") {
    const adrs = listAdrs(dir);
    if (args.includes("--json")) {
      console.log(JSON.stringify(adrs.map(({ number, num, title, status, date, provenance, file }) =>
        ({ number, id: num, title, status, date, provenance, file })), null, 2));
    } else if (!adrs.length) {
      console.log(`No ADRs in ${path.relative(root, dir) || dir}.`);
    } else {
      for (const a of adrs) console.log(`${a.num}  ${a.title || a.slug}  [${(a.status || "?").split(/[ (.]/)[0]}]  ${a.provenance}  ${a.date || ""}`.trimEnd());
    }
    return 0;
  }

  if (action === "live-decisions") {
    // FAFF-198: emit `live_adr_decisions` — the seam-input candidate set (non-superseded, exclude-new,
    // each decision-section body read). Deterministic plumbing AROUND the LLM seam; never runs the seam.
    // FAFF-1085: `root` is already in scope here — thread it so the resolved format's decision
    // section (Nygard's `## Decision`, or a repo template's equivalent/none) is read once.
    try {
      const live = adrLiveDecisions(dir, get("--exclude"), root, get("--base"));
      console.log(JSON.stringify(live, null, 2));
    } catch (error) { process.stderr.write(`faff adr live-decisions: ${error.message}\n`); return 2; }
    return 0;
  }

  if (action === "format") {
    // FAFF-1085: the single read-only resolver both writers (`adr new` and the `adr` slot
    // producer) reach — never a hand-read of the template file (ADR-0128). Always exits 0
    // with a value (Nygard is the floor), mirroring `faff conventions get`.
    const resolved = resolveAdrFormat(root);
    if (args.includes("--json")) {
      console.log(JSON.stringify(resolved, null, 2));
    } else {
      const sectionNames = resolved.sections.map((s) => s.name).join("/");
      let line = `adr format: ${resolved.format} (${resolved.source}; sections: ${sectionNames})`;
      if (resolved.notes) line += `; note: ${resolved.notes}`;
      console.log(line);
    }
    return 0;
  }

  if (action === "validate") {
    // FAFF-1042: spans active ∪ superseded whenever the superseded dir exists and differs from
    // the active dir (the collapsed default dedups to one scan) — see adrValidate's doc comment.
    const problems = adrValidate(dir, root);
    const { fails: gitFails, notes: gitNotes } = adrGitTier(dir, root, loadConfig(root)[0]); // FAFF-546: git-awareness tier
    const allProblems = problems.concat(gitFails);
    const advisories = adrAdvisories(dir); // FAFF-342: informational only — never gates the exit code
    if (!allProblems.length) {
      const sdir = supersededDir(root);
      const scanCount = fs.existsSync(sdir) ? listAdrsAcross([dir, sdir]).length : listAdrs(dir).length;
      console.log(`OK — ${scanCount} ADR(s) in ${path.relative(root, dir) || dir} valid.`);
      for (const n of gitNotes) console.log(`NOTE  ${n}`);
      for (const adv of advisories) console.log(adv);
      return 0;
    }
    for (const p of allProblems) console.log(`FAIL  ${p}`);
    for (const n of gitNotes) console.log(`NOTE  ${n}`);
    for (const adv of advisories) console.log(adv);
    return 1;
  }

  if (action === "accept") {
    // faff adr accept <selector> [--root <path>] — FAFF-546: the sole writer of `Status: Accepted`
    // on the ADR axis. Deliberately authority-blind (no --actor/--admit-verdict) — see adrAccept.
    const selector = args[1];
    if (!selector || selector.startsWith("--")) { process.stderr.write("faff adr accept: <selector> (an ADR filename or a bare number) is required\n"); return 2; }
    const r = adrAccept(dir, selector);
    if (r.out) process.stdout.write(r.out);
    if (r.err) process.stderr.write(r.err);
    return r.code;
  }

  if (action === "new") {
    const title = get("--title");
    const reqErr = requireFlags(parsed.values, ADR_SURFACE.subcommands.new, "adr", "new");
    if (reqErr) { process.stderr.write(reqErr + "\n"); return 2; }
    // FAFF-199: --provenance human|loop, default "human" (fail-safe: the harder-to-supersede tier;
    // the loop passes --provenance loop explicitly — mirrors `prdr new` ~L165 verbatim).
    const provenance = get("--provenance");
    if (provenance && !ADR_PROVENANCES.includes(provenance)) { process.stderr.write(`faff adr new: --provenance must be one of ${ADR_PROVENANCES.join("|")}\n`); return 2; }
    if (args.includes("--accept-on-merge") && !get("--issue")) { process.stderr.write("faff adr new: --accept-on-merge requires --issue\n"); return 2; }
    const date = get("--date") || new Date().toISOString().slice(0, 10);
    const num = adrNextNumber(dir, root);   // FAFF-1042: never reuse a number a superseded ADR still holds
    const file = `${num}-${adrSlug(title)}.md`;
    const full = path.join(dir, file);
    if (fs.existsSync(full)) { process.stderr.write(`faff adr new: ${file} already exists — never overwrite (append-only)\n`); return 1; }
    fs.mkdirSync(dir, { recursive: true });
    // FAFF-1085: resolve the repo's ADR format ONCE and scaffold against it — Nygard (byte-identical
    // to before) when the repo commits no ADR template, else the template's own sections.
    const resolvedFormat = resolveAdrFormat(root);
    fs.writeFileSync(full, adrTemplate({ num, title, date, issue: get("--issue"), initiative: get("--initiative"), status: get("--status"), provenance: provenance || "human", acceptOnMerge: args.includes("--accept-on-merge") }, resolvedFormat));
    process.stdout.write(full + "\n");
    return 0;
  }

  if (action === "supersede") {
    // faff adr supersede <old> --by <new> — link two existing ADRs with the canonical form.
    // The ONE place the CLI edits an existing ADR — and only its Status value + one Supersedes line.
    // FAFF-245: the write is the shared, prefix-parameterised `recordSupersede` (no fork).
    const reqErr = requireFlags(parsed.values, ADR_SURFACE.subcommands.supersede, "adr", "supersede");
    if (reqErr) { process.stderr.write(reqErr + "\n"); return 2; }
    // FAFF-1048: sdir is ALWAYS the resolved superseded dir. When it equals the active dir (the
    // unset default) recordSupersede's samePath guard makes the relocation a no-op, so the write
    // is the same two-file in-place edit as today; a configured distinct dir relocates the OLD file.
    const sdir = supersededDir(root);
    // records resolved over the scan set so an already-moved ADR can still be named as the OLD
    // target of a fresh supersession chain, and so NEW is found wherever it lives (dedup'd when
    // sdir === dir, so the collapsed case scans once).
    const records = listAdrsAcross([dir, sdir]);
    const r = recordSupersede(dir, root, records, args[1], get("--by"), "ADR", sdir);
    if (r.out) process.stdout.write(r.out);
    if (r.err) process.stderr.write(r.err);
    return r.code;
  }

  if (action === "admit") {
    // FAFF-199: the two-gate admission gate, ADR 0022's PRDR pattern ported. Pure — no
    // tracker/network call (parity with `faff prdr admit` / `faff next`): the agent maps the
    // move's state onto these closed-vocabulary flags; the verdict is a pure function of them.
    const actor = get("--actor");
    if (!ADR_ACTORS.includes(actor)) { process.stderr.write("faff adr admit: --actor must be loop|human\n"); return 2; }
    const sup = get("--supersedes-provenance");
    if (!ADR_SUPERSEDES.includes(sup)) { process.stderr.write("faff adr admit: --supersedes-provenance must be human|loop|none\n"); return 2; }
    const cfg = loadConfig(root)[0];
    const tmRaw = get("--thrash-max") ?? dig(cfg, "adr.thrash_max") ?? DEFAULTS["adr.thrash_max"];
    const thrashMax = parseInt(tmRaw, 10);
    // thrash_max + lineage are COUNTS — a negative is nonsensical and would breach the ratchet at
    // lineage 0 (lineage >= negative is always true), spuriously rejecting every admit. Reject it.
    if (!Number.isInteger(thrashMax) || thrashMax < 0) { process.stderr.write(`faff adr admit: thrash_max "${tmRaw}" must be a non-negative integer\n`); return 2; }
    const lsRaw = get("--lineage-supersessions");
    const lineageSupersessions = lsRaw != null ? parseInt(lsRaw, 10) : 0;
    if (!Number.isInteger(lineageSupersessions) || lineageSupersessions < 0) { process.stderr.write(`faff adr admit: --lineage-supersessions "${lsRaw}" must be a non-negative integer\n`); return 2; }
    const challengeRaw = get("--challenge");
    if (challengeRaw != null && challengeRaw !== "survived" && challengeRaw !== "overturned") {
      process.stderr.write("faff adr admit: --challenge must be survived|overturned (omit when the drift challenge did not run or did not conclude)\n"); return 2;
    }
    const verdict = computeAdrAdmissionVerdict({
      actor, supersedesProvenance: sup,
      self: args.includes("--self"),
      challenge: challengeRaw || undefined,
      lineageSupersessions, thrashMax,
    });
    // Belt-and-braces: the produced verdict must itself conform to the adr-admission contract schema.
    const schemaErr = schemaCheck(verdict, "adr-admission");
    if (schemaErr) { process.stderr.write(`faff adr admit: ${schemaErr}\n`); return 2; }
    process.stdout.write(JSON.stringify(verdict) + "\n");
    return 0;   // report-only (parity with `faff next` / `prdr admit`): the disposition is in the payload, never the exit code
  }

  if (action === "renumber") {
    // faff adr renumber <selector> --to <target> [--ref-scope f,f...] — FAFF-368: the merge-time
    // collision-repair primitive. Moves ONE ADR to a free number, fixes heading + in-scope back-refs,
    // and re-validates; graft's Step-10 merge guard calls it, never free-hands git mv + heading edits.
    const selector = args[1];
    if (!selector || selector.startsWith("--")) { process.stderr.write("faff adr renumber: <selector> (an ADR filename or a bare number) is required\n"); return 2; }
    const reqErr = requireFlags(parsed.values, ADR_SURFACE.subcommands.renumber, "adr", "renumber");
    if (reqErr) { process.stderr.write(reqErr + "\n"); return 2; }
    const to = get("--to");
    const rsFlag = get("--ref-scope");
    const refScope = rsFlag ? rsFlag.split(/[,\s]+/).filter(Boolean) : [];
    const r = adrRenumber(dir, root, selector, to, refScope);
    if (r.out) process.stdout.write(r.out);
    if (r.err) process.stderr.write(r.err);
    return r.code;
  }

  if (action === "extract-intent") {
    // FAFF-968: deterministic section-locator for the `## ADR promotion intent` block — the
    // git-only fallback channel graft Step 4b reads when no tracker comment carries the intent.
    // Mirrors `faff decisions intent-status`'s stdin / --file precedent (`--file -` = stdin, the
    // conventional sentinel; a literal path named "-" is never intended). Pure: fs/stdin read
    // only, no tracker, no network, no git.
    const filePath = get("--file");
    const readFromFile = filePath != null && filePath !== "-";
    let body;
    try {
      body = readFromFile ? fs.readFileSync(filePath, "utf8") : fs.readFileSync(0, "utf8");
    } catch (e) {
      process.stderr.write(`faff adr extract-intent: cannot read ${readFromFile ? filePath : "stdin"}: ${e.message}\n`);
      return 2;
    }
    const section = extractAdrPromotionIntent(body);
    if (section == null) {
      process.stderr.write("faff adr extract-intent: no '## ADR promotion intent' section found\n");
      return 1;
    }
    process.stdout.write(section);
    return 0;
  }

  process.stderr.write("faff adr: expected one of: next-number | new | list | live-decisions | validate | supersede | admit | renumber | accept | finalize | extract-intent | format (or --selftest)\n");
  return 2;
}

function adrSelftest() {
  const os = require("node:os");
  const cases = [];
  const t = (name, ok) => cases.push([name, !!ok]);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "faff-adr-"));
  const dir = path.join(tmp, "docs", "adr");
  fs.mkdirSync(dir, { recursive: true });
  const mk = (n, slug, body) => fs.writeFileSync(path.join(dir, `${n}-${slug}.md`),
    body != null ? body : `# ADR ${n} — ${slug}\n\n- **Status:** Accepted\n- **Date:** 2026-06-21\n\n## Context\nx\n`);

  {
    const configuredRoot = path.join(tmp, "configured");
    const configuredDir = path.join(configuredRoot, "records", "adr");
    fs.mkdirSync(configuredDir, { recursive: true });
    fs.writeFileSync(path.join(configuredRoot, ".faffrc.yaml"), "tracking:\n  adr_docs_path: records/adr/\n");
    fs.writeFileSync(path.join(configuredDir, "0001-configured.md"), "# ADR 0001 — configured\n\n- **Status:** Accepted\n- **Date:** 2026-08-09\n\n## Context\nx\n");
    t("configured ADR path is the command's record source",
      path.normalize(adrDir(configuredRoot)) === path.normalize(configuredDir) && listAdrs(adrDir(configuredRoot)).length === 1);
  }

  t("next-number on empty → 0001", adrNextNumber(dir) === "0001");
  mk("0001", "alpha"); mk("0002", "beta");
  t("next-number after 0001,0002 → 0003", adrNextNumber(dir) === "0003");
  t("validate clean tree → no problems", adrValidate(dir).length === 0);
  t("list parses 2 ADRs", listAdrs(dir).length === 2);
  t("next-number points at a free slot (append-only)", listAdrs(dir).every((a) => a.num !== adrNextNumber(dir)));
  mk("0004", "delta");
  t("validate detects numbering gap (missing 0003)", adrValidate(dir).some((p) => /0003/.test(p)));
  mk("0003", "gamma", `# ADR 0003 — gamma\n\n- **Date:** 2026-06-21\n\n## Context\n`);
  t("validate detects missing Status", adrValidate(dir).some((p) => /Status/i.test(p)));
  mk("0005", "mismatch", `# ADR 0009 — mismatch\n\n- **Status:** Proposed\n- **Date:** 2026-06-21\n`);
  t("validate detects heading/filename number mismatch", adrValidate(dir).some((p) => /!= filename/i.test(p)));
  t("slug kebabs a title", adrSlug("Events not RPC!") === "events-not-rpc");
  t("template carries Nygard sections + Status/Date", (() => {
    const tpl = adrTemplate({ num: "0007", title: "T", date: "2026-06-21", issue: "FAFF-16" });
    return /# ADR 0007 — T/.test(tpl) && /\*\*Status:\*\* Proposed/.test(tpl) && /## Context/.test(tpl) && /## Decision/.test(tpl) && /## Consequences/.test(tpl) && /\*\*Issue:\*\* FAFF-16/.test(tpl);
  })());

  // FAFF-199 — Provenance field: template default + explicit, legacy-lenient validate (absent
  // never flagged, out-of-enum always flagged), listAdrs read-time default.
  t("template defaults Provenance to human", /\*\*Provenance:\*\* human/.test(adrTemplate({ num: "0008", title: "T", date: "2026-06-21" })));
  t("template carries an explicit loop Provenance", /\*\*Provenance:\*\* loop/.test(adrTemplate({ num: "0008", title: "T", date: "2026-06-21", provenance: "loop" })));
  t("validate: legacy ADR with NO Provenance field is never flagged", adrValidate(dir).every((p) => !/Provenance/.test(p)));   // `dir` above carries zero Provenance lines
  t("listAdrs: absent Provenance read-time-defaults to human", listAdrs(dir).every((a) => a.provenance === "human"));

  // FAFF-850 — a PRESENT-BUT-BLANK metadata field must read back null, never the next line's text.
  {
    const bdir = path.join(tmp, "blank", "docs", "adr");
    fs.mkdirSync(bdir, { recursive: true });
    fs.writeFileSync(path.join(bdir, "0001-blank.md"), `# ADR 0001 — blank\n\n- **Status:** \n\n## Context\nx\n`);
    const brec = listAdrs(bdir)[0];
    t("FAFF-850: blank Status reads back null, not the following heading", brec.status === null);
    t("FAFF-850: blank Status is not captured as '## Context'", brec.status !== "## Context");
  }
  {
    const pdir = path.join(tmp, "prov", "docs", "adr");
    fs.mkdirSync(pdir, { recursive: true });
    fs.writeFileSync(path.join(pdir, "0001-loopy.md"), `# ADR 0001 — loopy\n\n- **Status:** Accepted\n- **Provenance:** loop\n- **Date:** 2026-07-16\n\n## Context\nx\n`);
    fs.writeFileSync(path.join(pdir, "0002-legacy.md"), `# ADR 0002 — legacy\n\n- **Status:** Accepted\n- **Date:** 2026-07-16\n\n## Context\nx\n`);
    fs.writeFileSync(path.join(pdir, "0003-bad.md"), `# ADR 0003 — bad\n\n- **Status:** Accepted\n- **Provenance:** robot\n- **Date:** 2026-07-16\n\n## Context\nx\n`);
    const plist = listAdrs(pdir);
    t("listAdrs: explicit loop Provenance read back", plist.find((a) => a.num === "0001").provenance === "loop");
    t("listAdrs: absent Provenance defaults to human (not null)", plist.find((a) => a.num === "0002").provenance === "human");
    const pprob = adrValidate(pdir);
    t("validate: out-of-enum Provenance IS flagged", pprob.some((p) => /Provenance .* must be one of/.test(p) && /0003-bad\.md/.test(p)));
    t("validate: absent/valid Provenance entries are NOT flagged for it", !pprob.some((p) => /0001-loopy.*Provenance|0002-legacy.*Provenance/.test(p)));
  }

  // FAFF-199 — `faff adr admit`: the two-gate admission matrix (mirrors the PRDR admit selftest
  // block verbatim in shape — computeAdrAdmissionVerdict is imported directly, no fs needed).
  {
    const adm = (o) => computeAdrAdmissionVerdict({ actor: "loop", supersedesProvenance: "loop", thrashMax: 3, challenge: "survived", ...o });
    t("admit: loop→loop, challenge survived, gates pass → admit", adm({}).disposition === "admit");
    t("admit: loop→human → propose-only (needs ratification)", adm({ supersedesProvenance: "human" }).disposition === "propose-only");
    t("admit: human→human → admit (human is the encloser)", adm({ actor: "human", supersedesProvenance: "human" }).disposition === "admit");
    t("admit: inner-loop self-supersede → reject (by-level)", (() => { const v = adm({ self: true }); return v.disposition === "reject" && v.authority.by_level === "violation"; })());
    t("admit: challenge absent → reject, never a pass (missing skeptic)", (() => { const v = adm({ challenge: undefined }); return v.disposition === "reject" && v.challenge.ran === false && v.challenge.outcome === "absent"; })());
    t("admit: challenge overturned → reject", (() => { const v = adm({ challenge: "overturned" }); return v.disposition === "reject" && v.challenge.outcome === "overturned"; })());
    t("admit: ratchet breach (lineage ≥ thrash_max) → reject + breached", (() => { const v = adm({ lineageSupersessions: 3 }); return v.disposition === "reject" && v.ratchet.breached === true; })());
    t("admit: under thrash_max → not breached", adm({ lineageSupersessions: 2 }).ratchet.breached === false);
    t("admit: hard violation beats propose-only (loop→human + self → reject)", adm({ supersedesProvenance: "human", self: true }).disposition === "reject");
    t("admit: hard violation beats propose-only (loop→human + challenge absent → reject)", adm({ supersedesProvenance: "human", challenge: undefined }).disposition === "reject");
    t("admit: every produced verdict is contract-conformant", [
      adm({}),                                              // admit
      adm({ supersedesProvenance: "human" }),                // propose-only
      adm({ self: true }),                                   // reject (by-level)
    ].every((v) => computeAdrAdmission(v).contractData.conformant === true));
  }

  // FAFF-342 (Part B) — Accepted-cites-Proposed advisory: informational, never a `problems` entry.
  {
    const adv = path.join(tmp, "adv", "docs", "adr");
    fs.mkdirSync(adv, { recursive: true });
    const w = (n, slug, status, body) => fs.writeFileSync(path.join(adv, `${n}-${slug}.md`),
      `# ADR ${n} — ${slug}\n\n- **Status:** ${status}\n- **Date:** 2026-07-15\n\n## Context\n${body || "x"}\n`);
    w("0001", "proposed-foundation", "Proposed", "base");
    w("0002", "accepted-cites-proposed", "Accepted", "founded on ADR-0001; also cites ADR-0001 again");
    w("0003", "superseded-ref", "Accepted", "cites ADR-0004 which is superseded");
    w("0004", "dead", "Superseded", "gone");
    w("0005", "self-and-accepted", "Accepted", "cites ADR-0005 (self) and ADR-0002 (accepted)");
    const advs = adrAdvisories(adv);
    t("advisory: fires for Accepted-cites-Proposed", advs.some((l) => /ADR-0002 \(Accepted\) cites ADR-0001 \(Proposed\)/.test(l)));
    t("advisory: de-dups a pair cited twice (one line for 0002→0001)", advs.filter((l) => /ADR-0002 .* ADR-0001/.test(l)).length === 1);
    t("advisory: a citation of a Superseded ADR produces no line", !advs.some((l) => /ADR-0004/.test(l)));
    t("advisory: self-reference produces no line", !advs.some((l) => /ADR-0005 \(Accepted\) cites ADR-0005/.test(l)));
    t("advisory: a citation of an Accepted ADR produces no line", !advs.some((l) => /cites ADR-0002/.test(l)));
    t("advisory: NEVER enters the problems list / never changes exit (validate stays clean)", adrValidate(adv).length === 0 && advs.length >= 1);
  }

  // FAFF-197 — supersession canonical-ref parsing + back-reference validation
  t("parse Superseded-by ref", adrSupersededBy("Superseded by ADR-0002") === "0002");
  t("parse Supersedes field", adrSupersedesSet("- **Supersedes:** ADR-0001\n").has("0001"));
  t("parse multiple Supersedes refs", (() => { const s = adrSupersedesSet("- **Supersedes:** ADR-0001\n- **Supersedes:** ADR-0003\n"); return s.has("0001") && s.has("0003") && s.size === 2; })());
  t("legacy freeform 'Supersedes / unblocks:' is NOT a canonical Supersedes ref", adrSupersedesSet("- **Supersedes / unblocks:** FAFF-77\n").size === 0);
  const sdir = path.join(tmp, "sup", "docs", "adr");
  fs.mkdirSync(sdir, { recursive: true });
  const smk = (n, body) => fs.writeFileSync(path.join(sdir, `${n}-x.md`), body);
  smk("0001", `# ADR 0001 — x\n\n- **Status:** Superseded by ADR-0002\n- **Date:** 2026-06-21\n\n## Context\n`);
  smk("0002", `# ADR 0002 — x\n\n- **Status:** Accepted\n- **Supersedes:** ADR-0001\n- **Date:** 2026-06-21\n\n## Context\n`);
  t("symmetric supersession validates clean", adrValidate(sdir).length === 0);
  smk("0002", `# ADR 0002 — x\n\n- **Status:** Accepted\n- **Date:** 2026-06-21\n\n## Context\n`);   // drop the mirror
  t("validate detects asymmetric supersession", adrValidate(sdir).some((p) => /asymmetric/i.test(p)));
  smk("0001", `# ADR 0001 — x\n\n- **Status:** Superseded by ADR-0099\n- **Date:** 2026-06-21\n\n## Context\n`);   // dangling
  t("validate detects dangling supersession", adrValidate(sdir).some((p) => /missing ADR-0099/i.test(p)));
  const ldir = path.join(tmp, "leg", "docs", "adr");
  fs.mkdirSync(ldir, { recursive: true });
  fs.writeFileSync(path.join(ldir, "0001-x.md"), `# ADR 0001 — x\n\n- **Status:** Accepted\n- **Supersedes / unblocks:** FAFF-77\n- **Date:** 2026-06-21\n\n## Context\n`);
  t("legacy freeform ADR passes (canonical check skipped where absent)", adrValidate(ldir).length === 0);
  // one ADR superseding TWO predecessors validates clean (the multiple-Supersedes case)
  const mdir = path.join(tmp, "multi", "docs", "adr");
  fs.mkdirSync(mdir, { recursive: true });
  const mmk = (n, body) => fs.writeFileSync(path.join(mdir, `${n}-x.md`), body);
  mmk("0001", `# ADR 0001 — x\n\n- **Status:** Superseded by ADR-0003\n- **Date:** 2026-06-21\n\n## Context\n`);
  mmk("0002", `# ADR 0002 — x\n\n- **Status:** Superseded by ADR-0003\n- **Date:** 2026-06-21\n\n## Context\n`);
  mmk("0003", `# ADR 0003 — x\n\n- **Status:** Accepted\n- **Supersedes:** ADR-0001\n- **Supersedes:** ADR-0002\n- **Date:** 2026-06-21\n\n## Context\n`);
  t("one ADR superseding two predecessors validates clean", adrValidate(mdir).length === 0);

  // FAFF-198 (ADR L3) — `## Decision` body extraction, live-decisions input assembly, offer-routing.
  t("decision body extracted up to next heading", adrDecisionBody(
    "# ADR 0001 — x\n\n## Context\nc\n\n## Decision\nuse events not RPC\n\n## Consequences\nq\n") === "use events not RPC");
  t("decision body extracted when Decision is last section", adrDecisionBody(
    "## Context\nc\n\n## Decision\nuse X\n") === "use X");
  t("decision body empty string when heading absent", adrDecisionBody("# ADR 0001 — x\n\n## Context\nc\n") === "");
  // live-decisions: non-superseded filter + exclude-new + decision body read
  const l3dir = path.join(tmp, "l3", "docs", "adr");
  fs.mkdirSync(l3dir, { recursive: true });
  const l3mk = (n, status, dec) => fs.writeFileSync(path.join(l3dir, `${n}-x.md`),
    `# ADR ${n} — x\n\n- **Status:** ${status}\n- **Date:** 2026-06-21\n\n## Context\nc\n\n## Decision\n${dec}\n\n## Consequences\nq\n`);
  l3mk("0001", "Accepted", "use RPC everywhere");
  l3mk("0002", "Superseded by ADR-0003", "old approach");
  l3mk("0003", "Accepted", "use events");
  l3mk("0004", "Proposed", "a proposed thing");
  const live = adrLiveDecisions(l3dir, "0004");   // 0004 is "the new ADR" → excluded; 0002 superseded → excluded
  t("live-decisions excludes superseded + the new ADR", live.length === 2 && live.every((d) => d.adr !== "0002" && d.adr !== "0004"));
  t("live-decisions reads each ## Decision body", live.find((d) => d.adr === "0001").decision === "use RPC everywhere");
  t("live-decisions keeps Proposed (non-superseded) when not the new one", adrLiveDecisions(l3dir, "0001").some((d) => d.adr === "0004"));

  // FAFF-1085 — repo-specific ADR format resolution (resolveAdrFormat / adrTemplate / adrDecisionBody
  // threading). File-presence activation mirroring create.md's `<type>.md` override model.
  {
    const noTplRoot = path.join(tmp, "fmt-none");
    fs.mkdirSync(noTplRoot, { recursive: true });
    const noTpl = resolveAdrFormat(noTplRoot);
    t("format: no template → nygard/default, byte-identical section list", noTpl.format === "nygard" && noTpl.source === "default" && !noTpl.degraded && noTpl.notes === null
      && noTpl.sections.map((s) => s.name).join("/") === "Context/Decision/Consequences" && noTpl.decision_section === "Decision");
    t("format: no root at all → nygard (never crashes)", resolveAdrFormat(undefined).format === "nygard");

    const tplRoot = path.join(tmp, "fmt-template");
    fs.mkdirSync(path.join(tplRoot, ".faff", "templates"), { recursive: true });
    fs.writeFileSync(path.join(tplRoot, ".faff", "templates", "adr.md"), "## Status\nguidance\n\n## Context\nguidance\n\n## Options\nguidance\n\n## Decision\nguidance\n\n## Consequences\nguidance\n");
    const tplResolved = resolveAdrFormat(tplRoot);
    t("format: committed template → its 5 headings, in order, source=template", tplResolved.format === "template" && tplResolved.source === "template"
      && tplResolved.sections.map((s) => s.name).join("/") === "Status/Context/Options/Decision/Consequences" && tplResolved.decision_section === "Decision" && !tplResolved.degraded);
    t("format: template sections carry the generic placeholder", tplResolved.sections.every((s) => s.placeholder === GENERIC_PLACEHOLDER));
    t("format: template_path reports the canonical location", tplResolved.template_path === ".faff/templates/adr.md");

    // FAFF-1300: deprecated-only and both-present branches. The latch is process-wide, so each
    // notice case resets it first and captures stderr itself.
    const captureStderr = (fn) => {
      const chunks = [];
      const orig = process.stderr.write;
      process.stderr.write = (c) => { chunks.push(String(c)); return true; };
      try { fn(); } finally { process.stderr.write = orig; }
      return chunks.join("");
    };
    const deprRoot = path.join(tmp, "fmt-deprecated");
    fs.mkdirSync(path.join(deprRoot, TEMPLATES_DEPRECATED_REL), { recursive: true });
    fs.writeFileSync(path.join(deprRoot, TEMPLATES_DEPRECATED_REL, "adr.md"), "## Legacy\nx\n\n## Decision\ny\n");
    let deprResolved;
    resetTemplatesDeprecationNotice();
    const deprErr = captureStderr(() => { deprResolved = resolveAdrFormat(deprRoot); });
    t("format: deprecated-only template still resolves, reports its own path, notice on stderr",
      deprResolved.template_path === TEMPLATES_DEPRECATED_REL + "/adr.md" && deprResolved.sections.map((s) => s.name).join("/") === "Legacy/Decision"
      && deprErr === TEMPLATES_DEPRECATED_MSG + "\n");
    const shadowRoot = path.join(tmp, "fmt-shadowed");
    fs.mkdirSync(path.join(shadowRoot, TEMPLATES_DEPRECATED_REL), { recursive: true });
    fs.mkdirSync(path.join(shadowRoot, ".faff", "templates"), { recursive: true });
    fs.writeFileSync(path.join(shadowRoot, TEMPLATES_DEPRECATED_REL, "adr.md"), "## Legacy\nx\n\n## Decision\ny\n");
    fs.writeFileSync(path.join(shadowRoot, ".faff", "templates", "adr.md"), "## Fresh\nx\n\n## Decision\ny\n");
    let shadowResolved;
    resetTemplatesDeprecationNotice();
    const shadowErr = captureStderr(() => { shadowResolved = resolveAdrFormat(shadowRoot); });
    t("format: both present, canonical wins and the shadowed notice fires",
      shadowResolved.template_path === ".faff/templates/adr.md" && shadowResolved.sections.map((s) => s.name).join("/") === "Fresh/Decision"
      && shadowErr === TEMPLATES_SHADOWED_MSG + "\n");
    resetTemplatesDeprecationNotice();

    const emptyRoot = path.join(tmp, "fmt-empty");
    fs.mkdirSync(path.join(emptyRoot, ".faff", "templates"), { recursive: true });
    fs.writeFileSync(path.join(emptyRoot, ".faff", "templates", "adr.md"), "");
    const emptyResolved = resolveAdrFormat(emptyRoot);
    t("format: present-but-empty template degrades to nygard, logged in notes", emptyResolved.format === "nygard" && emptyResolved.degraded === true && /empty or has no level-2 headings/.test(emptyResolved.notes || ""));

    const headinglessRoot = path.join(tmp, "fmt-headingless");
    fs.mkdirSync(path.join(headinglessRoot, ".faff", "templates"), { recursive: true });
    fs.writeFileSync(path.join(headinglessRoot, ".faff", "templates", "adr.md"), "just some prose, no headings at all\n");
    t("format: heading-less template degrades to nygard", resolveAdrFormat(headinglessRoot).degraded === true);

    const noDecisionRoot = path.join(tmp, "fmt-no-decision");
    fs.mkdirSync(path.join(noDecisionRoot, ".faff", "templates"), { recursive: true });
    fs.writeFileSync(path.join(noDecisionRoot, ".faff", "templates", "adr.md"), "## Summary\nx\n\n## Rationale\ny\n");
    const noDecisionResolved = resolveAdrFormat(noDecisionRoot);
    t("format: template with no Decision heading → decision_section null, disablement noted, never degraded to nygard", noDecisionResolved.decision_section === null && noDecisionResolved.format === "template" && !noDecisionResolved.degraded && /L3 contradiction-detection disabled/.test(noDecisionResolved.notes || ""));

    // adrTemplate driven by the resolved format: Nygard stays byte-identical; a template scaffolds
    // exactly its own headings, each with the generic placeholder.
    const nygardTpl = adrTemplate({ num: "0009", title: "T", date: "2026-06-21" });
    const explicitNygardTpl = adrTemplate({ num: "0009", title: "T", date: "2026-06-21" }, nygardDefault());
    t("adrTemplate: default resolved_format === explicit nygardDefault() (byte-identical)", nygardTpl === explicitNygardTpl);
    const tplScaffold = adrTemplate({ num: "0010", title: "T", date: "2026-06-21" }, tplResolved);
    t("adrTemplate: template format scaffolds its own 5 headings in order, each with the generic placeholder", (() => {
      const order = ["Status", "Context", "Options", "Decision", "Consequences"];
      let idx = 0;
      for (const name of order) { const found = tplScaffold.indexOf(`## ${name}`, idx); if (found < 0) return false; idx = found; }
      return tplScaffold.includes(GENERIC_PLACEHOLDER) && !tplScaffold.includes("_TODO: what forces this decision._");
    })());

    // adrDecisionBody: a null decision_section (the no-Decision-heading template) returns "" without
    // even attempting a match — L3 sees empty input for every candidate, never crashes.
    t("adrDecisionBody: null decision_section → empty string, no crash", adrDecisionBody("## Summary\nx\n\n## Rationale\ny\n", null) === "");
    t("adrDecisionBody: non-Nygard decision_section name is honoured", adrDecisionBody("## Outcome\nchosen X\n\n## Other\nz\n", "Outcome") === "chosen X");

    // adrLiveDecisions threads the resolved decision_section through every candidate.
    const l3tplDir = path.join(tmp, "l3-tpl", "docs", "adr");
    fs.mkdirSync(l3tplDir, { recursive: true });
    fs.writeFileSync(path.join(l3tplDir, "0001-x.md"), "# ADR 0001 — x\n\n- **Status:** Accepted\n- **Date:** 2026-06-21\n\n## Summary\nno decision-equivalent heading here\n");
    const liveNoDecision = adrLiveDecisions(l3tplDir, null, noDecisionRoot);
    t("live-decisions: a repo whose format has no decision_section reads every candidate's decision as empty", liveNoDecision.length === 1 && liveNoDecision[0].decision === "");
  }

  // offer-routing decision table — interactive × autonomous × adr.mode × contradicts
  const route = (o) => adrOfferRoute(o);
  t("route: adr.mode=off → skip-detection", route({ interactive: true, mode: "off", contradicts: true }).route === "skip-detection");
  t("route: no contradiction → no-conflict, no write", (() => { const r = route({ interactive: true, mode: "offer", contradicts: false }); return r.route === "no-conflict" && !r.offer_supersede && !r.auto_supersede; })());
  t("route: interactive offer → full offer (supersede prompt)", (() => { const r = route({ interactive: true, mode: "offer", contradicts: true }); return r.route === "offer" && r.offer_supersede && !r.auto_supersede; })());
  t("route: interactive surface → surface only, no supersede prompt", (() => { const r = route({ interactive: true, mode: "surface", contradicts: true }); return r.route === "surface" && !r.offer_supersede; })());
  t("route: autonomous → record for wtf, NEVER auto-supersede", (() => { const r = route({ interactive: false, mode: "offer", contradicts: true, appetite: "medium" }); return r.route === "record" && r.record_for_wtf && r.auto_supersede === false; })());
  t("route: autonomous at FULL appetite still never auto-supersedes (hard floor)", route({ interactive: false, mode: "offer", contradicts: true, appetite: "full" }).auto_supersede === false);
  t("route: appetite grades autonomous surfacing prominence only", (() => {
    const lo = route({ interactive: false, mode: "offer", contradicts: true, appetite: "low" });
    const hi = route({ interactive: false, mode: "offer", contradicts: true, appetite: "high" });
    return lo.surface_prominently === false && hi.surface_prominently === true; })());

  // FAFF-368 — `adr renumber`: happy path, occupied-target refusal, ambiguous-bare-number refusal,
  // ref-scope-bounded back-ref rewrite (symmetric supersession), out-of-scope byte-invariance, no-op.
  const rndir = path.join(tmp, "renum", "docs", "adr");
  fs.mkdirSync(rndir, { recursive: true });
  const rnmk = (n, slug, body) => fs.writeFileSync(path.join(rndir, `${n}-${slug}.md`),
    body != null ? body : `# ADR ${n} — ${slug}\n\n- **Status:** Proposed\n- **Date:** 2026-06-21\n\n## Context\nx\n`);
  // happy path: two 0003s (peer + mine); renumber mine → next (0004), validate clean, peer byte-unchanged.
  rnmk("0001", "a"); rnmk("0002", "b"); rnmk("0003", "peer"); rnmk("0003", "mine");
  const peerBefore = fs.readFileSync(path.join(rndir, "0003-peer.md"), "utf8");
  const rn1 = adrRenumber(rndir, undefined, "0003-mine.md", "next", []);
  t("renumber: happy path exits 0 with '<old> -> <new>'", rn1.code === 0 && /0003-mine\.md -> .*0004-mine\.md/.test(rn1.out));
  t("renumber: moved file now at 0004, heading updated", fs.existsSync(path.join(rndir, "0004-mine.md")) && !fs.existsSync(path.join(rndir, "0003-mine.md")) && /# ADR 0004 —/.test(fs.readFileSync(path.join(rndir, "0004-mine.md"), "utf8")));
  t("renumber: post-move tree validates clean", adrValidate(rndir).length === 0);
  t("renumber: the peer 0003 file is byte-unchanged", fs.readFileSync(path.join(rndir, "0003-peer.md"), "utf8") === peerBefore);
  // occupied-target refusal (no partial rename): move 0004 → 0001 (occupied).
  const rn2 = adrRenumber(rndir, undefined, "0004-mine.md", "0001", []);
  t("renumber: occupied target exits 1, names the slot", rn2.code === 1 && /target ADR 0001 is occupied/.test(rn2.err));
  t("renumber: occupied-target left tree unchanged (no partial move)", fs.existsSync(path.join(rndir, "0004-mine.md")) && !fs.existsSync(path.join(rndir, "0001-mine.md")));
  // ambiguous bare-number refusal.
  rnmk("0002", "dup2");   // reintroduce a duplicate 0002
  const rn3 = adrRenumber(rndir, undefined, "0002", "next", []);
  t("renumber: ambiguous bare number exits 1, asks for a filename", rn3.code === 1 && /ambiguous.*pass a filename/i.test(rn3.err));
  fs.rmSync(path.join(rndir, "0002-dup2.md"));
  // ref-scope-bounded back-ref rewrite (supersession sub-case): the incoming 0003-new supersedes the
  // existing 0001-old and collides with a peer 0003-peer; renumber 0003-new→next, in-scope back-ref follows,
  // symmetric re-validates clean (the peer at 0003 keeps the tree contiguous — the realistic collision shape).
  const sdir2 = path.join(tmp, "renum-sup", "docs", "adr");
  fs.mkdirSync(sdir2, { recursive: true });
  const smk2 = (n, slug, body) => fs.writeFileSync(path.join(sdir2, `${n}-${slug}.md`), body);
  smk2("0001", "old", `# ADR 0001 — old\n\n- **Status:** Superseded by ADR-0003\n- **Date:** 2026-06-21\n\n## Context\nx\n`);
  smk2("0002", "mid", `# ADR 0002 — mid\n\n- **Status:** Accepted\n- **Date:** 2026-06-21\n\n## Context\nx\n`);
  smk2("0003", "peer", `# ADR 0003 — peer\n\n- **Status:** Accepted\n- **Date:** 2026-06-21\n\n## Context\nx\n`);
  smk2("0003", "new", `# ADR 0003 — new\n\n- **Status:** Accepted\n- **Supersedes:** ADR-0001\n- **Date:** 2026-06-21\n\n## Context\nx\n`);
  const rn4 = adrRenumber(sdir2, undefined, "0003-new.md", "next", ["0003-new.md", "0001-old.md"]);
  t("renumber: supersession sub-case exits 0", rn4.code === 0);
  t("renumber: in-scope back-ref re-pointed to the new number", /Superseded by ADR-0004/.test(fs.readFileSync(path.join(sdir2, "0001-old.md"), "utf8")));
  t("renumber: supersession re-validates symmetric (clean)", adrValidate(sdir2).length === 0);
  // out-of-scope back-ref stays byte-identical when it still resolves — clean collision + a peer occupying
  // the vacated slot keeps the tree contiguous; the out-of-scope "Supersedes" is never touched.
  const odir = path.join(tmp, "renum-oos", "docs", "adr");
  fs.mkdirSync(odir, { recursive: true });
  const omk = (n, slug, body) => fs.writeFileSync(path.join(odir, `${n}-${slug}.md`), body);
  omk("0001", "peer", `# ADR 0001 — peer\n\n- **Status:** Superseded by ADR-0002\n- **Date:** 2026-06-21\n\n## Context\nx\n`);
  omk("0002", "other", `# ADR 0002 — other\n\n- **Status:** Accepted\n- **Supersedes:** ADR-0001\n- **Date:** 2026-06-21\n\n## Context\nx\n`);   // out-of-scope; its ref points at 0001-peer
  omk("0001", "mine", `# ADR 0001 — mine\n\n- **Status:** Accepted\n- **Date:** 2026-06-21\n\n## Context\nx\n`);   // the incoming collision at 0001
  const otherBefore = fs.readFileSync(path.join(odir, "0002-other.md"), "utf8");
  const rn5 = adrRenumber(odir, undefined, "0001-mine.md", "next", ["0001-mine.md"]);
  t("renumber: clean collision exits 0 (peer keeps tree contiguous)", rn5.code === 0);
  t("renumber: out-of-scope file is byte-identical (never rewritten)", fs.readFileSync(path.join(odir, "0002-other.md"), "utf8") === otherBefore);
  // AND a renumber that WOULD leave a dangling/asymmetric out-of-scope ref fails the step-6 re-validate → exit 1.
  const adir = path.join(tmp, "renum-asym", "docs", "adr");
  fs.mkdirSync(adir, { recursive: true });
  const amk = (n, slug, body) => fs.writeFileSync(path.join(adir, `${n}-${slug}.md`), body);
  amk("0001", "a", `# ADR 0001 — a\n\n- **Status:** Accepted\n- **Date:** 2026-06-21\n\n## Context\nx\n`);
  amk("0002", "peer", `# ADR 0002 — peer\n\n- **Status:** Accepted\n- **Date:** 2026-06-21\n\n## Context\nx\n`);
  amk("0002", "mine", `# ADR 0002 — mine\n\n- **Status:** Superseded by ADR-0003\n- **Date:** 2026-06-21\n\n## Context\nx\n`);   // incoming collision at 0002
  amk("0003", "other", `# ADR 0003 — other\n\n- **Status:** Accepted\n- **Supersedes:** ADR-0002\n- **Date:** 2026-06-21\n\n## Context\nx\n`);   // out-of-scope; symmetric with 0002-mine PRE-move
  const rn6 = adrRenumber(adir, undefined, "0002-mine.md", "next", ["0002-mine.md"]);   // moves 0002-mine→0004, out-of-scope 0003-other left pointing at 0002-peer → asymmetric
  t("renumber: an asymmetric out-of-scope ref makes re-validate red → exit 1 (never a silent green)", rn6.code === 1 && /FAIL/.test(rn6.err));
  // no-op: renumber to the same number exits 0.
  const ndir = path.join(tmp, "renum-noop", "docs", "adr");
  fs.mkdirSync(ndir, { recursive: true });
  fs.writeFileSync(path.join(ndir, "0001-a.md"), `# ADR 0001 — a\n\n- **Status:** Accepted\n- **Date:** 2026-06-21\n\n## Context\nx\n`);
  t("renumber: to the same number is a no-op exit 0", adrRenumber(ndir, undefined, "0001-a.md", "0001", []).code === 0);
  // sharpened duplicate message names every colliding file.
  const ddir = path.join(tmp, "dupmsg", "docs", "adr");
  fs.mkdirSync(ddir, { recursive: true });
  fs.writeFileSync(path.join(ddir, "0043-foo.md"), `# ADR 0043 — foo\n\n- **Status:** Accepted\n- **Date:** 2026-06-21\n\n## Context\nx\n`);
  fs.writeFileSync(path.join(ddir, "0043-bar.md"), `# ADR 0043 — bar\n\n- **Status:** Accepted\n- **Date:** 2026-06-21\n\n## Context\nx\n`);
  t("validate: duplicate message names every colliding file", adrValidate(ddir).some((p) => /duplicate ADR number 0043 —/.test(p) && /0043-foo\.md/.test(p) && /0043-bar\.md/.test(p)));

  // === FAFF-546 — `faff adr accept` + `adrGitTier`: the ADR-axis mirror of FAFF-463's PRDR pair ===
  {
    const acdir = path.join(tmp, "accept", "docs", "adr");
    fs.mkdirSync(acdir, { recursive: true });
    const acmk = (n, slug, status) => fs.writeFileSync(path.join(acdir, `${n}-${slug}.md`),
      `# ADR ${n} — ${slug}\n\n- **Status:** ${status}\n- **Date:** 2026-07-19\n\n## Context\nx\n\n## Decision\ny\n\n## Consequences\nz\n`);
    const statusOf = (n, slug) => (fs.readFileSync(path.join(acdir, `${n}-${slug}.md`), "utf8").match(/^[\s>*-]*\*{0,2}Status[\s*]*:[\s*]*(\S+)/mi) || [])[1];

    acmk("0001", "smoke", "Proposed");
    { const r = adrAccept(acdir, "0001-smoke.md");
      t("accept: Proposed → Accepted exits 0", r.code === 0 && /0001-smoke\.md$/.test(r.out.trim()));
      t("accept: Status field actually flipped, formatting preserved", statusOf("0001", "smoke") === "Accepted");
      t("accept: other fields/sections untouched", /## Context\nx\n\n## Decision\ny\n\n## Consequences\nz/.test(fs.readFileSync(path.join(acdir, "0001-smoke.md"), "utf8"))); }

    { const before = fs.readFileSync(path.join(acdir, "0001-smoke.md"), "utf8");
      const r = adrAccept(acdir, "0001-smoke.md");
      t("accept: already-Accepted is an idempotent no-op, exit 0", r.code === 0);
      t("accept: idempotent no-op leaves the file byte-unchanged", fs.readFileSync(path.join(acdir, "0001-smoke.md"), "utf8") === before); }

    acmk("0002", "superseded", "Superseded by ADR-0099");
    { const r = adrAccept(acdir, "0002-superseded.md");
      t("accept: refuses a Superseded ADR (exit 2), never overwrites the marker", r.code === 2 && /Superseded/.test(r.err) && statusOf("0002", "superseded").startsWith("Superseded")); }

    acmk("0003", "dup", "Proposed"); acmk("0003", "dup2", "Proposed");
    { const r = adrAccept(acdir, "0003");
      t("accept: ambiguous bare number refuses (exit 2), asks for a filename", r.code === 2 && /ambiguous/i.test(r.err)); }
    fs.rmSync(path.join(acdir, "0003-dup2.md"));
    { const r = adrAccept(acdir, "0003");
      t("accept: unambiguous bare number resolves and flips (exit 0)", r.code === 0 && statusOf("0003", "dup") === "Accepted"); }

    { const r = adrAccept(acdir, "no-such-file.md");
      t("accept: unknown selector refuses (exit 2)", r.code === 2 && /no ADR matching/.test(r.err)); }
    { const r = adrAccept(acdir, "9999");
      t("accept: unknown bare number refuses (exit 2)", r.code === 2 && /no ADR 9999/.test(r.err)); }

    // adrGitTier — real git repo fixture (mirrors prdrGitTier's selftest fixture)
    const mkRepo = () => {
      const r = fs.mkdtempSync(path.join(os.tmpdir(), "faff-adr-git-"));
      git(r, ["init", "-q"]); git(r, ["config", "user.email", "t@t"]); git(r, ["config", "user.name", "t"]);
      git(r, ["commit", "-q", "--allow-empty", "-m", "init"]); git(r, ["checkout", "-q", "-B", "main"]);
      const d = path.join(r, "docs", "adr"); fs.mkdirSync(d, { recursive: true });
      return { r, d };
    };
    const gseed = (d, num, status) => fs.writeFileSync(path.join(d, `${num}-smoke.md`),
      `# ADR ${num} — smoke\n\n- **Status:** ${status}\n- **Date:** 2026-07-19\n\n## Context\nx\n`);

    { const { r, d } = mkRepo(); gseed(d, "0001", "Accepted"); const gt = adrGitTier(d, r, {});
      t("git-tier: Accepted + untracked → FAIL accepted-uncommitted", gt.fails.some((f) => /accepted-uncommitted/.test(f)) && gt.notes.length === 0);
      fs.rmSync(r, { recursive: true, force: true }); }
    { const { r, d } = mkRepo(); gseed(d, "0001", "Proposed"); const gt = adrGitTier(d, r, {});
      t("git-tier: Proposed + untracked → NOTE proposed-uncommitted (no FAIL)", gt.notes.some((n) => /proposed-uncommitted/.test(n)) && gt.fails.length === 0);
      fs.rmSync(r, { recursive: true, force: true }); }
    { const { r, d } = mkRepo(); gseed(d, "0001", "Accepted");
      git(r, ["add", "-A"]); git(r, ["commit", "-q", "-m", "commit the accepted ADR"]);
      const gt = adrGitTier(d, r, {});
      t("git-tier: Accepted + committed/clean → no FAIL, no NOTE", gt.fails.length === 0 && gt.notes.length === 0);
      fs.rmSync(r, { recursive: true, force: true }); }
    { const { r, d } = mkRepo(); gseed(d, "0001", "Accepted"); const gt = adrGitTier(d, r, { "adr.validate_git": "off" });
      t("git-tier: validate_git=off → silent (no FAIL)", gt.fails.length === 0 && gt.notes.length === 0);
      fs.rmSync(r, { recursive: true, force: true }); }
    { const noGit = fs.mkdtempSync(path.join(os.tmpdir(), "faff-adr-nogit-")); const d = path.join(noGit, "docs", "adr"); fs.mkdirSync(d, { recursive: true }); gseed(d, "0001", "Accepted");
      t("git-tier: non-git tree → degrades silent (no FAIL)", adrGitTier(d, noGit, {}).fails.length === 0);
      fs.rmSync(noGit, { recursive: true, force: true }); }
  }

  // === FAFF-1048 — configurable superseded-ADR location (tracking.adr_superseded_docs_path) ===
  // Supersedes FAFF-1042's two-knob coverage: every relocation case is now expressed against a SET
  // tracking.adr_superseded_docs_path, and the collapsed default (key unset => superseded dir ===
  // active dir) is the headline regression guard.
  {
    const writeRc = (root, body) => { fs.mkdirSync(root, { recursive: true }); fs.writeFileSync(path.join(root, ".faffrc.yaml"), body); };

    // listAdrsAcross over two GENUINELY DISTINCT dirs — concatenates + tags .dir, sorted, tolerates a missing 2nd dir.
    const l42root = path.join(tmp, "l1048", "docs", "adr");
    const l42sup = path.join(l42root, "retired");
    fs.mkdirSync(l42root, { recursive: true });
    fs.writeFileSync(path.join(l42root, "0001-a.md"), "# ADR 0001 — a\n\n- **Status:** Accepted\n- **Date:** 2026-09-01\n\n## Context\nx\n");
    t("listAdrsAcross: non-existent 2nd dir contributes nothing (no throw)", listAdrsAcross([l42root, l42sup]).length === 1);
    fs.mkdirSync(l42sup, { recursive: true });
    fs.writeFileSync(path.join(l42sup, "0002-b.md"), "# ADR 0002 — b\n\n- **Status:** Superseded by ADR-0003\n- **Date:** 2026-09-01\n\n## Context\nx\n");
    const l42all = listAdrsAcross([l42root, l42sup]);
    t("listAdrsAcross: spans two DISTINCT dirs, sorted by num (union preserved)", l42all.length === 2 && l42all[0].num === "0001" && l42all[1].num === "0002");
    t("listAdrsAcross: tags each entry with its containing dir", l42all.find((a) => a.num === "0001").dir === l42root && l42all.find((a) => a.num === "0002").dir === l42sup);

    // FAFF-1048 HEADLINE: the collapsed-default double-scan regression. [d, d] must equal [d].
    t("FAFF-1048 headline: listAdrsAcross([d,d]) === listAdrsAcross([d]) (dedup by identity)",
      listAdrsAcross([l42root, l42root]).length === listAdrsAcross([l42root]).length && listAdrsAcross([l42root, l42root]).length === 1);
    // ...and the union is still returned for genuinely distinct dirs (not "scan the first only").
    t("FAFF-1048 headline: distinct dirs still union (dedup is by identity, not position)", listAdrsAcross([l42root, l42sup]).length === 2);

    // resolvedDirKey never throws for a directory that does not exist (load-bearing try/catch).
    t("FAFF-1048: resolvedDirKey returns a string without throwing for a missing dir",
      (() => { try { return typeof resolvedDirKey(path.join(tmp, "1048-does-not-exist")) === "string"; } catch { return false; } })());

    // FAFF-1048 HEADLINE: default config (key unset) on a repo with >=2 ADRs where active === superseded:
    // validate is a CLEAN problem list (no dup, no spurious gap) and next-number is correct.
    {
      const root = path.join(tmp, "1048-default");
      const d = path.join(root, "docs", "adr");
      writeRc(root, "tracking:\n  adr_docs_path: docs/adr\n");   // key UNSET => superseded dir === active dir
      fs.mkdirSync(d, { recursive: true });
      const mk = (n, s) => fs.writeFileSync(path.join(d, `${n}-${s}.md`), `# ADR ${n} — ${s}\n\n- **Status:** Accepted\n- **Date:** 2026-09-13\n\n## Context\nx\n`);
      mk("0001", "one"); mk("0002", "two");
      t("FAFF-1048 headline: unset key -> supersededDir === adrDir (collapsed)", supersededDir(root) === adrDir(root));
      t("FAFF-1048 headline: default-config validate is a CLEAN problem list (empty, not just no-dup)", adrValidate(d, root).length === 0);
      t("FAFF-1048 headline: default-config next-number correct across the collapsed scan", adrNextNumber(d, root) === "0003");
    }

    // FAFF-1048 no-regression: unset key resolves to the RESOLVED ADR dir for several adr_docs_path
    // spellings, never a literal docs/adr that would diverge under a customised path. docs/ is present
    // on disk so a wrong docs/-then-doc/ ladder would fire.
    {
      const chk = (adrRel, expectRel) => {
        const root = path.join(tmp, "1048-resolve-" + adrRel.replace(/[^a-z0-9]+/gi, "-"));
        writeRc(root, `tracking:\n  adr_docs_path: ${adrRel}\n`);
        fs.mkdirSync(path.join(root, "docs"), { recursive: true });
        return supersededDir(root) === path.join(root, expectRel) && supersededDir(root) === adrDir(root);
      };
      t("FAFF-1048: unset key === adrDir for adr_docs_path docs/adr/", chk("docs/adr/", "docs/adr"));
      t("FAFF-1048: unset key === adrDir for adr_docs_path records/adr/", chk("records/adr/", "records/adr"));
      t("FAFF-1048: unset key === adrDir for adr_docs_path records/adr", chk("records/adr", "records/adr"));
    }

    // recordSupersede WITHOUT supersededDir stays byte-identical (in-place) — the PRDR call shape
    // (5 args, records without `.dir`).
    {
      const root = path.join(tmp, "1048-inplace");
      const d = path.join(root, "docs", "adr");
      fs.mkdirSync(d, { recursive: true });
      const mk1 = (n, slug) => fs.writeFileSync(path.join(d, `${n}-${slug}.md`), `# ADR ${n} — ${slug}\n\n- **Status:** Accepted\n- **Date:** 2026-09-13\n\n## Context\nx\n`);
      mk1("0001", "old"); mk1("0002", "new");
      const recs = listAdrsAcross([d]);
      const r = recordSupersede(d, root, recs, "0001", "0002", "ADR");   // no 7th arg — in-place (PRDR shape)
      t("FAFF-1048: recordSupersede with supersededDir omitted stays in-place (PRDR shape)", r.code === 0 && fs.existsSync(path.join(d, "0001-old.md")));
      t("FAFF-1048: reported path is the in-place path", r.out.split("\n")[0] === path.join(d, "0001-old.md"));
    }

    // KEY SET to a distinct dir: recordSupersede relocates the OLD file, both back-refs correct;
    // readers (validate, next-number) span the union.
    let moveRoot, moveDir;
    {
      const root = path.join(tmp, "1048-move");
      const d = path.join(root, "docs", "adr");
      writeRc(root, "tracking:\n  adr_docs_path: docs/adr\n  adr_superseded_docs_path: docs/adr/retired\n");
      fs.mkdirSync(d, { recursive: true });
      const sd = supersededDir(root);   // the configured distinct dir
      const mk2 = (n, slug) => fs.writeFileSync(path.join(d, `${n}-${slug}.md`), `# ADR ${n} — ${slug}\n\n- **Status:** Accepted\n- **Date:** 2026-09-13\n\n## Context\nx\n`);
      mk2("0001", "old"); mk2("0002", "new");
      const recs = listAdrsAcross([d, sd]);
      const r = recordSupersede(d, root, recs, "0001", "0002", "ADR", sd);
      t("FAFF-1048: set key relocates the OLD file to the configured dir, exit 0", r.code === 0 && fs.existsSync(path.join(sd, "0001-old.md")) && !fs.existsSync(path.join(d, "0001-old.md")));
      t("FAFF-1048: relocated OLD file carries the Superseded-by back-ref", /Superseded by ADR-0002/.test(fs.readFileSync(path.join(sd, "0001-old.md"), "utf8")));
      t("FAFF-1048: NEW (active) file carries Supersedes", /Supersedes:\*\* ADR-0001/.test(fs.readFileSync(path.join(d, "0002-new.md"), "utf8")));
      t("FAFF-1048: reported output path reflects the relocated OLD path", r.out.split("\n")[0] === path.join(sd, "0001-old.md"));
      t("FAFF-1048: validate spans active + configured superseded dir (union) and exits clean", adrValidate(d, root).length === 0);
      t("FAFF-1048: next-number never reuses a configured superseded-dir number", adrNextNumber(d, root) === "0003");
      moveRoot = root; moveDir = d;
    }

    // legacy dir-only call shape (root omitted) stays dir-only — proves the union-spanning is
    // gated on `root` being supplied, never implicit.
    t("FAFF-1048: legacy dir-only adrValidate(dir) (root omitted) does NOT span the superseded dir", adrValidate(moveDir).length > 0);
    t("FAFF-1048: adrValidate(dir, root) unions the same tree back to clean", adrValidate(moveDir, moveRoot).length === 0);

    // pre-existing target file in the configured superseded dir is refused, never overwritten.
    {
      const root = path.join(tmp, "1048-collide");
      const d = path.join(root, "docs", "adr");
      writeRc(root, "tracking:\n  adr_docs_path: docs/adr\n  adr_superseded_docs_path: docs/adr/retired\n");
      const sd = supersededDir(root);
      fs.mkdirSync(d, { recursive: true }); fs.mkdirSync(sd, { recursive: true });
      const mk3 = (dd, n, slug, status) => fs.writeFileSync(path.join(dd, `${n}-${slug}.md`), `# ADR ${n} — ${slug}\n\n- **Status:** ${status}\n- **Date:** 2026-09-13\n\n## Context\nx\n`);
      mk3(d, "0001", "old", "Accepted");
      mk3(d, "0002", "new", "Accepted");
      mk3(sd, "0001", "old", "Accepted");   // a stray pre-existing file at the target path
      const recs = listAdrsAcross([d, sd]);
      const r = recordSupersede(d, root, recs, "0001", "0002", "ADR", sd);
      t("FAFF-1048: pre-existing target file is refused, never overwritten", r.code === 1 && /already exists — refusing to overwrite/.test(r.err));
    }

    // re-superseding an ADR already resident in the configured superseded dir is a no-op move.
    {
      const root = path.join(tmp, "1048-noop");
      const d = path.join(root, "docs", "adr");
      writeRc(root, "tracking:\n  adr_docs_path: docs/adr\n  adr_superseded_docs_path: docs/adr/retired\n");
      const sd = supersededDir(root);
      fs.mkdirSync(d, { recursive: true }); fs.mkdirSync(sd, { recursive: true });
      fs.writeFileSync(path.join(sd, "0001-old.md"), "# ADR 0001 — old\n\n- **Status:** Accepted\n- **Date:** 2026-09-13\n\n## Context\nx\n");
      fs.writeFileSync(path.join(d, "0002-new.md"), "# ADR 0002 — new\n\n- **Status:** Accepted\n- **Date:** 2026-09-13\n\n## Context\nx\n");
      const recs = listAdrsAcross([d, sd]);
      const before = fs.readFileSync(path.join(sd, "0001-old.md"), "utf8");
      const r = recordSupersede(d, root, recs, "0001", "0002", "ADR", sd);
      t("FAFF-1048: superseding a record already resident in the configured dir is a no-op move (exit 0)", r.code === 0 && fs.existsSync(path.join(sd, "0001-old.md")));
      t("FAFF-1048: no self-move — file stays put, only its Status edited", fs.readFileSync(path.join(sd, "0001-old.md"), "utf8") !== before && /Superseded by ADR-0002/.test(fs.readFileSync(path.join(sd, "0001-old.md"), "utf8")));
    }

    // SYMLINK collapse: the key names a symlinked spelling of the active dir. path.join can't collapse
    // it; resolvedDirKey's realpath must, so the dedup fires and the move is a no-op (not a refuse).
    {
      const root = path.join(tmp, "1048-symlink");
      const active = path.join(root, "records", "adr");
      fs.mkdirSync(active, { recursive: true });
      let symlinkOk = true;
      try { fs.symlinkSync(active, path.join(root, "link-adr")); } catch { symlinkOk = false; }
      if (symlinkOk) {
        writeRc(root, "tracking:\n  adr_docs_path: records/adr\n  adr_superseded_docs_path: link-adr\n");
        const mk = (n, s) => fs.writeFileSync(path.join(active, `${n}-${s}.md`), `# ADR ${n} — ${s}\n\n- **Status:** Accepted\n- **Date:** 2026-09-13\n\n## Context\nx\n`);
        mk("0001", "old"); mk("0002", "new");
        t("FAFF-1048 symlink: validate exits clean (dedup keys on realpath, not raw string)", adrValidate(active, root).length === 0);
        const sd = supersededDir(root);
        const recs = listAdrsAcross([active, sd]);
        const r = recordSupersede(active, root, recs, "0001", "0002", "ADR", sd);
        t("FAFF-1048 symlink: supersede is a no-op move at exit 0 (not 'already exists')", r.code === 0 && !/already exists/.test(r.err) && fs.existsSync(path.join(active, "0001-old.md")));
      } else {
        t("FAFF-1048 symlink: skipped (symlink unsupported on this platform)", true);
      }
    }

    // faff adr renumber resolves occupancy/contiguity/back-refs across the union — a move+renumber
    // sequence re-validates symmetric (the merge-collision scenario: a superseded ADR's relocated
    // back-ref must follow when its active successor is renumbered).
    {
      const root = path.join(tmp, "1048-renum");
      const d = path.join(root, "docs", "adr");
      writeRc(root, "tracking:\n  adr_docs_path: docs/adr\n  adr_superseded_docs_path: docs/adr/retired\n");
      const sd = supersededDir(root);
      fs.mkdirSync(d, { recursive: true });
      const mk4 = (n, slug) => fs.writeFileSync(path.join(d, `${n}-${slug}.md`), `# ADR ${n} — ${slug}\n\n- **Status:** Accepted\n- **Date:** 2026-09-13\n\n## Context\nx\n`);
      mk4("0001", "old"); mk4("0002", "new");
      const recs = listAdrsAcross([d, sd]);
      const sup = recordSupersede(d, root, recs, "0001", "0002", "ADR", sd);
      t("FAFF-1048 renumber-setup: move-supersede exits 0", sup.code === 0);
      // simulate a merge collision: a peer ADR also claims 0002 — renumber the ORIGINAL 0002-new
      // (the one that supersedes the relocated 0001) to a free slot; its cross-dir back-ref must follow.
      fs.writeFileSync(path.join(d, "0002-peer.md"), "# ADR 0002 — peer\n\n- **Status:** Accepted\n- **Date:** 2026-09-13\n\n## Context\nx\n");
      const rn = adrRenumber(d, root, "0002-new.md", "next", ["0002-new.md", "0001-old.md"]);
      t("FAFF-1048: move+renumber sequence exits 0 (union-aware occupancy)", rn.code === 0);
      t("FAFF-1048: the relocated superseded ADR's back-ref is re-pointed to the renumbered successor", /Superseded by ADR-0003/.test(fs.readFileSync(path.join(sd, "0001-old.md"), "utf8")));
      t("FAFF-1048: post-renumber tree re-validates symmetric across the union (clean)", adrValidate(d, root).length === 0);
    }

    // unset key with no distinct dir -> collapsed; validate/next-number are dir-only-equivalent.
    {
      const root = path.join(tmp, "1048-nosupdir");
      const d = path.join(root, "docs", "adr");
      fs.mkdirSync(d, { recursive: true });
      fs.writeFileSync(path.join(d, "0001-a.md"), "# ADR 0001 — a\n\n- **Status:** Accepted\n- **Date:** 2026-09-13\n\n## Context\nx\n");
      t("FAFF-1048: validate with root, unset key (collapsed) -> no error", adrValidate(d, root).length === 0);
      t("FAFF-1048: next-number with root, unset key (collapsed) -> ordinary next", adrNextNumber(d, root) === "0002");
      t("FAFF-1048: unset key -> supersededDir === adrDir (was FAFF-1042's fixed-child assertion)", supersededDir(root) === adrDir(root));
    }
  }

  fs.rmSync(tmp, { recursive: true, force: true });
  let failed = 0;
  for (const [n, ok] of cases) { console.log(`${ok ? "ok  " : "FAIL"} ${n}`); if (!ok) failed++; }
  console.log(`RESULT: ${failed ? "FAIL" : "PASS"} (${cases.length} cases, ${failed} failed)`);
  return failed ? 1 : 0;
}


module.exports = { extractLevel2Headings, ADR_FILE_RE, ADR_PROVENANCES, ADR_STATUSES, ADR_SPEC, ADR_SURFACE, adrAccept, adrAdvisories, adrDecisionBody, adrDir, adrField, adrGitTier, adrLiveDecisions, adrNextNumber, adrOfferRoute, adrRenumber, adrSelftest, adrSlug, adrSupersededBy, adrSupersedesSet, adrTemplate, adrValidate, cmdAdr, computeAdrAdvisories, extractAdrPromotionIntent, listAdrs, listAdrsAcross, nygardDefault, recordSupersede, recordSupersededBy, recordSupersedesSet, recordSupersessionProblems, renumberRefsTo, resolveAdrFormat, supersededDir };
