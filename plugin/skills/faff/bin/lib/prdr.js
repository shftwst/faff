// ===========================================================================
// === region:factory — prdr — product requirements DECISION records. The ===
// supersedable product-axis decision record sitting BETWEEN the immutable PRD
// (`faff prd`, FAFF-252) and the per-slice spec. PRD *content* given ADR
// *mechanics*: immutable + globally-numbered + supersedable, so current product
// truth = the non-superseded set. A `cmdPrdr` fused from `cmdAdr` (numbering +
// supersession) and `cmdPrd` (container + lenient presence validate). Reuses
// adrSlug/adrField/the supersession ref-parsers/the symmetric validator/the
// supersede writer VERBATIM (no fork). RECORD-DON'T-JUDGE: `validate` checks the
// four body sections are PRESENT, never what the DoD says (born-verifiable shape
// is FAFF-254/257). `supersede` is a pure mechanical linker — NO actor/authority
// concept; provenance-authority enforcement lives one rung up in FAFF-255.
// ===========================================================================

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { adrField, adrSlug, recordSupersede, recordSupersededBy, recordSupersessionProblems, renumberRefsTo } = require("./adr");
const { parseArgs, requireFlags, usageError } = require("./argv");
const PRDR_SPEC = { flags: {
  "--drops-last-goal": { arity: 0 }, "--grounding-present": { arity: 0 }, "--json": { arity: 0 },
  "--live": { arity: 0 }, "--local": { arity: 0 }, "--new-capability": { arity: 0 }, "--no-branch": { arity: 0 }, "--self": { arity: 0 },
  "--serves-goal": { arity: 0 }, "--within-scope": { arity: 0 },
  "--actor": { arity: 1 }, "--admit-verdict": { arity: 1 }, "--base": { arity: 1 }, "--by": { arity: 1 }, "--challenge": { arity: 1 },
  "--cited-goals": { arity: 1 }, "--challenge-ground": { arity: 1 }, "--challenge-reason": { arity: 1 }, "--container": { arity: 1 }, "--date": { arity: 1 },
  "--dod-covers": { arity: 1 }, "--dod-verdicts": { arity: 1 }, "--issue": { arity: 1 },
  "--lineage-supersessions": { arity: 1 }, "--live-prdrs": { arity: 1 }, "--lower": { arity: 1 },
  "--prd-goal": { arity: 1 }, "--prd-goals": { arity: 1 }, "--proposal": { arity: 1 }, "--proposal-reason": { arity: 1 },
  "--provenance": { arity: 1 }, "--ref-scope": { arity: 1 }, "--root": { arity: 1 }, "--run-dir": { arity: 1 }, "--status": { arity: 1 },
  "--supersedes-provenance": { arity: 1 }, "--thrash-max": { arity: 1 }, "--to": { arity: 1 }, "--upper": { arity: 1 },
}, positionals: { min: 0, max: null, name: "verb selector" } };
// FAFF-628 — declared grammar for `faff cli-surface --json` + the drift-guard's flag-layer
// assertions. `new` is the only subcommand with an unconditional required-flag check today;
// `coverage`'s --prd-goals is genuinely OPTIONAL now (the FAFF-512 regression is gone) — an
// empty required_flags list here is what keeps the guard honest about that.
const PRDR_SURFACE = {
  kind: "subcommand_dispatch",
  spec: PRDR_SPEC,
  subcommands: {
    path: { required_flags: [] },
    list: { required_flags: [] },
    validate: { required_flags: [] },
    accept: { required_flags: [] },
    renumber: { required_flags: [] },
    new: { required_flags: ["--container"] }, // --prd-goal / --prd-goals: one-of, checked in the handler (FAFF-856)
    supersede: { required_flags: ["--by"] },
    admit: { required_flags: [] },
    yagni: { required_flags: [] },
    coverage: { required_flags: [] },
    distance: { required_flags: [] },
    land: { required_flags: ["--local"] }, // FAFF-875 — --local is the only supported mode in v1
  },
};
const { DEFAULTS, loadConfig, resolvePrdrDocsPath } = require("./config");
const { PRDR_ACTORS, PRDR_SUPERSEDES, PRDR_YAGNI_CHALLENGE_GROUNDS, PRDR_YAGNI_PROPOSAL_VERDICTS, computePrdCoverageVerdict, computePrdDistance, computePrdrAdmissionVerdict, computePrdrYagniVerdict } = require("./contract-defs");
const { schemaCheck } = require("./contract-engine");
const { dig, findRoot } = require("./shared-infra");
// FAFF-875 — `prdr land --local` reuses merge-gate's git-only primitives verbatim: the
// no-remote bypass-guard predicate, the local-base resolver, and the shared ff-only
// base-advance helper (Case A/B/C — see landBaseFfOnly's own header comment in merge-gate.js).
const { gitRemoteEmpty, landBaseFfOnly, resolveLocalBase } = require("./merge-gate");

const PRDR_STATUSES = ["Proposed", "Accepted", "Rejected", "Superseded"];
const PRDR_PROVENANCES = ["human", "loop"];
const PRDR_SECTIONS = ["Context", "Decision", "Scope", "Definition of done"];
const PRDR_FILE_RE = /^(\d{4})-(.+)\.md$/;

function prdrDir(root) { return path.join(root, resolvePrdrDocsPath(root, loadConfig(root)[0], false)); }

// FAFF-856 — the bare comma was doing two jobs at once (the between-goals separator on write,
// the split(",") token on read), so a goal whose OWN text contains a comma fragmented on
// read and could never be cited/covered. The canonical write (prdrTemplate) now emits a JSON
// array on the single citation-field line — a structure a goal string can never collide with.
// The reader stays lenient and migration-free (ADR 0111): try the JSON-array parse first, and
// fall back to the legacy bare comma-split (bare comma-joined string, or the legacy singular
// `PRD-goal:` field) on anything that isn't a JSON array — never throwing, never rejecting.
function parsePrdGoalsField(raw) {
  if (raw == null || !raw.trim()) return []; // preserves FAFF-850 blank-field behaviour
  try {
    const parsed = JSON.parse(raw);
    // nullish elements are dropped BEFORE coercion (String(null) would otherwise stringify to
    // the literal "null", a non-empty string the trailing filter(Boolean) would not catch).
    if (Array.isArray(parsed)) return parsed.filter((el) => el != null).map((el) => String(el).trim()).filter(Boolean);
    // valid JSON but not an array (string/number/object) — fall through to the legacy split
  } catch { /* malformed/pathological JSON — never propagate the throw; fall through */ }
  return raw.split(",").map((s) => s.trim()).filter(Boolean);
}

// Pure per-file parse — the SHARED core `listPrdrs` (fs-backed) and `listPrdrsAtRef` (git-show-backed,
// FAFF-875) both reduce to, so a ref-pinned read is never a forked/divergent parser.
function parsePrdrRecord(file, text) {
  const m = file.match(PRDR_FILE_RE);
  if (!m) return null;
  const titleM = text.match(/^#\s*PRDR\s+\d+\s*[—\-]\s*(.+)$/mi);
  // FAFF-815 — citation is a set. Parse the plural `PRD-goals:` field (colon-anchored, so it never
  // matches a legacy `PRD-goal:` line); fall back to the legacy singular field. `prd_goal` stays as
  // the primary (prd_goals[0]) for distance/list and any single-goal consumer.
  const goalsRaw = adrField(text, "PRD-goals") ?? adrField(text, "PRD-goal");
  const prd_goals = parsePrdGoalsField(goalsRaw);
  // FAFF-953 — the persisted per-PRDR DoD verdict (the trust-gated holdout result the
  // bridge writes with `faff holdout verdicts --persist`). Surface it as `dod_verdict`
  // ONLY when present, so an absent field stays `undefined` and the `--dod-verdicts`
  // merge guard in coverage/distance (`p.dod_verdict === undefined`) still fills a
  // record that carries none. A present value is the bridge's closed vocabulary verbatim.
  const dodVerdict = adrField(text, "DoD-verdict");
  return {
    number: parseInt(m[1], 10), num: m[1], slug: m[2], file,
    title: titleM ? titleM[1].trim() : null,
    container: adrField(text, "Container"),
    prd_goals,
    prd_goal: prd_goals[0] ?? "",
    status: adrField(text, "Status"),
    provenance: adrField(text, "Provenance"),
    date: adrField(text, "Date"),
    ...(dodVerdict != null ? { dod_verdict: dodVerdict } : {}),
  };
}

// FAFF-953 — write the trust-gated DoD verdict onto a PRDR record's metadata block, add-or-
// replace. The value MUST be the bridge's gate output (computeHoldoutVerdictsMap), never a
// caller-supplied literal — the sole writer is `faff holdout verdicts --persist`. Returns
// true on write, false if no record with `num` exists in `dir`.
function setPrdrDodVerdict(dir, num, verdict) {
  const rec = listPrdrs(dir).find((p) => p.num === num);
  if (!rec) return false;
  const p = path.join(dir, rec.file);
  let text = fs.readFileSync(p, "utf8");
  const line = `- **DoD-verdict:** ${verdict}`;
  if (/^- \*\*DoD-verdict:\*\*.*$/m.test(text)) {
    text = text.replace(/^- \*\*DoD-verdict:\*\*.*$/m, line);
  } else {
    // Insert as the last metadata line, immediately before the blank line that precedes
    // the first `## ` section (the template always separates metadata from body by one
    // blank line). First-match only, so it lands in the metadata block, not a body list.
    text = text.replace(/\n\n(## )/, `\n${line}\n\n$1`);
  }
  fs.writeFileSync(p, text);
  return true;
}

function listPrdrs(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const f of fs.readdirSync(dir).sort()) {
    if (!PRDR_FILE_RE.test(f)) continue;
    const rec = parsePrdrRecord(f, fs.readFileSync(path.join(dir, f), "utf8"));
    if (rec) out.push(rec);
  }
  return out.sort((a, b) => a.number - b.number);
}

// FAFF-875 (D6 reader) — the REF-PINNED sibling of `listPrdrs`: reads the PRDR directory as it
// exists at `ref` (a branch/sha) via `git ls-tree` + `git show`, never the filesystem. Needed
// because a Case-A `land` (bare `update-ref`) advances `base` WITHOUT touching the invoking
// worktree's own checkout — the working tree stays stale, so a coverage recompute that read the
// filesystem would silently reflect the OLD base. `dir` is the absolute PRDR directory (as
// `prdrDir(root)` returns); `root` is the repo root the ref lives in. Best-effort: any git
// failure (ls-tree/show) degrades to treating that path/file as absent, never throws.
function listPrdrsAtRef(root, dir, ref) {
  const rel = path.relative(root, dir);
  const lsOut = gitOut(root, ["ls-tree", "-r", "--name-only", ref, "--", rel]);
  if (lsOut == null) return [];
  const files = lsOut.split("\n").map((s) => s.trim()).filter(Boolean);
  const out = [];
  for (const f of files) {
    const base = path.basename(f);
    if (!PRDR_FILE_RE.test(base)) continue;
    const text = gitOut(root, ["show", `${ref}:${f}`]);
    if (text == null) continue;
    const rec = parsePrdrRecord(base, text);
    if (rec) out.push(rec);
  }
  return out.sort((a, b) => a.number - b.number);
}

function prdrNextNumber(dir) {
  const max = listPrdrs(dir).reduce((m, a) => Math.max(m, a.number), 0);
  return String(max + 1).padStart(4, "0");
}

function prdrTemplate({ num, title, date, container, prdGoal, provenance, status }) {
  // FAFF-856 — canonical write: always emit the PRD-goals field as a JSON array, so any goal's own
  // comma is safely contained inside its array element. `prdGoal` accepts either an array directly
  // (the `new --prd-goals` path) or a single string, normalized to a one-element array (`--prd-goal`).
  const goals = Array.isArray(prdGoal) ? prdGoal : (prdGoal ? [prdGoal] : []);
  const lines = [`# PRDR ${num} — ${title}`, "",
    `- **Status:** ${status || "Proposed"}`,
    `- **Provenance:** ${provenance || "human"}`,
    `- **Date:** ${date}`,
    `- **Container:** ${container}`,
    `- **PRD-goals:** ${JSON.stringify(goals)}`, "",
    "## Context", "", "_TODO: the product need this decision answers + the PRD goal it serves._", "",
    "## Decision", "", "_TODO: the product decision, stated forward._", "",
    "## Scope", "", "_TODO: what this decision covers (and explicitly excludes)._", "",
    "## Definition of done", "", "_TODO: the completion bar for this decision (born-verifiable enforcement is FAFF-254/257)._", ""];
  return lines.join("\n");
}

// Lenient validate (mirrors adrValidate + prdValidate philosophy): metadata PRESENT, enums
// match, numbering contiguous, the four body sections PRESENT, supersession symmetric. NEVER
// checks WHAT a section says (record-don't-judge; a _TODO_ DoD passes presence — P2).
function prdrValidate(dir) {
  const prdrs = listPrdrs(dir);
  const problems = [];
  const texts = new Map();
  for (const a of prdrs) {
    const text = fs.readFileSync(path.join(dir, a.file), "utf8");
    texts.set(a.num, text);
    const titleM = text.match(/^#\s*PRDR\s+(\d+)\s*[—\-]\s*.+$/mi);
    if (!titleM) problems.push(`${a.file}: missing '# PRDR NNNN — Title' heading`);
    else if (parseInt(titleM[1], 10) !== a.number) problems.push(`${a.file}: heading number PRDR ${titleM[1]} != filename ${a.num}`);
    if (!a.status) problems.push(`${a.file}: missing Status field`);
    else if (!PRDR_STATUSES.some((s) => new RegExp(`^${s}`, "i").test(a.status))) problems.push(`${a.file}: Status "${a.status.slice(0, 30)}" must start with one of ${PRDR_STATUSES.join("|")}`);
    if (!a.provenance) problems.push(`${a.file}: missing Provenance field`);
    else if (!PRDR_PROVENANCES.some((p) => new RegExp(`^${p}$`, "i").test(a.provenance.trim()))) problems.push(`${a.file}: Provenance "${a.provenance.slice(0, 30)}" must be one of ${PRDR_PROVENANCES.join("|")}`);
    if (!a.date) problems.push(`${a.file}: missing Date field`);
    if (!a.container) problems.push(`${a.file}: missing Container field`);
    // FAFF-815 — a valid record cites a non-empty goal SET (either the plural `PRD-goals:` field or a
    // legacy singular `PRD-goal:`, both parsed into prd_goals by listPrdrs).
    if (!a.prd_goals || !a.prd_goals.length) problems.push(`${a.file}: missing PRD-goal(s) citation field`);
    // Presence-only body check (P2): each of the four sections must exist as a "## " heading.
    for (const s of PRDR_SECTIONS) {
      if (!new RegExp(`^##\\s+${s}\\s*$`, "mi").test(text)) problems.push(`${a.file}: missing "## ${s}" section`);
    }
  }
  // Contiguous global numbering (mirror adrValidate).
  const seen = new Set();
  for (const a of prdrs) {
    if (seen.has(a.number)) problems.push(`duplicate PRDR number ${a.num}`);
    seen.add(a.number);
  }
  for (let i = 1; i <= prdrs.length; i++) {
    if (!seen.has(i)) problems.push(`numbering gap: PRDR ${String(i).padStart(4, "0")} missing (expected contiguous 0001..${String(prdrs.length).padStart(4, "0")})`);
  }
  // Symmetric supersession back-refs — the SHARED validator, prefix "PRDR".
  problems.push(...recordSupersessionProblems(prdrs, texts, "PRDR"));
  return problems;
}

// === FAFF-463: PRDR git-landing (accept sole-writer + renumber port + git-aware validate tier) ===
// The one place the CLI edits/commits a PRDR record's Status into `Accepted`. All git is local
// (spawnSync per stage.js precedent, FAFF-457) — push/PR is the calling skill's job.
const { spawnSync } = require("node:child_process");
const git = (root, a, opts) => spawnSync("git", ["-C", root, ...a], { encoding: "utf8", ...(opts || {}) });
const gitOk = (root, a) => git(root, a).status === 0;
const gitOut = (root, a) => { const r = git(root, a); return r.status === 0 ? (r.stdout || "").trim() : null; };

// Git-awareness tier (P: FAIL accepted-uncommitted, NOTE proposed-uncommitted). `prdr.validate_git`:
// auto (default; degrades to silent outside a git work tree) | off. Presence-only elsewhere; tracked-ness
// is a shape fact, not content. Returns { fails: string[], notes: string[] }.
function prdrGitTier(dir, root, cfg) {
  const mode = (cfg && cfg["prdr.validate_git"]) || DEFAULTS["prdr.validate_git"];
  if (mode === "off") return { fails: [], notes: [] };
  if (!gitOk(root, ["rev-parse", "--is-inside-work-tree"])) return { fails: [], notes: [] };
  const fails = [], notes = [];
  for (const a of listPrdrs(dir)) {
    const rel = path.relative(root, path.join(dir, a.file)) || a.file;
    const tracked = gitOk(root, ["ls-files", "--error-unmatch", "--", rel]);
    const modified = !!gitOut(root, ["status", "--porcelain", "--", rel]);
    const st = a.status || "";
    if (/^Accepted/i.test(st) && (!tracked || modified)) fails.push(`${a.file}: accepted-uncommitted — Status Accepted but the file is untracked-or-modified vs HEAD`);
    else if (/^Proposed/i.test(st) && !tracked) notes.push(`${a.file}: proposed-uncommitted — a Proposed record not yet tracked (the legitimate authoring state)`);
  }
  return { fails, notes };
}

// Resolve the base branch to land off (merge-gate.js:566-567 precedent: gh → origin/HEAD → "main").
function resolveDefaultBase(root) {
  const { runGh } = require("./merge-gate"); // FAFF-1213: route through the single gh chokepoint (lazy require)
  const gh = runGh(["repo", "view", "--json", "defaultBranchRef", "-q", ".defaultBranchRef.name"], { cwd: root });
  if (gh.status === 0 && gh.stdout.trim()) return gh.stdout.trim();
  const originHead = gitOut(root, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]);
  if (originHead) return originHead.replace(/^origin\//, "");
  return "main";
}

// THE sole writer of `Status: Accepted`. Atomic-or-clean: any failure leaves the working tree, the
// original branch, and the record's Status exactly as they were.
function prdrAccept(dir, root, number, { actor, admitVerdictJson, noBranch, cfg } = {}) {
  const rec = (() => { const d = String(number || "").match(/^(\d{1,4})/); return d ? listPrdrs(dir).find((a) => a.num === d[1].padStart(4, "0")) : null; })();
  if (!rec) return { code: 1, err: `faff prdr accept: no PRDR matching "${number}" in ${path.relative(root, dir) || dir}\n` };
  if (/^(Accepted|Rejected|Superseded)/i.test(rec.status || "")) return { code: 1, err: `faff prdr accept: PRDR-${rec.num} Status is already terminal ("${(rec.status || "").split(/[ (.]/)[0]}") — accept only flips Proposed\n` };
  if (!gitOk(root, ["rev-parse", "--is-inside-work-tree"])) return { code: 1, err: `faff prdr accept: not a git work tree — accept is a git gesture\n` };
  const curBranch = gitOut(root, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
  if (!curBranch) return { code: 1, err: `faff prdr accept: HEAD is detached — no branch to restore or to carry the commit\n` };

  if (actor === "loop") {
    if (!admitVerdictJson) return { code: 2, err: `faff prdr accept: --actor loop requires --admit-verdict '<json>'\n` };
    let parsed; try { parsed = JSON.parse(admitVerdictJson); } catch { return { code: 2, err: `faff prdr accept: --admit-verdict is not valid JSON\n` }; }
    const sc = schemaCheck(parsed, "prdr-admission");
    if (sc) return { code: 2, err: `faff prdr accept: --admit-verdict fails prdr-admission schema: ${sc}\n` };
    if (parsed.disposition !== "admit") return { code: 1, err: `faff prdr accept: --admit-verdict disposition is "${parsed.disposition}", not "admit" — the loop may only accept an admitted PRDR\n` };
  }

  const filePath = path.join(dir, rec.file);
  const base = noBranch ? curBranch : resolveDefaultBase(root);
  const prefix = (cfg && cfg["prdr.accept_branch_prefix"]) || DEFAULTS["prdr.accept_branch_prefix"];
  const landing = `${prefix}${rec.num}-${adrSlug(rec.title || rec.slug || "prdr")}`;

  // --- branch setup (skipped for --no-branch): NOTHING is mutated until a switch succeeds ---
  if (!noBranch) {
    if (gitOut(root, ["diff", "--cached", "--name-only"])) return { code: 1, err: `faff prdr accept: the index has staged changes — commit or reset them first (accept must not smuggle unrelated work)\n` };
    if (gitOk(root, ["show-ref", "--verify", "--quiet", `refs/heads/${landing}`])) return { code: 1, err: `faff prdr accept: landing branch "${landing}" already exists — delete it or use --no-branch\n` };
    const sw = git(root, ["switch", "-c", landing, base]);
    if (sw.status !== 0) return { code: 1, err: `faff prdr accept: could not create landing branch "${landing}" off "${base}" (nothing mutated): ${(sw.stderr || "").trim()}\n` };
  }

  // --- the mutation, strictly AFTER a successful switch — on the landing branch, never the original ---
  const orig = fs.readFileSync(filePath, "utf8");
  const restore = (extra) => {  // full rollback: unstage, restore file content, restore branch, drop landing
    try { git(root, ["reset", "-q"]); } catch {}          // unstage (never `git checkout -- file`, which restores the staged Accepted copy)
    try { fs.writeFileSync(filePath, orig); } catch {}     // content back to Proposed
    if (!noBranch) { git(root, ["switch", curBranch]); git(root, ["branch", "-D", landing]); }
    return extra;
  };
  fs.writeFileSync(filePath, orig.replace(/^([\s>*-]*\*{0,2}Status[ \t*]*:[ \t*]*).*$/mi, "$1Accepted"));
  const relPath = path.relative(root, filePath) || rec.file;
  const add = git(root, ["add", "--", relPath]);
  if (add.status !== 0) return { code: 1, ...restore({ err: `faff prdr accept: git add failed (rolled back — Status still Proposed): ${(add.stderr || "").trim()}\n` }) };
  const commit = git(root, ["commit", "-m", `docs(prdr): accept PRDR-${rec.num} — ${rec.title || rec.slug}`]);
  if (commit.status !== 0) return { code: 1, ...restore({ err: `faff prdr accept: git commit failed (rolled back — Status still Proposed): ${(commit.stderr || "").trim()}\n` }) };

  // --- success: return to the original branch (the landing branch holds the commit) ---
  let warn = "";
  if (!noBranch) { const back = git(root, ["switch", curBranch]); if (back.status !== 0) warn = `warning: commit landed on "${landing}" but could not switch back to "${curBranch}" — run: git switch ${curBranch}\n`; }
  return { code: 0, out: JSON.stringify({ file: filePath, branch: noBranch ? curBranch : landing, base }) + "\n", err: warn };
}

// === FAFF-875: `faff prdr land --local` — land an Accepted doc-only PRDR onto `main` in a
// no-remote repo. A sibling landing gate to `merge-gate --local` (D1: never an overload of it) —
// narrower (doc-only, PRDR-shaped preconditions), reusing the same ff-only base-advance
// primitive (`landBaseFfOnly`, extracted out of merge-gate.js) rather than forking it. ===

// D3.3 — segment-anchored containment: every path the land would introduce must stay wholly
// under the configured PRDR directory. `prefix` is ALREADY trailing-slash-stripped
// (resolvePrdrDocsPath's own contract). Deliberately NOT a bare `startsWith(prefix)` — that
// would admit a sibling-prefix escape like `records/prdr-notes/evil.js` (the round-1 review's
// infosec finding); a segment boundary (`prefix + "/"`) plus a traversal-segment guard is the
// precedent `deriveAnchorDirs` (governance-check.js) already established for the same shape of
// problem. `f === prefix` (a path equal to the directory itself, no separator) also passes, per
// the spec's own predicate — an edge case no real `git diff --name-only` row produces (that
// command never emits a bare directory path) but harmless to admit.
function landPathAllowed(f, prefix) {
  if (typeof f !== "string" || !f) return false;
  if (f !== prefix && !f.startsWith(prefix + "/")) return false;
  return f.split("/").every((seg) => seg !== "." && seg !== ".." && seg !== "");
}

// D3.4 — candidate validation runs against the LANDING TREE (the state `main` would have once
// landed), never the current filesystem (which, in the common single-worktree flow, still shows
// the base copy — still Proposed, since `accept` only ever touches the landing branch). Follows
// the post-merge.js `git worktree add --detach` precedent: materialise `ref` into a throwaway
// detached worktree, run the existing FAFF-463 validators (`prdrValidate` + `prdrGitTier`)
// against THAT tree, then always clean up (a stray worktree entry is the one failure mode the
// `finally` exists to prevent). Returns a flat problems[] (empty ⟹ clean).
function landCandidateProblems(root, ref) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "faff-prdr-land-"));
  try {
    const added = spawnSync("git", ["worktree", "add", "--detach", tmp, ref], { cwd: root, encoding: "utf8" });
    if (added.status !== 0) return [`could not materialise the candidate tree at ${ref}: ${((added.stderr || "") + (added.stdout || "")).trim().slice(-300)}`];
    const candidateCfg = loadConfig(tmp)[0];
    const candidateDir = prdrDir(tmp);
    const problems = prdrValidate(candidateDir);
    const { fails } = prdrGitTier(candidateDir, tmp, candidateCfg);
    return problems.concat(fails);
  } finally {
    spawnSync("git", ["worktree", "remove", "--force", tmp], { cwd: root, encoding: "utf8" });
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* best effort */ }
  }
}

// The full `land` procedure (D2–D6), kept as its own function (mirrors `prdrAccept`'s shape) so
// `cmdPrdr`'s `land` branch stays a thin flag-parse + dispatch, and so tests can drive it
// directly without shelling the CLI. Returns { code, out?, err? } — `out` is the D5 JSON record
// on success (always emitted, `--json` or not — the auditable landing record, per spec D5).
function prdrLand(dir, root, number, { baseFlag, prdGoalsRaw, runDir, issue, cfg } = {}) {
  // D2.1 — no-remote gate (indeterminate fails toward "has a remote", fail-closed).
  const remoteEmpty = gitRemoteEmpty(root);
  if (remoteEmpty !== true) {
    return { code: 2, err: "faff prdr land --local: repo has a remote (or its remote-state is indeterminate) — land an Accepted PRDR via the forge PR path\n" };
  }

  const d = String(number || "").match(/^(\d{1,4})/);
  const num = d ? d[1].padStart(4, "0") : null;
  if (!num) return { code: 2, err: `faff prdr land: invalid PRDR number "${number}"\n` };

  // D2.3 — the landing branch must exist and be one `faff prdr accept` produced. Discovered by
  // NUMBER-PREFIXED GLOB on refs/heads (`git for-each-ref`), never by recomputing the expected
  // branch name from a title read out of the WORKING TREE: `accept`'s landing branch is created
  // off `base` at accept-time and can carry the PRDR record as its OWN first-ever commit — when
  // the record was authored but never committed to base (the exact "stranded, coverage reads
  // 0/5" repro this ticket exists to fix), `accept`'s closing `git switch <curBranch>` makes git
  // remove that now-tracked-only-on-landing file from the base worktree entirely, so a
  // filesystem read here would find nothing to land. The glob needs no title at all.
  const branchPrefix = (cfg && cfg["prdr.accept_branch_prefix"]) || DEFAULTS["prdr.accept_branch_prefix"];
  const refOut = gitOut(root, ["for-each-ref", "--format=%(refname:short)", `refs/heads/${branchPrefix}${num}-*`]);
  const landingCandidates = (refOut || "").split("\n").map((s) => s.trim()).filter(Boolean);
  if (landingCandidates.length === 0) {
    return { code: 1, err: `faff prdr land: no landing branch matching "${branchPrefix}${num}-*" — land only advances a branch created by \`faff prdr accept\`\n` };
  }
  if (landingCandidates.length > 1) {
    return { code: 1, err: `faff prdr land: ambiguous — multiple landing branches match "${branchPrefix}${num}-*": ${landingCandidates.join(", ")}\n` };
  }
  const landing = landingCandidates[0];

  // D2.2 — the record + its Status are read from the LANDING BRANCH TIP's own tree (`git
  // ls-tree` + `git show`), never the base/working-tree copy — again so an absent-from-base
  // record still lands correctly.
  const prdrPrefix = resolvePrdrDocsPath(root, cfg, false); // trailing slash already stripped
  const lsOut = gitOut(root, ["ls-tree", "-r", "--name-only", landing, "--", prdrPrefix]);
  const landingFiles = (lsOut || "").split("\n").map((s) => s.trim()).filter(Boolean);
  const matchPath = landingFiles.find((f) => PRDR_FILE_RE.test(path.basename(f)) && path.basename(f).startsWith(`${num}-`));
  if (!matchPath) {
    return { code: 1, err: `faff prdr land: landing branch "${landing}" carries no PRDR-${num} record under ${prdrPrefix}\n` };
  }
  const tipText = gitOut(root, ["show", `${landing}:${matchPath}`]);
  if (tipText == null) return { code: 1, err: `faff prdr land: cannot read ${matchPath} at ${landing}\n` };
  const rec = parsePrdrRecord(path.basename(matchPath), tipText);
  if (!rec) return { code: 1, err: `faff prdr land: ${matchPath} at ${landing} does not parse as a PRDR record\n` };
  const tipStatus = rec.status || "";
  if (!/^Accepted/i.test(tipStatus)) {
    return { code: 1, err: `faff prdr land: PRDR-${num} Status at ${landing} is "${tipStatus.split(/[ (.]/)[0] || "?"}", not Accepted — land only ratifies an Accepted record\n` };
  }

  // Resolve the LOCAL base branch — the git-only resolver merge-gate --local itself uses (parity).
  const base = resolveLocalBase(root, baseFlag);
  if (!base) return { code: 2, err: "faff prdr land --local: cannot resolve a local base branch (no --base, and neither main nor master exists locally)\n" };
  if (base === landing) return { code: 2, err: `faff prdr land: base and landing branch are the same ref (${base}) — nothing to land\n` };

  const baseShaBefore = gitOut(root, ["rev-parse", base]);
  const tipSha = gitOut(root, ["rev-parse", landing]);
  if (!baseShaBefore || !tipSha) return { code: 1, err: "faff prdr land: cannot resolve base/landing branch tips\n" };

  // D3.2 — fast-forward descendant (rebase-first if base moved; non-ff is out of scope).
  if (!gitOk(root, ["merge-base", "--is-ancestor", base, landing])) {
    return { code: 1, err: `faff prdr land: "${landing}" is not a fast-forward descendant of "${base}" — rebase the accept branch onto ${base} first (ff-only)\n` };
  }

  // D3.3 — every changed path stays wholly under the configured PRDR directory (segment-anchored).
  // (`prdrPrefix` was already resolved above for the D2.2 ls-tree scope — reused verbatim.)
  const changedRaw = gitOut(root, ["diff", "--name-only", base, landing]);
  const changed = (changedRaw || "").split("\n").map((s) => s.trim()).filter(Boolean);
  for (const f of changed) {
    if (!landPathAllowed(f, prdrPrefix)) {
      return { code: 1, err: `faff prdr land refuses: ${f} is outside the PRDR directory ${prdrPrefix} (doc-only landing only)\n` };
    }
  }

  // D3.4 — candidate validation against the landing tree (never the stale working copy).
  const candidateProblems = landCandidateProblems(root, landing);
  if (candidateProblems.length) {
    return { code: 1, err: candidateProblems.map((p) => `FAIL  ${p}`).join("\n") + "\n" };
  }

  // D4 — atomic ff-only advance, shared with `merge-gate --local`. `allowInPlace: true` arms
  // Case C (the ordinary git-only single-worktree PRDR flow: `accept` switched back to base, so
  // the invoking worktree normally sits ON base already) — see landBaseFfOnly's header comment
  // for why merge-gate --local itself never sets this.
  const adv = landBaseFfOnly({ cwd: root, base, tipSha, baseShaBefore, allowInPlace: true, retryHint: `faff prdr land --local ${rec.num}` });
  if (!adv.ok) return { code: 1, err: `faff prdr land: ${adv.blocker}\n` };

  // D6 — recompute coverage from the UPDATED base. The ff-only advance means the new base tip IS
  // the landing tip; read live PRDRs from the filesystem when the invoking worktree itself now
  // reflects that tip (Case C — the common flow), else ref-pinned (Case A/B, where the invoking
  // worktree's own checkout was never touched — see listPrdrsAtRef's header comment).
  const newBaseSha = tipSha;
  const selfNowBranch = gitOut(root, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
  const rawLive = selfNowBranch === base ? listPrdrs(dir) : listPrdrsAtRef(root, dir, newBaseSha);
  const livePrdrs = rawLive.filter((p) => !recordSupersededBy(p.status, "PRDR"))
    .map((p) => ({ id: p.num, prd_goals: p.prd_goals, prd_goal: p.prd_goal, dod_verdict: p.dod_verdict }));

  let prdGoals = [];
  if (prdGoalsRaw != null) {
    try { prdGoals = JSON.parse(prdGoalsRaw); } catch (e) { return { code: 2, err: `faff prdr land: --prd-goals is not valid JSON: ${e.message}\n` }; }
    if (!Array.isArray(prdGoals)) return { code: 2, err: "faff prdr land: --prd-goals must be a JSON array of strings\n" };
  }
  const coverage = computePrdCoverageVerdict({ prdGoals, livePrdrs });

  const result = { prdr: rec.num, file: rec.file, base, old_base_sha: baseShaBefore, new_base_sha: newBaseSha, landed: true, coverage };

  // D5 — persist the landing record when a run dir is supplied; the stdout JSON is always the
  // load-bearing record either way (the spec's own punt on the exact persisted-record path).
  let warn = "";
  if (runDir && issue) {
    try {
      const outDir = path.join(runDir, issue);
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(path.join(outDir, `prdr-landing-${rec.num}.json`), JSON.stringify(result, null, 2) + "\n");
    } catch (e) { warn = `warning: could not persist landing record: ${e.message}\n`; }
  }

  return { code: 0, out: JSON.stringify(result) + "\n", err: warn };
}

// Merge-time collision repair — port of adrRenumber for PRDR (uses the shared renumberRefsTo).
// selector = a filename or a bare number (a DUPLICATED bare number is rejected — pass the filename);
// target = a 1–4 digit number or "next". Renames the file, fixes the heading, rewrites in-ref-scope
// back-refs, re-validates. git-agnostic (pure fs; the caller stages the rename).
function prdrRenumber(dir, root, selector, target, refScopeArg) {
  if (!selector || !target) return { code: 2, err: `usage: faff prdr renumber <file-or-number> --to next|<NNNN> [--ref-scope <scope>]\n` };
  if (target !== "next" && !/^\d{1,4}$/.test(String(target))) return { code: 2, err: `faff prdr renumber: --to must be "next" or a 1–4 digit number (got ${JSON.stringify(target)})\n` }; // mirror adrRenumber's target guard
  const prdrs = listPrdrs(dir);
  let rec;
  if (/^\d{1,4}$/.test(String(selector))) {
    const num = String(selector).padStart(4, "0");
    const hits = prdrs.filter((a) => a.num === num);
    if (hits.length > 1) return { code: 2, err: `faff prdr renumber: bare number ${num} is ambiguous (${hits.length} files) — pass the filename\n` };
    rec = hits[0];
  } else {
    const base = path.basename(String(selector));
    rec = prdrs.find((a) => a.file === base);
  }
  if (!rec) return { code: 1, err: `faff prdr renumber: no PRDR matching "${selector}" in ${path.relative(root, dir) || dir}\n` };
  const newNum = target === "next" ? prdrNextNumber(dir) : String(target).padStart(4, "0");
  if (newNum === rec.num) return { code: 0, out: `${rec.file} (no-op — already ${newNum})\n` };
  if (prdrs.some((a) => a.num === newNum)) return { code: 1, err: `faff prdr renumber: target ${newNum} is already occupied — pick a free slot or use --to next\n` };
  const oldPath = path.join(dir, rec.file);
  const newFile = `${newNum}-${rec.file.replace(/^\d{1,4}-/, "")}`;
  const newPath = path.join(dir, newFile);
  if (fs.existsSync(newPath)) return { code: 1, err: `faff prdr renumber: ${newFile} already exists\n` };
  // Fix the heading number in the moved file's own text.
  let text = fs.readFileSync(oldPath, "utf8").replace(/^(#\s*PRDR\s+)\d+(\s*[—\-])/mi, `$1${newNum}$2`);
  fs.writeFileSync(oldPath, text);
  fs.renameSync(oldPath, newPath);
  // Rewrite canonical supersession back-refs pointing at oldNum within the ref-scope (default: all PRDRs).
  const scope = refScopeArg ? refScopeArg.split(/\s+/).filter(Boolean).map((s) => path.basename(s)) : null;
  for (const a of listPrdrs(dir)) {
    if (scope && !scope.includes(a.file)) continue;
    const p = path.join(dir, a.file);
    const before = fs.readFileSync(p, "utf8");
    const after = renumberRefsTo(before, rec.num, newNum, "PRDR");
    if (after !== before) fs.writeFileSync(p, after);
  }
  const problems = prdrValidate(dir);
  if (problems.length) return { code: 1, err: `faff prdr renumber: tree does not re-validate after renumber:\n${problems.map((p) => "  FAIL " + p).join("\n")}\n` };
  return { code: 0, out: `${rec.file} → ${newFile}\n` };
}

function cmdPrdr(args) {
  const parsed = parseArgs(args, PRDR_SPEC);
  if (parsed.errors.length) return usageError(parsed.errors, "usage: faff prdr <path|new|supersede|renumber|validate|list|admit|yagni|...> [selector] [flags]");
  const get = (f) => (parsed.values[f] === undefined ? null : parsed.values[f]);
  const action = args[0];
  if (action !== "yagni" && get("--cited-goals") !== null) {
    process.stderr.write("faff prdr: --cited-goals is only valid for yagni\n");
    return 2;
  }
  const root = get("--root") || findRoot();
  const dir = prdrDir(root);

  if (action === "path") {
    // No arg → the resolved docs/prdr directory; <number> → that record's file path.
    const tok = (args[1] && !args[1].startsWith("--")) ? args[1] : null;
    if (!tok) { process.stdout.write(dir + "\n"); return 0; }
    const d = String(tok).match(/^(\d{1,4})/);
    const rec = d ? listPrdrs(dir).find((a) => a.num === d[1].padStart(4, "0")) : null;
    if (!rec) { process.stderr.write(`faff prdr path: no PRDR matching "${tok}" in ${path.relative(root, dir) || dir}\n`); return 1; }
    process.stdout.write(path.join(dir, rec.file) + "\n");
    return 0;
  }

  if (action === "list") {
    let prdrs = listPrdrs(dir);
    const container = get("--container");
    if (container) prdrs = prdrs.filter((p) => p.container && adrSlug(p.container) === adrSlug(container));
    if (args.includes("--live")) prdrs = prdrs.filter((p) => !recordSupersededBy(p.status, "PRDR"));
    if (args.includes("--json")) {
      console.log(JSON.stringify(prdrs.map(({ number, num, title, container, prd_goals, prd_goal, status, provenance, date, file }) =>
        ({ number, id: num, title, container, prd_goals, prd_goal, status, provenance, date, file })), null, 2));
    } else if (!prdrs.length) {
      console.log(`No PRDRs in ${path.relative(root, dir) || dir}.`);
    } else {
      for (const p of prdrs) console.log(`${p.num}  ${p.title || p.slug}  [${(p.status || "?").split(/[ (.]/)[0]}]  ${p.provenance || "?"}  ${p.container || ""}`.trimEnd());
    }
    return 0;
  }

  if (action === "validate") {
    const problems = prdrValidate(dir);
    const { fails, notes } = prdrGitTier(dir, root, loadConfig(root)[0]); // FAFF-463: git-awareness tier
    const allFails = problems.concat(fails);
    if (!allFails.length) { console.log(`OK — ${listPrdrs(dir).length} PRDR(s) in ${path.relative(root, dir) || dir} valid.`); for (const n of notes) console.log(`NOTE  ${n}`); return 0; }
    for (const p of allFails) console.log(`FAIL  ${p}`);
    for (const n of notes) console.log(`NOTE  ${n}`);
    return 1;
  }

  if (action === "accept") {
    const number = (args[1] && !args[1].startsWith("--")) ? args[1] : null;
    if (!number) { process.stderr.write("faff prdr accept: <number> is required\n"); return 2; }
    const actor = get("--actor") || "human";
    if (!["human", "loop"].includes(actor)) { process.stderr.write("faff prdr accept: --actor must be human|loop\n"); return 2; }
    const r = prdrAccept(dir, root, number, {
      actor, admitVerdictJson: get("--admit-verdict"),
      noBranch: args.includes("--no-branch"), cfg: loadConfig(root)[0],
    });
    if (r.out) process.stdout.write(r.out);
    if (r.err) process.stderr.write(r.err);
    return r.code;
  }

  if (action === "renumber") {
    const selector = (args[1] && !args[1].startsWith("--")) ? args[1] : null;
    const r = prdrRenumber(dir, root, selector, get("--to"), get("--ref-scope"));
    if (r.out) process.stdout.write(r.out);
    if (r.err) process.stderr.write(r.err);
    return r.code;
  }

  if (action === "new") {
    const title = (args[1] && !args[1].startsWith("--")) ? args[1] : null;
    const container = get("--container");
    const prdGoal = get("--prd-goal");
    if (!title) { process.stderr.write("faff prdr new: <title> is required\n"); return 2; }
    // FAFF-856 — --prd-goals is an explicit JSON-array set (parity with the coverage/yagni/distance
    // guards: same parse-then-array-shape check, same exit 2, only the verb name differs in stderr).
    // The comma can no longer double as the author's separator, so this is the multi-goal input path.
    let prdGoals = null;
    const goalsRaw = get("--prd-goals");
    if (goalsRaw != null) {
      try { prdGoals = JSON.parse(goalsRaw); } catch (e) { process.stderr.write(`faff prdr new: --prd-goals is not valid JSON: ${e.message}\n`); return 2; }
      if (!Array.isArray(prdGoals)) { process.stderr.write("faff prdr new: --prd-goals must be a JSON array of strings\n"); return 2; }
    }
    const reqErr = requireFlags(parsed.values, PRDR_SURFACE.subcommands.new, "prdr", "new");
    if (reqErr) { process.stderr.write(reqErr + "\n"); return 2; }
    // --prd-goal / --prd-goals: one-of (mechanical required_flags only covers --container now — a
    // record needs SOME goal citation, from either input, but not necessarily both).
    if (prdGoals == null && !prdGoal) { process.stderr.write("faff prdr new: --prd-goal or --prd-goals is required\n"); return 2; }
    const provenance = get("--provenance");
    if (provenance && !PRDR_PROVENANCES.includes(provenance)) { process.stderr.write(`faff prdr new: --provenance must be one of ${PRDR_PROVENANCES.join("|")}\n`); return 2; }
    const date = get("--date") || new Date().toISOString().slice(0, 10);
    const num = prdrNextNumber(dir);
    const file = `${num}-${adrSlug(title)}.md`;
    const full = path.join(dir, file);
    if (fs.existsSync(full)) { process.stderr.write(`faff prdr new: ${file} already exists — never overwrite (append-only)\n`); return 1; }
    fs.mkdirSync(dir, { recursive: true });
    // provenance default = human (fail-safe: the harder-to-supersede tier; the loop passes --provenance loop).
    // --prd-goals (an explicit set) takes precedence when both are given; prdrTemplate JSON-stringifies
    // an array directly and normalizes a single --prd-goal string to a one-element array.
    fs.writeFileSync(full, prdrTemplate({ num, title, date, container, prdGoal: prdGoals != null ? prdGoals : prdGoal, provenance: provenance || "human", status: get("--status") }));
    process.stdout.write(full + "\n");   // stdout = path ONLY (parity with `adr new`/`prd new`)
    return 0;
  }

  if (action === "supersede") {
    // Pure mechanical linker — the SHARED writer, prefix "PRDR" (mirror `adr supersede` exactly;
    // NO actor/authority concept — that is FAFF-255's gate, P1).
    const reqErr = requireFlags(parsed.values, PRDR_SURFACE.subcommands.supersede, "prdr", "supersede");
    if (reqErr) { process.stderr.write(reqErr + "\n"); return 2; }
    const r = recordSupersede(dir, root, listPrdrs(dir), args[1], get("--by"), "PRDR");
    if (r.out) process.stdout.write(r.out);
    if (r.err) process.stderr.write(r.err);
    return r.code;
  }

  if (action === "admit") {
    // The two-gate admission gate (FAFF-255). Pure — no tracker/network call (parity with `faff next`):
    // the agent maps the move's state onto these closed-vocabulary flags. <prdr> is accepted for the
    // human-readable echo / lineage label; the verdict itself is a pure function of the flags.
    const actor = get("--actor");
    if (!PRDR_ACTORS.includes(actor)) { process.stderr.write("faff prdr admit: --actor must be loop|human\n"); return 2; }
    const sup = get("--supersedes-provenance");
    if (!PRDR_SUPERSEDES.includes(sup)) { process.stderr.write("faff prdr admit: --supersedes-provenance must be human|loop|none\n"); return 2; }
    const cfg = loadConfig(root)[0];
    const tmRaw = get("--thrash-max") ?? dig(cfg, "prdr.thrash_max") ?? DEFAULTS["prdr.thrash_max"];
    const thrashMax = parseInt(tmRaw, 10);
    // thrash_max + lineage are COUNTS — a negative is nonsensical and would breach the ratchet at
    // lineage 0 (lineage >= negative is always true), spuriously rejecting every admit. Reject it.
    if (!Number.isInteger(thrashMax) || thrashMax < 0) { process.stderr.write(`faff prdr admit: thrash_max "${tmRaw}" must be a non-negative integer\n`); return 2; }
    const lsRaw = get("--lineage-supersessions");
    const lineageSupersessions = lsRaw != null ? parseInt(lsRaw, 10) : 0;
    if (!Number.isInteger(lineageSupersessions) || lineageSupersessions < 0) { process.stderr.write(`faff prdr admit: --lineage-supersessions "${lsRaw}" must be a non-negative integer\n`); return 2; }
    let upper = null, lower = null;
    const upRaw = get("--upper");
    if (upRaw != null) { try { upper = JSON.parse(upRaw); } catch (e) { process.stderr.write(`faff prdr admit: --upper is not valid JSON: ${e.message}\n`); return 2; } }
    const loRaw = get("--lower");
    if (loRaw != null) { try { lower = JSON.parse(loRaw); } catch (e) { process.stderr.write(`faff prdr admit: --lower is not valid JSON: ${e.message}\n`); return 2; } }
    const verdict = computePrdrAdmissionVerdict({
      actor, supersedesProvenance: sup,
      self: args.includes("--self"),
      newCapability: args.includes("--new-capability"),
      dropsLastGoal: args.includes("--drops-last-goal"),
      lineageSupersessions, thrashMax, upper, lower,
    });
    // Belt-and-braces: the produced verdict must itself conform to the prdr-admission contract schema.
    const schemaErr = schemaCheck(verdict, "prdr-admission");
    if (schemaErr) { process.stderr.write(`faff prdr admit: ${schemaErr}\n`); return 2; }
    process.stdout.write(JSON.stringify(verdict) + "\n");
    return 0;   // report-only (parity with `faff next`): the disposition is in the payload, never the exit code
  }

  if (action === "yagni") {
    // The UPPER (YAGNI) gate producer (FAFF-256). Pure — no tracker/network call (parity with `admit`):
    // the agent maps the trace + the two slot results onto these closed-vocabulary flags. <prdr> is
    // accepted for the human-readable echo; the verdict is a pure function of the flags. Emits 255's
    // `upper` shape (admit, reason) plus the audit trail; feed it to `faff prdr admit --upper`.
    const prdGoal = get("--prd-goal");
    const citedRaw = get("--cited-goals");
    let citedGoals;
    if (citedRaw !== null) {
      if (prdGoal !== null) {
        process.stderr.write("faff prdr yagni: supply either --cited-goals or --prd-goal\n");
        return 2;
      }
      try {
        citedGoals = JSON.parse(citedRaw);
      } catch (error) {
        process.stderr.write(`faff prdr yagni: --cited-goals is not valid JSON: ${error.message}\n`);
        return 2;
      }
      if (!Array.isArray(citedGoals) || !citedGoals.every(goal => typeof goal === "string" && goal.trim() !== "")) {
        process.stderr.write("faff prdr yagni: --cited-goals must be a JSON array of nonempty goal strings\n");
        return 2;
      }
    }
    let prdGoals = [];
    const goalsRaw = get("--prd-goals");
    if (goalsRaw != null) {
      try { prdGoals = JSON.parse(goalsRaw); } catch (e) { process.stderr.write(`faff prdr yagni: --prd-goals is not valid JSON: ${e.message}\n`); return 2; }
      if (!Array.isArray(prdGoals)) { process.stderr.write("faff prdr yagni: --prd-goals must be a JSON array of strings\n"); return 2; }
    }
    const proposalVerdict = get("--proposal");
    if (proposalVerdict != null && !PRDR_YAGNI_PROPOSAL_VERDICTS.includes(proposalVerdict)) {
      process.stderr.write("faff prdr yagni: --proposal must be admit|reject\n"); return 2;
    }
    const challenge = get("--challenge");
    if (challenge != null && challenge !== "survived" && challenge !== "overturned") {
      process.stderr.write("faff prdr yagni: --challenge must be survived|overturned (omit when Phase 2 did not conclude)\n"); return 2;
    }
    // FAFF-815 — V (the DoD-covered goal set); absent ⇒ [] ⇒ byte-identical to pre-815 (over_scope/under_cited false).
    let dodCovers = [];
    const dcRaw = get("--dod-covers");
    if (dcRaw != null) {
      try { dodCovers = JSON.parse(dcRaw); } catch (e) { process.stderr.write(`faff prdr yagni: --dod-covers is not valid JSON: ${e.message}\n`); return 2; }
      if (!Array.isArray(dodCovers)) { process.stderr.write("faff prdr yagni: --dod-covers must be a JSON array of strings\n"); return 2; }
    }
    // FAFF-815 (Q7) — the closed-vocab overturn ground; absent ⇒ producer defaults to "other" (fail-safe).
    const challengeGround = get("--challenge-ground");
    if (challengeGround != null && !PRDR_YAGNI_CHALLENGE_GROUNDS.includes(challengeGround)) {
      process.stderr.write(`faff prdr yagni: --challenge-ground must be one of ${PRDR_YAGNI_CHALLENGE_GROUNDS.join("|")}\n`); return 2;
    }
    const verdict = computePrdrYagniVerdict({
      prdGoal, citedGoals, prdGoals, dodCovers, challengeGround,
      proposalVerdict, proposalReason: get("--proposal-reason"),
      servesGoal: args.includes("--serves-goal"), withinScope: args.includes("--within-scope"),
      challenge, challengeReason: get("--challenge-reason"),
      groundingPresent: args.includes("--grounding-present"),
    });
    // Belt-and-braces: the produced verdict must itself conform to the prdr-yagni contract schema.
    const schemaErr = schemaCheck(verdict, "prdr-yagni");
    if (schemaErr) { process.stderr.write(`faff prdr yagni: ${schemaErr}\n`); return 2; }
    process.stdout.write(JSON.stringify(verdict) + "\n");
    return 0;   // report-only (parity with `admit`): the verdict is in the payload, never the exit code
  }

  if (action === "coverage") {
    // The LOWER (coverage) gate + `prd-satisfied` roll-up producer (FAFF-257). Pure — no tracker/network
    // call (parity with `admit` / `yagni`): the agent maps the PRD's declared goals + the live-PRDR set
    // (and FAFF-34's per-PRDR DoD verdicts, when the evaluator exists) onto these closed-vocabulary flags.
    // Emits 255's `lower` shape at the top level ({covered, uncovered_goals} — feed to `prdr admit --lower`)
    // plus the `prd-satisfied` roll-up; pipe the block to `faff contract prd-coverage`.
    let prdGoals = [];
    const goalsRaw = get("--prd-goals");
    if (goalsRaw != null) {
      try { prdGoals = JSON.parse(goalsRaw); } catch (e) { process.stderr.write(`faff prdr coverage: --prd-goals is not valid JSON: ${e.message}\n`); return 2; }
      if (!Array.isArray(prdGoals)) { process.stderr.write("faff prdr coverage: --prd-goals must be a JSON array of strings\n"); return 2; }
    }
    // livePrdrs: the live (non-superseded) PRDR set — each { id, prd_goal, dod_verdict? }. Either pass it
    // directly via --live-prdrs (pure; e.g. from `prdr list --live --json`), or omit it to let the
    // producer read the live PRDRs from docs/prdr itself (the static coverage convenience).
    let livePrdrs = null;
    const liveRaw = get("--live-prdrs");
    if (liveRaw != null) {
      try { livePrdrs = JSON.parse(liveRaw); } catch (e) { process.stderr.write(`faff prdr coverage: --live-prdrs is not valid JSON: ${e.message}\n`); return 2; }
      if (!Array.isArray(livePrdrs)) { process.stderr.write("faff prdr coverage: --live-prdrs must be a JSON array of objects\n"); return 2; }
    } else {
      // Read live PRDRs from docs/prdr (no network — filesystem only, still pure of side effects).
      let prdrs = listPrdrs(dir).filter((p) => !recordSupersededBy(p.status, "PRDR"));
      const container = get("--container");
      if (container) prdrs = prdrs.filter((p) => p.container && adrSlug(p.container) === adrSlug(container));
      // FAFF-815 — carry the plural cited set so coverage unions it (prd_goal kept for legacy readers).
      livePrdrs = prdrs.map((p) => ({ id: p.num, prd_goals: p.prd_goals, prd_goal: p.prd_goal, dod_verdict: p.dod_verdict }));
    }
    // --dod-verdicts: optional FAFF-34 verdict map { "<prdr-id>": "met"|... }, merged onto livePrdrs by id.
    // Absent ⇒ every DoD unverified ⇒ conservatively not-met (the unbuilt-evaluator default).
    const dvRaw = get("--dod-verdicts");
    if (dvRaw != null) {
      let dodVerdicts;
      try { dodVerdicts = JSON.parse(dvRaw); } catch (e) { process.stderr.write(`faff prdr coverage: --dod-verdicts is not valid JSON: ${e.message}\n`); return 2; }
      if (dodVerdicts === null || typeof dodVerdicts !== "object" || Array.isArray(dodVerdicts)) { process.stderr.write("faff prdr coverage: --dod-verdicts must be a JSON object { prdr-id: verdict }\n"); return 2; }
      livePrdrs = livePrdrs.map((p) => (p && typeof p === "object" && !Array.isArray(p) && p.dod_verdict === undefined && p.id != null && Object.prototype.hasOwnProperty.call(dodVerdicts, p.id)) ? { ...p, dod_verdict: dodVerdicts[p.id] } : p);
    }
    const verdict = computePrdCoverageVerdict({ prdGoals, livePrdrs });
    // Belt-and-braces: the produced verdict must itself conform to the prd-coverage contract schema.
    const schemaErr = schemaCheck(verdict, "prd-coverage");
    if (schemaErr) { process.stderr.write(`faff prdr coverage: ${schemaErr}\n`); return 2; }
    process.stdout.write(JSON.stringify(verdict) + "\n");
    return 0;   // report-only (parity with `admit`/`yagni`): the verdict is in the payload, never the exit code
  }

  if (action === "distance") {
    // The PRD-satisfaction-greedy drain-ordering PRODUCER (FAFF-535). Pure — no tracker/network call
    // (parity with `coverage`): the agent maps the PRD's declared goals + the live-PRDR set (and FAFF-34's
    // per-PRDR DoD verdicts, when the evaluator exists) onto these closed-vocabulary flags. Flag-for-flag
    // mirror of `coverage`; emits the per-sibling distance-class ladder for the methodology to compose as a
    // within-band ordering tiebreaker. Not gate-consumed; pipe the block to `faff contract prd-distance`.
    let prdGoals = [];
    const goalsRaw = get("--prd-goals");
    if (goalsRaw != null) {
      try { prdGoals = JSON.parse(goalsRaw); } catch (e) { process.stderr.write(`faff prdr distance: --prd-goals is not valid JSON: ${e.message}\n`); return 2; }
      if (!Array.isArray(prdGoals)) { process.stderr.write("faff prdr distance: --prd-goals must be a JSON array of strings\n"); return 2; }
    }
    let livePrdrs = null;
    const liveRaw = get("--live-prdrs");
    if (liveRaw != null) {
      try { livePrdrs = JSON.parse(liveRaw); } catch (e) { process.stderr.write(`faff prdr distance: --live-prdrs is not valid JSON: ${e.message}\n`); return 2; }
      if (!Array.isArray(livePrdrs)) { process.stderr.write("faff prdr distance: --live-prdrs must be a JSON array of objects\n"); return 2; }
    } else {
      // Read live PRDRs from docs/prdr (no network — filesystem only, still pure of side effects).
      // NB: unlike `coverage`, distance CARRIES `container` (the Entry record mandates it for the
      // methodology's issue↔sibling slug-match) — do not drop it here.
      let prdrs = listPrdrs(dir).filter((p) => !recordSupersededBy(p.status, "PRDR"));
      const container = get("--container");
      if (container) prdrs = prdrs.filter((p) => p.container && adrSlug(p.container) === adrSlug(container));
      livePrdrs = prdrs.map((p) => ({ id: p.num, prd_goal: p.prd_goal, container: p.container, dod_verdict: p.dod_verdict }));
    }
    // --dod-verdicts: optional FAFF-34 verdict map { "<prdr-id>": "met"|... }, merged onto livePrdrs by id.
    const dvRaw = get("--dod-verdicts");
    if (dvRaw != null) {
      let dodVerdicts;
      try { dodVerdicts = JSON.parse(dvRaw); } catch (e) { process.stderr.write(`faff prdr distance: --dod-verdicts is not valid JSON: ${e.message}\n`); return 2; }
      if (dodVerdicts === null || typeof dodVerdicts !== "object" || Array.isArray(dodVerdicts)) { process.stderr.write("faff prdr distance: --dod-verdicts must be a JSON object { prdr-id: verdict }\n"); return 2; }
      livePrdrs = livePrdrs.map((p) => (p && typeof p === "object" && !Array.isArray(p) && p.dod_verdict === undefined && p.id != null && Object.prototype.hasOwnProperty.call(dodVerdicts, p.id)) ? { ...p, dod_verdict: dodVerdicts[p.id] } : p);
    }
    const verdict = computePrdDistance({ prdGoals, livePrdrs });
    // Belt-and-braces: the produced verdict must itself conform to the prd-distance contract schema.
    const schemaErr = schemaCheck(verdict, "prd-distance");
    if (schemaErr) { process.stderr.write(`faff prdr distance: ${schemaErr}\n`); return 2; }
    process.stdout.write(JSON.stringify(verdict) + "\n");
    return 0;   // report-only (parity with `coverage`): the verdict is in the payload, never the exit code
  }

  if (action === "land") {
    // FAFF-875 — land an Accepted, doc-only PRDR from its `prdr/NNNN-slug` branch onto the local
    // base branch. `--local` is the only supported mode in v1 (D1's punt); required here so the
    // surface reads as deliberately git-only.
    const reqErr = requireFlags(parsed.values, PRDR_SURFACE.subcommands.land, "prdr", "land");
    if (reqErr) { process.stderr.write(reqErr + "\n"); return 2; }
    const number = (args[1] && !args[1].startsWith("--")) ? args[1] : null;
    if (!number) { process.stderr.write("faff prdr land: <number> is required\n"); return 2; }
    const cfg = loadConfig(root)[0];
    const r = prdrLand(dir, root, number, {
      baseFlag: get("--base"), prdGoalsRaw: get("--prd-goals"),
      runDir: get("--run-dir"), issue: get("--issue"), cfg,
    });
    if (r.out) process.stdout.write(r.out);
    if (r.err) process.stderr.write(r.err);
    return r.code;
  }

  process.stderr.write("faff prdr: expected one of: path | new | list | supersede | validate | admit | yagni | coverage | distance | land\n");
  return 2;
}

module.exports = { PRDR_FILE_RE, PRDR_PROVENANCES, PRDR_SECTIONS, PRDR_STATUSES, PRDR_SPEC, PRDR_SURFACE, cmdPrdr, landCandidateProblems, landPathAllowed, listPrdrs, listPrdrsAtRef, parsePrdrRecord, prdrAccept, prdrDir, prdrGitTier, prdrLand, prdrNextNumber, prdrRenumber, prdrTemplate, prdrValidate, setPrdrDodVerdict };
