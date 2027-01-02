// FAFF-1271 — `faff spec-review carry-check` CLI wiring: the real entrypoint's flag parsing,
// file-read and exit-code behaviour, plus the `pathExists` root-containment checks that only a
// real filesystem (symlinks, absolute tokens, `..` escapes) can exercise. The pure classifier's
// own behaviour is covered by test/spec-refresh-carry.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, linkSync, symlinkSync, rmSync, realpathSync, renameSync, readFileSync, chmodSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { runCli } from "./helpers/run-cli.mjs";
import { makeMoveCheck, makePathExists } from "../plugin/skills/faff/bin/lib/spec-review.js";

function withTmp(fn) {
  const dir = mkdtempSync(join(tmpdir(), "faff-carry-cli-"));
  try { return fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}


// --- git fixtures: temporary repositories with fixed identities and commit dates ---

const CLEAN_ENV = (() => {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith("GIT_")) delete env[key];
  return { ...env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
})();

function git(cwd, args, date = "2026-12-05T12:00:00Z") {
  const env = {
    ...CLEAN_ENV,
    GIT_AUTHOR_NAME: "Test Author", GIT_AUTHOR_EMAIL: "author@example.invalid", GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_NAME: "Test Committer", GIT_COMMITTER_EMAIL: "committer@example.invalid", GIT_COMMITTER_DATE: date,
  };
  const r = spawnSync("git", ["-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { cwd, env, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`);
  return r.stdout.trim();
}

const head = (repo) => git(repo, ["rev-parse", "HEAD"]);
const body = (tag) => Array.from({ length: 10 }, (_, i) => `${tag} line ${i}`).join("\n") + "\n";

function put(repo, rel, content) {
  mkdirSync(dirname(join(repo, rel)), { recursive: true });
  writeFileSync(join(repo, rel), content);
}

function commitAll(repo, message, date) {
  git(repo, ["add", "-A"], date);
  git(repo, ["commit", "-q", "-m", message], date);
}

function initRepo(repo) { git(repo, ["init", "-q"]); }

// A temporary git repository plus a separate folder for the spec files. `run(beforeText,
// afterText, root)` runs the real carry-check CLI and returns { code, stdout, json }.
function withRepo(fn) {
  withTmp((dir) => {
    mkdirSync(join(dir, "repo"));
    mkdirSync(join(dir, "specs"));
    const repo = realpathSync(join(dir, "repo"));
    initRepo(repo);
    const run = (beforeText, afterText, root = repo) => {
      writeFileSync(join(dir, "specs", "before.md"), beforeText);
      writeFileSync(join(dir, "specs", "after.md"), afterText);
      const r = runCli(["spec-review", "carry-check", "--before", join(dir, "specs", "before.md"), "--after", join(dir, "specs", "after.md"), "--root", root], { env: CLEAN_ENV });
      return { ...r, json: r.stdout.trim() === "" ? null : JSON.parse(r.stdout) };
    };
    fn({ dir, repo, run });
  });
}

function refreshSpec(cited, { stamp = "2026-12-01", note = false } = {}) {
  return [
    `> Spec: faffter-dark-nlspec . ${stamp}`,
    "",
    `**Chosen:** see ${cited}`,
    "",
    ...(note ? ["> Revised on 2026-12-06: paths refreshed", ""] : []),
    "build-tier: standard",
    "confidence: high",
    "spec-review: approve",
  ].join("\n");
}

const BEFORE_AT = (cited) => refreshSpec(cited);
const AFTER_AT = (cited) => refreshSpec(cited, { stamp: "2026-12-06", note: true });

const BEFORE = [
  "> Spec: faffter-dark-nlspec . 2026-10-10",
  "",
  "**Chosen:** see docs/design/x.md",
  "",
  "build-tier: standard",
  "confidence: high",
  "spec-review: approve",
].join("\n");

const AFTER = [
  "> Spec: faffter-dark-nlspec . 2026-10-14",
  "",
  "**Chosen:** see docs/archive/design/x.md",
  "",
  "> Revised on 2026-10-14: paths refreshed",
  "",
  "build-tier: complex",
  "confidence: high",
  "spec-review: approve",
].join("\n");

test("CLI carry-check: verified directory move → exit 0, one JSON line", () => {
  withRepo(({ repo, run }) => {
    put(repo, "docs/design/x.md", body("x"));
    commitAll(repo, "add design", "2026-10-01T12:00:00Z");
    mkdirSync(join(repo, "docs", "archive"), { recursive: true });
    git(repo, ["mv", "docs/design", "docs/archive/design"]);
    commitAll(repo, "archive design", "2026-10-12T12:00:00Z");
    const r = run(BEFORE, AFTER);
    assert.equal(r.code, 0);
    assert.equal(r.stdout.trim().split("\n").length, 1);
    const parsed = JSON.parse(r.stdout);
    assert.equal(parsed.carry, true);
    assert.equal(parsed.reason, "paths-only");
    assert.equal(parsed.path_moves[0].rename_commit, head(repo));
  });
});

test("CLI carry-check: --root defaults to the repo root (cwd) when omitted", () => {
  // The real spec file's old path is absent from the repo and the new one doesn't exist
  // either, so with no --root (defaulting to findRoot()) the move is unverified.
  withTmp((dir) => {
    const beforeFile = join(dir, "before.md");
    const afterFile = join(dir, "after.md");
    writeFileSync(beforeFile, BEFORE);
    writeFileSync(afterFile, AFTER);
    const r = runCli(["spec-review", "carry-check", "--before", beforeFile, "--after", afterFile]);
    assert.equal(r.code, 1);
    assert.equal(JSON.parse(r.stdout).reason, "path-move-unverified");
  });
});

test("CLI carry-check: unreadable --before/--after → exit 2, nothing on stdout", () => {
  withTmp((dir) => {
    const afterFile = join(dir, "after.md");
    writeFileSync(afterFile, AFTER);
    const r = runCli(["spec-review", "carry-check", "--before", join(dir, "nope.md"), "--after", afterFile]);
    assert.equal(r.code, 2);
    assert.equal(r.stdout, "");
    assert.ok(r.stderr.length > 0);
  });
});

test("CLI carry-check: missing --before or --after → exit 2, nothing on stdout", () => {
  withTmp((dir) => {
    const afterFile = join(dir, "after.md");
    writeFileSync(afterFile, AFTER);
    const a = runCli(["spec-review", "carry-check", "--after", afterFile]);
    assert.equal(a.code, 2);
    assert.equal(a.stdout, "");
    const b = runCli(["spec-review", "carry-check"]);
    assert.equal(b.code, 2);
    assert.equal(b.stdout, "");
  });
});

test("CLI carry-check: pathExists — a symlink inside root pointing outside it counts as not existing", () => {
  withTmp((dir) => {
    // An outside target that genuinely exists on disk...
    const outside = mkdtempSync(join(tmpdir(), "faff-carry-outside-"));
    try {
      mkdirSync(join(outside, "design"), { recursive: true });
      writeFileSync(join(outside, "design", "x.md"), "x");
      // ...linked FROM inside root, so without the containment check it would resolve "real".
      mkdirSync(join(dir, "docs", "archive"), { recursive: true });
      symlinkSync(join(outside, "design"), join(dir, "docs", "archive", "design"));
      const beforeFile = join(dir, "before.md");
      const afterFile = join(dir, "after.md");
      writeFileSync(beforeFile, BEFORE);
      writeFileSync(afterFile, AFTER);
      const r = runCli(["spec-review", "carry-check", "--before", beforeFile, "--after", afterFile, "--root", dir]);
      // docs/design/x.md never existed under root either, so this is the ordinary
      // "neither side verified" unverified-move case — the symlink's realpath escaping
      // root must NOT be treated as the new path existing.
      assert.equal(r.code, 1);
      assert.equal(JSON.parse(r.stdout).reason, "path-move-unverified");
      assert.equal(JSON.parse(r.stdout).path_moves[0].verified, false);
    } finally { rmSync(outside, { recursive: true, force: true }); }
  });
});

test("makePathExists: an absolute token counts as not existing, even one that is genuinely present", () => {
  withTmp((dir) => {
    // A file that genuinely exists at the absolute path the token names.
    mkdirSync(join(dir, "real"), { recursive: true });
    writeFileSync(join(dir, "real", "x.md"), "x");
    const pathExists = makePathExists(dir);
    assert.equal(pathExists(join(dir, "real", "x.md")), false);
  });
});

test("makePathExists: a '..' escape counts as not existing, even one that resolves to a real file above root", () => {
  withTmp((dir) => {
    mkdirSync(join(dir, "root"), { recursive: true });
    writeFileSync(join(dir, "outside.md"), "x"); // genuinely exists one level above `root`
    const pathExists = makePathExists(join(dir, "root"));
    assert.equal(pathExists("../outside.md"), false);
  });
});

test("makePathExists: a symlink inside root pointing outside it counts as not existing", () => {
  withTmp((dir) => {
    const outside = mkdtempSync(join(tmpdir(), "faff-carry-outside-"));
    try {
      writeFileSync(join(outside, "x.md"), "x");
      mkdirSync(join(dir, "root"), { recursive: true });
      symlinkSync(outside, join(dir, "root", "linked"));
      const pathExists = makePathExists(join(dir, "root"));
      assert.equal(pathExists("linked/x.md"), false);
    } finally { rmSync(outside, { recursive: true, force: true }); }
  });
});

test("makePathExists: a genuine relative path under root exists, and root itself is never 'existing'", () => {
  withTmp((dir) => {
    mkdirSync(join(dir, "docs"), { recursive: true });
    writeFileSync(join(dir, "docs", "x.md"), "x");
    const pathExists = makePathExists(dir);
    assert.equal(pathExists("docs/x.md"), true);
    assert.equal(pathExists("."), false); // root resolves to rel === "" — not itself "existing" as a move target
  });
});

// Adversarial-review finding (round 1, minor): every other test builds `root` straight from
// `mkdtempSync`, never through a symlink — on a host where the tmp dir itself is reached via a
// symlink (macOS's /var -> /private/var is the canonical case), a real path-move under a
// symlinked root must still resolve `pathExists` to true. `makePathExists` realpaths BOTH the
// root and the candidate before comparing, so this already works; this test makes that
// positive case explicit rather than leaving it to inference from the symlink-ESCAPE tests above.
test("makePathExists: a genuine move under a root reached THROUGH a symlink still resolves true", () => {
  withTmp((dir) => {
    const real = join(dir, "real-root");
    mkdirSync(join(real, "docs"), { recursive: true });
    writeFileSync(join(real, "docs", "x.md"), "x");
    const linkedRoot = join(dir, "linked-root");
    symlinkSync(real, linkedRoot);
    const pathExists = makePathExists(linkedRoot);
    assert.equal(pathExists("docs/x.md"), true);
  });
});

test("CLI carry-check: both paths exist → exit 1, path-move-unverified", () => {
  withTmp((dir) => {
    mkdirSync(join(dir, "docs", "design"), { recursive: true });
    mkdirSync(join(dir, "docs", "archive", "design"), { recursive: true });
    writeFileSync(join(dir, "docs", "design", "x.md"), "x");
    writeFileSync(join(dir, "docs", "archive", "design", "x.md"), "x");
    const beforeFile = join(dir, "before.md");
    const afterFile = join(dir, "after.md");
    writeFileSync(beforeFile, BEFORE);
    writeFileSync(afterFile, AFTER);
    const r = runCli(["spec-review", "carry-check", "--before", beforeFile, "--after", afterFile, "--root", dir]);
    assert.equal(r.code, 1);
    assert.equal(JSON.parse(r.stdout).reason, "path-move-unverified");
  });
});

test("CLI carry-check: a content change (DONE item edit) → exit 1, content-changed", () => {
  withTmp((dir) => {
    const before = ["## 8. DONE", "", "- [ ] a done item", "", "build-tier: standard", "confidence: high", "spec-review: approve"].join("\n");
    const after = ["## 8. DONE", "", "- [ ] a DIFFERENT done item", "", "build-tier: standard", "confidence: high", "spec-review: approve"].join("\n");
    const beforeFile = join(dir, "before.md");
    const afterFile = join(dir, "after.md");
    writeFileSync(beforeFile, before);
    writeFileSync(afterFile, after);
    const r = runCli(["spec-review", "carry-check", "--before", beforeFile, "--after", afterFile, "--root", dir]);
    assert.equal(r.code, 1);
    assert.equal(JSON.parse(r.stdout).reason, "content-changed");
  });
});

test("CLI: unknown verb message now lists carry-check; usage line names it on a bad arity", () => {
  const r = runCli(["spec-review", "nope"]);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /carry-check/);
});

test("carry-check refuses a mutable spec compared with itself through any alias", () => {
  withTmp((dir) => {
    const original = join(dir, "original.md");
    writeFileSync(original, BEFORE);
    for (const [name, link] of [["hard.md", linkSync], ["sym.md", symlinkSync]]) {
      link(original, join(dir, name));
    }
    const compare = target => runCli(["spec-review", "carry-check", "--before", original, "--after", target, "--root", dir]);
    for (const name of ["original.md", "hard.md", "sym.md"]) {
      const r = compare(join(dir, name));
      assert.equal(r.code, 2);
      assert.equal(r.stdout, "");
      assert.match(r.stderr, /independent snapshots/);
    }
    writeFileSync(join(dir, "independent.md"), BEFORE);
    assert.equal(JSON.parse(compare(join(dir, "independent.md")).stdout).carry, true);
    writeFileSync(join(dir, "independent.md"), BEFORE.replace("**Chosen:**", "**Punt:**"));
    assert.equal(compare(join(dir, "independent.md")).code, 1);
  });
});

// --- FAFF-1615: a move carries only when git recorded it ---

test("scenario 1: a deleted file and a re-pointed spec at an unrelated file of the same name → no carry", () => {
  withRepo(({ repo, run }) => {
    put(repo, "src/a/index.js", body("a"));
    put(repo, "src/b/index.js", body("b"));
    commitAll(repo, "add a and b", "2026-11-01T12:00:00Z");
    git(repo, ["rm", "-q", "-r", "src/a"]);
    commitAll(repo, "remove a", "2026-12-05T12:00:00Z");
    const r = run(BEFORE_AT("src/a/index.js"), AFTER_AT("src/b/index.js"));
    assert.equal(r.code, 1);
    assert.equal(r.json.reason, "path-move-unverified");
    assert.deepEqual(r.json.path_moves, [{ before: "src/a/index.js", after: "src/b/index.js", verified: false, rename_commit: null, unverified_because: "no-rename-record" }]);
  });
});

test("scenario 2: a directory moved with git mv after the stamp still carries, with the move commit", () => {
  withRepo(({ repo, run }) => {
    put(repo, "docs/design/x.md", body("x"));
    put(repo, "docs/design/y.md", body("y"));
    commitAll(repo, "add design", "2026-11-01T12:00:00Z");
    mkdirSync(join(repo, "docs", "archive"));
    git(repo, ["mv", "docs/design", "docs/archive/design"]);
    commitAll(repo, "archive design", "2026-12-05T12:00:00Z");
    const r = run(BEFORE_AT("docs/design/"), AFTER_AT("docs/archive/design/"));
    assert.equal(r.code, 0);
    assert.equal(r.json.reason, "paths-only");
    assert.equal(r.json.path_moves[0].verified, true);
    assert.equal(r.json.path_moves[0].rename_commit, head(repo));
    assert.match(r.json.path_moves[0].rename_commit, /^[0-9a-f]{40}$/);
  });
});

test("scenario 3: a file moved in two commits carries through both hops", () => {
  withRepo(({ repo, run }) => {
    put(repo, "src/a/index.js", body("a"));
    commitAll(repo, "add a", "2026-11-01T12:00:00Z");
    mkdirSync(join(repo, "src", "c"), { recursive: true });
    git(repo, ["mv", "src/a/index.js", "src/c/index.js"]);
    commitAll(repo, "move to c", "2026-12-04T12:00:00Z");
    mkdirSync(join(repo, "src", "d"), { recursive: true });
    git(repo, ["mv", "src/c/index.js", "src/d/index.js"]);
    commitAll(repo, "move to d", "2026-12-05T12:00:00Z");
    const r = run(BEFORE_AT("src/a/index.js"), AFTER_AT("src/d/index.js"));
    assert.equal(r.code, 0);
    assert.equal(r.json.reason, "paths-only");
  });
});

test("scenario 4: a move that replaces the whole content is a delete and an add → no carry", () => {
  withRepo(({ repo, run }) => {
    put(repo, "src/a/index.js", body("a"));
    commitAll(repo, "add a", "2026-11-01T12:00:00Z");
    git(repo, ["rm", "-q", "-r", "src/a"]);
    put(repo, "src/e/index.js", body("entirely different"));
    commitAll(repo, "replace a with e", "2026-12-05T12:00:00Z");
    const r = run(BEFORE_AT("src/a/index.js"), AFTER_AT("src/e/index.js"));
    assert.equal(r.code, 1);
    assert.equal(r.json.reason, "path-move-unverified");
    assert.equal(r.json.path_moves[0].unverified_because, "no-rename-record");
  });
});

test("scenario 5: a directory move that also deleted a file → files-removed", () => {
  withRepo(({ repo, run }) => {
    put(repo, "docs/design/x.md", body("x"));
    put(repo, "docs/design/y.md", body("y"));
    commitAll(repo, "add design", "2026-11-01T12:00:00Z");
    put(repo, "docs/archive/design/x.md", body("x"));
    git(repo, ["rm", "-q", "-r", "docs/design"]);
    commitAll(repo, "move x and delete y", "2026-12-05T12:00:00Z");
    const r = run(BEFORE_AT("docs/design/"), AFTER_AT("docs/archive/design/"));
    assert.equal(r.code, 1);
    assert.equal(r.json.path_moves[0].unverified_because, "files-removed");
  });
});

test("scenario 6: a move into a directory that already held another file → files-added", () => {
  withRepo(({ repo, run }) => {
    put(repo, "docs/design/x.md", body("x"));
    put(repo, "docs/archive/design/other.md", body("other"));
    commitAll(repo, "add design and other", "2026-11-01T12:00:00Z");
    git(repo, ["mv", "docs/design/x.md", "docs/archive/design/x.md"]);
    rmSync(join(repo, "docs", "design"), { recursive: true, force: true });
    commitAll(repo, "move x", "2026-12-05T12:00:00Z");
    const r = run(BEFORE_AT("docs/design/"), AFTER_AT("docs/archive/design/"));
    assert.equal(r.code, 1);
    assert.equal(r.json.path_moves[0].unverified_because, "files-added");
  });
});

test("scenario 7: a file added to the new directory and deleted again before the move does not block the carry", () => {
  withRepo(({ repo, run }) => {
    put(repo, "docs/design/x.md", body("x"));
    put(repo, "docs/archive/design/tmp.md", body("tmp"));
    commitAll(repo, "add design and tmp", "2026-11-01T12:00:00Z");
    git(repo, ["rm", "-q", "docs/archive/design/tmp.md"]);
    commitAll(repo, "remove tmp", "2026-11-02T12:00:00Z");
    mkdirSync(join(repo, "docs", "archive", "design"), { recursive: true });
    git(repo, ["mv", "docs/design/x.md", "docs/archive/design/x.md"]);
    rmSync(join(repo, "docs", "design"), { recursive: true, force: true });
    commitAll(repo, "move x", "2026-12-05T12:00:00Z");
    const r = run(BEFORE_AT("docs/design/"), AFTER_AT("docs/archive/design/"));
    assert.equal(r.code, 0);
    assert.equal(r.json.reason, "paths-only");
    assert.equal(r.json.path_moves[0].verified, true);
  });
});

test("scenario 8: a move older than the stamp date minus one day, with a new file later created at the old path → rename-before-spec", () => {
  withRepo(({ repo, run }) => {
    put(repo, "src/a/index.js", body("a"));
    commitAll(repo, "add a", "2026-10-01T12:00:00Z");
    mkdirSync(join(repo, "src", "b"), { recursive: true });
    git(repo, ["mv", "src/a/index.js", "src/b/index.js"]);
    commitAll(repo, "move a to b", "2026-10-02T12:00:00Z");
    put(repo, "src/a/index.js", body("z"));
    commitAll(repo, "new a", "2026-12-05T12:00:00Z");
    git(repo, ["rm", "-q", "-r", "src/a"]);
    commitAll(repo, "remove new a", "2026-12-06T12:00:00Z");
    const r = run(BEFORE_AT("src/a/index.js"), AFTER_AT("src/b/index.js"));
    assert.equal(r.code, 1);
    assert.equal(r.json.path_moves[0].unverified_because, "rename-before-spec");
  });
});

test("a move committed on the day before the stamp date is inside the bound", () => {
  withRepo(({ repo, run }) => {
    put(repo, "src/a/index.js", body("a"));
    commitAll(repo, "add a", "2026-11-01T12:00:00Z");
    mkdirSync(join(repo, "src", "b"), { recursive: true });
    git(repo, ["mv", "src/a/index.js", "src/b/index.js"]);
    commitAll(repo, "move a to b", "2026-11-30T00:30:00Z");
    assert.equal(run(BEFORE_AT("src/a/index.js"), AFTER_AT("src/b/index.js")).code, 0);
  });
});

test("scenario 9: a depth-1 clone whose history stops after the move → history-shallow", () => {
  withRepo(({ dir, repo, run }) => {
    put(repo, "docs/design/x.md", body("x"));
    commitAll(repo, "add design", "2026-11-01T12:00:00Z");
    mkdirSync(join(repo, "docs", "archive"));
    git(repo, ["mv", "docs/design/x.md", "docs/archive/x.md"]);
    commitAll(repo, "move x", "2026-12-05T12:00:00Z");
    put(repo, "README.md", body("readme"));
    commitAll(repo, "add readme", "2026-12-06T12:00:00Z");
    const clone = join(dir, "clone");
    git(dir, ["clone", "-q", "--depth", "1", `file://${repo}`, clone]);
    const r = run(BEFORE_AT("docs/design/x.md"), AFTER_AT("docs/archive/x.md"), clone);
    assert.equal(r.code, 1);
    assert.equal(r.json.path_moves[0].unverified_because, "history-shallow");
  });
});

test("scenario 10: a directory outside git → history-unavailable for a move, and a paths-free refresh still carries", () => {
  withTmp((dir) => {
    const root = realpathSync(dir);
    mkdirSync(join(root, "plain", "docs", "archive"), { recursive: true });
    writeFileSync(join(root, "plain", "docs", "archive", "x.md"), "x");
    const run = (beforeText, afterText) => {
      writeFileSync(join(root, "before.md"), beforeText);
      writeFileSync(join(root, "after.md"), afterText);
      return runCli(["spec-review", "carry-check", "--before", join(root, "before.md"), "--after", join(root, "after.md"), "--root", join(root, "plain")], { env: CLEAN_ENV });
    };
    const moved = run(BEFORE_AT("docs/design/x.md"), AFTER_AT("docs/archive/x.md"));
    assert.equal(moved.code, 1);
    assert.equal(JSON.parse(moved.stdout).path_moves[0].unverified_because, "history-unavailable");
    const noteOnly = run(BEFORE_AT("docs/design/x.md"), AFTER_AT("docs/design/x.md"));
    assert.equal(noteOnly.code, 0);
    assert.equal(JSON.parse(noteOnly.stdout).reason, "paths-only");
  });
});

test("a move made in the work tree but not committed → no-rename-record", () => {
  withRepo(({ repo, run }) => {
    put(repo, "src/a/index.js", body("a"));
    commitAll(repo, "add a", "2026-11-01T12:00:00Z");
    mkdirSync(join(repo, "src", "b"), { recursive: true });
    renameSync(join(repo, "src", "a", "index.js"), join(repo, "src", "b", "index.js"));
    const r = run(BEFORE_AT("src/a/index.js"), AFTER_AT("src/b/index.js"));
    assert.equal(r.code, 1);
    assert.equal(r.json.path_moves[0].unverified_because, "no-rename-record");
  });
});

test("a --root below the work tree's top level → history-unavailable", () => {
  withRepo(({ repo, run }) => {
    put(repo, "pkg/src/a/index.js", body("a"));
    commitAll(repo, "add a", "2026-11-01T12:00:00Z");
    mkdirSync(join(repo, "pkg", "src", "b"), { recursive: true });
    git(repo, ["mv", "pkg/src/a/index.js", "pkg/src/b/index.js"]);
    commitAll(repo, "move a to b", "2026-12-05T12:00:00Z");
    const r = run(BEFORE_AT("src/a/index.js"), AFTER_AT("src/b/index.js"), join(repo, "pkg"));
    assert.equal(r.code, 1);
    assert.equal(r.json.path_moves[0].unverified_because, "history-unavailable");
  });
});

test("a before text with no stamp line → no-spec-date, even with a committed move", () => {
  withRepo(({ repo, run }) => {
    put(repo, "src/a/index.js", body("a"));
    commitAll(repo, "add a", "2026-11-01T12:00:00Z");
    mkdirSync(join(repo, "src", "b"), { recursive: true });
    git(repo, ["mv", "src/a/index.js", "src/b/index.js"]);
    commitAll(repo, "move a to b", "2026-12-05T12:00:00Z");
    const unstamped = BEFORE_AT("src/a/index.js").split("\n").filter((l) => !l.startsWith("> Spec:")).join("\n");
    const r = run(unstamped, AFTER_AT("src/b/index.js"));
    assert.equal(r.code, 1);
    assert.equal(r.json.path_moves[0].unverified_because, "no-spec-date");
  });
});

test("a path token starting with a dash is read as a literal path, not a git option", () => {
  withRepo(({ repo, run }) => {
    put(repo, "src/a/-x.js", body("a"));
    commitAll(repo, "add dash file", "2026-11-01T12:00:00Z");
    mkdirSync(join(repo, "src", "b"), { recursive: true });
    git(repo, ["mv", "src/a/-x.js", "src/b/-x.js"]);
    commitAll(repo, "move dash file", "2026-12-05T12:00:00Z");
    assert.equal(run(BEFORE_AT("src/a/-x.js"), AFTER_AT("src/b/-x.js")).code, 0);
  });
});

test("makeMoveCheck: outside git the evidence is history-unavailable, and pathExists is makePathExists's", () => {
  withTmp((dir) => {
    const root = realpathSync(dir);
    writeFileSync(join(root, "here.md"), "x");
    const check = makeMoveCheck(root);
    assert.equal(check.pathExists("here.md"), true);
    assert.deepEqual(check.renameEvidence("a.md", "here.md", new Date("2026-11-30T00:00:00Z")), { found: false, commit: null, similarity: null, missing: "history-unavailable" });
  });
});

test("every git call carries the hardening options, and git log ignores log.showSignature and diff.renames", () => {
  withRepo(({ dir, repo }) => {
    put(repo, "docs/design/x.md", body("x"));
    commitAll(repo, "add design", "2026-11-01T12:00:00Z");
    mkdirSync(join(repo, "docs", "archive"), { recursive: true });
    git(repo, ["mv", "docs/design", "docs/archive/design"]);
    commitAll(repo, "move design", "2026-12-05T12:00:00Z");

    const realGit = spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
    const bin = join(dir, "bin");
    const log = join(dir, "git-calls.log");
    mkdirSync(bin);
    writeFileSync(join(bin, "git"), `#!/bin/sh\nprintf '%s\\n' "$*" >> "${log}"\nexec "${realGit}" "$@"\n`);
    chmodSync(join(bin, "git"), 0o755);
    const savedPath = process.env.PATH;
    process.env.PATH = `${bin}${delimiter}${savedPath}`;
    let evidence;
    try {
      const since = new Date("2026-11-30T00:00:00Z");
      const check = makeMoveCheck(repo);
      evidence = [check.renameEvidence("docs/design/", "docs/archive/design/", since), check.renameEvidence("docs/design/x.md", "docs/archive/design/x.md", since)];
    } finally { process.env.PATH = savedPath; }

    assert.deepEqual(evidence.map((e) => [e.found, e.commit]), [[true, head(repo)], [true, head(repo)]]);
    const calls = readFileSync(log, "utf8").trim().split("\n");
    const logCalls = calls.filter((c) => / log /.test(c));
    assert.equal(logCalls.length, 3);
    assert.equal(calls.filter((c) => / rev-parse /.test(c)).length, 1, "the work-tree check runs once per makeMoveCheck");
    for (const c of calls) assert.match(c, /^--no-optional-locks --no-replace-objects --literal-pathspecs /);
    assert.equal(logCalls.filter((c) => / --full-history --merges /.test(c)).length, 1, "only the directory lookup lists merge commits");
    for (const c of logCalls) {
      assert.match(c, / --no-show-signature /);
      assert.match(c, / -M /);
      assert.match(c, / -- docs\//);
    }
    assert.ok(calls.some((c) => / ls-tree .* -- docs\/archive\/design$/.test(c)));
  });
});

// A repository with docs/design/x.md and y.md on the first branch, and a second branch named "side"
// checked out. A merge commit tells git nothing file by file, so one that changes either directory
// on or after the bound date sends a directory move back to review.
function withDesignAndSide(fn) {
  withRepo((ctx) => {
    put(ctx.repo, "docs/design/x.md", body("x"));
    put(ctx.repo, "docs/design/y.md", body("y"));
    put(ctx.repo, "README.md", body("readme"));
    commitAll(ctx.repo, "add design", "2026-11-01T12:00:00Z");
    const main = git(ctx.repo, ["rev-parse", "--abbrev-ref", "HEAD"]);
    git(ctx.repo, ["checkout", "-q", "-b", "side"]);
    fn({ ...ctx, main });
  });
}

function archiveDesign(repo, date) {
  mkdirSync(join(repo, "docs", "archive"), { recursive: true });
  git(repo, ["mv", "docs/design", "docs/archive/design"]);
  commitAll(repo, "archive design", date);
}

const DIRECTORY_REFRESH = [BEFORE_AT("docs/design/"), AFTER_AT("docs/archive/design/")];

function assertBackToReview(r) {
  assert.equal(r.code, 1);
  assert.equal(r.json.reason, "path-move-unverified");
  assert.equal(r.json.path_moves[0].unverified_because, "history-unavailable");
}

test("a merge commit after the bound that changes the old directory, then a clean move → back to review", () => {
  withDesignAndSide(({ repo, run, main }) => {
    put(repo, "docs/design/x.md", body("x") + "edited on side\n");
    commitAll(repo, "edit x", "2026-12-02T12:00:00Z");
    git(repo, ["checkout", "-q", main]);
    git(repo, ["merge", "-q", "--no-ff", "-m", "merge side", "side"], "2026-12-03T12:00:00Z");
    archiveDesign(repo, "2026-12-05T12:00:00Z");
    assertBackToReview(run(...DIRECTORY_REFRESH));
  });
});

test("a merge commit after the bound that deletes a file from the old directory → back to review", () => {
  withDesignAndSide(({ repo, run, main }) => {
    mkdirSync(join(repo, "docs", "archive", "design"), { recursive: true });
    git(repo, ["mv", "docs/design/x.md", "docs/archive/design/x.md"]);
    commitAll(repo, "move x", "2026-12-05T12:00:00Z");
    git(repo, ["checkout", "-q", main]);
    git(repo, ["merge", "-q", "--no-ff", "--no-commit", "side"], "2026-12-06T12:00:00Z");
    git(repo, ["rm", "-q", "docs/design/y.md"]);
    commitAll(repo, "merge side and delete y", "2026-12-06T12:00:00Z");
    assertBackToReview(run(...DIRECTORY_REFRESH));
  });
});

test("a merge commit after the bound that changes the new directory → back to review", () => {
  withDesignAndSide(({ repo, run, main }) => {
    git(repo, ["checkout", "-q", main]);
    archiveDesign(repo, "2026-12-03T12:00:00Z");
    git(repo, ["checkout", "-q", "-B", "side"]);
    put(repo, "docs/archive/design/x.md", body("x") + "edited on side\n");
    commitAll(repo, "edit archived x", "2026-12-04T12:00:00Z");
    git(repo, ["checkout", "-q", main]);
    git(repo, ["merge", "-q", "--no-ff", "-m", "merge side", "side"], "2026-12-05T12:00:00Z");
    assertBackToReview(run(...DIRECTORY_REFRESH));
  });
});

test("a directory move made on a branch and brought in by a merge commit → back to review", () => {
  withDesignAndSide(({ repo, run, main }) => {
    archiveDesign(repo, "2026-12-03T12:00:00Z");
    git(repo, ["checkout", "-q", main]);
    put(repo, "README.md", body("changed"));
    commitAll(repo, "edit readme", "2026-12-04T12:00:00Z");
    git(repo, ["merge", "-q", "--no-ff", "-m", "merge side", "side"], "2026-12-05T12:00:00Z");
    assertBackToReview(run(...DIRECTORY_REFRESH));
  });
});

test("a merge commit after the bound that changes neither directory does not block the carry", () => {
  withDesignAndSide(({ repo, run, main }) => {
    put(repo, "README.md", body("side"));
    commitAll(repo, "edit readme", "2026-12-02T12:00:00Z");
    git(repo, ["checkout", "-q", main]);
    put(repo, "NOTES.md", body("notes"));
    commitAll(repo, "add notes", "2026-12-03T12:00:00Z");
    git(repo, ["merge", "-q", "--no-ff", "-m", "merge side", "side"], "2026-12-04T12:00:00Z");
    archiveDesign(repo, "2026-12-05T12:00:00Z");
    const r = run(...DIRECTORY_REFRESH);
    assert.equal(r.code, 0);
    assert.equal(r.json.path_moves[0].rename_commit, head(repo));
  });
});

test("a merge commit older than the bound that changed the old directory does not block the carry", () => {
  withDesignAndSide(({ repo, run, main }) => {
    put(repo, "docs/design/x.md", body("x") + "edited on side\n");
    commitAll(repo, "edit x", "2026-11-05T12:00:00Z");
    git(repo, ["checkout", "-q", main]);
    git(repo, ["merge", "-q", "--no-ff", "-m", "merge side", "side"], "2026-11-10T12:00:00Z");
    archiveDesign(repo, "2026-12-05T12:00:00Z");
    const r = run(...DIRECTORY_REFRESH);
    assert.equal(r.code, 0);
    assert.equal(r.json.path_moves[0].rename_commit, head(repo));
  });
});

test("a file move older than the bound, brought in by a later merge commit → rename-before-spec", () => {
  withDesignAndSide(({ repo, run, main }) => {
    archiveDesign(repo, "2026-11-10T12:00:00Z");
    git(repo, ["checkout", "-q", main]);
    put(repo, "README.md", body("changed"));
    commitAll(repo, "edit readme", "2026-12-04T12:00:00Z");
    git(repo, ["merge", "-q", "--no-ff", "-m", "merge side", "side"], "2026-12-05T12:00:00Z");
    const r = run(BEFORE_AT("docs/design/x.md"), AFTER_AT("docs/archive/design/x.md"));
    assert.equal(r.code, 1);
    assert.equal(r.json.path_moves[0].unverified_because, "rename-before-spec");
  });
});

test("makeMoveCheck: with git absent from PATH the evidence is history-unavailable", () => {
  withRepo(({ dir, repo }) => {
    put(repo, "src/a/index.js", body("a"));
    commitAll(repo, "add a", "2026-11-01T12:00:00Z");
    mkdirSync(join(repo, "src", "b"));
    git(repo, ["mv", "src/a/index.js", "src/b/index.js"]);
    commitAll(repo, "move a", "2026-12-05T12:00:00Z");
    const empty = join(dir, "no-git");
    mkdirSync(empty);
    const savedPath = process.env.PATH;
    process.env.PATH = empty;
    let evidence;
    try { evidence = makeMoveCheck(repo).renameEvidence("src/a/index.js", "src/b/index.js", new Date("2026-11-30T00:00:00Z")); } finally { process.env.PATH = savedPath; }
    assert.deepEqual(evidence, { found: false, commit: null, similarity: null, missing: "history-unavailable" });
  });
});
