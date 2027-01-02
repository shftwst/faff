// ===========================================================================
// === region:factory — prd — product requirements documents (FAFF-252; ADR 0016). The PRODUCT-axis ===
// counterpart to `adr`: a durable docs/prd/<container-slug>.md per container,
// structurally mirroring the adr CLI. ONE PRD per container, slug-keyed (no
// global number — supersession is the PRDR's job, FAFF-245). Lean / format-
// flexible: validate checks PRESENCE, never section shape. The CLI writes the
// file + emits the container-link line; the CALLER commits + applies the link
// (orchestrator-agnostic, exactly like `adr new`). Reuses adrField.
// ===========================================================================

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { acceptanceSection } = require("./admissibility");
const { adrField } = require("./adr");
const { selectPrd } = require("./prd-select");
const { mintPrdCriterionIds, readPrdCriteria } = require("./prd-criteria");
const { parseArgs, requireFlags, usageError } = require("./argv");
const PRD_SPEC = { flags: {
  "--json": { arity: 0 }, "--strict": { arity: 0 },
  "--date": { arity: 1 }, "--root": { arity: 1 }, "--status": { arity: 1 }, "--url": { arity: 1 },
}, positionals: { min: 0, max: null, name: "verb container" } };
// FAFF-628 — the declared, machine-readable command grammar `faff cli-surface --json`
// aggregates. subcommands' required_flags are migrated from the ad-hoc checks below —
// `requireFlags` is the shared enforcer BOTH this handler and the drift-guard read from.
const PRD_SURFACE = {
  kind: "subcommand_dispatch",
  spec: PRD_SPEC,
  subcommands: {
    path: { required_flags: [] },
    new: { required_flags: [] },
    link: { required_flags: ["--url"] },
    list: { required_flags: [] },
    select: { required_flags: [] },
    validate: { required_flags: [] },
    "mint-ids": { required_flags: [] },
    criteria: { required_flags: ["--json"] },
  },
};
const { loadConfig, resolvePrdDocsPath } = require("./config");
const { findRoot } = require("./shared-infra");

const PRD_STATUSES = ["Draft", "Active", "Frozen", "Stale"];
const PRD_FILE_RE = /^(.+)\.md$/;

function prdDir(root) { return path.join(root, resolvePrdDocsPath(root, loadConfig(root)[0], false)); }

function prdSlug(name) {
  return String(name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "prd";
}

// The metadata header region — everything before the first "## " section. The **PRD:** link line
// lives here; scoping link-detection to the header avoids a false match on a body line that
// happens to start "PRD:" (the `adrField`/hasLink regexes are otherwise document-wide).
function prdHeader(text) { return text.split(/^##\s+/m)[0]; }

function prdPath(dir, container) { return path.join(dir, prdSlug(container) + ".md"); }

function listPrds(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const f of fs.readdirSync(dir).sort()) {
    const m = f.match(PRD_FILE_RE);
    if (!m) continue;
    const text = fs.readFileSync(path.join(dir, f), "utf8");
    const titleM = text.match(/^#\s*PRD\s*[—\-]\s*(.+)$/mi);
    out.push({
      slug: m[1], file: f,
      title: titleM ? titleM[1].trim() : null,
      container: adrField(text, "Container"),
      status: adrField(text, "Status"),
      date: adrField(text, "Date"),
      mode: adrField(text, "Mode"),
      url: adrField(prdHeader(text), "PRD") || null,   // linked-mode files carry the **PRD:** header line as the url
    });
  }
  return out.sort((a, b) => a.slug.localeCompare(b.slug));
}

function prdTemplate({ container, date, status }) {
  const lines = [`# PRD — ${container}`, "",
    `- **Container:** ${container}`,
    `- **Status:** ${status || "Draft"}`,
    `- **Date:** ${date}`,
    `- **Mode:** authored`, "",
    "## Problem / objective", "", "_TODO: the user-facing problem + the outcome this delivers (what & why, never how)._", "",
    "## Goals & success metrics", "", "_TODO._", "",
    "## Non-goals", "", "_TODO._", "",
    "## Users", "", "_TODO._", "",
    "## Requirements", "", "_TODO: MoSCoW or P0/P1/P2; lean._", "",
    "## Acceptance criteria", "",
    "_TODO: replace the italic examples with the real release/done conditions. Each criterion is EITHER a Given/When/Then scenario (behavioural) OR a single MUST/comparator assertion (non-functional) — never loose prose. `faff prd validate --strict`, and any Frozen PRD, rejects loose prose. Each criterion starts with `[ac-N]`; `faff prd mint-ids` writes the missing ones, and a spec cites one as `prd:<slug>#ac-N`. Examples:_", "",
    "_- [ac-1] Given <a precondition>, When <the action runs>, Then <the observable outcome>_",
    "_- [ac-2] The <metric> MUST be < <threshold>_", "",
    "## Open questions", "", "_TODO._", ""];
  return lines.join("\n");
}

// --- Born-verifiable done-criteria form-check (FAFF-254) -------------------
// Makes a PRD's `## Acceptance criteria` machine-checkable IN FORM — the L4
// termination contract's first half. REUSES FAFF-253's `prd-readiness` contract
// surface (the admit-this-run? verdict); it does NOT define a second contract.
// This deterministic form-check is the forward interface the run-start gate /
// evaluator (FAFF-34) consume for the `stop_conditions_verifiable` signal.
//
// It checks FORM + PRESENCE, never semantic verifiability — a string validator
// can confirm a criterion is *shaped* as a scenario/assertion; it cannot judge
// whether the predicate is truly checkable (the evaluator's/human's job). Reuses
// FAFF-10's two forms: behavioural → Given-When-Then; non-functional →
// MUST/comparator assertion. Anything else is loose prose (not born-verifiable).

// A relational comparator token (< > <= >= ≤ ≥, or a bare relational `=`).
function prdStatusIsFrozen(status) { return !!status && /^\s*frozen/i.test(status); }

// Strict (born-verifiable) form-check over ONE PRD's text. Missing section /
// placeholder-only / any prose criterion → a violation. Targets ONLY acceptance
// criteria — `## Requirements` (the open feature set) is never form-checked.
function prdStrictCheck(prdText) {
  const section = acceptanceSection(prdText);
  if (section === null) return ["no '## Acceptance criteria' section"];
  const { criteria } = readPrdCriteria(prdText);
  if (criteria.length === 0) return ["acceptance criteria are placeholder-only — no born-verifiable criterion"];
  const out = [];
  for (const c of criteria) {
    if (c.kind === "prose") {
      out.push(`criterion not born-verifiable (loose prose, not a Given/When/Then scenario or MUST/comparator assertion): ${c.text.replace(/\s+/g, " ").slice(0, 60)}`);
    }
  }
  return out;
}

function prdHasLink(text) { return /^[\s>*-]*\*{0,2}PRD[ \t*]*:/mi.test(prdHeader(text)); }

// Lenient validate (mirrors adrValidate's philosophy): metadata PRESENT + Status in enum +
// a non-empty body — either >=1 "## " section (authored) OR a "**PRD:**" link line (linked).
// NEVER checks WHICH sections (format-flexible). Flags a url+body collision (both a link line
// and "## " sections — linked and authored are mutually exclusive).
//
// Every authored PRD is checked for acceptance-criterion ids in every mode and status. Outside
// Draft, an authored PRD is also refused for whole-line italic lines in the acceptance section
// and for an acceptance section with no criteria.
//
// FAFF-254: the born-verifiable strict form-check layers on top — run for EVERY PRD when
// `--strict`, and ALWAYS for a `Frozen`-status PRD (the freeze precondition: a frozen PRD must
// have well-formed born-verifiable stop-conditions).
function prdValidate(dir, opts) {
  const strict = !!(opts && opts.strict);
  // FAFF-1156: an optional `only` slug scopes validation to one PRD; null/absent = whole-dir (unchanged).
  const only = (opts && opts.only) || null;
  const prds = only ? listPrds(dir).filter((p) => p.slug === only) : listPrds(dir);
  const problems = [];
  for (const p of prds) {
    const text = fs.readFileSync(path.join(dir, p.file), "utf8");
    if (!p.container) problems.push(`${p.file}: missing Container field`);
    if (!p.status) problems.push(`${p.file}: missing Status field`);
    else if (!PRD_STATUSES.some((s) => new RegExp(`^${s}`, "i").test(p.status))) problems.push(`${p.file}: Status "${p.status.slice(0, 30)}" must start with one of ${PRD_STATUSES.join("|")}`);
    if (!p.date) problems.push(`${p.file}: missing Date field`);
    const sections = (text.match(/^##\s+\S/gmi) || []).length;
    const hasLink = prdHasLink(text);
    if (!hasLink && sections === 0) problems.push(`${p.file}: no body — needs >=1 "## " section or a **PRD:** link line`);
    if (hasLink && sections > 0) problems.push(`${p.file}: both a **PRD:** link line and "## " body sections — linked and authored are mutually exclusive`);
    // Stable criterion ids: every authored PRD, in every mode and status.
    if (!hasLink && sections > 0) {
      for (const v of readPrdCriteria(text, p.status ? { status: p.status } : undefined).violations) problems.push(`${p.file}: ${v}`);
    }
    // Born-verifiable form-check: every PRD under --strict; always for Frozen (the freeze precondition).
    // Skip linked-mode PRDs (no authored body to form-check).
    if ((strict || prdStatusIsFrozen(p.status)) && !hasLink) {
      for (const v of prdStrictCheck(text)) problems.push(`${p.file}: ${v}`);
    }
  }
  return problems;
}

function cmdPrd(args) {
  const parsed = parseArgs(args, PRD_SPEC);
  if (parsed.errors.length) return usageError(parsed.errors, "usage: faff prd <path|new|mint-ids|criteria|...> [container] [--status S] [--url U] [--date D] [--strict] [--json] [--root DIR]");
  const get = (f) => (parsed.values[f] === undefined ? null : parsed.values[f]);
  const action = args[0];
  const root = get("--root") || findRoot();
  if (action === "select") {
    if (parsed.positionals.length !== 1) {
      process.stderr.write("usage: faff prd select [--json] [--root DIR]\n");
      return 2;
    }
    let dir, listing;
    try {
      dir = prdDir(root);
      listing = listPrds(dir);
    } catch {
      // Preserve discovery fallback even when listing or config resolution failed.
    }
    const result = selectPrd(listing, container => {
      if (container.startsWith("--")) return null;
      const file = prdPath(dir, container);
      try { return fs.statSync(file).isFile() ? file : null; }
      catch { return null; }
    });
    console.log(JSON.stringify(result));
    return 0;
  }
  const dir = prdDir(root);
  const container = (args[1] && !args[1].startsWith("--")) ? args[1] : null;

  if (action === "path") {
    if (!container) { process.stderr.write("faff prd path: <container> is required\n"); return 2; }
    process.stdout.write(prdPath(dir, container) + "\n");
    return 0;
  }

  if (action === "list") {
    const prds = listPrds(dir);
    if (args.includes("--json")) {
      console.log(JSON.stringify(prds.map(({ slug, container, status, date, mode, url, file }) =>
        ({ slug, container, status, date, mode, url, file })), null, 2));
    } else if (!prds.length) {
      console.log(`No PRDs in ${path.relative(root, dir) || dir}.`);
    } else {
      for (const p of prds) console.log(`${p.slug}  ${p.title || ""}  [${(p.status || "?").split(/[ (.]/)[0]}]  ${p.mode || "?"}  ${p.url || p.date || ""}`.trimEnd());
    }
    return 0;
  }

  if (action === "validate") {
    const strict = args.includes("--strict");
    // FAFF-1156: no positional → whole-dir sweep (byte-for-byte today's). A container positional
    // scopes validation to that one PRD, resolved the same way the `path` verb resolves it.
    if (container) {
      const slug = prdSlug(container);
      const full = path.join(dir, slug + ".md");
      if (!fs.existsSync(full)) { process.stderr.write(`faff prd validate: no PRD found for ${container}\n`); return 2; }
      const problems = prdValidate(dir, { strict, only: slug });
      if (!problems.length) { console.log(`OK — PRD ${slug} valid${strict ? " (strict: born-verifiable)" : ""}.`); return 0; }
      for (const p of problems) console.log(`FAIL  ${p}`);
      return 1;
    }
    const problems = prdValidate(dir, { strict });
    if (!problems.length) { console.log(`OK — ${listPrds(dir).length} PRD(s) in ${path.relative(root, dir) || dir} valid${strict ? " (strict: born-verifiable)" : ""}.`); return 0; }
    for (const p of problems) console.log(`FAIL  ${p}`);
    return 1;
  }

  if (action === "new") {
    if (!container) { process.stderr.write("faff prd new: <container> is required\n"); return 2; }
    const date = get("--date") || new Date().toISOString().slice(0, 10);
    const file = `${prdSlug(container)}.md`;
    const full = path.join(dir, file);
    if (fs.existsSync(full)) { process.stderr.write(`faff prd new: ${file} already exists — never overwrite (edit in place)\n`); return 1; }
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(full, prdTemplate({ container, date, status: get("--status") }));
    process.stdout.write(full + "\n");   // stdout = the path only (parity with `adr new` — safe to `p=$(faff prd new …)`)
    // Hint the container-link line on STDERR so a caller parsing stdout gets a clean path (degrade-not-fail).
    process.stderr.write(`**PRD:** ${path.relative(root, full)}\n`);
    return 0;
  }

  if (action === "mint-ids" || action === "criteria") {
    const verb = `faff prd ${action}`;
    if (!container) { process.stderr.write(`${verb}: <container> is required\n`); return 2; }
    const reqErr = requireFlags(parsed.values, PRD_SURFACE.subcommands[action], "prd", action);
    if (reqErr) { process.stderr.write(reqErr + "\n"); return 2; }
    const full = prdPath(dir, container);
    if (!fs.existsSync(full)) { process.stderr.write(`${verb}: no PRD found for ${container}\n`); return 2; }
    const file = path.basename(full);
    const text = fs.readFileSync(full, "utf8");
    if (action === "criteria") {
      const slug = file.replace(PRD_FILE_RE, "$1");
      const read = readPrdCriteria(text);
      const criteria = read.criteria.map((c) => ({ k: c.k, id: c.id, citation: c.id ? `prd:${slug}#${c.id}` : null, kind: c.kind, text: c.text }));
      console.log(JSON.stringify({ file, criteria, violations: read.violations }));
      return read.violations.length ? 1 : 0;
    }
    if (prdHasLink(text)) { process.stderr.write(`${verb}: linked PRD has no criteria\n`); return 2; }
    const result = mintPrdCriterionIds(text);
    if (!result.violations.length && result.minted.length) fs.writeFileSync(full, result.text);
    if (args.includes("--json")) console.log(JSON.stringify({ file, minted: result.minted, violations: result.violations }));
    else if (result.violations.length) for (const v of result.violations) console.log(`FAIL  ${file}: ${v}`);
    else console.log(`minted ${result.minted.length} id(s) in ${file}`);
    return result.violations.length ? 1 : 0;
  }

  if (action === "link") {
    if (!container) { process.stderr.write("faff prd link: <container> is required\n"); return 2; }
    const reqErr = requireFlags(parsed.values, PRD_SURFACE.subcommands.link, "prd", "link");
    if (reqErr) { process.stderr.write(reqErr + "\n"); return 2; }
    const url = get("--url");
    // The CLI makes NO tracker call — it emits the line; the orchestrator applies it (degrade-not-fail).
    process.stdout.write(`**PRD:** ${url}\n`);
    return 0;
  }

  process.stderr.write("faff prd: expected one of: path | new | link | list | select | validate [--strict] | mint-ids | criteria --json\n");
  return 2;
}

module.exports = { PRD_FILE_RE, PRD_STATUSES, PRD_SPEC, PRD_SURFACE, cmdPrd, listPrds, prdDir, prdHeader, prdSlug, prdStatusIsFrozen, prdStrictCheck, prdTemplate, prdValidate };
