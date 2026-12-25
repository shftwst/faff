// gitignore-ensure.js: the pattern sets faff writes to `.faff/.gitignore` and, with --local, to
// `.git/info/exclude`; the pure predicates that spot a root ignore line hiding `.faff/` or a
// carve-out that a later catch-all kills; and the append-only writer. One test per case. The
// writer cases run against throwaway temp folders and throwaway git repos, never the live repo.
// The command itself runs through the real entrypoint in test/impure/gitignore-ensure-set.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  FAFF_DIR_DEEP_CATCHALLS,
  FAFF_DIR_GITIGNORE_PATTERNS,
  FAFF_GITIGNORE_DIR_CLEAN_PATTERNS,
  FAFF_GITIGNORE_DIR_HAZARD_PATTERNS,
  FAFF_GITIGNORE_PATTERNS,
  FAFF_GITIGNORE_PATTERNS_LOCAL,
  gitignoreDirHazardLines,
  gitignoreEnsure,
  gitignoreMentionsFaffDir,
  shadowedFaffDirNegations,
  shadowedFaffDirWarning,
} from "../plugin/skills/faff/bin/lib/gitignore-ensure.js";

const MODULE_PATH = fileURLToPath(new URL("../plugin/skills/faff/bin/lib/gitignore-ensure.js", import.meta.url));

// The temp root is resolved so it compares equal to the absolute path git prints for a linked
// worktree: a macOS temp folder is /var/... to os.tmpdir() and /private/var/... to git.
function makeTmp(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "faff-gie-")));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// `--local` resolves its target through `git rev-parse --git-path`, so its cases need a real
// repo. `git init -q` is enough: no commit, no config, no HEAD.
function makeGitRepo(t) {
  const dir = makeTmp(t);
  const r = spawnSync("git", ["-C", dir, "init", "-q"], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`faff gitignore-ensure: \`git init\` failed: ${r.stderr || r.error}`);
  return dir;
}

// `git worktree add` needs a resolvable HEAD, so this fixture commits once first.
function makeLinkedWorktree(t) {
  const dir = makeGitRepo(t);
  spawnSync("git", ["-C", dir, "config", "user.email", "faff-selftest@example.com"], { encoding: "utf8" });
  spawnSync("git", ["-C", dir, "config", "user.name", "faff-selftest"], { encoding: "utf8" });
  fs.writeFileSync(path.join(dir, "README.md"), "x\n");
  spawnSync("git", ["-C", dir, "add", "README.md"], { encoding: "utf8" });
  spawnSync("git", ["-C", dir, "commit", "-q", "-m", "init"], { encoding: "utf8" });
  const wtDir = path.join(dir, "..", `${path.basename(dir)}-wt`);
  const add = spawnSync("git", ["-C", dir, "worktree", "add", "--detach", wtDir], { encoding: "utf8" });
  t.after(() => {
    spawnSync("git", ["-C", dir, "worktree", "remove", "--force", wtDir], { encoding: "utf8" });
    fs.rmSync(wtDir, { recursive: true, force: true });
  });
  return { dir, wtDir, add };
}

const lineIndex = (raw, s) => raw.split("\n").findIndex((l) => l.trim() === s);

// ---------------------------------------------------------------------------------------------
// Pure pattern-set contract
// ---------------------------------------------------------------------------------------------

test("root set is empty (FAFF-1302: faff adds nothing to the project's root .gitignore)", () => {
  assert.equal(FAFF_GITIGNORE_PATTERNS.length, 0);
});

test("root set carries no `.faffrc`-stemmed entry", () => {
  assert.ok(FAFF_GITIGNORE_PATTERNS.every((p) => !p.includes(".faffrc")));
});

test("root set carries neither `.faff/*` nor `!.faff/anchors/`", () => {
  assert.ok(!FAFF_GITIGNORE_PATTERNS.includes(".faff/*"));
  assert.ok(!FAFF_GITIGNORE_PATTERNS.includes("!.faff/anchors/"));
});

test("root set does NOT carry a bare `.faff/` (would block the carve-out)", () => {
  assert.ok(!FAFF_GITIGNORE_PATTERNS.includes(".faff/"));
});

test("faff-dir set equals the eight anchored patterns", () => {
  assert.equal(
    JSON.stringify(FAFF_DIR_GITIGNORE_PATTERNS),
    JSON.stringify(["/*", "!/.gitignore", "!/anchors/", "!/templates/", "!/decisions.md", "!/conventions.md", "!/config.yaml", "!/config.example.yaml"]),
  );
});

test("faff-dir set carves out the base config and the example, never the overlay", () => {
  assert.ok(FAFF_DIR_GITIGNORE_PATTERNS.includes("!/config.yaml"));
  assert.ok(FAFF_DIR_GITIGNORE_PATTERNS.includes("!/config.example.yaml"));
  assert.ok(!FAFF_DIR_GITIGNORE_PATTERNS.some((p) => p.includes("config.local")));
});

test("faff-dir set: every pattern begins with `/` (after any `!`)", () => {
  assert.ok(FAFF_DIR_GITIGNORE_PATTERNS.every((p) => p.replace(/^!/, "").startsWith("/")));
});

test("faff-dir set: `/*` is at a lower index than every negation", () => {
  const star = FAFF_DIR_GITIGNORE_PATTERNS.indexOf("/*");
  const negations = FAFF_DIR_GITIGNORE_PATTERNS.map((p, i) => (p.startsWith("!") ? i : -1)).filter((i) => i !== -1);
  assert.notEqual(star, -1);
  assert.ok(negations.every((i) => star < i));
});

// ---------------------------------------------------------------------------------------------
// Hazard detection: pure, no temp folder. Every spelling added to
// FAFF_GITIGNORE_DIR_HAZARD_PATTERNS needs a row here and one in the real-git oracle in
// test/config-two-file.test.mjs.
// ---------------------------------------------------------------------------------------------

for (const prefix of ["", "/", "**/", "/**/"]) {
  for (const suffix of ["", "/", "/**", "/**/", "/*/**", "/**/*"]) {
    const spelling = `${prefix}.faff${suffix}`;
    test(`hazard: \`${spelling}\` flagged`, () => {
      const got = gitignoreDirHazardLines(`node_modules/\n${spelling}\n`);
      assert.equal(got.length, 1);
      assert.equal(got[0], spelling);
    });
  }
  const clean = `${prefix}.faff/*`;
  test(`hazard: \`${clean}\` is not flagged`, () => {
    assert.equal(gitignoreDirHazardLines(`${clean}\n`).length, 0);
  });
  test(`mentions: \`${clean}\` counts as a .faff rule`, () => {
    assert.equal(gitignoreMentionsFaffDir(`${clean}\n`), true);
  });
  test(`mentions: \`${prefix}.faff/\` counts as a .faff rule`, () => {
    assert.equal(gitignoreMentionsFaffDir(`${prefix}.faff/\n`), true);
  });
}

test("hazard: the sixteen-spelling list keeps the original eight", () => {
  assert.ok([".faff", "/.faff", "**/.faff", "/**/.faff", ".faff/**", "/.faff/**", "**/.faff/**", "/**/.faff/**"].every((p) => FAFF_GITIGNORE_DIR_HAZARD_PATTERNS.includes(p)));
  assert.equal(FAFF_GITIGNORE_DIR_HAZARD_PATTERNS.length, 16);
});

test("hazard: clean list is exactly the four `.faff/*` forms", () => {
  assert.equal(JSON.stringify(FAFF_GITIGNORE_DIR_CLEAN_PATTERNS), JSON.stringify([".faff/*", "/.faff/*", "**/.faff/*", "/**/.faff/*"]));
});

test("hazard: `!.faff/anchors/` is not flagged", () => {
  assert.equal(gitignoreDirHazardLines("!.faff/anchors/\n").length, 0);
});

test("hazard: a negated `!.faff/` is not flagged", () => {
  assert.equal(gitignoreDirHazardLines("!.faff/\n").length, 0);
});

test("hazard: a commented-out `# .faff/` is not flagged", () => {
  assert.equal(gitignoreDirHazardLines("# .faff/\n").length, 0);
});

test("hazard: trailing whitespace is still flagged and trimmed", () => {
  assert.equal(JSON.stringify(gitignoreDirHazardLines(".faff/   \n")), JSON.stringify([".faff/"]));
});

test("hazard: CRLF line endings are still flagged", () => {
  assert.equal(JSON.stringify(gitignoreDirHazardLines(".faff/\r\n")), JSON.stringify([".faff/"]));
});

test("hazard: `.faff/*` alongside `.faff/` still flags, in either order", () => {
  assert.equal(gitignoreDirHazardLines(".faff/*\n.faff/\n").length, 1);
  assert.equal(gitignoreDirHazardLines(".faff/\n.faff/*\n").length, 1);
});

test("hazard: empty string yields nothing", () => {
  assert.equal(gitignoreDirHazardLines("").length, 0);
});

test("hazard: null and non-strings yield nothing", () => {
  assert.equal(gitignoreDirHazardLines(null).length, 0);
  assert.equal(gitignoreDirHazardLines(undefined).length, 0);
  assert.equal(gitignoreDirHazardLines(42).length, 0);
});

test("hazard: two hazardous lines returned in file order", () => {
  assert.equal(JSON.stringify(gitignoreDirHazardLines("**/.faff/\nx\n  .faff/**  \n")), JSON.stringify(["**/.faff/", ".faff/**"]));
});

test("hazard: a repeated hazard line is returned each time (the message collapses it)", () => {
  assert.equal(gitignoreDirHazardLines(".faff/\n.faff/\n").length, 2);
});

test("mentions: null yields false", () => {
  assert.equal(gitignoreMentionsFaffDir(null), false);
});

test("mentions: a file with no .faff line yields false", () => {
  assert.equal(gitignoreMentionsFaffDir("node_modules/\n# .faff/\n!.faff/\n"), false);
});

// ---------------------------------------------------------------------------------------------
// shadowedFaffDirNegations: a pure predicate over the text of a written `.faff/.gitignore`.
// It never probes git, which the first two cases check against the module source.
// ---------------------------------------------------------------------------------------------

test("shadowed: this module's own top-of-file require lines name only fs/os/path/child_process/argv/shared-infra", () => {
  const source = fs.readFileSync(MODULE_PATH, "utf8");
  assert.ok(source.split("\n").filter((l) => /^const .* = require\(/.test(l)).every((l) => /"(node:fs|node:os|node:path|node:child_process|\.\/shared-infra|\.\/argv)"/.test(l)));
});

test("shadowed: shadowedFaffDirNegations's own function body never calls spawnSync or any git-backed helper", () => {
  const source = fs.readFileSync(MODULE_PATH, "utf8");
  const start = source.indexOf("function shadowedFaffDirNegations");
  const body = source.slice(start, start + source.slice(start).indexOf("\n}\n"));
  assert.ok(!/spawnSync/.test(body));
});

test("shadowed: non-strings yield []", () => {
  assert.equal(JSON.stringify(shadowedFaffDirNegations(null)), "[]");
  assert.equal(JSON.stringify(shadowedFaffDirNegations(undefined)), "[]");
  assert.equal(JSON.stringify(shadowedFaffDirNegations(42)), "[]");
  assert.equal(JSON.stringify(shadowedFaffDirNegations({})), "[]");
});

test("shadowed: a string with no catch-all line yields []", () => {
  assert.equal(shadowedFaffDirNegations("!/anchors/\n!/templates/\n").length, 0);
});

const CORRECT_BLOCK = FAFF_DIR_GITIGNORE_PATTERNS.join("\n") + "\n"; // /* then the seven negations, in order
const SUBTREE_CARVEOUTS = ["!/anchors/", "!/templates/"];
const FILE_CARVEOUTS = FAFF_DIR_GITIGNORE_PATTERNS.filter((p) => p.startsWith("!") && !p.endsWith("/"));

test("shadowed: a correctly-ordered fresh block yields []", () => {
  assert.equal(shadowedFaffDirNegations(CORRECT_BLOCK).length, 0);
});

for (const deep of FAFF_DIR_DEEP_CATCHALLS) {
  test(`shadowed: \`${deep}\` above a correct block warns only the two subtree carve-outs, kind deep`, () => {
    const above = shadowedFaffDirNegations(`${deep}\n${CORRECT_BLOCK}`);
    assert.equal(JSON.stringify(above.map((r) => r.negation).sort()), JSON.stringify([...SUBTREE_CARVEOUTS].sort()));
    for (const r of above) {
      assert.equal(r.kind, "deep");
      assert.equal(r.catch_all, deep);
      assert.equal(r.catch_all_line_number, 1);
    }
  });
  test(`shadowed: \`${deep}\` below a correct block warns all seven (2 deep + 5 positional)`, () => {
    const below = shadowedFaffDirNegations(`${CORRECT_BLOCK}${deep}\n`);
    const belowNames = below.map((r) => r.negation).sort();
    const expectBelowNames = [...SUBTREE_CARVEOUTS, ...FILE_CARVEOUTS].sort();
    assert.equal(JSON.stringify(belowNames), JSON.stringify(expectBelowNames));
    assert.equal(below.filter((r) => r.kind === "deep").length, 2);
    assert.equal(below.filter((r) => r.kind === "positional").length, 5);
  });
}

test("shadowed: `/*` above every negation yields []", () => {
  assert.equal(shadowedFaffDirNegations(CORRECT_BLOCK).length, 0);
});

test("shadowed: `/*` below the whole block warns all seven carve-outs, all positional", () => {
  const below = shadowedFaffDirNegations(`${CORRECT_BLOCK}/*\n`);
  assert.equal(below.length, 7);
  for (const r of below) {
    assert.equal(r.kind, "positional");
    assert.equal(r.catch_all, "/*");
  }
});

test("shadowed: a second `/*` inserted below `!/anchors/` warns only what sits above it", () => {
  const lines = ["/*", "!/.gitignore", "!/anchors/", "/*", "!/templates/", "!/decisions.md", "!/conventions.md", "!/config.yaml", "!/config.example.yaml"];
  const rows = shadowedFaffDirNegations(lines.join("\n") + "\n");
  assert.equal(JSON.stringify(rows.map((r) => r.negation).sort()), JSON.stringify(["!/.gitignore", "!/anchors/"].sort()));
  for (const r of rows) assert.equal(r.kind, "positional");
});

test("shadowed: `!/anchors/` · `/*` · `!/anchors/` (repeated, last wins) yields []", () => {
  assert.equal(shadowedFaffDirNegations("!/anchors/\n/*\n!/anchors/\n").length, 0);
});

test("shadowed: `!/anchors/` · `!/anchors/` · `/*` yields exactly one row for `!/anchors/`", () => {
  const rows = shadowedFaffDirNegations("!/anchors/\n!/anchors/\n/*\n");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].negation, "!/anchors/");
  assert.equal(rows[0].kind, "positional");
});

test("shadowed: `*` · `!/anchors/` · `!/anchors/**` yields no row for `!/anchors/` (deep-repaired)", () => {
  assert.equal(shadowedFaffDirNegations("*\n!/anchors/\n!/anchors/**\n").length, 0);
});

test("shadowed: `*` on top + a correct block + `!/anchors/**` appended warns `!/templates/` (deep) and not `!/anchors/`", () => {
  const rows = shadowedFaffDirNegations(`*\n${CORRECT_BLOCK}!/anchors/**\n`);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].negation, "!/templates/");
  assert.equal(rows[0].kind, "deep");
});

test("shadowed: `!/anchors/` · `*` · `!/anchors/**` warns `!/anchors/` deep (repair pair must sit below the deep line)", () => {
  const rows = shadowedFaffDirNegations("!/anchors/\n*\n!/anchors/**\n");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].negation, "!/anchors/");
  assert.equal(rows[0].kind, "deep");
});

test("shadowed: `  *` (leading spaces) above a correct block yields []", () => {
  assert.equal(shadowedFaffDirNegations(`  *\n${CORRECT_BLOCK}`).length, 0);
});

test("shadowed: a leading-tab `*` above a correct block yields []", () => {
  assert.equal(shadowedFaffDirNegations(`\t*\n${CORRECT_BLOCK}`).length, 0);
});

test("shadowed: trailing whitespace/CR do not change the verdict", () => {
  assert.equal(JSON.stringify(shadowedFaffDirNegations(`*  \n${CORRECT_BLOCK}`)), JSON.stringify(shadowedFaffDirNegations(`*\n${CORRECT_BLOCK}`)));
  assert.equal(JSON.stringify(shadowedFaffDirNegations(`*\r\n${CORRECT_BLOCK.replace(/\n/g, "\r\n")}`)), JSON.stringify(shadowedFaffDirNegations(`*\n${CORRECT_BLOCK}`)));
});

test("shadowed: blank and `#`-prefixed lines are skipped", () => {
  assert.equal(shadowedFaffDirNegations(`\n# ${CORRECT_BLOCK.split("\n")[0]}\n${CORRECT_BLOCK}`).length, 0);
});

test("shadowed: `!/anchors` without its trailing slash is recognised as that carve-out", () => {
  assert.equal(shadowedFaffDirNegations("!/anchors\n*\n").length, 1);
  assert.equal(shadowedFaffDirNegations("!/anchors\n*\n")[0].negation, "!/anchors/");
});

for (const gap of ["*/", "/*/", "*/*", "/*/**"]) {
  test(`shadowed: gap spelling \`${gap}\` above a correct block yields [] (pinned accepted gap)`, () => {
    assert.equal(shadowedFaffDirNegations(`${gap}\n${CORRECT_BLOCK}`).length, 0);
  });
  test(`shadowed: gap spelling \`${gap}\` below a correct block yields [] (pinned accepted gap)`, () => {
    assert.equal(shadowedFaffDirNegations(`${CORRECT_BLOCK}${gap}\n`).length, 0);
  });
}

test("shadowed: an explicit `/anchors/` (no `!`, not one of faff's seven) yields [] in either position", () => {
  assert.equal(shadowedFaffDirNegations(`/anchors/\n${CORRECT_BLOCK}`).length, 0);
  assert.equal(shadowedFaffDirNegations(`${CORRECT_BLOCK}/anchors/\n`).length, 0);
});

test("shadowed warning: never says \"delete the earlier negation\", never tells the operator to move a deep catch-all, never \"respell ... in place\"", () => {
  const rows = [...shadowedFaffDirNegations(`*\n${CORRECT_BLOCK}${FAFF_DIR_DEEP_CATCHALLS[0]}\n`)];
  const msg = shadowedFaffDirWarning("/repo", rows);
  assert.ok(!msg.includes("delete the earlier negation"));
  assert.ok(!/move the .* catch-all/i.test(msg));
  assert.ok(!/respell/i.test(msg));
});

// ---------------------------------------------------------------------------------------------
// The writer in standard mode: nothing for the root file, every rule in `.faff/.gitignore`
// ---------------------------------------------------------------------------------------------

function freshRepoRun(t) {
  const dir = makeTmp(t);
  const res = gitignoreEnsure(dir);
  const fdPath = path.join(dir, ".faff", ".gitignore");
  return { dir, res, fdPath, fd: fs.existsSync(fdPath) ? fs.readFileSync(fdPath, "utf8") : null };
}

test("fresh repo: nothing added to the root file", (t) => {
  const { res } = freshRepoRun(t);
  assert.equal(res.added.length, 0);
  assert.equal(res.created, false);
});

test("fresh repo: no root .gitignore is created", (t) => {
  const { res } = freshRepoRun(t);
  assert.ok(!fs.existsSync(res.path));
});

test("fresh repo: `.faff/` and `.faff/.gitignore` created", (t) => {
  const { res, fdPath } = freshRepoRun(t);
  assert.ok(fs.existsSync(fdPath));
  assert.equal(res.faff_dir.created, true);
  assert.equal(res.faff_dir.path, fdPath);
});

test("fresh repo: `.faff/.gitignore` holds all eight patterns", (t) => {
  const { fd } = freshRepoRun(t);
  assert.ok(FAFF_DIR_GITIGNORE_PATTERNS.every((p) => lineIndex(fd, p) !== -1));
});

test("fresh repo: `/*` strictly before every negation in `.faff/.gitignore`", (t) => {
  const { fd } = freshRepoRun(t);
  const star = lineIndex(fd, "/*");
  assert.ok(FAFF_DIR_GITIGNORE_PATTERNS.filter((p) => p.startsWith("!")).every((p) => star < lineIndex(fd, p)));
});

test("fresh repo: no `.faffrc` line anywhere", (t) => {
  const { fd } = freshRepoRun(t);
  assert.ok(!fd.includes(".faffrc"));
});

test("fresh repo: no warnings", (t) => {
  const { res } = freshRepoRun(t);
  assert.equal(res.warnings.length, 0);
});

// Idempotent no-op on re-run

function reRun(t) {
  const dir = makeTmp(t);
  gitignoreEnsure(dir);
  const fdPath = path.join(dir, ".faff", ".gitignore");
  const fdBefore = fs.readFileSync(fdPath, "utf8");
  const res2 = gitignoreEnsure(dir);
  return { res2, fdPath, fdBefore };
}

test("re-run: no lines added (idempotent)", (t) => {
  const { res2 } = reRun(t);
  assert.equal(res2.added.length, 0);
  assert.equal(res2.faff_dir.added.length, 0);
});

test("re-run: still no root file", (t) => {
  const { res2 } = reRun(t);
  assert.ok(!fs.existsSync(res2.path));
});

test("re-run: `.faff/.gitignore` is byte-identical", (t) => {
  const { fdPath, fdBefore } = reRun(t);
  assert.equal(fdBefore, fs.readFileSync(fdPath, "utf8"));
});

// Legacy root lines migrate with zero root edits and no warning

function legacyRootRun(t) {
  const dir = makeTmp(t);
  const seed = ".faff/*\n!.faff/anchors/\n";
  fs.writeFileSync(path.join(dir, ".gitignore"), seed);
  const res = gitignoreEnsure(dir);
  return { seed, res, raw: fs.readFileSync(res.path, "utf8") };
}

test("legacy root lines: both preserved", (t) => {
  const { seed, raw } = legacyRootRun(t);
  assert.ok(raw.startsWith(seed));
  assert.equal(lineIndex(raw, ".faff/*"), 0);
  assert.equal(lineIndex(raw, "!.faff/anchors/"), 1);
});

test("legacy root lines: neither re-appended", (t) => {
  const { raw } = legacyRootRun(t);
  assert.equal(raw.split("\n").filter((l) => l === ".faff/*").length, 1);
  assert.equal(raw.split("\n").filter((l) => l === "!.faff/anchors/").length, 1);
});

test("legacy root lines: no warning", (t) => {
  const { res } = legacyRootRun(t);
  assert.equal(res.warnings.length, 0);
});

// Hazardous root lines warn once each, still write, never throw

for (const hazard of ["**/.faff/", ".faff/**"]) {
  test(`hazard \`${hazard}\`: exactly one warning naming the line and \`.faff/*\``, (t) => {
    const dir = makeTmp(t);
    fs.writeFileSync(path.join(dir, ".gitignore"), `${hazard}\n`);
    const res = gitignoreEnsure(dir);
    assert.equal(res.warnings.length, 1);
    assert.ok(res.warnings[0].includes(`\`${hazard}\``));
    assert.ok(res.warnings[0].includes("`.faff/*`"));
  });
  test(`hazard \`${hazard}\`: \`.faff/.gitignore\` still written`, (t) => {
    const dir = makeTmp(t);
    fs.writeFileSync(path.join(dir, ".gitignore"), `${hazard}\n`);
    gitignoreEnsure(dir);
    assert.ok(fs.existsSync(path.join(dir, ".faff", ".gitignore")));
  });
}

test("two hazardous lines: two warnings in file order", (t) => {
  const dir = makeTmp(t);
  fs.writeFileSync(path.join(dir, ".gitignore"), ".faff\n/**/.faff/**\n");
  const res = gitignoreEnsure(dir);
  assert.equal(res.warnings.length, 2);
  assert.ok(res.warnings[0].includes("`.faff`"));
  assert.ok(res.warnings[1].includes("`/**/.faff/**`"));
});

// Existing-literal preservation (append-only)

test("existing lines: root file is byte-identical (nothing removed, nothing added)", (t) => {
  const dir = makeTmp(t);
  const seed = "node_modules/\n.faffrc.local.yaml\n.faffrc.*.yaml\n!.faffrc.example.yaml\n";
  fs.writeFileSync(path.join(dir, ".gitignore"), seed);
  const res = gitignoreEnsure(dir);
  const raw = fs.readFileSync(res.path, "utf8");
  assert.equal(raw, seed);
  assert.equal(res.added.length, 0);
});

// ---------------------------------------------------------------------------------------------
// --local: the `.git/info/exclude` target
// ---------------------------------------------------------------------------------------------

test("local set contains `.faff/` wholesale (not `.faff/*`)", () => {
  assert.ok(FAFF_GITIGNORE_PATTERNS_LOCAL.includes(".faff/"));
});

test("local set contains no `.faffrc`-stemmed entry", () => {
  assert.ok(FAFF_GITIGNORE_PATTERNS_LOCAL.every((p) => !p.includes(".faffrc")));
});

test("local set does NOT carry the anchors carve-out negation", () => {
  assert.ok(!FAFF_GITIGNORE_PATTERNS_LOCAL.includes("!.faff/anchors/"));
});

function localRun(t) {
  const dir = makeGitRepo(t);
  const res = gitignoreEnsure(dir, true);
  return { dir, res, raw: fs.readFileSync(res.path, "utf8") };
}

test("local: no_repo is false in a real repo", (t) => {
  const { res } = localRun(t);
  assert.equal(res.no_repo, false);
});

test("local: target is the repo's info/exclude", (t) => {
  const { dir, res } = localRun(t);
  assert.equal(res.path, path.join(dir, ".git", "info", "exclude"));
});

test("local: no `.faffrc` line written", (t) => {
  const { raw } = localRun(t);
  assert.ok(!raw.includes(".faffrc"));
});

test("local: `.faff/` appended (not `.faff/*`)", (t) => {
  const { res, raw } = localRun(t);
  assert.ok(res.added.includes(".faff/"));
  assert.notEqual(lineIndex(raw, ".faff/"), -1);
});

test("local: no anchors carve-out negation written", (t) => {
  const { raw } = localRun(t);
  assert.equal(lineIndex(raw, "!.faff/anchors/"), -1);
});

// .gitignore itself must be untouched by a --local run.
test("local: .gitignore not created by a --local run", (t) => {
  const { dir } = localRun(t);
  assert.ok(!fs.existsSync(path.join(dir, ".gitignore")));
});

test("local: no `.faff/` directory or `.faff/.gitignore` created", (t) => {
  const { dir } = localRun(t);
  assert.ok(!fs.existsSync(path.join(dir, ".faff")));
});

test("local: faff_dir is null and warnings empty", (t) => {
  const { res } = localRun(t);
  assert.equal(res.faff_dir, null);
  assert.equal(res.warnings.length, 0);
});

test("local: a hazardous root line yields no warning", (t) => {
  const dir = makeGitRepo(t);
  fs.writeFileSync(path.join(dir, ".gitignore"), ".faff/\n");
  const res = gitignoreEnsure(dir, true);
  assert.equal(res.warnings.length, 0);
  assert.equal(res.faff_dir, null);
});

// Outside a git repository, --local reports it and writes nothing (never fabricates a stray
// .git/info/exclude tree).

test("local/no-repo: no_repo is true", (t) => {
  const dir = makeTmp(t);
  const res = gitignoreEnsure(dir, true);
  assert.equal(res.no_repo, true);
});

test("local/no-repo: path is null", (t) => {
  const dir = makeTmp(t);
  const res = gitignoreEnsure(dir, true);
  assert.equal(res.path, null);
});

test("local/no-repo: nothing added/already and no faff_dir/warnings", (t) => {
  const dir = makeTmp(t);
  const res = gitignoreEnsure(dir, true);
  assert.equal(res.added.length, 0);
  assert.equal(res.already.length, 0);
  assert.equal(res.faff_dir, null);
  assert.equal(res.warnings.length, 0);
});

test("local/no-repo: no .git directory created", (t) => {
  const dir = makeTmp(t);
  gitignoreEnsure(dir, true);
  assert.ok(!fs.existsSync(path.join(dir, ".git")));
});

// A linked worktree resolves its common dir's info/exclude, not a nonexistent
// `<worktree>/.git/info/exclude`.

test("worktree: `git worktree add` succeeded", (t) => {
  const { add } = makeLinkedWorktree(t);
  assert.equal(add.status, 0);
});

test("worktree: target is the MAIN repo's info/exclude, not <worktree>/.git/info/exclude", (t) => {
  const { dir, wtDir } = makeLinkedWorktree(t);
  const res = gitignoreEnsure(wtDir, true);
  assert.equal(res.path, path.join(dir, ".git", "info", "exclude"));
});

test("worktree: `.faff/` written", (t) => {
  const { wtDir } = makeLinkedWorktree(t);
  const res = gitignoreEnsure(wtDir, true);
  assert.ok(res.added.includes(".faff/"));
});

test("worktree: pattern lands on the main repo's exclude file", (t) => {
  const { wtDir } = makeLinkedWorktree(t);
  const res = gitignoreEnsure(wtDir, true);
  const raw = fs.readFileSync(res.path, "utf8");
  assert.notEqual(lineIndex(raw, ".faff/"), -1);
});

// An exclude file that carries only git's default comment preamble is treated like a populated
// .gitignore: the append logic handles an all-comments file.

function allCommentsRun(t) {
  const dir = makeGitRepo(t);
  const target = path.join(dir, ".git", "info", "exclude");
  const preamble = "# git ls-files --others --exclude-from=.git/info/exclude\n# Lines that start with '#' are comments.\n";
  fs.writeFileSync(target, preamble);
  const res = gitignoreEnsure(dir, true);
  return { preamble, res, raw: fs.readFileSync(res.path, "utf8") };
}

test("local/all-comments: preamble preserved", (t) => {
  const { preamble, raw } = allCommentsRun(t);
  assert.ok(raw.startsWith(preamble));
});

test("local/all-comments: patterns still appended", (t) => {
  const { res } = allCommentsRun(t);
  assert.equal(res.added.length, FAFF_GITIGNORE_PATTERNS_LOCAL.length);
});

test("local/all-comments: `.faff/` present", (t) => {
  const { raw } = allCommentsRun(t);
  assert.notEqual(lineIndex(raw, ".faff/"), -1);
});

// Idempotent re-run on .git/info/exclude

function localReRun(t) {
  const dir = makeGitRepo(t);
  gitignoreEnsure(dir, true);
  const before = fs.readFileSync(path.join(dir, ".git", "info", "exclude"), "utf8");
  const res2 = gitignoreEnsure(dir, true);
  return { before, res2, after: fs.readFileSync(res2.path, "utf8") };
}

test("local re-run: no lines added (idempotent)", (t) => {
  const { res2 } = localReRun(t);
  assert.equal(res2.added.length, 0);
});

test("local re-run: file is byte-identical", (t) => {
  const { before, after } = localReRun(t);
  assert.equal(before, after);
});

// Standard mode (no --local) writes both ignore files, the anchors carve-out landing in
// `.faff/.gitignore`, even when a .git/info/exclude also exists: the targets are independent.

function standardModeRun(t) {
  const dir = makeTmp(t);
  fs.mkdirSync(path.join(dir, ".git", "info"), { recursive: true });
  const res = gitignoreEnsure(dir, false);
  return { dir, res };
}

test("standard mode: target is .gitignore", (t) => {
  const { dir, res } = standardModeRun(t);
  assert.equal(res.path, path.join(dir, ".gitignore"));
});

test("standard mode: nothing written to the root .gitignore", (t) => {
  const { res } = standardModeRun(t);
  assert.equal(res.added.length, 0);
  assert.ok(!fs.existsSync(res.path));
});

test("standard mode: anchors carve-out lands in `.faff/.gitignore`, not the root file", (t) => {
  const { res } = standardModeRun(t);
  assert.ok(res.faff_dir.added.includes("!/anchors/"));
  assert.ok(!res.added.includes("!.faff/anchors/"));
});

test("standard mode: .git/info/exclude not written by a standard run", (t) => {
  const { dir } = standardModeRun(t);
  assert.ok(!fs.existsSync(path.join(dir, ".git", "info", "exclude")));
});

// ---------------------------------------------------------------------------------------------
// The writer's own dead-file warning, over the WRITTEN file and not just the constant: a repo
// that brought its own `!/anchors/` or `*` line must warn even though the append-only writer
// appends nothing about the line that makes the file dead.
// ---------------------------------------------------------------------------------------------

test("dead written file: a repo seeded with only `!/anchors/` is still written (append-only)", (t) => {
  const dir = makeTmp(t);
  fs.mkdirSync(path.join(dir, ".faff"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".faff", ".gitignore"), "!/anchors/\n");
  const res = gitignoreEnsure(dir);
  assert.ok(res.faff_dir.added.length > 0);
});

test("dead written file: seeded `!/anchors/`, warns naming `!/anchors/` and the `/*` line", (t) => {
  const dir = makeTmp(t);
  fs.mkdirSync(path.join(dir, ".faff"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".faff", ".gitignore"), "!/anchors/\n");
  const res = gitignoreEnsure(dir);
  assert.equal(res.warnings.length, 1);
  assert.ok(res.warnings[0].includes("!/anchors/"));
  assert.ok(res.warnings[0].includes("/*"));
});

test("dead written file: a repo seeded with only `*` warns naming both subtree carve-outs and the `*` line", (t) => {
  const dir = makeTmp(t);
  fs.mkdirSync(path.join(dir, ".faff"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".faff", ".gitignore"), "*\n");
  const res = gitignoreEnsure(dir);
  assert.equal(res.warnings.length, 1);
  assert.ok(res.warnings[0].includes("!/anchors/"));
  assert.ok(res.warnings[0].includes("!/templates/"));
  assert.ok(res.warnings[0].includes("`*`"));
});

test("fresh repo via gitignoreEnsure: no shadowed-negation warning (the written-file guard, not just the constant guard)", (t) => {
  const dir = makeTmp(t);
  const res = gitignoreEnsure(dir);
  assert.equal(res.warnings.length, 0);
});
