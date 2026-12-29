// ===========================================================================
// === region:factory — conventions — FAFF-1041: repo-convention discovery ===
//   conventions mine [--json] [--root DIR]   deterministic, read-only. Scans standards docs
//                                             then git history; emits ONE faff-contract:conventions
//                                             block (--json: raw JSON). No network/install/subprocess
//                                             beyond `git`; writes no files.
//   conventions get <key> [-d DEFAULT] [--json]   resolve ONE convention with full precedence.
//                                             Always exits 0 with a value — the default is the floor.
//   conventions show                         print the effective ConventionSet
//                                             (.faff/conventions.json ⊕ .faffrc conventions:);
//                                             exit 3 when never mined and no override configured.
// Branch naming, commit-subject grammar, and PR-title grammar — instead of hardcoding faff's own
// opinions. Third leaf of faff's "repo archaeology" family beside profile.js (infra) and gates.js (CI
// gates) — see ADR 0128/0129. Precedence: explicit config > standards doc > a CI gate that
// already enforces the convention > history-inferred (above a dominance threshold) > faff
// default. Never adopts a guessed convention: below the dominance threshold (or below the
// sample floor, or when git history is unreadable) resolution falls to the default with
// confidence "low" — an adopter repo is never worse off than today's hardcoded behaviour.
// ===========================================================================

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { loadConfig, resolveAdrDocsPath, resolveAdrSupersededDocsPath, resolvePrdDocsPath, resolvePrdrDocsPath, resolveSpecDocsPath, resolveSpikeDocsPath } = require("./config");
const { parseArgs, usageError } = require("./argv");
const { dig, findRoot } = require("./shared-infra");

const CONVENTIONS_SCHEMA = 3;   // FAFF-1068: schema 1 (FAFF-1041) was mine-emitted-only; schema 2 added the persisted cache.
                                 // FAFF-1082: schema 3 adds the `rules` manifest (repository rule-file discovery).
const CONVENTIONS_SPEC = { flags: { "--json": { arity: 0 }, "--refresh": { arity: 0 }, "--root": { arity: 1 }, "--default": { arity: 1, aliases: ["-d"] } }, positionals: { min: 0, max: null, name: "verb key" } };
const CONVENTIONS_SURFACE = {
  kind: "subcommand_dispatch",
  spec: CONVENTIONS_SPEC,
  subcommands: {
    mine: { required_flags: [] },
    get: { required_flags: [] },
    show: { required_flags: [] },
  },
};

const CONVENTIONS_FENCE_OPEN = "```faff-contract:conventions";
const CONVENTIONS_FENCE_CLOSE = "```";

const CONVENTIONS_KEYS = ["branch_naming", "commit_subject", "pr_title"];
const CONVENTIONS_DEFAULTS = { branch_naming: "issue-slug", commit_subject: "conventional", pr_title: "conventional" };
const CONVENTIONS_VOCAB = {
  branch_naming: ["issue-slug", "slash-scoped", "tracker-hint"],
  commit_subject: ["conventional", "bare-imperative"],
  pr_title: ["conventional", "bare-imperative"],
};

const DEFAULT_HISTORY_WINDOW = 200;
const DEFAULT_HISTORY_DOMINANCE = 0.7;
const HISTORY_SAMPLE_FLOOR = 20;   // below this many classifiable samples, inference never adopts

function conventionsSafeRead(p) { try { return fs.readFileSync(p, "utf8"); } catch { return null; } }
function conventionsIsFile(p) { try { return fs.statSync(p).isFile(); } catch { return false; } }

// ---------------------------------------------------------------------------
// Standards-doc walk — fixed scan order (spec §4): CONTRIBUTING*, AGENTS.md, CONVENTIONS*,
// .github/PULL_REQUEST_TEMPLATE*, .github/*commit*, docs/**/{contributing,style}*. Read-only,
// bounded, deterministic (alphabetic within each group so the same repo always scans the
// same order). First confident hit (across the WHOLE ordered list) wins for a given key.
// ---------------------------------------------------------------------------

function listRootMatches(root, re) {
  let entries;
  try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { return []; }
  return entries.filter((e) => e.isFile() && re.test(e.name)).map((e) => e.name).sort();
}

function listDirMatches(root, sub, re) {
  let entries;
  try { entries = fs.readdirSync(path.join(root, sub), { withFileTypes: true }); } catch { return []; }
  return entries.filter((e) => e.isFile() && re.test(e.name)).map((e) => path.join(sub, e.name).split(path.sep).join("/")).sort();
}

// Bounded walk of docs/ for a file whose basename (no extension) starts with contributing|style.
function walkDocsForNames(root, re) {
  const out = [];
  const stack = [path.join(root, "docs")];
  let budget = 5000;
  while (stack.length && budget-- > 0) {
    const d = stack.pop();
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; }
    entries.sort((a, b) => (a.name < b.name ? 1 : a.name > b.name ? -1 : 0));   // reverse so the stack pops alphabetically
    for (const e of entries) {
      if (e.isSymbolicLink()) continue;
      const full = path.join(d, e.name);
      if (e.isDirectory()) stack.push(full);
      else if (e.isFile() && re.test(path.parse(e.name).name)) out.push(path.relative(root, full).split(path.sep).join("/"));
    }
  }
  return out.sort();
}

function findStandardsDocs(root) {
  const found = [];
  for (const rel of listRootMatches(root, /^CONTRIBUTING(\.|$)/i)) found.push(rel);
  if (conventionsIsFile(path.join(root, "AGENTS.md"))) found.push("AGENTS.md");
  for (const rel of listRootMatches(root, /^CONVENTIONS(\.|$)/i)) found.push(rel);
  for (const rel of listDirMatches(root, ".github", /^PULL_REQUEST_TEMPLATE/i)) found.push(rel);
  for (const rel of listDirMatches(root, ".github", /commit/i)) found.push(rel);
  for (const rel of walkDocsForNames(root, /^(contributing|style)/i)) found.push(rel);
  return [...new Set(found)];
}

// ---------------------------------------------------------------------------
// FAFF-1082 — repository rule-file discovery. A STRUCTURALLY SEPARATE scan from
// findStandardsDocs above: rule files carry no fixed vocabulary and must never win or reorder
// the first-confident-hit precedence the three style keys (branch_naming/commit_subject/
// pr_title) scan over. This records file PRESENCE + provenance only — never rule-file prose,
// never a style-key resolution input. See findStandardsDocs' region note for the axis this is
// deliberately kept apart from.
// ---------------------------------------------------------------------------
const RULE_WALK_BUDGET = 5000;
const RULE_SOURCE = "discovered";           // a rules-block-only source token; NOT a member of CONVENTIONS_SOURCES
const RULE_EVIDENCE_KINDS = ["rule-file"];  // a rules-block-only evidence-kind set; NOT a member of CONVENTIONS_EVIDENCE_KINDS

// Bounded recursive walk of .claude/rules for *.md files, mirroring walkDocsForNames' own
// safeguards (a budget cap, symlinks skipped) — not a reuse of that helper, which is
// docs/-and-basename specific rather than a general recursive .md glob. Deterministic
// (alphabetic) order.
function walkRuleFiles(root) {
  const out = [];
  const stack = [path.join(root, ".claude", "rules")];
  let budget = RULE_WALK_BUDGET;
  while (stack.length && budget-- > 0) {
    const d = stack.pop();
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (e.isSymbolicLink()) continue;
      const full = path.join(d, e.name);
      if (e.isDirectory()) stack.push(full);
      else if (e.isFile() && /\.md$/i.test(e.name)) out.push(path.relative(root, full).split(path.sep).join("/"));
    }
  }
  return out.sort();
}

// Root CLAUDE.md (when present as a regular file) first, then every *.md under .claude/rules at
// any depth, alphabetically. Duplicates removed, order preserved. CLAUDE.md is recorded
// independently of AGENTS.md (already scanned by findStandardsDocs above) — the two files load
// under different semantics and deduping would need a fragile "does this file only import
// another?" heuristic, so none is attempted.
function findRuleFiles(root) {
  const out = [];
  if (conventionsIsFile(path.join(root, "CLAUDE.md"))) out.push("CLAUDE.md");
  for (const rel of walkRuleFiles(root)) out.push(rel);
  return [...new Set(out)];
}

// Maps each discovered rule file to a RuleFileEntry — the same five-field shape a convention
// entry uses ({key, value, source, confidence, evidence}), but with its own rules-only
// vocabulary (source "discovered", evidence.kind "rule-file") so it never has to pass through
// the style-key CONVENTIONS_VOCAB / CONVENTIONS_SOURCES enums.
function scanRuleFiles(root) {
  return findRuleFiles(root).map((rel) => ({
    key: rel,
    value: rel,
    source: RULE_SOURCE,
    confidence: "high",
    evidence: [{ kind: "rule-file", ref: rel, detail: `${rel} discovered as a repository rule file` }],
  }));
}

// Every occurrence of "conventional commit(s)" / a bare-imperative synonym, tagged by the scope
// its OWN enclosing sentence states — "pr title" or "commit message" — so a doc that documents
// ONLY the PR title (this repo's own CONTRIBUTING.md: "Conventional Commit PR title.** The
// repository squash-merges with the PR title as the … commit subject …") never gets misread as
// also documenting commit-subject grammar just because a later sentence happens to mention
// "commit subject" descriptively. Sentence-scoped, not a fixed character window, so it isn't
// sensitive to prose length on either side. A sentence matching BOTH scopes (or neither)
// contributes no signal (conservative — never adopt an ambiguous statement).
const DOC_VALUE_PATTERNS = [
  { value: "conventional", re: /conventional\s+commits?/gi },
  { value: "bare-imperative", re: /\b(bare[\s-]?imperative|no\s+type\s+prefix|plain\s+imperative(?:\s+commits?)?)\b/gi },
];
const DOC_PR_TITLE_SCOPE_RE = /\bpr\s*-?\s*titles?\b|pull\s+request\s+titles?/i;
const DOC_COMMIT_SUBJECT_SCOPE_RE = /\bcommit\s+(messages?|subjects?)\b/i;

// Split into sentence-ish chunks: a blank/newline boundary, or a `.`/`!`/`?` followed by
// (optional markdown bold/italic close markers, then) whitespace. Tolerates a markdown heading
// like `**Conventional Commit PR title.**` where the period is followed by `**` before the
// space — a fixed-width character window can't reliably separate that from the next sentence.
function splitDocSentences(text) {
  return text.split(/\n+|[.!?][*_]*\s+/).map((s) => s.trim()).filter(Boolean);
}

function scopedDocStatements(text) {
  const out = [];
  for (const sentence of splitDocSentences(text)) {
    const isPrTitle = DOC_PR_TITLE_SCOPE_RE.test(sentence);
    const isCommitSubject = DOC_COMMIT_SUBJECT_SCOPE_RE.test(sentence);
    const scope = isPrTitle && !isCommitSubject ? "pr_title" : (isCommitSubject && !isPrTitle ? "commit_subject" : null);
    if (!scope) continue;   // both or neither scope keyword present -> ambiguous scope, no signal
    for (const { value, re } of DOC_VALUE_PATTERNS) {
      re.lastIndex = 0;
      if (re.test(sentence)) out.push({ scope, value });
    }
  }
  return out;
}

const DOC_BRANCH_SCOPE_RE = /\bbranch(?:es)?(?:\s+nam\w*)?\b/i;
const DOC_BRANCH_SLASH_RE = /\b(feature|bugfix|hotfix|chore)\//i;
const DOC_BRANCH_ISSUE_SLUG_RE = /<issue>-<slug>|issue-slug/i;

function matchBranchNamingDoc(text) {
  if (!DOC_BRANCH_SCOPE_RE.test(text)) return null;
  const hasSlash = DOC_BRANCH_SLASH_RE.test(text);
  const hasIssueSlug = DOC_BRANCH_ISSUE_SLUG_RE.test(text);
  if (hasSlash && hasIssueSlug) return "ambiguous";
  if (hasSlash) return "slash-scoped";
  if (hasIssueSlug) return "issue-slug";
  return null;
}

// Returns "ambiguous" (conflicting statements in this file — treat as no-signal, keep scanning),
// a scheme token, or null (no statement of this key in this file).
function matchDocForKey(text, key) {
  if (key === "branch_naming") return matchBranchNamingDoc(text);
  const stmts = scopedDocStatements(text).filter((s) => s.scope === key);
  if (!stmts.length) return null;
  const values = new Set(stmts.map((s) => s.value));
  return values.size > 1 ? "ambiguous" : [...values][0];
}

// First confident hit across the fixed-order candidate list wins; a file with no statement, or
// an ambiguous one, is skipped (never adopted) and scanning continues.
function scanDocs(root, key) {
  for (const rel of findStandardsDocs(root)) {
    const text = conventionsSafeRead(path.join(root, rel));
    if (!text) continue;
    const hit = matchDocForKey(text, key);
    if (!hit || hit === "ambiguous") continue;
    return { value: hit, evidence: { kind: "doc-file", ref: rel, detail: `${rel} states ${key} = ${hit}` } };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Gate-vs-style boundary (spec §1 "Stylistic opinion is not a CI gate"): a CI-enforced
// commit-message/PR-title check is authoritative and must never be overridden by history
// inference. A recognised gate-action signature in a committed workflow is stronger evidence
// than an inferred pattern (though weaker than an explicit human statement in a standards
// doc), so it sits between the documented and inferred tiers.
// ---------------------------------------------------------------------------
const GATE_SIGNALS = {
  commit_subject: [/commitlint/i, /conventional-changelog/i, /commit-check/i],
  pr_title: [/semantic-pull-request/i, /amannn\/action-semantic-pull-request/i, /commitlint/i],
};

function detectGateFixedValue(root, key) {
  const signals = GATE_SIGNALS[key];
  if (!signals) return null;
  const wfDir = path.join(root, ".github", "workflows");
  let files;
  try { files = fs.readdirSync(wfDir).filter((f) => /\.ya?ml$/i.test(f)).sort(); } catch { return null; }
  for (const f of files) {
    const text = conventionsSafeRead(path.join(wfDir, f));
    if (!text) continue;
    if (signals.some((re) => re.test(text))) {
      const ref = `.github/workflows/${f}`;
      return { value: "conventional", evidence: { kind: "doc-file", ref, detail: `${ref} runs a discovered CI gate enforcing Conventional-Commits grammar — the gate is authoritative, never overridden by history` } };
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// History study (spec §4 PROCEDURE infer). Read-only `git` subprocess calls (constraint: no
// network/install — `git log`/`git for-each-ref` are local, read-only). Any failure (not a
// git repo, no history, `git` unavailable) is swallowed to an empty sample set, which the
// caller treats identically to "below the sample floor" — never a crash.
// ---------------------------------------------------------------------------

function safeGit(root, args) {
  try {
    return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return "";
  }
}

function readGitLogSubjects(root, n) {
  return safeGit(root, ["log", "--format=%s", "-n", String(n)]).split("\n").filter((s) => s.trim() !== "");
}

function readBranchNames(root) {
  return safeGit(root, ["for-each-ref", "--format=%(refname:short)", "refs/heads"]).split("\n").filter((s) => s.trim() !== "");
}

// Known faff/Conventional-Commits types only (precision over recall) — an arbitrary
// "Note: something" subject must never misclassify as "conventional".
const CONVENTIONAL_TYPE_RE = /^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\([\w.\/-]+\))?!?:\s+\S/;
function classifyCommitSubject(subject) {
  return CONVENTIONAL_TYPE_RE.test(String(subject).trim()) ? "conventional" : "bare-imperative";
}

const SLASH_SCOPED_BRANCH_RE = /^[a-z][a-z0-9]*\/[a-z0-9][a-z0-9._-]*$/i;
const ISSUE_SLUG_BRANCH_RE = /^[a-z][a-z0-9]*-\d+-[a-z0-9-]+$/i;
// Unclassifiable branch names (main/master/HEAD/etc.) return null — excluded from the sample,
// never counted against either scheme.
function classifyBranchName(name) {
  if (SLASH_SCOPED_BRANCH_RE.test(name)) return "slash-scoped";
  if (ISSUE_SLUG_BRANCH_RE.test(name)) return "issue-slug";
  return null;
}

// Pure over an already-collected sample array: tests call it directly, so a threshold case
// needs no real git repo.
function dominantScheme(samples, historyDominance) {
  const total = samples.length;
  if (total < HISTORY_SAMPLE_FLOOR) return null;
  const counts = {};
  for (const s of samples) counts[s] = (counts[s] || 0) + 1;
  let winner = null;
  let winnerCount = 0;
  for (const [k, c] of Object.entries(counts)) { if (c > winnerCount) { winner = k; winnerCount = c; } }
  const share = winnerCount / total;
  if (share < historyDominance) return null;
  const confidence = share >= 0.85 ? "high" : "medium";
  return { value: winner, confidence, count: winnerCount, total, share };
}

function inferConvention(root, key, historyWindow, historyDominance) {
  const samples = key === "branch_naming"
    ? readBranchNames(root).map(classifyBranchName).filter(Boolean)
    : readGitLogSubjects(root, historyWindow).map(classifyCommitSubject);
  const dom = dominantScheme(samples, historyDominance);
  if (!dom) return null;
  const ref = key === "branch_naming" ? "git-for-each-ref:refs/heads" : `git-log:last-${dom.total}`;
  const detail = `history: ${dom.count}/${dom.total} (${dom.share.toFixed(2)})`;
  return { value: dom.value, confidence: dom.confidence, evidence: { kind: "history", ref, detail } };
}

// ---------------------------------------------------------------------------
// Resolution — precedence-ordered (spec §4 PROCEDURE resolve): explicit config > documented >
// a discovered CI gate > history-inferred > faff default. `dig` is a raw, DEFAULTS-blind
// config read (undefined stays undefined regardless of config.js's DEFAULTS registry), which
// is exactly what tier-1 needs: a key that is genuinely UNSET in .faffrc must fall through to
// tier 2, never read back as "explicitly set to the default value".
// ---------------------------------------------------------------------------

function historyKnobs(cfg) {
  const w = Number(dig(cfg, "conventions.history_window"));
  const d = Number(dig(cfg, "conventions.history_dominance"));
  return {
    historyWindow: Number.isFinite(w) && w > 0 ? w : DEFAULT_HISTORY_WINDOW,
    historyDominance: Number.isFinite(d) && d >= 0 && d <= 1 ? d : DEFAULT_HISTORY_DOMINANCE,
  };
}

// Resolves ONE key against a fixed default value (used for branch_naming and — as the base
// resolution pr_title mirrors when it carries no signal of its own — commit_subject).
function resolveConventionCore(root, key, cfg, fallbackDefault) {
  const explicit = dig(cfg, `conventions.${key}`);
  if (explicit !== null && explicit !== undefined && String(explicit).trim() !== "") {
    const v = String(explicit).trim();
    if (CONVENTIONS_VOCAB[key].includes(v)) {
      return { key, value: v, source: "explicit", confidence: "high", evidence: [{ kind: "config-key", ref: `.faffrc:conventions.${key}`, detail: `explicit override: ${v}` }] };
    }
    // out-of-vocabulary explicit value -> no signal from this tier, never invent a token; fall through
  }

  const docHit = scanDocs(root, key);
  if (docHit && CONVENTIONS_VOCAB[key].includes(docHit.value)) {
    return { key, value: docHit.value, source: "documented", confidence: "high", evidence: [docHit.evidence] };
  }

  const gateHit = detectGateFixedValue(root, key);
  if (gateHit && CONVENTIONS_VOCAB[key].includes(gateHit.value)) {
    return { key, value: gateHit.value, source: "documented", confidence: "high", evidence: [gateHit.evidence] };
  }

  const { historyWindow, historyDominance } = historyKnobs(cfg);
  const inferred = inferConvention(root, key, historyWindow, historyDominance);
  if (inferred && CONVENTIONS_VOCAB[key].includes(inferred.value)) {
    return { key, value: inferred.value, source: "inferred", confidence: inferred.confidence, evidence: [inferred.evidence] };
  }

  return { key, value: fallbackDefault, source: "default", confidence: "low", evidence: [] };
}

// pr_title's OWN default tier is not a fixed literal — it mirrors whatever commit_subject
// resolved to (spec: "pr_title … derived: mirrors commit_subject grammar unless a doc says
// otherwise"). Its explicit/documented/gate tiers are independent of commit_subject's (this
// repo's own CONTRIBUTING.md documents ONLY the PR title, never the raw commit subject).
function resolvePrTitle(root, cfg, commitSubjectResult) {
  const explicit = dig(cfg, "conventions.pr_title");
  if (explicit !== null && explicit !== undefined && String(explicit).trim() !== "") {
    const v = String(explicit).trim();
    if (CONVENTIONS_VOCAB.pr_title.includes(v)) {
      return { key: "pr_title", value: v, source: "explicit", confidence: "high", evidence: [{ kind: "config-key", ref: ".faffrc:conventions.pr_title", detail: `explicit override: ${v}` }] };
    }
  }
  const docHit = scanDocs(root, "pr_title");
  if (docHit && CONVENTIONS_VOCAB.pr_title.includes(docHit.value)) {
    return { key: "pr_title", value: docHit.value, source: "documented", confidence: "high", evidence: [docHit.evidence] };
  }
  const gateHit = detectGateFixedValue(root, "pr_title");
  if (gateHit && CONVENTIONS_VOCAB.pr_title.includes(gateHit.value)) {
    return { key: "pr_title", value: gateHit.value, source: "documented", confidence: "high", evidence: [gateHit.evidence] };
  }
  // No pr_title-specific signal -> mirror commit_subject's own resolved value verbatim,
  // including its source/confidence, so pr_title never claims stronger evidence than what it
  // actually rode in on.
  const mirrorEvidence = commitSubjectResult.evidence.length
    ? [{ kind: commitSubjectResult.evidence[0].kind, ref: commitSubjectResult.evidence[0].ref, detail: `mirrors commit_subject (${commitSubjectResult.source}): ${commitSubjectResult.value}` }]
    : [];
  return { key: "pr_title", value: commitSubjectResult.value, source: commitSubjectResult.source, confidence: commitSubjectResult.confidence, evidence: mirrorEvidence };
}

function resolveConvention(root, key, cfg) {
  if (key === "pr_title") {
    const commitSubjectResult = resolveConventionCore(root, "commit_subject", cfg, CONVENTIONS_DEFAULTS.commit_subject);
    return resolvePrTitle(root, cfg, commitSubjectResult);
  }
  return resolveConventionCore(root, key, cfg, CONVENTIONS_DEFAULTS[key]);
}

// ---------------------------------------------------------------------------
// FAFF-1068 cache — .faff/conventions.json (schema 2). The cache freezes the resolved
// three-key set so `get` and graft don't re-derive (a doc scan + `git` subprocess) per call.
//
// source_fingerprint covers the BUILD-STABLE, human-controlled inputs — the standards-doc set
// and the CI-gate workflow files (by stat metadata, not content, so a hit test needs no doc
// content read) plus the `.faffrc conventions:` block (already loaded). It deliberately does
// NOT recompute a live git head/branch-count on the hit path: doing so would be a `git`
// subprocess on every `get` (the "no doc scan or git subprocess" contract) AND would drift the
// instant graft creates its feature branch and commits (breaking "a single mine per run feeds
// all graft reads"). The git head/branch-count is captured as diagnostic `git_signal` instead;
// an explicit `mine --refresh` (or graft mining fresh at run start) is the history-change lever.
// ---------------------------------------------------------------------------

function conventionsCachePath(root) { return path.join(root, ".faff", "conventions.json"); }

function statMeta(p) {
  try { const s = fs.statSync(p); return [s.size, s.mtimeMs]; } catch { return null; }
}

function workflowFiles(root) {
  const wfDir = path.join(root, ".github", "workflows");
  try { return fs.readdirSync(wfDir).filter((f) => /\.ya?ml$/i.test(f)).sort().map((f) => `.github/workflows/${f}`); }
  catch { return []; }
}

// A canonical, content-free digest of the inputs that determine the resolved conventions.
// `get` recomputes this cheaply (stat + already-loaded config only — no file read, no git) to
// decide a cache hit; a changed/added/removed standards doc or workflow changes size/mtime and
// so misses.
function computeSourceFingerprint(root, cfg) {
  const docs = findStandardsDocs(root).map((rel) => [rel, statMeta(path.join(root, rel))]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const workflows = workflowFiles(root).map((rel) => [rel, statMeta(path.join(root, rel))]);
  const rules = findRuleFiles(root).map((rel) => [rel, statMeta(path.join(root, rel))]);   // FAFF-1082: rule-file stat-list, so a changed rule file misses the cache
  const config = dig(cfg, "conventions");
  const record_dirs = recordDirCandidates(root, cfg);   // FAFF-1069: names-only record-dir signal so a moved record dir invalidates
  const canonical = JSON.stringify({ docs, workflows, rules, config: config === undefined ? null : config, record_dirs });
  return crypto.createHash("sha256").update(canonical).digest("hex");
}

// Diagnostic only — captured at mine time, never part of the hit test (see the region note).
function cheapGitSignal(root) {
  const head = safeGit(root, ["rev-parse", "HEAD"]).trim() || null;
  const branches = readBranchNames(root).length;
  return { head, branches };
}

function writeConventionsCacheAtomic(root, set) {
  const dest = conventionsCachePath(root);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify(set, null, 2)}\n`);
  fs.renameSync(tmp, dest);   // atomic swap so a concurrent reader never sees a torn write
}

// null on absent / unreadable / invalid-JSON (torn) — every non-usable state reads as "no cache".
function readConventionsCache(root) {
  try { return JSON.parse(fs.readFileSync(conventionsCachePath(root), "utf8")); }
  catch { return null; }
}

function isUsableCache(cache) {
  return cache !== null && typeof cache === "object" && !Array.isArray(cache) && cache.schema === CONVENTIONS_SCHEMA;
}

// Pure, deterministic, read-only mine — the default `conventions` acquirer, now stamped with the
// schema-2 cache metadata (source_fingerprint + diagnostic git_signal). The CLI `mine` verb
// persists the returned set to .faff/conventions.json; the three style keys are byte-identical
// to FAFF-1041. Resolves commit_subject once and hands its result straight to resolvePrTitle
// rather than going through resolveConvention("pr_title", …) — which would independently
// re-resolve commit_subject a second time (a duplicate doc scan + `git log` subprocess).
function mineConventions(root, cfg) {
  const set = { schema: CONVENTIONS_SCHEMA, generated_at: new Date().toISOString() };
  set.source_fingerprint = computeSourceFingerprint(root, cfg);
  set.git_signal = cheapGitSignal(root);
  set.branch_naming = resolveConvention(root, "branch_naming", cfg);
  set.commit_subject = resolveConvention(root, "commit_subject", cfg);
  set.pr_title = resolvePrTitle(root, cfg, set.commit_subject);
  set.record_locations = scanRecordLocations(root, cfg);   // FAFF-1069: synonym-tolerant record-store detection
  set.rules = scanRuleFiles(root);   // FAFF-1082: repository rule-file manifest (discovery only, never a style-key input)
  return set;
}

// The cache-aware resolver behind `conventions get`: returns the cached entry on a schema-2
// fingerprint match (no doc scan, no history git subprocess), else re-derives byte-identically
// to today and refreshes the whole cache when the directory is writable. `{ entry, hit }`.
function resolveConventionCached(root, key, cfg) {
  const cache = readConventionsCache(root);
  if (isUsableCache(cache) && cache[key] && cache.source_fingerprint === computeSourceFingerprint(root, cfg)) {
    return { entry: cache[key], hit: true };
  }
  const entry = resolveConvention(root, key, cfg);
  try { writeConventionsCacheAtomic(root, mineConventions(root, cfg)); } catch { /* read-only tree: re-derive every call, exactly as pre-cache */ }
  return { entry, hit: false };
}

// ---------------------------------------------------------------------------
// FAFF-1069 — synonym-tolerant record-location scan (Slice 2 of FAFF-1060).
// Locates the six record stores (adr / superseded-adr / prd / prdr / spec /
// spike) by matching directory basenames under docs//doc/ against a built-in
// synonym floor, plus a term the ADR store's own README states, reusing the
// ConventionSet { key, value, source, confidence, evidence } grammar. A
// synonym-mapped hit is source "synonym-mapped", confidence "low"; a
// README-stated hit is "documented", confidence "high" — onboard surfaces both
// as a confirm and never auto-writes. Read-only, bounded (one level under
// docs/, plus one level under the resolved current-ADR dir for the co-located
// superseded store), no git subprocess.
// ---------------------------------------------------------------------------
const RECORD_LOCATION_KEYS = ["adr_docs_path", "adr_superseded_docs_path", "prd_docs_path", "prdr_docs_path", "spec_docs_path", "spike_docs_path"];
const RECORD_SOURCES = ["explicit", "documented", "synonym-mapped", "default"];
const RECORD_SYNONYMS = {
  adr_docs_path: ["adr", "active", "accepted", "current", "decisions"],
  adr_superseded_docs_path: ["superseded", "deprecated", "archived", "retired", "historical"],
  prd_docs_path: ["prd"],
  prdr_docs_path: ["prdr"],
  spec_docs_path: ["spec", "specs"],
  spike_docs_path: ["spike", "spikes"],
};
const RECORD_LADDER_RESOLVERS = {
  adr_docs_path: resolveAdrDocsPath,
  adr_superseded_docs_path: resolveAdrSupersededDocsPath,
  prd_docs_path: resolvePrdDocsPath,
  prdr_docs_path: resolvePrdrDocsPath,
  spec_docs_path: resolveSpecDocsPath,
  spike_docs_path: resolveSpikeDocsPath,
};

// Immediate child directory basenames of a repo-relative dir, sorted, symlinks skipped.
function recordChildDirs(root, rel) {
  let entries;
  try { entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { return []; }
  return entries.filter((e) => e.isDirectory() && !e.isSymbolicLink()).map((e) => e.name).sort();
}

// The docs base actually present: docs/ preferred, else doc/, else null (matches the resolveDocsPath ladder).
function recordDocsBase(root) {
  if (fs.existsSync(path.join(root, "docs"))) return "docs";
  if (fs.existsSync(path.join(root, "doc"))) return "doc";
  return null;
}

// First child dir of baseRel whose lowercased basename is EXACTLY in synonyms
// (exact equality, never substring — `prd` must never match `prdr`). null on miss.
function matchSynonymChild(root, baseRel, synonyms) {
  const set = new Set(synonyms.map((s) => s.toLowerCase()));
  for (const name of recordChildDirs(root, baseRel)) if (set.has(name.toLowerCase())) return name;
  return null;
}

// README-stated superseded directory terms for the resolved current-ADR store.
// Deterministic + bounded: one README read, a fixed pattern. Each token is a
// BASENAME match token only — never path-joined/resolved/followed — so a `../`
// or absolute term matches no real child basename and directs nothing outside
// the scanned tree.
const SUPERSEDED_README_CONTEXT_RE = /superseded|deprecated|archived|retired|historical|no longer|moved?\s+to/i;
function readmeSupersededTerms(root, currentAdrRel) {
  if (!currentAdrRel) return [];
  let names;
  try { names = fs.readdirSync(path.join(root, currentAdrRel)); } catch { return []; }
  const readme = names.filter((n) => /^README(\.|$)/i.test(n)).sort()[0];
  if (!readme) return [];
  const text = conventionsSafeRead(path.join(root, currentAdrRel, readme));
  if (!text) return [];
  const terms = new Set();
  for (const line of text.split(/\r?\n/)) {
    if (!SUPERSEDED_README_CONTEXT_RE.test(line)) continue;
    const tokens = [];
    for (const m of line.matchAll(/`([^`]+)`/g)) tokens.push(m[1]);
    for (const m of line.matchAll(/([A-Za-z0-9._-]+)\/(?=\s|$|[).,;`])/g)) tokens.push(m[1]);
    for (const t of tokens) {
      const base = String(t).replace(/\/+$/, "").split("/").pop().trim().toLowerCase();
      if (base && /^[a-z0-9._-]+$/.test(base)) terms.add(base);
    }
  }
  return [...terms];
}

function recordDocEvidence(rel, detail) { return { kind: "doc-file", ref: rel, detail }; }

function explicitRecordEntry(cfg, key) {
  const raw = dig(cfg, `tracking.${key}`);
  if (raw === null || raw === undefined || String(raw).trim() === "") return null;
  const value = String(raw).trim().replace(/\/+$/, "");
  return { key, value, source: "explicit", confidence: "high", evidence: [{ kind: "config-key", ref: `.faffrc:tracking.${key}`, detail: `explicit override: ${value}` }] };
}

// Current-ADR store — resolved first because the superseded scan scopes under it.
function resolveCurrentAdrRecord(root, cfg, docsBase) {
  const explicit = explicitRecordEntry(cfg, "adr_docs_path");
  if (explicit) return explicit;
  const dflt = RECORD_LADDER_RESOLVERS.adr_docs_path(root, cfg, false);
  if (docsBase) {
    const hit = matchSynonymChild(root, docsBase, RECORD_SYNONYMS.adr_docs_path);
    if (hit) {
      const rel = `${docsBase}/${hit}`;
      if (rel !== dflt) return { key: "adr_docs_path", value: rel, source: "synonym-mapped", confidence: "low", evidence: [recordDocEvidence(rel, `directory basename '${hit}' matches an ADR-store synonym`)] };
    }
  }
  return { key: "adr_docs_path", value: dflt, source: "default", confidence: "low", evidence: [] };
}

// Superseded-ADR store: scoped under the resolved current-ADR dir first (the
// co-located case, e.g. docs/adr/archived), then a docs-level fallback. The
// current-ADR match never claims its own superseded subdir because the current
// scan only looks at docsBase children, and the two synonym sets are disjoint.
function resolveSupersededAdrRecord(root, cfg, docsBase, currentAdrEntry) {
  const explicit = explicitRecordEntry(cfg, "adr_superseded_docs_path");
  if (explicit) return explicit;
  const dflt = RECORD_LADDER_RESOLVERS.adr_superseded_docs_path(root, cfg, false);
  const builtins = RECORD_SYNONYMS.adr_superseded_docs_path.map((s) => s.toLowerCase());
  const readmeTerms = readmeSupersededTerms(root, currentAdrEntry && currentAdrEntry.value);
  const synonymSet = [...builtins, ...readmeTerms];
  const currentRel = currentAdrEntry && currentAdrEntry.value;
  const build = (rel, hit) => {
    const documented = readmeTerms.includes(hit.toLowerCase()) && !builtins.includes(hit.toLowerCase());
    return documented
      ? { key: "adr_superseded_docs_path", value: rel, source: "documented", confidence: "high", evidence: [recordDocEvidence(rel, `ADR store README names '${hit}' as the superseded store`)] }
      : { key: "adr_superseded_docs_path", value: rel, source: "synonym-mapped", confidence: "low", evidence: [recordDocEvidence(rel, `directory basename '${hit}' matches a superseded-ADR synonym`)] };
  };
  if (currentRel && fs.existsSync(path.join(root, currentRel))) {
    const hit = matchSynonymChild(root, currentRel, synonymSet);
    if (hit) { const rel = `${currentRel}/${hit}`; if (rel !== dflt) return build(rel, hit); }
  }
  if (docsBase) {
    const hit = matchSynonymChild(root, docsBase, synonymSet);
    if (hit) { const rel = `${docsBase}/${hit}`; if (rel !== dflt && rel !== currentRel) return build(rel, hit); }
  }
  return { key: "adr_superseded_docs_path", value: dflt, source: "default", confidence: "low", evidence: [] };
}

function resolvePlainRecord(root, cfg, docsBase, key) {
  const explicit = explicitRecordEntry(cfg, key);
  if (explicit) return explicit;
  const dflt = RECORD_LADDER_RESOLVERS[key](root, cfg, false);
  if (docsBase) {
    const hit = matchSynonymChild(root, docsBase, RECORD_SYNONYMS[key]);
    if (hit) { const rel = `${docsBase}/${hit}`; if (rel !== dflt) return { key, value: rel, source: "synonym-mapped", confidence: "low", evidence: [recordDocEvidence(rel, `directory basename '${hit}' matches a ${key} synonym`)] }; }
  }
  return { key, value: dflt, source: "default", confidence: "low", evidence: [] };
}

// The six-key record_locations object mineConventions persists into the cache.
function scanRecordLocations(root, cfg) {
  const docsBase = recordDocsBase(root);
  const out = {};
  const currentAdr = resolveCurrentAdrRecord(root, cfg, docsBase);
  out.adr_docs_path = currentAdr;
  out.adr_superseded_docs_path = resolveSupersededAdrRecord(root, cfg, docsBase, currentAdr);
  for (const key of ["prd_docs_path", "prdr_docs_path", "spec_docs_path", "spike_docs_path"]) out[key] = resolvePlainRecord(root, cfg, docsBase, key);
  return out;
}

// Content-free record-directory candidate set folded into the cache fingerprint:
// the immediate child dirs under docs//doc/, plus the immediate child dirs of
// the resolved current-ADR dir (the nested co-located superseded location).
// Names only — no file read, no git — so a moved/renamed record dir (including a
// co-located superseded move) invalidates the cache without breaking the
// get-hit "no doc scan or git subprocess" contract.
function recordDirCandidates(root, cfg) {
  const docsBase = recordDocsBase(root);
  const out = [];
  if (docsBase) for (const n of recordChildDirs(root, docsBase)) out.push(`${docsBase}/${n}`);
  const currentRel = resolveCurrentAdrRecord(root, cfg, docsBase).value;
  if (currentRel && fs.existsSync(path.join(root, currentRel))) for (const n of recordChildDirs(root, currentRel)) out.push(`${currentRel}/${n}`);
  return [...new Set(out)].sort();
}

// ---------------------------------------------------------------------------
// Validation — pure, mirrors profile.js's validateProfile shape.
// ---------------------------------------------------------------------------
const CONVENTIONS_EVIDENCE_KINDS = ["config-key", "doc-file", "history"];
const CONVENTIONS_SOURCES = ["explicit", "documented", "inferred", "default"];
const CONVENTIONS_CONFIDENCES = ["high", "medium", "low"];

// FAFF-1082 — validates the `rules` manifest block, mirroring validateConventionSet's shape but
// against the rules-only vocabulary (source "discovered", evidence.kind "rule-file") rather than
// CONVENTIONS_VOCAB/CONVENTIONS_SOURCES. Called unconditionally (never optional, unlike
// record_locations below) — a schema-3 set's `rules` array must always be present, even empty.
function validateRuleManifest(rules) {
  if (!Array.isArray(rules)) return ["rules must be an array"];
  const v = [];
  const seen = new Set();
  rules.forEach((entry, i) => {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) { v.push(`rules[${i}] must be an object`); return; }
    if (!entry.key || String(entry.key).trim() === "") v.push(`rules[${i}].key must be a non-empty string`);
    else if (seen.has(entry.key)) v.push(`duplicate rule key: ${entry.key}`);
    else seen.add(entry.key);
    if (!entry.value || String(entry.value).trim() === "") v.push(`rules[${i}].value must be a non-empty string`);
    if (entry.source !== RULE_SOURCE) v.push(`rules[${i}].source must be '${RULE_SOURCE}'`);
    if (entry.confidence !== "high") v.push(`rules[${i}].confidence must be 'high'`);
    if (!Array.isArray(entry.evidence) || entry.evidence.length !== 1) {
      v.push(`rules[${i}].evidence must be a length-1 array`);
    } else {
      const ev = entry.evidence[0];
      if (ev === null || typeof ev !== "object" || Array.isArray(ev) || !RULE_EVIDENCE_KINDS.includes(ev.kind) || !ev.ref || String(ev.ref).trim() === "") {
        v.push(`rules[${i}].evidence[0] must be { kind: "rule-file", ref: <non-empty> }`);
      }
    }
  });
  return v;
}

function validateConventionSet(obj) {
  if (obj === null || typeof obj !== "object" || Array.isArray(obj)) return ["conventions record must be a JSON object"];
  const v = [];
  if (obj.schema !== CONVENTIONS_SCHEMA) v.push(`schema must be ${CONVENTIONS_SCHEMA}`);
  if (!obj.generated_at) v.push("missing required field: generated_at");
  for (const key of CONVENTIONS_KEYS) {
    const conv = obj[key];
    if (conv === undefined) { v.push(`missing convention: ${key}`); continue; }
    if (conv === null || typeof conv !== "object" || Array.isArray(conv)) { v.push(`${key} must be an object`); continue; }
    if (conv.key !== key) v.push(`${key}.key must equal '${key}'`);
    if (!CONVENTIONS_VOCAB[key] || !CONVENTIONS_VOCAB[key].includes(conv.value)) v.push(`${key}.value '${conv.value}' is not in the ${key} vocabulary`);
    if (!CONVENTIONS_SOURCES.includes(conv.source)) v.push(`${key}.source must be one of ${CONVENTIONS_SOURCES.join("|")}`);
    if (!CONVENTIONS_CONFIDENCES.includes(conv.confidence)) v.push(`${key}.confidence must be one of ${CONVENTIONS_CONFIDENCES.join("|")}`);
    if (conv.source === "default" && conv.confidence !== "low") v.push(`${key}: source 'default' must carry confidence 'low'`);
    if (conv.source !== "default" && (!Array.isArray(conv.evidence) || conv.evidence.length === 0)) v.push(`${key}: non-default source '${conv.source}' must cite evidence`);
    if (Array.isArray(conv.evidence)) {
      conv.evidence.forEach((e, i) => {
        if (e === null || typeof e !== "object" || Array.isArray(e)) { v.push(`${key}.evidence[${i}] must be an object`); return; }
        if (!CONVENTIONS_EVIDENCE_KINDS.includes(e.kind)) v.push(`${key}.evidence[${i}].kind must be one of ${CONVENTIONS_EVIDENCE_KINDS.join("|")}`);
        if (!e.ref || String(e.ref).trim() === "") v.push(`${key}.evidence[${i}] missing ref`);
      });
    }
  }
  // FAFF-1082 — rules is MANDATORY on a schema-3 set (never absent, may be an empty array).
  v.push(...validateRuleManifest(obj.rules));
  // FAFF-1069 — record_locations is OPTIONAL (a pre-slice schema-2 cache omits it and stays valid);
  // when present it must carry all six keys, each a well-formed entry.
  if (obj.record_locations !== undefined) {
    const rl = obj.record_locations;
    if (rl === null || typeof rl !== "object" || Array.isArray(rl)) {
      v.push("record_locations must be an object");
    } else {
      for (const k of Object.keys(rl)) if (!RECORD_LOCATION_KEYS.includes(k)) v.push(`record_locations has unknown key: ${k}`);
      for (const rkey of RECORD_LOCATION_KEYS) {
        const e = rl[rkey];
        if (e === undefined) { v.push(`record_locations missing key: ${rkey}`); continue; }
        if (e === null || typeof e !== "object" || Array.isArray(e)) { v.push(`record_locations.${rkey} must be an object`); continue; }
        if (e.key !== rkey) v.push(`record_locations.${rkey}.key must equal '${rkey}'`);
        if (typeof e.value !== "string" || e.value.trim() === "") v.push(`record_locations.${rkey}.value must be a non-empty string`);
        if (!RECORD_SOURCES.includes(e.source)) v.push(`record_locations.${rkey}.source must be one of ${RECORD_SOURCES.join("|")}`);
        if (!CONVENTIONS_CONFIDENCES.includes(e.confidence)) v.push(`record_locations.${rkey}.confidence must be one of ${CONVENTIONS_CONFIDENCES.join("|")}`);
        if ((e.source === "synonym-mapped" || e.source === "default") && e.confidence !== "low") v.push(`record_locations.${rkey}: source '${e.source}' must carry confidence 'low'`);
        if ((e.source === "documented" || e.source === "explicit") && e.confidence !== "high") v.push(`record_locations.${rkey}: source '${e.source}' must carry confidence 'high'`);
        if (e.source !== "default" && (!Array.isArray(e.evidence) || e.evidence.length === 0)) v.push(`record_locations.${rkey}: non-default source '${e.source}' must cite evidence`);
        if (Array.isArray(e.evidence)) {
          e.evidence.forEach((ev, i) => {
            if (ev === null || typeof ev !== "object" || Array.isArray(ev)) { v.push(`record_locations.${rkey}.evidence[${i}] must be an object`); return; }
            if (!CONVENTIONS_EVIDENCE_KINDS.includes(ev.kind)) v.push(`record_locations.${rkey}.evidence[${i}].kind must be one of ${CONVENTIONS_EVIDENCE_KINDS.join("|")}`);
            if (!ev.ref || String(ev.ref).trim() === "") v.push(`record_locations.${rkey}.evidence[${i}] missing ref`);
          });
        }
      }
    }
  }
  return v;
}

// ---------------------------------------------------------------------------
// CLI dispatch
// ---------------------------------------------------------------------------
function cmdConventions(args) {
  const gate = parseArgs(args, CONVENTIONS_SPEC);
  if (gate.errors.length) return usageError(gate.errors, "usage: faff conventions <mine|get|show> [<key>] [-d DEFAULT] [--json] [--root DIR]");
  let root = null;
  const rest = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--root") { root = args[++i]; continue; }
    if (args[i] === "-d" || args[i] === "--default") { i++; continue; }   // consumed via parsed values below
    rest.push(args[i]);
  }
  root = root || findRoot();
  const cmd = rest[0];

  const loadCfg = () => {
    try { return loadConfig(root)[0]; }
    catch (e) {
      if (e.message === "legacy-config-name" || e.message === "multiple-config") { process.stderr.write(`faff conventions: ${e.message}\n`); return null; }
      throw e;
    }
  };

  if (cmd === "mine") {
    const cfg = loadCfg();
    if (cfg === null) return 2;
    const set = mineConventions(root, cfg);
    // Persist the cache atomically. `--refresh` is intent-documenting: mine always rewrites, so
    // `mine` and `mine --refresh` behave identically — the flag names the invalidation lever.
    try { writeConventionsCacheAtomic(root, set); }
    catch (e) { process.stderr.write(`faff conventions mine: could not persist .faff/conventions.json (${e.message})\n`); }
    const json = JSON.stringify(set, null, 2);
    if (rest.includes("--json")) { console.log(json); return 0; }
    console.log(CONVENTIONS_FENCE_OPEN);
    console.log(json);
    console.log(CONVENTIONS_FENCE_CLOSE);
    return 0;
  }

  if (cmd === "get") {
    const key = rest[1];
    if (!key || !CONVENTIONS_KEYS.includes(key)) { process.stderr.write(`faff conventions get: <key> must be one of ${CONVENTIONS_KEYS.join("|")}\n`); return 2; }
    const cfg = loadCfg();
    if (cfg === null) return 2;
    const resolved = resolveConventionCached(root, key, cfg).entry;
    // exit 0 always resolves — the default IS the floor, so `get` never fails for "unset".
    // -d/--default (when given AND resolution genuinely fell to the "default" tier) overrides
    // the vocabulary default with the caller-supplied one — parity with `config get -d`.
    const gd = parseArgs(args, CONVENTIONS_SPEC).values["--default"];
    if (resolved.source === "default" && gd !== undefined) resolved.value = gd;
    if (rest.includes("--json")) { console.log(JSON.stringify(resolved)); return 0; }
    console.log(resolved.value);
    return 0;
  }

  if (cmd === "show") {
    const cachePath = conventionsCachePath(root);
    let stored = null;
    if (fs.existsSync(cachePath)) {
      try { stored = JSON.parse(fs.readFileSync(cachePath, "utf8")); }
      catch { process.stderr.write("faff conventions show: malformed .faff/conventions.json (invalid JSON)\n"); return 2; }
      // A valid-JSON but non-schema-2 file (a schema-1 cache from before FAFF-1068) is stale, not
      // malformed: treat it as absent so a mine re-derives it, never crash on it.
      if (!isUsableCache(stored)) stored = null;
    }
    const cfg = loadCfg();
    if (cfg === null) return 2;
    const overrideBlock = dig(cfg, "conventions");
    const hasOverride = overrideBlock && typeof overrideBlock === "object" && !Array.isArray(overrideBlock)
      && CONVENTIONS_KEYS.some((k) => overrideBlock[k] !== undefined && overrideBlock[k] !== null && String(overrideBlock[k]).trim() !== "");
    if (!stored && !hasOverride) { process.stderr.write("faff conventions show: no conventions mined; run `faff conventions mine`\n"); return 3; }
    const effective = stored && typeof stored === "object" && !Array.isArray(stored) ? JSON.parse(JSON.stringify(stored)) : { schema: CONVENTIONS_SCHEMA, generated_at: null };
    for (const key of CONVENTIONS_KEYS) {
      const v = overrideBlock && overrideBlock[key];
      if (v !== undefined && v !== null && CONVENTIONS_VOCAB[key].includes(String(v))) {
        effective[key] = { key, value: String(v), source: "explicit", confidence: "high", evidence: [{ kind: "config-key", ref: `.faffrc:conventions.${key}`, detail: `explicit override: ${v}` }] };
      } else if (!effective[key]) {
        effective[key] = { key, value: CONVENTIONS_DEFAULTS[key], source: "default", confidence: "low", evidence: [] };
      }
    }
    console.log(JSON.stringify(effective, null, 2));
    return 0;
  }

  process.stderr.write("faff conventions: expected one of mine | get | show\n");
  return 2;
}

module.exports = {
  CONVENTIONS_DEFAULTS, CONVENTIONS_FENCE_CLOSE, CONVENTIONS_FENCE_OPEN, CONVENTIONS_KEYS,
  CONVENTIONS_SCHEMA, CONVENTIONS_SPEC, CONVENTIONS_SURFACE, CONVENTIONS_VOCAB,
  cheapGitSignal, classifyBranchName, classifyCommitSubject, cmdConventions, computeSourceFingerprint,
  conventionsCachePath, detectGateFixedValue, dominantScheme, findStandardsDocs,
  inferConvention, matchDocForKey, mineConventions, readConventionsCache, resolveConvention,
  resolveConventionCached, scanDocs, validateConventionSet, writeConventionsCacheAtomic,
  RECORD_LOCATION_KEYS, RECORD_SOURCES, RECORD_SYNONYMS, scanRecordLocations, recordDirCandidates,
  RULE_SOURCE, RULE_EVIDENCE_KINDS, findRuleFiles, scanRuleFiles, validateRuleManifest,
  GATE_SIGNALS,
};
