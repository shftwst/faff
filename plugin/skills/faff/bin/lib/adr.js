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
  "--accept-on-merge": { arity: 0 }, "--check": { arity: 0 }, "--base": { arity: 1 }, "--json": { arity: 0 }, "--self": { arity: 0 },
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
const { PRDR_ACTORS: ADR_ACTORS, PRDR_SUPERSEDES: ADR_SUPERSEDES, computeAdrAdmissionVerdict } = require("./contract-defs");
const { schemaCheck } = require("./contract-engine");
const { DEFAULTS, loadConfig, resolveAdrDocsPath, resolveAdrSupersededDocsPath, resolveTemplatesPath } = require("./config");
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
// caller that never had one to thread, e.g. a bare `adrLiveDecisions(dir, excludeId)`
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
// they are unit-tested and the seam stays the only non-deterministic step.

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

  process.stderr.write("faff adr: expected one of: next-number | new | list | live-decisions | validate | supersede | admit | renumber | accept | finalize | extract-intent | format\n");
  return 2;
}

module.exports = { extractLevel2Headings, ADR_FILE_RE, ADR_PROVENANCES, ADR_STATUSES, ADR_SPEC, ADR_SURFACE, GENERIC_PLACEHOLDER, adrAccept, adrAdvisories, adrDecisionBody, adrDir, adrField, adrGitTier, adrLiveDecisions, adrNextNumber, adrOfferRoute, adrRenumber, adrSlug, adrSupersededBy, adrSupersedesSet, adrTemplate, adrValidate, cmdAdr, computeAdrAdvisories, extractAdrPromotionIntent, listAdrs, listAdrsAcross, nygardDefault, recordSupersede, recordSupersededBy, recordSupersedesSet, recordSupersessionProblems, renumberRefsTo, resolveAdrFormat, resolvedDirKey, supersededDir };
