// conventions.js: the classifiers, doc and gate matchers, validators and resolvers behind
// `faff conventions`, plus the cache, the record-location scan and the rule-file scan. The cases
// here moved from the module's in-file self-test (FAFF-1419), one test per case, named by the
// case's label. A case that needs a git repository or a folder tree builds its own in a temporary
// folder, including whatever earlier cases of the self-test had added to it, and removes it
// afterwards. The last test runs the command through the real entrypoint.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  CONVENTIONS_DEFAULTS,
  CONVENTIONS_FENCE_CLOSE,
  CONVENTIONS_FENCE_OPEN,
  CONVENTIONS_SCHEMA,
  CONVENTIONS_VOCAB,
  GATE_SIGNALS,
  RECORD_LOCATION_KEYS,
  classifyBranchName,
  classifyCommitSubject,
  computeSourceFingerprint,
  conventionsCachePath,
  dominantScheme,
  findRuleFiles,
  findStandardsDocs,
  matchDocForKey,
  mineConventions,
  readConventionsCache,
  resolveConvention,
  resolveConventionCached,
  scanRecordLocations,
  scanRuleFiles,
  validateConventionSet,
  validateRuleManifest,
  writeConventionsCacheAtomic,
} from "../plugin/skills/faff/bin/lib/conventions.js";
import { runCli } from "./helpers/run-cli.mjs";

function makeTmp(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// ---------------------------------------------------------------------------------------------
// Classifiers
// ---------------------------------------------------------------------------------------------

test("classify: conventional 'fix(FAFF-1): thing'", () => {
  assert.equal(classifyCommitSubject("fix(FAFF-1): thing"), "conventional");
});

test("classify: conventional 'docs: add spec'", () => {
  assert.equal(classifyCommitSubject("docs: add spec"), "conventional");
});

test("classify: conventional with bang 'feat!: breaking'", () => {
  assert.equal(classifyCommitSubject("feat!: breaking"), "conventional");
});

test("classify: bare-imperative 'Fix widget rendering bug'", () => {
  assert.equal(classifyCommitSubject("Fix widget rendering bug"), "bare-imperative");
});

test("classify: bare-imperative 'Note: something' (unknown type)", () => {
  assert.equal(classifyCommitSubject("Note: something"), "bare-imperative");
});

test("classify branch: issue-slug 'faff-1041-discover-conventions'", () => {
  assert.equal(classifyBranchName("faff-1041-discover-conventions"), "issue-slug");
});

test("classify branch: slash-scoped 'feature/widgets'", () => {
  assert.equal(classifyBranchName("feature/widgets"), "slash-scoped");
});

test("classify branch: unclassifiable 'main' -> null", () => {
  assert.equal(classifyBranchName("main"), null);
});

// ---------------------------------------------------------------------------------------------
// dominantScheme: the threshold table, over sample arrays, with no git
// ---------------------------------------------------------------------------------------------

test("dominance: 18/20 (0.9) -> inferred, confidence high", () => {
  const highConf = dominantScheme(Array(18).fill("bare-imperative").concat(Array(2).fill("conventional")), 0.7);
  assert.ok(highConf);
  assert.equal(highConf.value, "bare-imperative");
  assert.equal(highConf.confidence, "high");
});

test("dominance: 15/20 (0.75) -> inferred, confidence medium", () => {
  const medConf = dominantScheme(Array(15).fill("conventional").concat(Array(5).fill("bare-imperative")), 0.7);
  assert.ok(medConf);
  assert.equal(medConf.value, "conventional");
  assert.equal(medConf.confidence, "medium");
});

test("dominance: 10/20 (0.5, below 0.7) -> no adoption (null)", () => {
  const belowThreshold = dominantScheme(Array(10).fill("conventional").concat(Array(10).fill("bare-imperative")), 0.7);
  assert.equal(belowThreshold, null);
});

test("dominance: 19 samples (below the 20 floor) -> no adoption (null)", () => {
  const belowFloor = dominantScheme(Array(19).fill("conventional"), 0.7);
  assert.equal(belowFloor, null);
});

// ---------------------------------------------------------------------------------------------
// validateConventionSet. The set comes from mining the temp folder itself, which is taken to hold
// no docs, git history or rule files, so every key falls to its default. Each test mines its own.
// ---------------------------------------------------------------------------------------------

test("validate: a freshly-mined (all-default) set is valid, current schema", () => {
  const validSet = mineConventions(os.tmpdir(), {});
  assert.equal(validSet.schema, CONVENTIONS_SCHEMA);
  assert.equal(validateConventionSet(validSet).length, 0);
});

test("validate: a schema-1 set is invalid (stale schema)", () => {
  const validSet = mineConventions(os.tmpdir(), {});
  assert.ok(validateConventionSet({ ...validSet, schema: 1 }).length > 0);
});

test("validate: a tmpdir mine has an empty rules array (no CLAUDE.md/.claude/rules there)", () => {
  const validSet = mineConventions(os.tmpdir(), {});
  assert.ok(Array.isArray(validSet.rules));
  assert.equal(validSet.rules.length, 0);
});

test("validate: missing convention is invalid", () => {
  const validSet = mineConventions(os.tmpdir(), {});
  assert.ok(validateConventionSet({ schema: CONVENTIONS_SCHEMA, generated_at: "t", branch_naming: validSet.branch_naming, pr_title: validSet.pr_title }).length > 0);
});

test("validate: out-of-vocabulary value is invalid", () => {
  const validSet = mineConventions(os.tmpdir(), {});
  assert.ok(validateConventionSet({ ...validSet, branch_naming: { ...validSet.branch_naming, value: "camelCase" } }).length > 0);
});

test("validate: default source with non-low confidence is invalid", () => {
  const validSet = mineConventions(os.tmpdir(), {});
  assert.ok(validateConventionSet({ ...validSet, branch_naming: { ...validSet.branch_naming, confidence: "high" } }).length > 0);
});

test("validate: not an object is invalid", () => {
  assert.ok(validateConventionSet([]).length > 0);
});

test("fence constants stay backtick-fenced", () => {
  assert.ok(CONVENTIONS_FENCE_OPEN.startsWith("```"));
  assert.equal(CONVENTIONS_FENCE_CLOSE, "```");
});

// ---------------------------------------------------------------------------------------------
// Doc parsing and gate signals: pure string matchers
// ---------------------------------------------------------------------------------------------

test("doc: 'Conventional Commit PR title' scopes to pr_title only", () => {
  const contribBoth = "## Pull requests\n\n- **Conventional Commit PR title.** The repository squash-merges with the PR title as the commit subject.\n";
  assert.equal(matchDocForKey(contribBoth, "pr_title"), "conventional");
  assert.equal(matchDocForKey(contribBoth, "commit_subject"), null);
});

test("doc: 'Conventional Commits' scoped to commit messages -> commit_subject", () => {
  const commitMsgDoc = "## Commit messages\n\nWe use Conventional Commits for every commit message in this repository.\n";
  assert.equal(matchDocForKey(commitMsgDoc, "commit_subject"), "conventional");
});

test("doc: conflicting statements for the same key -> ambiguous (no adoption)", () => {
  const ambiguousDoc = "Commit messages should be bare imperative, but we also mention Conventional Commits for commit subjects elsewhere.";
  assert.equal(matchDocForKey(ambiguousDoc, "commit_subject"), "ambiguous");
});

test("doc: no statement -> null (no signal)", () => {
  const noSignalDoc = "This project has no rules about commit style.";
  assert.equal(matchDocForKey(noSignalDoc, "commit_subject"), null);
});

test("doc: branch naming issue-slug statement", () => {
  const branchDoc = "Branch naming: use <issue>-<slug> for every feature branch.";
  assert.equal(matchDocForKey(branchDoc, "branch_naming"), "issue-slug");
});

test("doc: branch naming slash-scoped statement", () => {
  const branchSlashDoc = "Branches follow type/scope, e.g. feature/widgets or bugfix/typo.";
  assert.equal(matchDocForKey(branchSlashDoc, "branch_naming"), "slash-scoped");
});

test("gate: commitlint action recognised for commit_subject", () => {
  assert.ok(GATE_SIGNALS.commit_subject.some((re) => re.test("uses: wagoid/commitlint-github-action@v5")));
});

test("gate: semantic-pull-request action recognised for pr_title", () => {
  assert.ok(GATE_SIGNALS.pr_title.some((re) => re.test("uses: amannn/action-semantic-pull-request@v5")));
});

// ---------------------------------------------------------------------------------------------
// Resolution against a real throwaway git repository, so history inference reads real `git log`
// output. The self-test ran cases A, C, D, E and F in one repository (case B used a folder with
// no git), each adding to what the last left behind: the history (A), CONTRIBUTING.md (C), the
// commitlint workflow (E). Each test below rebuilds the repository it needs, up to the step its
// case ran at.
// ---------------------------------------------------------------------------------------------

function git(cwd, args) {
  execFileSync("git", args, { cwd, stdio: "ignore" });
}

// Case A's repository: no docs, and a history of 18 bare-imperative subjects and 2 conventional ones.
function makeHistoryRepo(t) {
  const tmp = makeTmp(t, "faff-conventions-");
  git(tmp, ["init", "-q", "-b", "main"]);
  git(tmp, ["config", "user.email", "test@example.com"]);
  git(tmp, ["config", "user.name", "Test"]);
  git(tmp, ["config", "commit.gpgsign", "false"]);
  for (let i = 0; i < 18; i++) git(tmp, ["commit", "--allow-empty", "--no-verify", "-m", `Do thing number ${i}`]);
  for (let i = 0; i < 2; i++) git(tmp, ["commit", "--allow-empty", "--no-verify", "-m", `fix: thing ${i}`]);
  return tmp;
}

// Case C's addition: a doc that states a branch-naming convention and nothing about commit subjects.
function writeContributing(tmp) {
  fs.writeFileSync(path.join(tmp, "CONTRIBUTING.md"), "Branch naming: use <issue>-<slug> for every feature branch.\n");
}

// Case E's addition: a workflow that runs commitlint.
function writeCommitlintGate(tmp) {
  fs.mkdirSync(path.join(tmp, ".github", "workflows"), { recursive: true });
  fs.writeFileSync(path.join(tmp, ".github", "workflows", "lint.yml"), "jobs:\n  lint:\n    steps:\n      - uses: wagoid/commitlint-github-action@v5\n");
}

test("tmp-repo A: inferred bare-imperative from real git history", (t) => {
  const tmp = makeHistoryRepo(t);
  const cfgEmpty = {};
  const caseA = resolveConvention(tmp, "commit_subject", cfgEmpty);
  assert.equal(caseA.source, "inferred");
  assert.equal(caseA.value, "bare-imperative");
  assert.equal(caseA.confidence, "high");
});

test("tmp-repo A: evidence cites git-log", (t) => {
  const tmp = makeHistoryRepo(t);
  const cfgEmpty = {};
  const caseA = resolveConvention(tmp, "commit_subject", cfgEmpty);
  assert.ok(caseA.evidence[0]);
  assert.equal(caseA.evidence[0].kind, "history");
  assert.match(caseA.evidence[0].ref, /git-log/);
});

test("barren dir (no git at all): falls to default, never crashes", (t) => {
  const barren = makeTmp(t, "faff-conventions-barren-");
  const cfgEmpty = {};
  const caseB = resolveConvention(barren, "commit_subject", cfgEmpty);
  assert.equal(caseB.source, "default");
  assert.equal(caseB.value, "conventional");
  assert.equal(caseB.confidence, "low");
});

test("tmp-repo C: explicit config beats a documented convention", (t) => {
  const tmp = makeHistoryRepo(t);
  writeContributing(tmp);
  const cfgExplicit = { conventions: { branch_naming: "slash-scoped" } };
  const caseC = resolveConvention(tmp, "branch_naming", cfgExplicit);
  assert.equal(caseC.source, "explicit");
  assert.equal(caseC.value, "slash-scoped");
});

test("tmp-repo C: without the override, the doc statement wins (documented)", (t) => {
  const tmp = makeHistoryRepo(t);
  writeContributing(tmp);
  const cfgEmpty = {};
  const caseCNoOverride = resolveConvention(tmp, "branch_naming", cfgEmpty);
  assert.equal(caseCNoOverride.source, "documented");
  assert.equal(caseCNoOverride.value, "issue-slug");
});

test("tmp-repo D: out-of-vocabulary explicit value falls through (never invented)", (t) => {
  const tmp = makeHistoryRepo(t);
  writeContributing(tmp);
  const cfgBogus = { conventions: { branch_naming: "camelCase-branches" } };
  const caseD = resolveConvention(tmp, "branch_naming", cfgBogus);
  assert.notEqual(caseD.source, "explicit");
  assert.ok(CONVENTIONS_VOCAB.branch_naming.includes(caseD.value));
});

test("tmp-repo E: a discovered CI gate overrides bare-imperative-dominant history", (t) => {
  const tmp = makeHistoryRepo(t);
  writeContributing(tmp);
  writeCommitlintGate(tmp);
  const cfgEmpty = {};
  const caseE = resolveConvention(tmp, "commit_subject", cfgEmpty);
  assert.equal(caseE.source, "documented");
  assert.equal(caseE.value, "conventional");
});

test("tmp-repo F: pr_title mirrors commit_subject's resolved value + source", (t) => {
  const tmp = makeHistoryRepo(t);
  writeContributing(tmp);
  writeCommitlintGate(tmp);
  const cfgEmpty = {};
  const caseE = resolveConvention(tmp, "commit_subject", cfgEmpty);
  const caseF = resolveConvention(tmp, "pr_title", cfgEmpty);
  assert.equal(caseF.value, caseE.value);
  assert.equal(caseF.source, caseE.source);
});

// ---------------------------------------------------------------------------------------------
// The .faff/conventions.json cache (FAFF-1068). A fresh folder with no git or docs, so a
// re-derive gives the defaults. The self-test ran these in one folder, each step on the last
// one's cache file; the helpers below rebuild the steps a case depends on.
// ---------------------------------------------------------------------------------------------

// A cache on disk whose branch_naming holds a value that re-deriving would never give
// ("slash-scoped", where the default is "issue-slug"), under a fingerprint that matches the folder.
function plantCache(ctmp) {
  const planted = mineConventions(ctmp, {});
  planted.branch_naming = { key: "branch_naming", value: "slash-scoped", source: "documented", confidence: "high", evidence: [{ kind: "doc-file", ref: "planted", detail: "planted cache value" }] };
  planted.source_fingerprint = computeSourceFingerprint(ctmp, {});
  writeConventionsCacheAtomic(ctmp, planted);
}

// The planted cache with its stored fingerprint corrupted, then one get, which re-derives and
// refreshes the cache. Returns the get's result.
function getAfterStaleFingerprint(ctmp) {
  plantCache(ctmp);
  const stale = readConventionsCache(ctmp);
  stale.source_fingerprint = "0".repeat(64);
  writeConventionsCacheAtomic(ctmp, stale);
  return resolveConventionCached(ctmp, "branch_naming", {});
}

test("cache: mine writes a schema-2 .faff/conventions.json that validates", (t) => {
  const ctmp = makeTmp(t, "faff-conventions-cache-");
  writeConventionsCacheAtomic(ctmp, mineConventions(ctmp, {}));
  const onDisk = readConventionsCache(ctmp);
  assert.ok(fs.existsSync(conventionsCachePath(ctmp)));
  assert.ok(onDisk);
  assert.equal(onDisk.schema, CONVENTIONS_SCHEMA);
  assert.equal(validateConventionSet(onDisk).length, 0);
});

test("cache: get returns the cached value on a fingerprint match (no re-derive)", (t) => {
  const ctmp = makeTmp(t, "faff-conventions-cache-");
  plantCache(ctmp);
  const hitRes = resolveConventionCached(ctmp, "branch_naming", {});
  assert.equal(hitRes.hit, true);
  assert.equal(hitRes.entry.value, "slash-scoped");
});

test("cache: fingerprint mismatch re-derives (byte-identical default) and refreshes", (t) => {
  const ctmp = makeTmp(t, "faff-conventions-cache-");
  const missRes = getAfterStaleFingerprint(ctmp);
  assert.equal(missRes.hit, false);
  assert.equal(missRes.entry.value, CONVENTIONS_DEFAULTS.branch_naming);
});

test("cache: a re-derive refreshes the cache with a matching fingerprint", (t) => {
  const ctmp = makeTmp(t, "faff-conventions-cache-");
  getAfterStaleFingerprint(ctmp);
  const refreshed = readConventionsCache(ctmp);
  assert.ok(refreshed);
  assert.equal(refreshed.source_fingerprint, computeSourceFingerprint(ctmp, {}));
});

test("cache: a torn (invalid-JSON) file is treated as absent -> re-derives, never crashes", (t) => {
  const ctmp = makeTmp(t, "faff-conventions-cache-");
  writeConventionsCacheAtomic(ctmp, mineConventions(ctmp, {}));
  fs.writeFileSync(conventionsCachePath(ctmp), "{ not valid json");
  const tornRes = resolveConventionCached(ctmp, "commit_subject", {});
  assert.equal(tornRes.hit, false);
  assert.equal(tornRes.entry.value, CONVENTIONS_DEFAULTS.commit_subject);
});

// ---------------------------------------------------------------------------------------------
// The record-location scan (FAFF-1069): real folders, no git repository needed
// ---------------------------------------------------------------------------------------------

function makeRecordRoot(t, base, subs) {
  const d = makeTmp(t, `faff-records-${base}-`);
  for (const s of subs) fs.mkdirSync(path.join(d, s), { recursive: true });
  return d;
}

test("record: docs/adr resolves adr_docs_path to docs/adr (default)", (t) => {
  const rtmp = makeRecordRoot(t, "adr", ["docs/adr", "docs/adr/archived"]);
  const rl = scanRecordLocations(rtmp, {});
  assert.equal(rl.adr_docs_path.value, "docs/adr");
  assert.equal(rl.adr_docs_path.source, "default");
});

test("record: co-located docs/adr/archived -> adr_superseded_docs_path synonym-mapped low", (t) => {
  const rtmp = makeRecordRoot(t, "adr", ["docs/adr", "docs/adr/archived"]);
  const rl = scanRecordLocations(rtmp, {});
  assert.equal(rl.adr_superseded_docs_path.value, "docs/adr/archived");
  assert.equal(rl.adr_superseded_docs_path.source, "synonym-mapped");
  assert.equal(rl.adr_superseded_docs_path.confidence, "low");
});

test("record: co-located dirs map to DISTINCT keys (no collision)", (t) => {
  const rtmp = makeRecordRoot(t, "adr", ["docs/adr", "docs/adr/archived"]);
  const rl = scanRecordLocations(rtmp, {});
  assert.ok(rl.adr_docs_path.value !== rl.adr_superseded_docs_path.value);
});

test("record: a synonym-mapped hit cites doc-file evidence", (t) => {
  const rtmp = makeRecordRoot(t, "adr", ["docs/adr", "docs/adr/archived"]);
  const rl = scanRecordLocations(rtmp, {});
  assert.ok(rl.adr_superseded_docs_path.evidence[0]);
  assert.equal(rl.adr_superseded_docs_path.evidence[0].kind, "doc-file");
});

test("record: a freshly-mined set with record_locations validates", (t) => {
  const rtmp = makeRecordRoot(t, "adr", ["docs/adr", "docs/adr/archived"]);
  assert.equal(validateConventionSet(mineConventions(rtmp, {})).length, 0);
});

test("record: docs/decisions -> adr_docs_path synonym-mapped low value docs/decisions", (t) => {
  const rtmp = makeRecordRoot(t, "dec", ["docs/decisions"]);
  const rl = scanRecordLocations(rtmp, {});
  assert.equal(rl.adr_docs_path.value, "docs/decisions");
  assert.equal(rl.adr_docs_path.source, "synonym-mapped");
  assert.equal(rl.adr_docs_path.confidence, "low");
});

test("record: README-stated custom 'graveyard' maps adr_superseded_docs_path documented high", (t) => {
  const rtmp = makeRecordRoot(t, "readme", ["docs/adr", "docs/adr/graveyard"]);
  fs.writeFileSync(path.join(rtmp, "docs/adr/README.md"), "Superseded ADRs: decisions are archived to `graveyard/`.\n");
  const rl = scanRecordLocations(rtmp, {});
  assert.equal(rl.adr_superseded_docs_path.value, "docs/adr/graveyard");
  assert.equal(rl.adr_superseded_docs_path.source, "documented");
  assert.equal(rl.adr_superseded_docs_path.confidence, "high");
});

test("record: README naming a nonexistent dir -> adr_superseded stays default (no false positive)", (t) => {
  const rtmp = makeRecordRoot(t, "readme-absent", ["docs/adr"]);
  fs.writeFileSync(path.join(rtmp, "docs/adr/README.md"), "Superseded ADRs move to `graveyard/`.\n");
  const rl = scanRecordLocations(rtmp, {});
  assert.equal(rl.adr_superseded_docs_path.source, "default");
});

test("record: doc/-only ladder maps doc/decisions -> adr_docs_path synonym-mapped value doc/decisions", (t) => {
  const rtmp = makeRecordRoot(t, "doconly", ["doc/decisions"]);
  const rl = scanRecordLocations(rtmp, {});
  assert.equal(rl.adr_docs_path.value, "doc/decisions");
  assert.equal(rl.adr_docs_path.source, "synonym-mapped");
});

test("record: docs/prdr does not map to prd_docs_path (exact equality, not substring)", (t) => {
  const rtmp = makeRecordRoot(t, "prdr", ["docs/prdr"]);
  const rl = scanRecordLocations(rtmp, {});
  assert.equal(rl.prd_docs_path.value, "docs/prd");
  assert.equal(rl.prd_docs_path.source, "default");
});

test("record: docs/prdr IS the prdr ladder default (source default, no offer)", (t) => {
  const rtmp = makeRecordRoot(t, "prdr", ["docs/prdr"]);
  const rl = scanRecordLocations(rtmp, {});
  assert.equal(rl.prdr_docs_path.value, "docs/prdr");
  assert.equal(rl.prdr_docs_path.source, "default");
});

test("record: no-signal repo -> every record key source default", (t) => {
  const rtmp = makeTmp(t, "faff-records-none-");
  const rl = scanRecordLocations(rtmp, {});
  assert.ok(RECORD_LOCATION_KEYS.every((k) => rl[k].source === "default"));
});

test("record: no-signal repo -> no synonym-mapped entry", (t) => {
  const rtmp = makeTmp(t, "faff-records-none-");
  const rl = scanRecordLocations(rtmp, {});
  assert.ok(!RECORD_LOCATION_KEYS.some((k) => rl[k].source === "synonym-mapped"));
});

// ---------------------------------------------------------------------------------------------
// The record_locations validator: pure. The fixtures are built afresh by each test.
// ---------------------------------------------------------------------------------------------

function recordValidatorFixtures() {
  const styleDefault = (k, val) => ({ key: k, value: val, source: "default", confidence: "low", evidence: [] });
  const base = { schema: CONVENTIONS_SCHEMA, generated_at: "t", rules: [],
    branch_naming: styleDefault("branch_naming", "issue-slug"),
    commit_subject: styleDefault("commit_subject", "conventional"),
    pr_title: styleDefault("pr_title", "conventional") };
  const rlValid = {};
  for (const k of RECORD_LOCATION_KEYS) rlValid[k] = { key: k, value: `docs/${k}`, source: "default", confidence: "low", evidence: [] };
  return { base, rlValid };
}

test("record validate: a set WITHOUT record_locations is valid (back-compat)", () => {
  const { base } = recordValidatorFixtures();
  assert.equal(validateConventionSet(base).length, 0);
});

test("record validate: a well-formed record_locations passes", () => {
  const { base, rlValid } = recordValidatorFixtures();
  assert.equal(validateConventionSet({ ...base, record_locations: rlValid }).length, 0);
});

test("record validate: an out-of-vocabulary record source is rejected", () => {
  const { base, rlValid } = recordValidatorFixtures();
  const badSource = JSON.parse(JSON.stringify(rlValid));
  badSource.adr_docs_path = { key: "adr_docs_path", value: "docs/adr", source: "inferred", confidence: "high", evidence: [{ kind: "doc-file", ref: "docs/adr" }] };
  assert.ok(validateConventionSet({ ...base, record_locations: badSource }).length > 0);
});

test("record validate: synonym-mapped with confidence != low is rejected", () => {
  const { base, rlValid } = recordValidatorFixtures();
  const badConf = JSON.parse(JSON.stringify(rlValid));
  badConf.adr_docs_path = { key: "adr_docs_path", value: "docs/decisions", source: "synonym-mapped", confidence: "high", evidence: [{ kind: "doc-file", ref: "docs/decisions" }] };
  assert.ok(validateConventionSet({ ...base, record_locations: badConf }).length > 0);
});

test("record validate: a non-default record source with no evidence is rejected", () => {
  const { base, rlValid } = recordValidatorFixtures();
  const noEvidence = JSON.parse(JSON.stringify(rlValid));
  noEvidence.adr_docs_path = { key: "adr_docs_path", value: "docs/decisions", source: "synonym-mapped", confidence: "low", evidence: [] };
  assert.ok(validateConventionSet({ ...base, record_locations: noEvidence }).length > 0);
});

// ---------------------------------------------------------------------------------------------
// Rule-file discovery (FAFF-1082). The self-test ran these in one folder: empty first, then with
// the rule files added, then with the two symlinks added. Each test builds the folder as it stood
// at its case.
// ---------------------------------------------------------------------------------------------

// A root CLAUDE.md and a nested .claude/rules/managed folder holding two .md files and one .txt file.
function addRuleFiles(root) {
  fs.writeFileSync(path.join(root, "CLAUDE.md"), "# rules load automatically\n");
  fs.mkdirSync(path.join(root, ".claude", "rules", "managed"), { recursive: true });
  fs.writeFileSync(path.join(root, ".claude", "rules", "managed", "documentation.md"), "# doc standards\n");
  fs.writeFileSync(path.join(root, ".claude", "rules", "managed", "general.md"), "# general rules\n");
  // A non-.md file under .claude/rules must never be picked up.
  fs.writeFileSync(path.join(root, ".claude", "rules", "managed", "notes.txt"), "not markdown\n");
}

function makeRuleRoot(t) {
  const ruleTmp = makeTmp(t, "faff-conventions-rules-");
  addRuleFiles(ruleTmp);
  return ruleTmp;
}

// The rule files plus a symlinked folder and a symlinked file under .claude/rules. Where the
// sandbox refuses symlinks, none is made.
function makeRuleRootWithSymlinks(t) {
  const ruleTmp = makeRuleRoot(t);
  const outsideTarget = makeTmp(t, "faff-conventions-rules-outside-");
  fs.writeFileSync(path.join(outsideTarget, "escaped.md"), "# should never be discovered\n");
  try { fs.symlinkSync(outsideTarget, path.join(ruleTmp, ".claude", "rules", "linked-dir")); } catch { /* symlink perms unavailable in this sandbox */ }
  try { fs.symlinkSync(path.join(ruleTmp, "CLAUDE.md"), path.join(ruleTmp, ".claude", "rules", "managed", "linked.md")); } catch { /* symlink perms unavailable */ }
  return ruleTmp;
}

// What the key resolves to in one folder before and after the rule files are added to it.
function resolveAcrossRuleFiles(t, key) {
  const ruleTmp = makeTmp(t, "faff-conventions-rules-");
  const cfgEmptyRules = {};
  const before = resolveConvention(ruleTmp, key, cfgEmptyRules);
  addRuleFiles(ruleTmp);
  const after = resolveConvention(ruleTmp, key, cfgEmptyRules);
  return { before, after };
}

test("rules: no CLAUDE.md / .claude/rules -> empty array", (t) => {
  const ruleTmp = makeTmp(t, "faff-conventions-rules-");
  assert.equal(findRuleFiles(ruleTmp).length, 0);
  assert.equal(scanRuleFiles(ruleTmp).length, 0);
});

test("rules: CLAUDE.md discovered", (t) => {
  const rels = findRuleFiles(makeRuleRoot(t));
  assert.ok(rels.includes("CLAUDE.md"));
});

test("rules: nested .claude/rules/**/*.md discovered at depth", (t) => {
  const rels = findRuleFiles(makeRuleRoot(t));
  assert.ok(rels.includes(".claude/rules/managed/documentation.md"));
  assert.ok(rels.includes(".claude/rules/managed/general.md"));
});

test("rules: non-.md file under .claude/rules excluded", (t) => {
  const rels = findRuleFiles(makeRuleRoot(t));
  assert.ok(!rels.includes(".claude/rules/managed/notes.txt"));
});

test("rules: CLAUDE.md ordered first", (t) => {
  const rels = findRuleFiles(makeRuleRoot(t));
  assert.equal(rels[0], "CLAUDE.md");
});

test("rules: .claude/rules entries alphabetically ordered", (t) => {
  const rels = findRuleFiles(makeRuleRoot(t));
  assert.equal(rels.slice(1).join("|"), [...rels.slice(1)].sort().join("|"));
});

test("rules: entry shape {key,value,source,confidence,evidence}", (t) => {
  const entries = scanRuleFiles(makeRuleRoot(t));
  const docEntry = entries.find((e) => e.key === ".claude/rules/managed/documentation.md");
  assert.ok(docEntry);
  assert.equal(docEntry.value, docEntry.key);
  assert.equal(docEntry.source, "discovered");
  assert.equal(docEntry.confidence, "high");
  assert.ok(Array.isArray(docEntry.evidence));
  assert.equal(docEntry.evidence.length, 1);
  assert.equal(docEntry.evidence[0].kind, "rule-file");
  assert.equal(docEntry.evidence[0].ref, docEntry.key);
});

test("rules: one entry per discovered file, keys unique", (t) => {
  const ruleTmp = makeRuleRoot(t);
  const rels = findRuleFiles(ruleTmp);
  const entries = scanRuleFiles(ruleTmp);
  assert.ok(entries.length === rels.length);
  assert.ok(new Set(entries.map((e) => e.key)).size === entries.length);
});

test("rules: branch_naming resolution unchanged by rule files", (t) => {
  const { before, after } = resolveAcrossRuleFiles(t, "branch_naming");
  assert.equal(JSON.stringify(before), JSON.stringify(after));
});

test("rules: commit_subject resolution unchanged by rule files", (t) => {
  const { before, after } = resolveAcrossRuleFiles(t, "commit_subject");
  assert.equal(JSON.stringify(before), JSON.stringify(after));
});

test("rules: pr_title resolution unchanged by rule files", (t) => {
  const { before, after } = resolveAcrossRuleFiles(t, "pr_title");
  assert.equal(JSON.stringify(before), JSON.stringify(after));
});

test("rules: findStandardsDocs untouched by rule files", (t) => {
  const ruleTmp = makeRuleRoot(t);
  assert.ok(!findStandardsDocs(ruleTmp).some((d) => d.startsWith(".claude/")));
});

test("rules: mineConventions attaches set.rules with the discovered entries", (t) => {
  const ruleTmp = makeRuleRoot(t);
  const entries = scanRuleFiles(ruleTmp);
  const minedWithRules = mineConventions(ruleTmp, {});
  assert.ok(minedWithRules.rules.length === entries.length);
});

test("rules: a freshly-mined set with rules validates (schema 3)", (t) => {
  const ruleTmp = makeRuleRoot(t);
  const minedWithRules = mineConventions(ruleTmp, {});
  assert.equal(minedWithRules.schema, CONVENTIONS_SCHEMA);
  assert.equal(validateConventionSet(minedWithRules).length, 0);
});

test("rules: symlinked dir under .claude/rules skipped", (t) => {
  const relsWithSymlinks = findRuleFiles(makeRuleRootWithSymlinks(t));
  assert.ok(!relsWithSymlinks.some((r) => r.includes("linked-dir")));
});

test("rules: symlinked file under .claude/rules skipped", (t) => {
  const relsWithSymlinks = findRuleFiles(makeRuleRootWithSymlinks(t));
  assert.ok(!relsWithSymlinks.includes(".claude/rules/managed/linked.md"));
});

// ---------------------------------------------------------------------------------------------
// validateRuleManifest: pure. Each test builds its own entry.
// ---------------------------------------------------------------------------------------------

function goodRuleEntry() {
  return { key: "CLAUDE.md", value: "CLAUDE.md", source: "discovered", confidence: "high", evidence: [{ kind: "rule-file", ref: "CLAUDE.md", detail: "CLAUDE.md discovered as a repository rule file" }] };
}

test("rules validate: not an array is invalid", () => {
  assert.ok(validateRuleManifest("nope").length > 0);
});

test("rules validate: empty array is valid", () => {
  assert.equal(validateRuleManifest([]).length, 0);
});

test("rules validate: a well-formed entry passes", () => {
  assert.equal(validateRuleManifest([goodRuleEntry()]).length, 0);
});

test("rules validate: duplicate key rejected", () => {
  const goodEntry = goodRuleEntry();
  assert.ok(validateRuleManifest([goodEntry, goodEntry]).length > 0);
});

test("rules validate: wrong source rejected", () => {
  assert.ok(validateRuleManifest([{ ...goodRuleEntry(), source: "documented" }]).length > 0);
});

test("rules validate: wrong confidence rejected", () => {
  assert.ok(validateRuleManifest([{ ...goodRuleEntry(), confidence: "low" }]).length > 0);
});

test("rules validate: missing evidence rejected", () => {
  assert.ok(validateRuleManifest([{ ...goodRuleEntry(), evidence: [] }]).length > 0);
});

test("rules validate: wrong evidence.kind rejected", () => {
  assert.ok(validateRuleManifest([{ ...goodRuleEntry(), evidence: [{ kind: "doc-file", ref: "CLAUDE.md" }] }]).length > 0);
});

// ---------------------------------------------------------------------------------------------
// Cache fingerprint against a rule-file change
// ---------------------------------------------------------------------------------------------

test("rules: fingerprint changes when a discovered rule file's content/stat changes", (t) => {
  const fptmp = makeTmp(t, "faff-conventions-rules-fp-");
  fs.mkdirSync(path.join(fptmp, ".claude", "rules"), { recursive: true });
  fs.writeFileSync(path.join(fptmp, ".claude", "rules", "general.md"), "v1\n");
  const fp1 = computeSourceFingerprint(fptmp, {});
  // Force a distinct mtime (some filesystems have coarse mtime resolution).
  const future = new Date(Date.now() + 5000);
  fs.writeFileSync(path.join(fptmp, ".claude", "rules", "general.md"), "v2, a longer body\n");
  fs.utimesSync(path.join(fptmp, ".claude", "rules", "general.md"), future, future);
  const fp2 = computeSourceFingerprint(fptmp, {});
  assert.ok(fp1 !== fp2);
});

// ---------------------------------------------------------------------------------------------
// The command through the real entrypoint, from a folder with its own .faff/config.yaml and no
// --root, so the root is the working folder. `show` only reads.
// ---------------------------------------------------------------------------------------------

test("show with no --root reads the working folder's config -> exit 0 with the explicit override", (t) => {
  const root = makeTmp(t, "faff-conventions-cli-");
  fs.mkdirSync(path.join(root, ".faff"));
  fs.writeFileSync(path.join(root, ".faff", "config.yaml"), "conventions:\n  branch_naming: slash-scoped\n");
  const r = runCli(["conventions", "show"], { cwd: root });
  assert.equal(r.code, 0);
  const shown = JSON.parse(r.stdout);
  assert.equal(shown.branch_naming.source, "explicit");
  assert.equal(shown.branch_naming.value, "slash-scoped");
  assert.equal(shown.commit_subject.source, "default");
});
