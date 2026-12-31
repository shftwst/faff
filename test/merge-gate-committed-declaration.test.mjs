// FAFF-1490: the merge gate keeps an unattended declaration committed on the base branch.
//
// For an unstamped L3 run the gate counts the run as unattended when local config declares it or when
// the config committed on the base branch does. Local config can add the declaration and cannot remove
// one the base branch holds. These tests drive the real `faff merge-gate` entrypoint:
//   - the git-only path (`--local`) against real git repositories, and
//   - the pull-request path against the shared stub `gh`, which answers the committed read's
//     `git/ref`, `git/trees` and `git/blobs` calls and logs each one.
// The reader is also called directly, with a `gh` caller that records the options of every call.
// Nothing here reaches a real forge.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, symlinkSync, chmodSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join, basename, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { runCli } from "./helpers/run-cli.mjs";
import { installStubGh, FORGE_IDS, committedConfig, treeBody, treeEntry, blobBody, sha256Hex, DECLARING_CONFIG } from "./helpers/stub-gh.mjs";
import { grantedRun, trustToml } from "./helpers/governed-run.mjs";
import { readMergeGateSources } from "./helpers/merge-gate-modules.mjs";

const require = createRequire(import.meta.url);
const HERE = dirname(fileURLToPath(import.meta.url));
const LIB = join(HERE, "..", "plugin", "skills", "faff", "bin", "lib");
const declaration = require(join(LIB, "merge-gate-declaration.js"));
const floor = require(join(LIB, "merge-gate-floor.js"));
const shared = require(join(LIB, "shared-infra.js"));
const { loadConfig } = require(join(LIB, "config.js"));
const { declaredUnattendedFromConfig } = require(join(LIB, "sentry.js"));

const ISSUE = "FAFF-1490";
const REPO = "owner/repo";
const SILENT_CONFIG = "appetite: high\n";
const INTEGRITY_BLOCKER = /corrective-artifact integrity unasserted at L3/;

// --- fixtures ------------------------------------------------------------------------------------------

const cleanups = [];
after(() => { for (const fn of cleanups.reverse()) { try { fn(); } catch { /* best effort */ } } });
const mkTmp = (prefix) => {
  const d = mkdtempSync(join(tmpdir(), prefix));
  cleanups.push(() => rmSync(d, { recursive: true, force: true }));
  return d;
};
const stubGh = (cfg) => {
  const g = installStubGh(cfg);
  cleanups.push(g.cleanup);
  return g;
};

const git = (cwd, ...args) => spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
const gitOut = (cwd, ...args) => git(cwd, ...args).stdout.trim();
const mustGit = (cwd, ...args) => {
  const r = git(cwd, ...args);
  assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
  return r;
};
const branchTip = (dir, name) => gitOut(dir, "rev-parse", `refs/heads/${name}`);

function initRepo(dir, base = "main") {
  git(dir, "init", "-q", "-b", base);
  git(dir, "config", "user.email", "t@t.t");
  git(dir, "config", "user.name", "t");
  git(dir, "config", "commit.gpgsign", "false");
}

function seedFloor(runDir) {
  mkdirSync(join(runDir, ISSUE), { recursive: true });
  writeFileSync(join(runDir, ISSUE, "ac-checklist.json"), JSON.stringify({ all_verified: true }));
  writeFileSync(join(runDir, ISSUE, "review-verdict.json"), JSON.stringify({ signal: "pass", findings: [] }));
}

function writeAnchor(dir, runDir, level) {
  const file = join(dir, ".faff", "anchors", basename(runDir), ISSUE, "run-ledger.json");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ run_id: basename(runDir), level }));
}

// The declared repository: the base branch commits .faff/config.yaml with the declaration, a .gitignore
// entry for the overlay and a package.json whose test script passes; the feature branch is one commit
// ahead and carries a committed L3 anchor; the run directory holds a passing acceptance checklist and
// review verdict and no custody verdict. `older` adds a commit before the config, for tests that need an
// earlier commit with no config file in it. `place: "root"` keeps the config in the deprecated root file.
function declaredRepo({ base = "main", config = DECLARING_CONFIG, level = "L3", older = false, place = "dot" } = {}) {
  const dir = mkTmp("fc-repo-");
  const runDir = mkTmp("fc-run-");
  initRepo(dir, base);
  let olderSha = null;
  if (older) {
    writeFileSync(join(dir, "README.md"), "before the config\n");
    mustGit(dir, "add", "-A");
    mustGit(dir, "commit", "-qm", "before the config");
    olderSha = gitOut(dir, "rev-parse", "HEAD");
  }
  writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { test: "true" } }));
  writeFileSync(join(dir, ".gitignore"), ".faff/config.local.yaml\n");
  if (place === "root") {
    writeFileSync(join(dir, ".faffrc.yaml"), config);
  } else {
    mkdirSync(join(dir, ".faff"), { recursive: true });
    writeFileSync(join(dir, ".faff", "config.yaml"), config);
  }
  mustGit(dir, "add", "-A");
  mustGit(dir, "commit", "-qm", "base config");
  mustGit(dir, "checkout", "-qb", "feature");
  writeFileSync(join(dir, "feature.txt"), "feature work\n");
  writeAnchor(dir, runDir, level);
  mustGit(dir, "add", "-A");
  mustGit(dir, "commit", "-qm", "feature work and anchor");
  seedFloor(runDir);
  return { dir, runDir, base, olderSha, tip: gitOut(dir, "rev-parse", "HEAD") };
}

const writeOverlay = (dir, value) => {
  mkdirSync(join(dir, ".faff"), { recursive: true });
  writeFileSync(join(dir, ".faff", "config.local.yaml"), `autonomous:\n  unattended: ${value}\n`);
};

// Whether local config alone (the working tree's base file merged with the overlay) declares the run
// unattended: the question the gate asked before this change.
const localDeclares = (cwd) => declaredUnattendedFromConfig(loadConfig(cwd)[0]);

function runGate(repo, { level = "L3", extra = [], json = true, cwd, env } = {}) {
  const args = ["merge-gate", "--local", "--issue", ISSUE, "--run-dir", repo.runDir, "--level", level, ...(json ? ["--json"] : []), "--execute", ...extra];
  const r = runCli(args, { cwd: cwd ?? repo.dir, ...(env ? { env } : {}) });
  return { code: r.code, out: json ? JSON.parse(r.stdout.trim()) : null, stdout: r.stdout, stderr: r.stderr };
}

const lineAfterIntegrity = (blockers) => {
  const i = blockers.findIndex((b) => INTEGRITY_BLOCKER.test(b));
  return i < 0 ? undefined : blockers[i + 1];
};

function writeCustodyVerdict(runDir) {
  const text = JSON.stringify({
    schema_version: 1, faff_version: "0.44.0", run_id: basename(runDir), issue: ISSUE,
    verified_at: "2026-12-25T00:00:00.000Z", merge_state_at_verification: "pre-merge",
    classification: "clean", paths: [], detail: "digest-verified, no diffs against the held manifest",
  });
  const file = join(runDir, ISSUE, "custody-verdict.json");
  writeFileSync(file, text);
  return ["--custody-verdict", file, "--custody-verdict-sha256", createHash("sha256").update(text, "utf8").digest("hex")];
}

// --- the git-only gate end to end ----------------------------------------------------------------------

test("reported case: a git-ignored overlay that sets the key to false no longer lets an unstamped L3 merge through", () => {
  const repo = declaredRepo();
  writeOverlay(repo.dir, false);
  assert.equal(localDeclares(repo.dir), false, "local config alone does not declare the run unattended");
  assert.equal(floor.resolveIntegrity(repo.runDir, ISSUE, "L3", undefined, loadConfig(repo.dir)[0]).state, "unasserted-ok", "the integrity leg given local config alone passes");
  const before = branchTip(repo.dir, "main");

  const r = runGate(repo);

  assert.equal(r.code, 1, r.stdout + r.stderr);
  assert.equal(r.out.verdict, "refuse");
  assert.equal(r.out.merged, false);
  assert.match(lineAfterIntegrity(r.out.blockers), /base branch main declares the run unattended/);
  assert.deepEqual(r.out.committed_declaration, { state: "declared", base_ref: "main", source: "local-ref" });
  assert.equal(branchTip(repo.dir, "main"), before, "the base branch does not move");
  assert.equal(existsSync(join(repo.runDir, ISSUE, "merge-record.json")), false);
});

test("an uncommitted edit of the tracked config file that sets the key to false refuses the same way", () => {
  const repo = declaredRepo();
  writeFileSync(join(repo.dir, ".faff", "config.yaml"), "autonomous:\n  unattended: false\n");
  assert.equal(localDeclares(repo.dir), false);
  const before = branchTip(repo.dir, "main");

  const r = runGate(repo);

  assert.equal(r.code, 1);
  assert.equal(r.out.verdict, "refuse");
  assert.equal(r.out.committed_declaration.state, "declared");
  assert.equal(branchTip(repo.dir, "main"), before);
});

test("a commit on the branch being merged that sets the key to false refuses the same way", () => {
  const repo = declaredRepo();
  writeFileSync(join(repo.dir, ".faff", "config.yaml"), "autonomous:\n  unattended: false\n");
  git(repo.dir, "commit", "-qam", "switch the declaration off on the feature branch");
  assert.equal(localDeclares(repo.dir), false);
  const before = branchTip(repo.dir, "main");

  const r = runGate(repo);

  assert.equal(r.code, 1);
  assert.equal(r.out.verdict, "refuse");
  assert.equal(r.out.committed_declaration.state, "declared");
  assert.equal(branchTip(repo.dir, "main"), before);
});

test("a linked worktree with no overlay of its own refuses when the main checkout's overlay says false", () => {
  const repo = declaredRepo();
  git(repo.dir, "checkout", "-q", "main");
  writeOverlay(repo.dir, false);
  const linked = join(mkTmp("fc-linked-"), "feature-worktree");
  assert.equal(git(repo.dir, "worktree", "add", "-q", linked, "feature").status, 0);
  assert.equal(existsSync(join(linked, ".faff", "config.local.yaml")), false, "the linked worktree has no overlay of its own");
  assert.equal(localDeclares(linked), false, "the main checkout's overlay is the one local config reads there");
  const before = branchTip(repo.dir, "main");

  const r = runGate(repo, { cwd: linked });

  assert.equal(r.code, 1, r.stdout + r.stderr);
  assert.equal(r.out.verdict, "refuse");
  assert.equal(r.out.committed_declaration.state, "declared");
  assert.equal(branchTip(repo.dir, "main"), before);
});

test("a clean custody stamp still merges whatever the overlay says, and no committed read happens", () => {
  const repo = declaredRepo();
  writeOverlay(repo.dir, false);
  const stamp = writeCustodyVerdict(repo.runDir);

  const r = runGate(repo, { extra: stamp });

  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.equal(r.out.verdict, "merge-ok");
  assert.equal(r.out.integrity, "custody-trusted");
  assert.equal("committed_declaration" in r.out, false);
  assert.equal(branchTip(repo.dir, "main"), repo.tip);
});

test("a base branch that declares nothing leaves an unstamped L3 merge as it was and reports not-declared", () => {
  const repo = declaredRepo({ config: SILENT_CONFIG });

  const r = runGate(repo);

  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.equal(r.out.verdict, "merge-ok");
  assert.equal(r.out.merged, true);
  assert.deepEqual(r.out.committed_declaration, { state: "not-declared", base_ref: "main", source: "local-ref" });
  assert.equal(branchTip(repo.dir, "main"), repo.tip);
});

test("a declaration that exists only in local config still refuses, with no committed read in the result", () => {
  const repo = declaredRepo({ config: SILENT_CONFIG });
  writeOverlay(repo.dir, true);
  assert.equal(localDeclares(repo.dir), true);

  const r = runGate(repo);

  assert.equal(r.code, 1);
  assert.equal(r.out.verdict, "refuse");
  assert.ok(r.out.blockers.some((b) => INTEGRITY_BLOCKER.test(b)));
  assert.equal("committed_declaration" in r.out, false);
});

test("a pull request that adds the declaration is judged by the working tree, which already declares it", () => {
  const repo = declaredRepo({ config: SILENT_CONFIG });
  writeFileSync(join(repo.dir, ".faff", "config.yaml"), DECLARING_CONFIG);
  git(repo.dir, "commit", "-qam", "declare the run unattended");

  const r = runGate(repo);

  assert.equal(r.code, 1);
  assert.ok(r.out.blockers.some((b) => INTEGRITY_BLOCKER.test(b)));
  assert.equal("committed_declaration" in r.out, false);
});

test("an anchor at L2 or L4 causes no committed read, and the result carries no committed_declaration", () => {
  const l2 = declaredRepo({ level: "L2" });
  const r2 = runGate(l2, { level: "L2" });
  assert.equal(r2.code, 0, r2.stdout + r2.stderr);
  assert.equal(r2.out.verdict, "merge-ok");
  assert.equal("committed_declaration" in r2.out, false);

  const l4 = declaredRepo({ level: "L4" });
  const r4 = runGate(l4, { level: "L4" });
  assert.equal(r4.code, 1);
  assert.match(r4.out.blockers.find((b) => /integrity unasserted/.test(b)), /at L4/);
  assert.equal("committed_declaration" in r4.out, false);
});

test("the integration smoke test: refuse, refuse with the committed cause, then merge on a clean custody stamp", () => {
  const repo = declaredRepo();
  const first = runGate(repo);
  assert.equal(first.code, 1);
  assert.equal(first.out.verdict, "refuse");

  writeOverlay(repo.dir, false);
  const second = runGate(repo);
  assert.equal(second.code, 1);
  assert.equal(second.out.verdict, "refuse");
  assert.equal(second.out.committed_declaration.state, "declared");
  assert.equal(branchTip(repo.dir, "main"), gitOut(repo.dir, "rev-parse", "HEAD~1"), "main is unmoved");

  const third = runGate(repo, { extra: writeCustodyVerdict(repo.runDir) });
  assert.equal(third.code, 0, third.stdout + third.stderr);
  assert.equal(third.out.verdict, "merge-ok");
  assert.equal(third.out.integrity, "custody-trusted");
  assert.equal(branchTip(repo.dir, "main"), repo.tip);
});

test("a local branch named release+1 whose committed config declares the run unattended reads as declared", () => {
  const repo = declaredRepo({ base: "release+1" });
  writeOverlay(repo.dir, false);

  const r = runGate(repo, { extra: ["--base", "release+1"] });

  assert.equal(r.code, 1, r.stdout + r.stderr);
  assert.deepEqual(r.out.committed_declaration, { state: "declared", base_ref: "release+1", source: "local-ref" });
  assert.match(lineAfterIntegrity(r.out.blockers), /release\+1/);
});

test("a --base that git does not accept as a branch name reads as unreadable and refuses", () => {
  const repo = declaredRepo({ older: true });
  writeOverlay(repo.dir, false);

  const r = runGate(repo, { extra: ["--base", "main~1"] });

  assert.equal(r.code, 1, r.stdout + r.stderr);
  assert.equal(r.out.verdict, "refuse");
  assert.equal(r.out.committed_declaration.state, "unreadable");
  assert.equal(r.out.committed_declaration.base_ref, "main~1");
  // FAFF-1545: the inherited-anchor read refuses first, before the floor adds the integrity lines.
  assert.match(r.out.blockers[0], /^inherited anchor check failed: base tip/);
});

test("a --base that names no local branch, or only a tag, reads as unreadable and refuses", () => {
  const repo = declaredRepo({ older: true });
  writeOverlay(repo.dir, false);
  mustGit(repo.dir, "tag", "release-1", repo.olderSha);
  const before = branchTip(repo.dir, "main");

  for (const base of ["no-such-branch", "release-1"]) {
    const r = runGate(repo, { extra: ["--base", base] });

    assert.equal(r.code, 1, `${base}: ${r.stdout}${r.stderr}`);
    assert.equal(r.out.verdict, "refuse", base);
    assert.equal(r.out.merged, false, base);
    assert.equal(r.out.committed_declaration.state, "unreadable", base);
    assert.equal(r.out.committed_declaration.base_ref, base);
    assert.match(r.out.committed_declaration.detail, /does not resolve to a commit/);
    assert.equal(branchTip(repo.dir, "main"), before, `${base}: the base branch does not move`);
    assert.equal(existsSync(join(repo.runDir, ISSUE, "merge-record.json")), false, base);
  }
});

test("a local tag with the same name as the base branch cannot stand in for it", () => {
  const repo = declaredRepo({ older: true });
  writeOverlay(repo.dir, false);
  mustGit(repo.dir, "update-ref", "refs/tags/main", repo.olderSha);
  assert.doesNotMatch(gitOut(repo.dir, "ls-tree", "-r", "--name-only", "main"), /config\.yaml/, "the bare name main reads the tag, whose tree has no config file");

  const r = runGate(repo);

  assert.equal(r.code, 1, r.stdout + r.stderr);
  assert.equal(r.out.committed_declaration.state, "declared");
});

function replaceFixture(kind) {
  const repo = declaredRepo({ older: true });
  writeOverlay(repo.dir, false);
  git(repo.dir, "checkout", "-q", "-b", "alt", "main");
  writeFileSync(join(repo.dir, ".faff", "config.yaml"), "autonomous:\n  unattended: false\n");
  git(repo.dir, "commit", "-qam", "an alternative base that declares nothing");
  git(repo.dir, "checkout", "-q", "feature");
  const original = {
    blob: gitOut(repo.dir, "--no-replace-objects", "rev-parse", "main:.faff/config.yaml"),
    tree: gitOut(repo.dir, "--no-replace-objects", "rev-parse", "main^{tree}"),
    commit: branchTip(repo.dir, "main"),
  };
  const alternative = { blob: gitOut(repo.dir, "rev-parse", "alt:.faff/config.yaml"), tree: gitOut(repo.dir, "rev-parse", "alt^{tree}"), commit: branchTip(repo.dir, "alt") };
  assert.equal(git(repo.dir, "replace", original[kind], alternative[kind]).status, 0);
  return repo;
}

for (const kind of ["blob", "tree", "commit"]) {
  test(`a replace ref over the base branch's ${kind} cannot hide the declaration`, () => {
    const repo = replaceFixture(kind);
    assert.match(gitOut(repo.dir, "show", "refs/heads/main:.faff/config.yaml"), /unattended: false/, "with replace refs on, git reads the replacement");
    assert.match(gitOut(repo.dir, "--no-replace-objects", "show", "refs/heads/main:.faff/config.yaml"), /unattended: true/);
    const before = branchTip(repo.dir, "main");

    const r = runGate(repo);

    assert.equal(r.code, 1, r.stdout + r.stderr);
    assert.equal(r.out.committed_declaration.state, "declared");
    assert.equal(branchTip(repo.dir, "main"), before);
  });
}

test("called from a subdirectory of the repository, the git-only read still finds the committed config", () => {
  const repo = declaredRepo();
  const sub = join(repo.dir, "nested", "deeper");
  mkdirSync(sub, { recursive: true });

  const r = declaration.readCommittedDeclaration({ transport: "local", cwd: sub, base: "main" });

  assert.deepEqual(r, { state: "declared", base_ref: "main", source: "local-ref" });
});

test("human output prints the committed-declaration blocker among the other blockers", () => {
  const repo = declaredRepo();
  writeOverlay(repo.dir, false);

  const r = runGate(repo, { json: false });

  assert.equal(r.code, 1);
  assert.match(r.stdout, /✗ corrective-artifact integrity unasserted at L3/);
  assert.match(r.stdout, /✗ base branch main declares the run unattended/);
  assert.doesNotMatch(r.stdout, /committed_declaration":/);
});

test("the blocker line follows the last blocker the floor decision returns, even when other legs also fail", () => {
  const repo = declaredRepo();
  writeOverlay(repo.dir, false);
  rmSync(join(repo.runDir, ISSUE, "ac-checklist.json"));
  rmSync(join(repo.runDir, ISSUE, "review-verdict.json"));

  const r = runGate(repo);

  assert.equal(r.code, 1);
  const blockers = r.out.blockers;
  assert.match(blockers[0], /ACs not all verified/);
  assert.match(blockers.at(-2), INTEGRITY_BLOCKER);
  assert.match(blockers.at(-1), /base branch main declares the run unattended/);
});

test("a human override of the refusal records the whole blocker list, the committed-declaration line included", () => {
  const repo = declaredRepo();
  writeOverlay(repo.dir, false);
  // Called in process with a terminal stdin, as merge-gate-selftest.js does, in a child so the test runner's own output is not touched.
  const script = `
    process.stdin.isTTY = true;
    require(${JSON.stringify(join(LIB, "merge-gate-local.js"))}).cmdMergeGateLocal({
      issue: ${JSON.stringify(ISSUE)}, runDir: ${JSON.stringify(repo.runDir)}, branchFlag: null, baseFlag: null, flagLevel: null, mode: "execute",
      interactive: true, humanOverride: true, acceptReviewUnavailable: false, overrideReason: "the operator reviewed the run by hand",
      allowNoCi: false, noCiPolicy: "needs-human", mergeArgsRaw: "", json: true, custodyPathArg: null, custodyShaArg: null, cwd: ${JSON.stringify(repo.dir)},
    }).then((code) => { process.exitCode = code; });
  `;
  const child = spawnSync(process.execPath, ["-e", script], { cwd: repo.dir, encoding: "utf8" });
  assert.equal(child.status, 0, child.stdout + child.stderr);
  const record = JSON.parse(readFileSync(join(repo.runDir, ISSUE, "merge-gate-override.json"), "utf8"));
  assert.equal(record.source, "human-override");
  assert.match(lineAfterIntegrity(record.blockers), /base branch main declares the run unattended/);
});

test("the already-merged branch refuses an unstamped L3 run on an unattended base, reports the committed read and writes no merge record", () => {
  const repo = declaredRepo();
  writeOverlay(repo.dir, false);
  git(repo.dir, "update-ref", "refs/heads/main", repo.tip);

  const r = runGate(repo);

  assert.equal(r.code, 1, r.stdout + r.stderr);
  assert.equal(r.out.verdict, "refuse");
  assert.equal(r.out.merged, true);
  assert.equal(r.out.blockers.length, 2);
  assert.match(r.out.blockers[0], INTEGRITY_BLOCKER);
  assert.match(r.out.blockers[1], /base branch main declares the run unattended/);
  assert.equal(r.out.committed_declaration.state, "declared");
  assert.equal(existsSync(join(repo.runDir, ISSUE, "merge-record.json")), false);
});

test("the base-moved refusal lists only its own blocker, and reports the committed read", () => {
  const repo = declaredRepo();
  writeOverlay(repo.dir, false);
  git(repo.dir, "checkout", "-q", "main");
  writeFileSync(join(repo.dir, "later.txt"), "the base moved on\n");
  git(repo.dir, "add", "-A");
  git(repo.dir, "commit", "-qm", "base moves on");
  git(repo.dir, "checkout", "-q", "feature");

  const r = runGate(repo);

  assert.equal(r.code, 1);
  assert.equal(r.out.blockers.length, 1);
  assert.match(r.out.blockers[0], /base branch 'main' moved/);
  assert.equal(r.out.committed_declaration.state, "declared");
});

test("a base config that is a YAML sequence reads as unreadable with and without the lenient base switch", () => {
  const repo = declaredRepo({ config: "- one\n- two\n" });
  writeFileSync(join(repo.dir, ".faff", "config.yaml"), SILENT_CONFIG);
  git(repo.dir, "commit", "-qam", "replace the sequence with a valid mapping that declares nothing");
  const before = branchTip(repo.dir, "main");

  for (const lenient of [false, true]) {
    const env = { ...process.env, ...(lenient ? { FAFF_CONFIG_BASE_LENIENT: "1" } : {}) };
    const r = runGate(repo, { env });
    assert.equal(r.code, 1, r.stdout + r.stderr);
    assert.equal(r.out.committed_declaration.state, "unreadable");
    assert.match(r.out.committed_declaration.detail, /does not parse to a mapping/);
  }
  assert.equal(branchTip(repo.dir, "main"), before);
});

// --- the reader's state rules, on both paths -----------------------------------------------------------

// A child of DOT is a string (a plain file), LINK(target) (a symlink) or EXEC(text) (a file with mode 100755).
const DOT = (children) => ({ kind: "dir", path: ".faff", children });
const FILE = (path, text, mode = "100644") => ({ kind: "file", path, text, mode });
const SYMLINK = (path, target, also = {}) => ({ kind: "symlink", path, target, also });
const SUBMODULE = (path) => ({ kind: "submodule", path });
const LINK = (target) => ({ symlink: target });
const EXEC = (text) => ({ text, mode: "100755" });
const asChild = (child) => (typeof child === "string" ? { text: child } : child);
const QUOTED = 'autonomous:\n  unattended: "true"\n';
const ALIAS = "autonomous:\n  sentry_acting: true\n";
const NOT_PLAIN = /the base config entry is not a plain file/;

const STATE_ROWS = [
  { name: "no .faff directory and no root config file", entries: [], expect: "not-declared", forgeCalls: 2 },
  { name: ".faff/config.yaml declares the run unattended", entries: [DOT({ "config.yaml": DECLARING_CONFIG })], expect: "declared", forgeCalls: 4 },
  { name: ".faff/config.yaml declares nothing", entries: [DOT({ "config.yaml": SILENT_CONFIG })], expect: "not-declared", forgeCalls: 4 },
  { name: "an empty .faff/config.yaml", entries: [DOT({ "config.yaml": "" })], expect: "not-declared", forgeCalls: 4 },
  { name: "a comment-only .faff/config.yaml", entries: [DOT({ "config.yaml": "# nothing here\n" })], expect: "not-declared", forgeCalls: 4 },
  { name: "a quoted true", entries: [DOT({ "config.yaml": QUOTED })], expect: "declared" },
  { name: "the legacy sentry_acting alias", entries: [DOT({ "config.yaml": ALIAS })], expect: "declared" },
  { name: "a declaration only in root .faffrc.yaml", entries: [FILE(".faffrc.yaml", DECLARING_CONFIG)], expect: "declared", forgeCalls: 3 },
  { name: "a silent .faff/config.yaml beside a declaring root .faffrc.yaml", entries: [DOT({ "config.yaml": SILENT_CONFIG }), FILE(".faffrc.yaml", DECLARING_CONFIG)], expect: "not-declared" },
  { name: "a .faff directory that holds no config.yaml", entries: [DOT({ "notes.txt": "x\n" })], expect: "not-declared", forgeCalls: 3 },
  { name: "a committed overlay that declares, beside no config.yaml", entries: [DOT({ "config.local.yaml": DECLARING_CONFIG })], expect: "not-declared" },
  { name: ".faff committed as a plain file beside a declaring root .faffrc.yaml", entries: [FILE(".faff", "not a directory\n"), FILE(".faffrc.yaml", DECLARING_CONFIG)], expect: "declared" },
  { name: ".faff committed as a plain file and nothing else", entries: [FILE(".faff", "not a directory\n")], expect: "not-declared" },
  { name: ".faff committed as a symlink to a directory whose config.yaml declares", entries: [SYMLINK(".faff", "elsewhere", { "elsewhere/config.yaml": DECLARING_CONFIG })], expect: "unreadable", forgeCalls: 2 },
  { name: ".faff committed as a submodule", entries: [SUBMODULE(".faff")], expect: "unreadable", forgeCalls: 2 },
  { name: ".faff/config.yaml committed as a symlink to a file that declares", entries: [DOT({ "declaring.yaml": DECLARING_CONFIG, "config.yaml": LINK("declaring.yaml") })], expect: "unreadable", detail: NOT_PLAIN, forgeCalls: 3 },
  { name: "root .faffrc.yaml committed as a symlink to a file that declares", entries: [SYMLINK(".faffrc.yaml", "declaring.yaml", { "declaring.yaml": DECLARING_CONFIG })], expect: "unreadable", detail: NOT_PLAIN, forgeCalls: 2 },
  { name: ".faff/config.yaml committed as a symlink beside a silent root .faffrc.yaml", entries: [DOT({ "declaring.yaml": DECLARING_CONFIG, "config.yaml": LINK("declaring.yaml") }), FILE(".faffrc.yaml", SILENT_CONFIG)], expect: "unreadable", detail: NOT_PLAIN, forgeCalls: 3 },
  { name: ".faff/config.yaml committed with mode 100755", entries: [DOT({ "config.yaml": EXEC(DECLARING_CONFIG) })], expect: "declared", forgeCalls: 4 },
  { name: "root .faffrc.yaml committed with mode 100755", entries: [FILE(".faffrc.yaml", DECLARING_CONFIG, "100755")], expect: "declared", forgeCalls: 3 },
  { name: "a root .faffrc.yml", entries: [FILE(".faffrc.yml", DECLARING_CONFIG)], expect: "unreadable" },
  { name: "a root .faffrc", entries: [FILE(".faffrc", DECLARING_CONFIG)], expect: "unreadable" },
  { name: "a root .faffrc.yml beside a silent .faff/config.yaml", entries: [DOT({ "config.yaml": SILENT_CONFIG }), FILE(".faffrc.yml", SILENT_CONFIG)], expect: "unreadable" },
  { name: "a .faff/config.yaml that is a YAML sequence", entries: [DOT({ "config.yaml": "- one\n- two\n" })], expect: "unreadable" },
];

// Writes the entries into a working tree and stages them. Mode 100755 is set in the index, so it is
// recorded whatever the file system does with execute bits.
function stageEntries(dir, entries) {
  const executable = [];
  for (const e of entries) {
    if (e.kind === "dir") {
      mkdirSync(join(dir, e.path));
      for (const [name, value] of Object.entries(e.children)) {
        const child = asChild(value);
        const path = `${e.path}/${name}`;
        if (child.symlink !== undefined) symlinkSync(child.symlink, join(dir, path));
        else writeFileSync(join(dir, path), child.text);
        if (child.mode === "100755") executable.push(path);
      }
    } else if (e.kind === "file") {
      writeFileSync(join(dir, e.path), e.text);
      if (e.mode === "100755") executable.push(e.path);
    } else if (e.kind === "symlink") {
      for (const [path, text] of Object.entries(e.also)) {
        mkdirSync(dirname(join(dir, path)), { recursive: true });
        writeFileSync(join(dir, path), text);
      }
      symlinkSync(e.target, join(dir, e.path));
    }
  }
  git(dir, "add", "-A");
  for (const path of executable) {
    mustGit(dir, "update-index", "--chmod=+x", "--", path);
    assert.match(gitOut(dir, "ls-files", "-s", "--", path), /^100755 /, `${path} is staged with mode 100755`);
  }
  for (const e of entries) if (e.kind === "submodule") git(dir, "update-index", "--add", "--cacheinfo", `160000,${"5".repeat(40)},${e.path}`);
}

// The same entries as a real commit on `main`.
function repoFor(entries) {
  const dir = mkTmp("fc-row-");
  initRepo(dir);
  writeFileSync(join(dir, "README.md"), "row fixture\n");
  stageEntries(dir, entries);
  mustGit(dir, "commit", "-qm", "row");
  return dir;
}

// A git-only repository whose base branch commits `entries`, and whose feature branch replaces them with
// a plain .faff/config.yaml that sets the key to false: what local config says differs from the base.
function repoWithBaseEntries(entries) {
  const dir = mkTmp("fc-base-");
  const runDir = mkTmp("fc-run-");
  initRepo(dir);
  writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { test: "true" } }));
  stageEntries(dir, entries);
  mustGit(dir, "commit", "-qm", "base");
  mustGit(dir, "checkout", "-qb", "feature");
  for (const e of entries) rmSync(join(dir, e.path), { recursive: true, force: true });
  mkdirSync(join(dir, ".faff"), { recursive: true });
  writeFileSync(join(dir, ".faff", "config.yaml"), "autonomous:\n  unattended: false\n");
  writeAnchor(dir, runDir, "L3");
  mustGit(dir, "add", "-A");
  mustGit(dir, "commit", "-qm", "feature");
  seedFloor(runDir);
  return { dir, runDir, base: "main", tip: gitOut(dir, "rev-parse", "HEAD") };
}

const SYMLINKED_FAFF = SYMLINK(".faff", "elsewhere", { "elsewhere/config.yaml": DECLARING_CONFIG });

for (const [name, entries, cause] of [
  [".faff committed as a symlink", [SYMLINKED_FAFF], /neither a directory nor a plain file/],
  [".faff/config.yaml committed as a symlink", [DOT({ "declaring.yaml": DECLARING_CONFIG, "config.yaml": LINK("declaring.yaml") })], NOT_PLAIN],
  ["root .faffrc.yaml committed as a symlink", [SYMLINK(".faffrc.yaml", "declaring.yaml", { "declaring.yaml": DECLARING_CONFIG })], NOT_PLAIN],
  ["a legacy .faffrc.yml", [FILE(".faffrc.yml", DECLARING_CONFIG)], /legacy config file name/],
  ["a legacy .faffrc", [FILE(".faffrc", DECLARING_CONFIG)], /legacy config file name/],
]) {
  test(`git-only gate: a base branch with ${name} refuses even though local config says false`, () => {
    const repo = repoWithBaseEntries(entries);
    assert.equal(localDeclares(repo.dir), false);
    const before = branchTip(repo.dir, "main");

    const r = runGate(repo);

    assert.equal(r.code, 1, r.stdout + r.stderr);
    assert.equal(r.out.verdict, "refuse");
    assert.equal(r.out.committed_declaration.state, "unreadable");
    assert.match(r.out.committed_declaration.detail, cause);
    assert.equal(branchTip(repo.dir, "main"), before);
  });

  test(`pull-request gate: a base branch with ${name} refuses even though local config says false`, () => {
    const fx = prRepo();
    writeFileSync(join(fx.dir, ".faff", "config.yaml"), "autonomous:\n  unattended: false\n");
    assert.equal(localDeclares(fx.dir), false);
    const gh = stubGh({ prView: prView(fx), committed: forgeFor(entries) });

    const r = runPr(fx, gh);

    assert.equal(r.code, 1, r.stdout + r.stderr);
    assert.equal(r.out.committed_declaration.state, "unreadable");
    assert.match(r.out.committed_declaration.detail, cause);
    assert.equal(gh.merged(), false);
  });
}

// The same entries as the forge's answers, in the stub's `committed` setting.
function forgeFor(entries) {
  const blobs = {};
  const root = [];
  let dot;
  let n = 0;
  const nextId = () => String(++n).padStart(40, "a");
  const blob = (text) => { const id = nextId(); blobs[id] = blobBody(text); return id; };
  for (const e of entries) {
    if (e.kind === "dir") {
      dot = treeBody(FORGE_IDS.dot, Object.entries(e.children).map(([name, value]) => {
        const child = asChild(value);
        return child.symlink !== undefined ? treeEntry(name, "120000", "blob", nextId()) : treeEntry(name, child.mode ?? "100644", "blob", blob(child.text));
      }));
      root.push(treeEntry(e.path, "040000", "tree", FORGE_IDS.dot));
    } else if (e.kind === "file") {
      root.push(treeEntry(e.path, e.mode, "blob", blob(e.text)));
    } else if (e.kind === "symlink") {
      root.push(treeEntry(e.path, "120000", "blob", nextId()));
    } else {
      root.push(treeEntry(e.path, "160000", "commit", nextId()));
    }
  }
  return { root: treeBody(FORGE_IDS.root, root), ...(dot ? { dot } : {}), blobs };
}

// A `gh` caller that answers through the stub and records each call's arguments and options.
function ghCaller(stub, calls) {
  return (args, options) => {
    calls.push({ args, options });
    return spawnSync(join(stub.dir, "gh"), args, { encoding: "utf8", env: stub.env, ...options });
  };
}

function readRemote(committed, { base = "main" } = {}) {
  const stub = stubGh({ committed, prView: { headRefOid: "a".repeat(40), baseRefName: base, state: "OPEN", url: "https://github.com/owner/repo/pull/1" } });
  const calls = [];
  const result = declaration.readCommittedDeclaration({ transport: "remote", cwd: mkTmp("fc-cwd-"), base, repoSlug: REPO, gh: ghCaller(stub, calls) });
  return { result, calls, stub };
}

for (const row of STATE_ROWS) {
  test(`git-only read: ${row.name} gives ${row.expect}`, () => {
    const r = declaration.readCommittedDeclaration({ transport: "local", cwd: repoFor(row.entries), base: "main" });
    assert.equal(r.state, row.expect, JSON.stringify(r));
    assert.equal(r.source, "local-ref");
    assert.equal(r.base_ref, "main");
    assert.equal("detail" in r, row.expect === "unreadable");
    if (row.detail) assert.match(r.detail, row.detail);
  });

  test(`pull-request read: ${row.name} gives ${row.expect}`, () => {
    const { result, calls } = readRemote(forgeFor(row.entries));
    assert.equal(result.state, row.expect, JSON.stringify(result));
    assert.equal(result.source, "remote-base");
    assert.equal(result.base_ref, "main");
    assert.equal("detail" in result, row.expect === "unreadable");
    if (row.detail) assert.match(result.detail, row.detail);
    assert.ok(calls.length <= 4, "at most four forge calls");
    if (row.forgeCalls !== undefined) assert.equal(calls.length, row.forgeCalls);
  });
}

test("the committed read uses .faff/config.yaml first and falls back to root .faffrc.yaml only when the first is absent", () => {
  const first = declaration.readCommittedDeclaration({ transport: "local", cwd: repoFor([DOT({ "config.yaml": DECLARING_CONFIG }), FILE(".faffrc.yaml", SILENT_CONFIG)]), base: "main" });
  assert.equal(first.state, "declared");
  const second = declaration.readCommittedDeclaration({ transport: "local", cwd: repoFor([FILE(".faffrc.yaml", DECLARING_CONFIG)]), base: "main" });
  assert.equal(second.state, "declared");
});

test("a declaration committed only in root .faffrc.yaml still refuses the reported case", () => {
  const repo = declaredRepo({ place: "root" });
  writeOverlay(repo.dir, false);
  assert.equal(localDeclares(repo.dir), false);

  const r = runGate(repo);

  assert.equal(r.code, 1, r.stdout + r.stderr);
  assert.equal(r.out.committed_declaration.state, "declared");
});

test("a failed read of .faff/config.yaml gives unreadable even when root .faffrc.yaml is present", () => {
  const committed = forgeFor([DOT({ "config.yaml": SILENT_CONFIG }), FILE(".faffrc.yaml", DECLARING_CONFIG)]);
  const failing = Object.keys(committed.blobs)[0];
  committed.blobs[failing] = { fail: { status: 1, stderr: "gh: Not Found (HTTP 404)" } };

  const { result, calls } = readRemote(committed);

  assert.equal(result.state, "unreadable");
  assert.equal(calls.length, 4, "the reader stops at the failed read and never falls through to the next name");
});

// --- the pull-request path's forge reads ---------------------------------------------------------------

const FORGE_FAULTS = [
  ["the branch lookup fails", { ref: { fail: { status: 1, stderr: "gh: Server Error (HTTP 500)" } } }, 1],
  ["the branch lookup returns another ref", { ref: { body: { ref: "refs/heads/other", object: { type: "commit", sha: FORGE_IDS.commit } } } }, 1],
  ["the branch lookup returns an object that is not a commit", { ref: { body: { ref: "refs/heads/main", object: { type: "tag", sha: FORGE_IDS.commit } } } }, 1],
  ["the branch lookup returns an id that is not hex", { ref: { body: { ref: "refs/heads/main", object: { type: "commit", sha: "not-a-sha" } } } }, 1],
  ["the branch lookup does not return JSON", { ref: { raw: "not json" } }, 1],
  ["the root tree read fails", { root: { fail: { status: 1, stderr: "gh: Server Error (HTTP 502)" } } }, 2],
  ["the root tree is not a list", { root: { body: { sha: FORGE_IDS.root, tree: "no", truncated: false } } }, 2],
  ["the root tree is marked truncated", { root: treeBody(FORGE_IDS.root, [], { truncated: true }) }, 2],
  ["the root tree has no truncated flag", { root: { body: { sha: FORGE_IDS.root, tree: [] } } }, 2],
  ["a root tree entry has no mode", { root: { body: { sha: FORGE_IDS.root, tree: [{ path: "a", type: "blob", sha: FORGE_IDS.blob }], truncated: false } } }, 2],
  ["the .faff tree read fails", { ...committedConfig({ text: DECLARING_CONFIG }), dot: { fail: { status: 1, stderr: "gh: Server Error (HTTP 500)" } } }, 3],
  ["the .faff tree is marked truncated", { ...committedConfig({ text: DECLARING_CONFIG }), dot: treeBody(FORGE_IDS.dot, [], { truncated: true }) }, 3],
  ["the .faff entry carries an id that is not hex", { root: treeBody(FORGE_IDS.root, [treeEntry(".faff", "040000", "tree", "zzzz")]) }, 2],
  ["the blob read fails", { ...committedConfig({ text: DECLARING_CONFIG }), blobs: { [FORGE_IDS.blob]: { fail: { status: 1, stderr: "gh: Server Error (HTTP 500)" } } } }, 4],
  ["the blob response has no content", { ...committedConfig({ text: DECLARING_CONFIG }), blobs: { [FORGE_IDS.blob]: { body: { sha: FORGE_IDS.blob, size: 3 } } } }, 4],
  ["the blob response has empty content and a size of 12", { ...committedConfig({ text: DECLARING_CONFIG }), blobs: { [FORGE_IDS.blob]: { body: { content: "", encoding: "base64", size: 12 } } } }, 4],
  ["the blob response has empty content and no size", { ...committedConfig({ text: DECLARING_CONFIG }), blobs: { [FORGE_IDS.blob]: { body: { content: "", encoding: "base64" } } } }, 4],
  ["the blob response is not base64", { ...committedConfig({ text: DECLARING_CONFIG }), blobs: { [FORGE_IDS.blob]: { body: { content: "autonomous:\n", encoding: "utf-8", size: 12 } } } }, 4],
];

for (const [name, committed, callsMade] of FORGE_FAULTS) {
  test(`pull-request read: ${name} gives unreadable and stops there`, () => {
    const { result, calls } = readRemote(committed);
    assert.equal(result.state, "unreadable", JSON.stringify(result));
    assert.equal(calls.length, callsMade);
    assert.equal(typeof result.detail, "string");
  });
}

test("a blob that is empty with a size of 0 is an empty config file, which declares nothing", () => {
  const committed = { ...committedConfig({ text: "" }), blobs: { [FORGE_IDS.blob]: { body: { content: "", encoding: "base64", size: 0 } } } };
  assert.equal(readRemote(committed).result.state, "not-declared");
});

test("the reader gives every forge call a 60 second timeout and a 16 MiB buffer", () => {
  const { result, calls } = readRemote(committedConfig({ text: DECLARING_CONFIG }));
  assert.equal(result.state, "declared");
  assert.equal(calls.length, 4);
  for (const call of calls) assert.deepEqual(call.options, { timeout: 60000, maxBuffer: 16777216 });
});

test("a call that comes back with no exit status reads as unreadable, whether it timed out or was ended by a signal", () => {
  const timedOut = declaration.readCommittedDeclaration({
    transport: "remote", cwd: mkTmp("fc-cwd-"), base: "main", repoSlug: REPO,
    gh: () => ({ status: null, stdout: "", error: { code: "ETIMEDOUT" } }),
  });
  assert.equal(timedOut.state, "unreadable");
  assert.match(timedOut.detail, /timed out/);

  const { result, calls } = readRemote({ ref: { sigterm: true } });
  assert.equal(result.state, "unreadable");
  assert.match(result.detail, /no exit status/);
  assert.equal(calls.length, 1, "no tree or blob call follows");
});

test("a caller that throws reads as unreadable instead of escaping", () => {
  const r = declaration.readCommittedDeclaration({ transport: "remote", cwd: mkTmp("fc-cwd-"), base: "main", repoSlug: REPO, gh: () => { throw new Error("boom with command output"); } });
  assert.equal(r.state, "unreadable");
  assert.doesNotMatch(r.detail, /boom/);
});

test("a repository slug that is missing or malformed reads as unreadable with no forge call", () => {
  for (const repoSlug of [undefined, "", "owner", "owner/repo/extra", "../repo", 7]) {
    const calls = [];
    const r = declaration.readCommittedDeclaration({ transport: "remote", cwd: mkTmp("fc-cwd-"), base: "main", repoSlug, gh: (a, o) => { calls.push([a, o]); return { status: 0, stdout: "{}" }; } });
    assert.equal(r.state, "unreadable", String(repoSlug));
    assert.equal(calls.length, 0);
  }
});

test("a stubbed root tree larger than Node's default buffer is read and gives the state its entries call for", () => {
  const filler = Array.from({ length: 20000 }, (_, i) => treeEntry(`directory-with-a-long-name-${String(i).padStart(8, "0")}`, "040000", "tree", String(i + 1).padStart(40, "b")));
  const base = committedConfig({ text: DECLARING_CONFIG });
  const committed = { ...base, root: treeBody(FORGE_IDS.root, [...filler, treeEntry(".faff", "040000", "tree", FORGE_IDS.dot)]) };
  assert.ok(JSON.stringify(committed.root.body).length > 2 * 1024 * 1024, "the response is over 2 MiB");

  const direct = readRemote(committed);
  assert.equal(direct.result.state, "declared", JSON.stringify(direct.result));

  const fx = prRepo();
  const gh = stubGh({ prView: prView(fx), committed });
  const r = runPr(fx, gh);
  assert.equal(r.out.committed_declaration.state, "declared");
});

// --- the pull-request gate end to end ------------------------------------------------------------------

function prRepo({ level = "L3" } = {}) {
  const dir = mkTmp("fc-pr-");
  const runDir = mkTmp("fc-prrun-");
  initRepo(dir);
  writeFileSync(join(dir, "README.md"), "pull request fixture\n");
  writeAnchor(dir, runDir, level);
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "anchor");
  seedFloor(runDir);
  return { dir, runDir, head: gitOut(dir, "rev-parse", "HEAD") };
}

const prView = (fx, over = {}) => ({ headRefOid: fx.head, headRefName: "feature", baseRefName: "main", state: "OPEN", url: "https://github.com/owner/repo/pull/1", ...over });

function runPr(fx, gh, { level = "L3", extra = ["--execute"], env } = {}) {
  const r = runCli(["merge-gate", "--pr", "1", "--issue", ISSUE, "--run-dir", fx.runDir, "--level", level, "--repo", REPO, "--json", "--squash", ...extra], { env: env ?? gh.env, cwd: fx.dir });
  let out = null;
  try { out = JSON.parse(r.stdout.trim()); } catch { /* the caller asserts on stdout */ }
  return { code: r.code, out, stdout: r.stdout, stderr: r.stderr };
}

const refLookup = (name) => ["api", `repos/${REPO}/git/ref/heads/${name}`];

test("a base branch that declares refuses the merge, names the base branch and calls no merge", () => {
  const fx = prRepo();
  const gh = stubGh({ prView: prView(fx), committed: committedConfig({ text: DECLARING_CONFIG }) });

  const r = runPr(fx, gh);

  assert.equal(r.code, 1, r.stdout + r.stderr);
  assert.equal(r.out.verdict, "refuse");
  assert.equal(r.out.merged, false);
  assert.deepEqual(r.out.committed_declaration, { state: "declared", base_ref: "main", source: "remote-base" });
  assert.match(lineAfterIntegrity(r.out.blockers), /base branch main declares the run unattended/);
  assert.equal(gh.merged(), false);
});

test("the committed read makes exactly four forge calls, in order", () => {
  const fx = prRepo();
  const gh = stubGh({ prView: prView(fx), committed: committedConfig({ text: DECLARING_CONFIG }) });

  runPr(fx, gh);

  assert.deepEqual(gh.committedReads(), [
    refLookup("main"),
    ["api", `repos/${REPO}/git/trees/${FORGE_IDS.commit}`],
    ["api", `repos/${REPO}/git/trees/${FORGE_IDS.dot}`],
    ["api", `repos/${REPO}/git/blobs/${FORGE_IDS.blob}`],
  ]);
});

test("a base branch with no config file leaves the merge as it was, and says not-declared", () => {
  const fx = prRepo();
  const gh = stubGh({ prView: prView(fx) });

  const r = runPr(fx, gh);

  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.equal(r.out.verdict, "merge-ok");
  assert.deepEqual(r.out.committed_declaration, { state: "not-declared", base_ref: "main", source: "remote-base" });
  assert.equal(gh.merged(), true);
  assert.equal(gh.committedReads().length, 2, "a base branch with no .faff directory takes two calls");
});

test("a failed branch lookup refuses with unreadable and merges nothing", () => {
  const fx = prRepo();
  const gh = stubGh({ prView: prView(fx), committed: { ref: { fail: { status: 1, stderr: "gh: Server Error (HTTP 500)" } } } });

  const r = runPr(fx, gh);

  assert.equal(r.code, 1);
  assert.equal(r.out.verdict, "refuse");
  assert.equal(r.out.committed_declaration.state, "unreadable");
  assert.equal(gh.merged(), false);
});

test("the reader copies no command output into detail, which is one short line and only there when unreadable", () => {
  const fx = prRepo();
  const marker = "MARKER-FROM-GH-STDERR-0xC0FFEE";
  const gh = stubGh({ prView: prView(fx), committed: { ref: { fail: { status: 1, stderr: marker } } } });

  const r = runPr(fx, gh);

  const detail = r.out.committed_declaration.detail;
  assert.equal(typeof detail, "string");
  assert.ok(detail.length > 0 && detail.length <= 200, detail);
  assert.doesNotMatch(detail, /[\r\n]/);
  assert.equal(detail.includes(marker), false);
  assert.equal(r.stdout.includes(marker), false);

  const declared = runPr(fx, stubGh({ prView: prView(fx), committed: committedConfig({ text: DECLARING_CONFIG }) }));
  assert.equal("detail" in declared.out.committed_declaration, false);
});

test("a call ended by SIGTERM during the branch lookup refuses with unreadable and makes no tree or blob call", () => {
  const fx = prRepo();
  const gh = stubGh({ prView: prView(fx), committed: { ref: { sigterm: true } } });

  const r = runPr(fx, gh);

  assert.equal(r.code, 1);
  assert.equal(r.out.committed_declaration.state, "unreadable");
  assert.equal(gh.committedReads().length, 1);
  assert.equal(gh.merged(), false);
});

const ENCODED_NAMES = [
  ["release+1", "release%2B1"],
  ["fix/#1", "fix/%231"],
  ["50%", "50%25"],
  ["x&y", "x%26y"],
  ["x{branch}", "x%7Bbranch%7D"],
  ["%2e%2e/heads/main", "%252e%252e/heads/main"],
];

for (const [name, encoded] of ENCODED_NAMES) {
  test(`the branch lookup for ${name} reaches the forge as ${encoded}, and an ungoverned merge into it goes ahead`, () => {
    const fx = prRepo();
    const gh = stubGh({ prView: prView(fx, { baseRefName: name }) });

    const r = runPr(fx, gh);

    assert.equal(r.code, 0, r.stdout + r.stderr);
    assert.deepEqual(gh.committedReads()[0], ["api", `repos/${REPO}/git/ref/heads/${encoded}`]);
    assert.equal(gh.committedReads().filter((a) => a[1].includes("/git/ref/")).length, 1, "exactly one branch lookup");
    assert.deepEqual(r.out.committed_declaration, { state: "not-declared", base_ref: name, source: "remote-base" });
    assert.equal(gh.merged(), true);
  });
}

test("a base branch named release+1 whose tree declares the run unattended refuses and names the branch", () => {
  const fx = prRepo();
  const gh = stubGh({ prView: prView(fx, { baseRefName: "release+1" }), committed: committedConfig({ text: DECLARING_CONFIG }) });

  const r = runPr(fx, gh);

  assert.equal(r.code, 1, r.stdout + r.stderr);
  assert.equal(r.out.committed_declaration.state, "declared");
  assert.equal(r.out.committed_declaration.base_ref, "release+1");
  assert.match(lineAfterIntegrity(r.out.blockers), /release\+1/);
  assert.equal(gh.merged(), false);
});

test("a base branch name holding C1 control characters is looked up encoded and never echoed raw", () => {
  const fx = prRepo();
  const gh = stubGh({ prView: prView(fx, { baseRefName: "rel\u009bease" }), committed: committedConfig({ text: DECLARING_CONFIG }) });

  const r = runPr(fx, gh);

  assert.equal(r.code, 1, r.stdout + r.stderr);
  assert.equal(r.out.verdict, "refuse");
  assert.equal(r.out.committed_declaration.state, "declared");
  assert.equal(r.out.committed_declaration.base_ref, "release");
  assert.deepEqual(gh.committedReads()[0], refLookup("rel%C2%9Bease"));
  const line = lineAfterIntegrity(r.out.blockers);
  assert.match(line, /release/);
  assert.doesNotMatch(line, /[\u0000-\u001f\u007f-\u009f]/);
  assert.equal(gh.merged(), false);
});

const REJECTED_NAMES = ["release 1.0", "main~1", "a..b", "../x", "a/./b", "a?b", "a\\b", "a\u0000b", "a\ud800b"];

for (const name of REJECTED_NAMES) {
  test(`a base branch name of ${JSON.stringify(name)} reads as unreadable with no forge call for the committed read`, () => {
    const fx = prRepo();
    const gh = stubGh({ prView: prView(fx, { baseRefName: name }) });

    const r = runPr(fx, gh);

    assert.equal(r.code, 1, r.stdout + r.stderr);
    assert.equal(r.out.verdict, "refuse");
    assert.equal(r.out.committed_declaration.state, "unreadable");
    assert.equal(gh.committedReads().length, 0);
    assert.equal(gh.merged(), false);
    assert.doesNotMatch(r.stderr, /TypeError|URIError|ERR_INVALID_ARG/);
  });
}

test("a response with no baseRefName refuses with unreadable, and the blocker says the pull request named none", () => {
  const fx = prRepo();
  const gh = stubGh({ prView: prView(fx, { baseRefName: undefined }) });

  const r = runPr(fx, gh);

  assert.equal(r.code, 1, r.stdout + r.stderr);
  assert.deepEqual({ ...r.out.committed_declaration, detail: undefined }, { state: "unreadable", base_ref: null, source: "remote-base", detail: undefined });
  assert.match(lineAfterIntegrity(r.out.blockers), /no base branch/);
  assert.equal(gh.committedReads().length, 0);
});

test("the encoding step refuses empty, dot and dot-dot parts without encoding them", () => {
  for (const name of ["../x", "a/./b", "a//b", "/a", "a/", ".", ".."]) assert.equal(declaration.encodeBranchLookup(name).ok, false, name);
  assert.deepEqual(declaration.encodeBranchLookup("release+1"), { ok: true, value: "release%2B1" });
  assert.deepEqual(declaration.encodeBranchLookup("fix/#1"), { ok: true, value: "fix/%231" });
  assert.equal(declaration.encodeBranchLookup("a\ud800b").ok, false, "an unpaired surrogate cannot be encoded");
});

test("a governed unstamped L3 run into release+1 refuses on the grant, reads no trust file, and still reports the committed read", () => {
  for (const [committed, state] of [[committedConfig({ text: DECLARING_CONFIG }), "declared"], [{}, "not-declared"]]) {
    const run = grantedRun();
    cleanups.push(() => run.rm());
    const view = { headRefOid: "deadbeefcafe1234567890abcdef1234567890ab", headRefName: "feature", baseRefName: "release+1", state: "OPEN", url: "https://github.com/owner/repo/pull/1" };
    const gh = stubGh({ prView: view, committed, trust: { mode: "present", toml: trustToml([run.kp.pk_fingerprint]) } });

    const r = runCli(["merge-gate", "--pr", "1", "--issue", "FAFF-1", "--run-dir", run.runDir, "--level", "L3", "--repo", REPO, "--json", "--squash", "--execute"], { env: gh.env, cwd: run.root });
    const out = JSON.parse(r.stdout.trim());

    assert.equal(r.code, 1, r.stdout + r.stderr);
    assert.ok(out.blockers.includes("Commissaire merge grant refused: base-ref-invalid"));
    assert.equal(gh.anyTrustCall().length, 0);
    assert.equal(out.committed_declaration.state, state);
    assert.equal(out.committed_declaration.base_ref, "release+1");
    assert.equal(gh.merged(), false);
  }
});

test("a lane-boundary.json written while the branch lookup runs does not relax a declared read", () => {
  const valid = { version: 1, lane: "evaluator", container: "own", host: "local", accesses: { repo: "absent", host_socket: "absent" }, integrity_signal: false };
  for (const content of [JSON.stringify(valid), "{ this is not json"]) {
    const fx = prRepo();
    const gh = stubGh({ prView: prView(fx), committed: { ...committedConfig({ text: DECLARING_CONFIG }), onRef: { file: join(fx.runDir, "lane-boundary.json"), content } } });

    const r = runPr(fx, gh);

    assert.equal(r.code, 1, r.stdout + r.stderr);
    assert.ok(r.out.blockers.some((b) => INTEGRITY_BLOCKER.test(b)));
    assert.equal(r.out.committed_declaration.state, "declared");
    assert.equal(existsSync(join(fx.runDir, "lane-boundary.json")), true, "the file was written during the read");
    assert.equal(gh.merged(), false);
  }
});

test("no committed read happens when local config already declares, the level is not L3, or a custody stamp covers the run", () => {
  const withLocal = prRepo();
  mkdirSync(join(withLocal.dir, ".faff"), { recursive: true });
  writeFileSync(join(withLocal.dir, ".faff", "config.yaml"), DECLARING_CONFIG);
  const g1 = stubGh({ prView: prView(withLocal), committed: committedConfig({ text: DECLARING_CONFIG }) });
  const r1 = runPr(withLocal, g1);
  assert.equal(r1.code, 1);
  assert.ok(r1.out.blockers.some((b) => INTEGRITY_BLOCKER.test(b)));
  assert.equal("committed_declaration" in r1.out, false);
  assert.equal(g1.committedReads().length, 0);

  for (const level of ["L2", "L4"]) {
    const fx = prRepo({ level });
    const gh = stubGh({ prView: prView(fx), committed: committedConfig({ text: DECLARING_CONFIG }) });
    const r = runPr(fx, gh, { level });
    assert.equal("committed_declaration" in r.out, false, level);
    assert.equal(gh.committedReads().length, 0, level);
  }

  const stamped = prRepo();
  const g3 = stubGh({ prView: prView(stamped), committed: committedConfig({ text: DECLARING_CONFIG }) });
  const r3 = runPr(stamped, g3, { extra: ["--execute", ...writeCustodyVerdict(stamped.runDir)] });
  assert.equal(r3.code, 0, r3.stdout + r3.stderr);
  assert.equal(r3.out.integrity, "custody-trusted");
  assert.equal("committed_declaration" in r3.out, false);
  assert.equal(g3.committedReads().length, 0);
});

test("every committed-read call uses the configured runner credential, and the stub logs only its digest", () => {
  const token = "ghs_runner_credential_for_the_committed_read";
  const fx = prRepo();
  mkdirSync(join(fx.dir, ".faff"), { recursive: true });
  writeFileSync(join(fx.dir, ".faff", "config.yaml"), "autonomous:\n  runner_github_token_env: RUNNER_TOKEN_FOR_THE_TEST\n");
  const gh = stubGh({ prView: prView(fx), committed: committedConfig({ text: DECLARING_CONFIG }) });

  const r = runPr(fx, gh, { env: { ...gh.env, RUNNER_TOKEN_FOR_THE_TEST: token } });

  assert.equal(r.out.committed_declaration.state, "declared");
  const committedCalls = gh.tokenDigests().filter((c) => /\/git\/(ref|trees|blobs)\//.test(c.args[1] ?? ""));
  assert.equal(committedCalls.length, 4);
  for (const call of committedCalls) assert.equal(call.token_sha256, sha256Hex(token));
  for (const file of ["calls.log", "tokens.log"]) assert.equal(readFileSync(join(gh.dir, file), "utf8").includes(token), false, file);
});

test("an already-merged pull request whose base branch declares refuses, writes no merge record, and says why", () => {
  const fx = prRepo();
  const gh = stubGh({ prView: prView(fx, { state: "MERGED" }), committed: committedConfig({ text: DECLARING_CONFIG }) });

  const r = runPr(fx, gh);

  assert.equal(r.code, 1, r.stdout + r.stderr);
  assert.equal(r.out.verdict, "refuse");
  assert.equal(r.out.merged, true);
  assert.equal(r.out.blockers.indexOf(r.out.blockers.find((b) => /integrity unasserted at L3/.test(b))) + 1, r.out.blockers.length - 1, "the line follows the integrity reason directly");
  assert.match(r.out.blockers.at(-1), /base branch main declares the run unattended/);
  assert.equal(r.out.committed_declaration.state, "declared");
  assert.equal(existsSync(join(fx.runDir, ISSUE, "merge-record.json")), false);
  assert.equal(gh.merged(), false);
});

test("an already-merged pull request whose base branch declares nothing still writes its merge record", () => {
  const fx = prRepo();
  const gh = stubGh({ prView: prView(fx, { state: "MERGED" }) });

  const r = runPr(fx, gh);

  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.equal(r.out.verdict, "merge-ok");
  assert.equal(r.out.committed_declaration.state, "not-declared");
  assert.equal(existsSync(join(fx.runDir, ISSUE, "merge-record.json")), true);
});

test("an already-merged pull request whose base branch no longer exists reads as unreadable, refuses and writes no merge record", () => {
  const fx = prRepo();
  const gh = stubGh({ prView: prView(fx, { state: "MERGED" }), committed: { ref: { fail: { status: 1, stderr: "gh: Not Found (HTTP 404)" } } } });

  const r = runPr(fx, gh);

  assert.equal(r.code, 1, r.stdout + r.stderr);
  assert.equal(r.out.verdict, "refuse");
  assert.equal(r.out.merged, true);
  assert.equal(r.out.committed_declaration.state, "unreadable");
  assert.match(r.out.committed_declaration.detail, /the branch lookup failed \(exit 1\)/);
  assert.match(lineAfterIntegrity(r.out.blockers), /committed config on base branch main could not be read/);
  assert.equal(lineAfterIntegrity(r.out.blockers), r.out.blockers.at(-1), "the line follows the integrity reason directly");
  assert.equal(gh.committedReads().length, 1, "no tree or blob call follows the failed lookup");
  assert.equal(existsSync(join(fx.runDir, ISSUE, "merge-record.json")), false);
  assert.equal(gh.merged(), false);
});

// --- the reader's own rules ----------------------------------------------------------------------------

// Runs `fn` with a `git` first on PATH that logs each call's arguments. `body` is a shell fragment run
// before the real git; it can end a call. Returns the logged calls, one line of arguments each.
function withGitWrapper(body, fn) {
  const realGit = spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
  const wrapperDir = mkTmp("fc-gitwrap-");
  const log = join(wrapperDir, "git-calls.log");
  writeFileSync(join(wrapperDir, "git"), `#!/bin/sh\nprintf '%s\\n' "$*" >> "${log}"\n${body}\nexec "${realGit}" "$@"\n`);
  chmodSync(join(wrapperDir, "git"), 0o755);

  const path = process.env.PATH;
  try {
    process.env.PATH = `${wrapperDir}:${path}`;
    fn();
  } finally {
    process.env.PATH = path;
  }
  return existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : [];
}

const failGitCall = (subcommand) => `case " $* " in *" ${subcommand} "*) echo "fatal: injected failure" >&2; exit 128;; esac`;

test("git-only: a --base that git does not accept is unreadable and nothing in the object store is read", () => {
  const repo = declaredRepo({ older: true });
  const results = [];
  const calls = withGitWrapper("", () => {
    for (const base of ["main@{1}", "main~1"]) results.push(declaration.readCommittedDeclaration({ transport: "local", cwd: repo.dir, base }));
  });

  assert.deepEqual(results.map((r) => r.state), ["unreadable", "unreadable"]);
  assert.equal(calls.length, 2, calls.join("\n"));
  for (const call of calls) assert.match(call, /^check-ref-format refs\/heads\//);
});

test("git-only read: a base that names no local branch is unreadable, even when a tag has that name", () => {
  const repo = declaredRepo({ older: true });
  mustGit(repo.dir, "tag", "release-1", repo.olderSha);
  assert.equal(gitOut(repo.dir, "rev-parse", "--verify", "--quiet", "release-1^{commit}"), repo.olderSha, "the bare name resolves through the tag");

  for (const base of ["no-such-branch", "release-1"]) {
    const r = declaration.readCommittedDeclaration({ transport: "local", cwd: repo.dir, base });

    assert.equal(r.state, "unreadable", `${base}: ${JSON.stringify(r)}`);
    assert.equal(r.base_ref, base);
    assert.equal(r.source, "local-ref");
    assert.match(r.detail, /does not resolve to a commit/);
  }
});

for (const [title, subcommand, detail, blobReads] of [
  ["a failed tree listing is unreadable and no blob is read", "ls-tree", /the tree listing failed \(exit 128\)/, 0],
  ["a failed config blob read is unreadable and the next config name is not tried", "cat-file", /the base config could not be read \(exit 128\)/, 1],
]) {
  test(`git-only read: ${title}`, () => {
    const dir = repoFor([DOT({ "config.yaml": SILENT_CONFIG }), FILE(".faffrc.yaml", DECLARING_CONFIG)]);
    const read = () => declaration.readCommittedDeclaration({ transport: "local", cwd: dir, base: "main" });
    assert.equal(read().state, "not-declared", "without the failure the same repository reads cleanly");

    let result;
    const calls = withGitWrapper(failGitCall(subcommand), () => { result = read(); });

    assert.equal(result.state, "unreadable", JSON.stringify(result));
    assert.equal(result.base_ref, "main");
    assert.equal(result.source, "local-ref");
    assert.match(result.detail, detail);
    assert.doesNotMatch(result.detail, /injected failure/, "detail carries the exit status and none of the command output");
    assert.equal(calls.filter((call) => call.includes(" cat-file ")).length, blobReads, calls.join("\n"));
  });
}

test("a missing base branch name reads as unreadable on both paths", () => {
  for (const base of [undefined, null, "", 3]) {
    const local = declaration.readCommittedDeclaration({ transport: "local", cwd: mkTmp("fc-cwd-"), base });
    assert.equal(local.state, "unreadable");
    assert.equal(local.base_ref, null);
    const remote = declaration.readCommittedDeclaration({ transport: "remote", cwd: mkTmp("fc-cwd-"), base, repoSlug: REPO, gh: () => { throw new Error("no call expected"); } });
    assert.equal(remote.state, "unreadable");
    assert.equal(remote.base_ref, null);
  }
});

test("base_ref is the name as received with control characters removed", () => {
  const r = declaration.readCommittedDeclaration({ transport: "local", cwd: mkTmp("fc-cwd-"), base: "ma\u001bin\n" });
  assert.equal(r.base_ref, "main");
  assert.equal(r.state, "unreadable");

  const c1 = declaration.readCommittedDeclaration({ transport: "local", cwd: mkTmp("fc-cwd-"), base: "ma\u0085in\u009b" });
  assert.equal(c1.base_ref, "main");

  const onlyC1 = declaration.readCommittedDeclaration({ transport: "local", cwd: mkTmp("fc-cwd-"), base: "\u0085\u009b" });
  assert.equal(onlyC1.base_ref, "");
  assert.equal(onlyC1.state, "unreadable");
});

test("withCommittedDeclaration reads only for an L3 run the integrity leg let through", () => {
  const read = { transport: "remote", cwd: mkTmp("fc-cwd-"), base: "main", repoSlug: REPO, gh: () => { throw new Error("no call expected"); } };
  for (const [level, state] of [["L1", "unasserted-ok"], ["L2", "unasserted-ok"], ["L4", "unasserted-ok"], ["L3", "unasserted-refuse"], ["L3", "custody-trusted"], ["L3", "asserted"], ["L3", "violated"]]) {
    const integrity = { state, display: "unasserted" };
    assert.equal(declaration.withCommittedDeclaration(integrity, level, read), integrity, `${level} ${state}`);
  }
  const calls = [];
  const declared = declaration.withCommittedDeclaration({ state: "unasserted-ok", display: "unasserted", basis: "none" }, "L3", { ...read, gh: (a) => { calls.push(a); return { status: 1 }; } });
  assert.equal(declared.state, "unasserted-refuse");
  assert.equal(declared.display, "unasserted");
  assert.equal(declared.basis, "none");
  assert.equal(declared.committed_declaration.state, "unreadable");
  assert.equal(calls.length, 1);
});

test("resolveUnattended, resolveIntegrity and loadConfig keep their signatures", () => {
  assert.equal(floor.resolveUnattended.length, 2);
  assert.equal(floor.resolveIntegrity.length, 5);
  const repo = declaredRepo();
  writeOverlay(repo.dir, false);
  assert.equal(loadConfig(repo.dir)[0].autonomous.unattended, false, "loadConfig still merges the overlay over the base file");
});

test("parseConfigTextStrict returns and throws as parseConfigMapStrict does for the same text", () => {
  const dir = mkTmp("fc-parse-");
  const texts = ["autonomous:\n  unattended: true\n", "", "# only a comment\n", "- one\n- two\n", "just a scalar line\n---\n"];
  texts.forEach((text, i) => {
    const file = join(dir, `config-${i}.yaml`);
    writeFileSync(file, text);
    const attempt = (fn) => { try { return { value: fn() }; } catch (e) { return { error: e.message, detail: e.detail }; } };
    assert.deepEqual(
      attempt(() => shared.parseConfigTextStrict(text, "base-parse-error", "the base config")),
      attempt(() => shared.parseConfigMapStrict(file, "base-parse-error", "the base config")),
      JSON.stringify(text),
    );
  });
});

test("the reader's source parses in process, uses the shared declaration test and names no config key", () => {
  for (const file of ["merge-gate-declaration.ts", "merge-gate-declaration.js"]) {
    const source = readFileSync(join(LIB, file), "utf8");
    for (const banned of [/writeFileSync/, /mkdtempSync/, /tmpdir/, /sentry_acting/, /autonomous\.unattended/]) assert.doesNotMatch(source, banned, `${file}: ${banned}`);
    assert.match(source, /declaredUnattendedFromConfig\(/, file);
    assert.doesNotMatch(source, /spawnSync\(\s*["']gh["']/, `${file}: the one gh spawn stays in runGh`);
  }
});

test("the new module is on the roster, in the TypeScript build lists, and faff regions check passes", () => {
  assert.ok("merge-gate-declaration.js" in readMergeGateSources(LIB));
  const tsconfig = JSON.parse(readFileSync(join(LIB, "..", "..", "tsconfig.json"), "utf8"));
  assert.ok(tsconfig.include.includes("bin/lib/merge-gate-declaration.ts"));
  const r = runCli(["regions", "check"]);
  assert.equal(r.code, 0, r.stdout + r.stderr);
});

test("both guides say the merge gate keeps a declaration committed on the base branch against local config", () => {
  for (const file of ["configuration.md", "unattended.md"]) {
    const text = readFileSync(join(HERE, "..", "docs", "guide", file), "utf8").replace(/\s+/g, " ");
    assert.match(text, /merge gate/i, file);
    assert.match(text, /committed on the base branch/, file);
    assert.match(text, /local (?:file|config)/i, file);
  }
});
