// FAFF-1442: skill prose measured in bytes and compared with a git ref. Covers the pure comparison,
// `faff prose-size check` and `faff validate-adapters --prose-base` over fixture git repos with no remote,
// the workflow step that passes the base, and `faff prose-size tally` over a synthetic git repo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..");
const SKILLS = join(REPO, "plugin", "skills");
const CLI = join(SKILLS, "faff", "bin", "faff");
const require = createRequire(import.meta.url);
const prose = require("../plugin/skills/faff/bin/lib/prose-size.js");
const { extractRunCommandsWithContext, readGatesConfig, selectRunnableRungs } = require("../plugin/skills/faff/bin/lib/gates.js");

const run = (args, opts = {}) => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", ...opts });

function gitIn(repo, ...args) {
  const r = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
}
function commitAll(repo, message) {
  gitIn(repo, "add", "-A");
  gitIn(repo, "-c", "user.email=t@example.com", "-c", "user.name=t", "-c", "commit.gpgsign=false", "commit", "-q", "-m", message);
}

// A git repo with no remote whose skills dir is plugin/skills: demo/SKILL.md, demo/references/notes.md and
// any extra files, all committed. The larger demo/SKILL.md at the repo root is a decoy that only a
// comparison rooted at the skills dir ignores.
function fixture(extra = {}) {
  const repo = mkdtempSync(join(tmpdir(), "faff-prose-"));
  const dir = join(repo, "plugin", "skills");
  const files = { "demo/SKILL.md": "# Demo\n\nA demo skill.\n", "demo/references/notes.md": "# Notes\n\nSome reference notes here.\n", ...extra };
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), body);
  }
  mkdirSync(join(repo, "demo"));
  writeFileSync(join(repo, "demo", "SKILL.md"), "d".repeat(500));
  gitIn(repo, "init", "-q");
  commitAll(repo, "base");
  return { repo, dir };
}
const size = (p) => statSync(p).size;
const drop = (repo) => rmSync(repo, { recursive: true, force: true });
const check = (dir, ...flags) => run(["prose-size", "check", "--skills-dir", dir, ...flags]);
const validate = (dir, ...flags) => run(["validate-adapters", "--skills-dir", dir, ...flags]);

test("proseGrowth: larger or absent at the base is growth; smaller, equal or deleted is not; sorted by path", () => {
  assert.deepEqual(prose.proseGrowth({ a: 10 }, { a: 10 }), []);
  assert.deepEqual(prose.proseGrowth({ a: 12 }, { a: 10 }), [{ path: "a", base_bytes: 10, bytes: 12, delta: 2 }]);
  assert.deepEqual(prose.proseGrowth({ a: 7 }, { a: 10 }), []);
  assert.deepEqual(prose.proseGrowth({ a: 1 }, {}), [{ path: "a", base_bytes: null, bytes: 1, delta: 1 }]);
  assert.deepEqual(prose.proseGrowth({}, { a: 1 }), []);
  assert.deepEqual(prose.proseGrowth({ z: 5, b: 9, c: 1 }, { z: 4, b: 10, d: 3 }).map((g) => g.path), ["c", "z"]);
});

test("coveredFiles: SKILL.md and references/*.md only, not recursive, not other extensions", () => {
  const { repo, dir } = fixture();
  mkdirSync(join(dir, "demo", "references", "deep"));
  writeFileSync(join(dir, "demo", "references", "deep", "x.md"), "x");
  writeFileSync(join(dir, "demo", "references", "data.json"), "{}");
  writeFileSync(join(dir, "demo", "other.md"), "o");
  assert.deepEqual(prose.coveredFiles(dir), ["demo/SKILL.md", "demo/references/notes.md"]);
  drop(repo);
});

test("a covered file that grows fails, naming it, its size at the ref, its size now and the difference", () => {
  const { repo, dir } = fixture();
  const p = join(dir, "demo", "SKILL.md");
  const before = size(p);
  appendFileSync(p, "0123456789");
  const detail = `${before} bytes at HEAD, ${before + 10} bytes now (+10)`;
  const text = check(dir, "--base", "HEAD");
  const json = check(dir, "--base", "HEAD", "--json");
  const lint = validate(dir, "--prose-base", "HEAD");
  drop(repo);
  assert.equal(text.status, 1, text.stderr);
  assert.ok(text.stdout.includes(`FAIL  demo/SKILL.md: ${detail}`), text.stdout);
  assert.match(text.stdout, /^prose-size check: 1 covered file grew against HEAD$/m);
  assert.equal(json.status, 1, json.stderr);
  const out = JSON.parse(json.stdout);
  assert.equal(out.result, "fail");
  assert.match(out.base_sha, /^[0-9a-f]{40,64}$/);
  assert.deepEqual(out.growths, [{ path: "demo/SKILL.md", base_bytes: before, bytes: before + 10, delta: 10 }]);
  assert.equal(lint.status, 1, lint.stdout);
  assert.ok(lint.stdout.includes(`FAIL  demo/SKILL.md (prose bytes)\n        ✗ ${detail}`), lint.stdout);
});

// CI compares a clean checkout with another commit, so the size at the ref must come from that commit.
test("a committed growth fails against the commit before it and passes against the commit that holds it", () => {
  const { repo, dir } = fixture();
  const p = join(dir, "demo", "SKILL.md");
  const before = size(p);
  appendFileSync(p, "0123456789");
  commitAll(repo, "grow");
  const detail = `${before} bytes at HEAD~1, ${before + 10} bytes now (+10)`;
  const older = { text: check(dir, "--base", "HEAD~1"), lint: validate(dir, "--prose-base", "HEAD~1") };
  const same = { text: check(dir, "--base", "HEAD"), lint: validate(dir, "--prose-base", "HEAD") };
  drop(repo);
  assert.equal(older.text.status, 1, older.text.stdout + older.text.stderr);
  assert.ok(older.text.stdout.includes(`FAIL  demo/SKILL.md: ${detail}`), older.text.stdout);
  assert.equal(older.lint.status, 1, older.lint.stdout);
  assert.ok(older.lint.stdout.includes(`FAIL  demo/SKILL.md (prose bytes)\n        ✗ ${detail}`), older.lint.stdout);
  assert.equal(same.text.status, 0, same.text.stdout + same.text.stderr);
  assert.match(same.text.stdout, /^prose-size check: 0 covered files grew against HEAD$/m);
  assert.equal(same.lint.status, 0, same.lint.stdout);
  assert.match(same.lint.stdout, /^INFO {2}prose bytes: compared with HEAD; no covered file grew$/m);
});

test("a covered file that shrinks passes", () => {
  const { repo, dir } = fixture();
  const p = join(dir, "demo", "references", "notes.md");
  writeFileSync(p, readFileSync(p, "utf8").slice(0, -5));
  const text = check(dir, "--base", "HEAD");
  const lint = validate(dir, "--prose-base", "HEAD");
  drop(repo);
  assert.equal(text.status, 0, text.stdout + text.stderr);
  assert.match(text.stdout, /^prose-size check: 0 covered files grew against HEAD$/m);
  assert.equal(lint.status, 0, lint.stdout);
  assert.doesNotMatch(lint.stdout, /\(prose bytes\)/);
  assert.match(lint.stdout, /^INFO {2}prose bytes: compared with HEAD; no covered file grew$/m);
});

test("a new covered file fails as absent at the ref", () => {
  const { repo, dir } = fixture();
  writeFileSync(join(dir, "demo", "references", "extra.md"), "extra!");
  const text = check(dir, "--base", "HEAD");
  const lint = validate(dir, "--prose-base", "HEAD");
  drop(repo);
  assert.equal(text.status, 1, text.stderr);
  assert.ok(text.stdout.includes("FAIL  demo/references/extra.md: absent at HEAD, 6 bytes now (+6)"), text.stdout);
  assert.equal(lint.status, 1, lint.stdout);
  assert.ok(lint.stdout.includes("FAIL  demo/references/extra.md (prose bytes)\n        ✗ absent at HEAD, 6 bytes now (+6)"), lint.stdout);
});

test("a deleted covered file passes", () => {
  const { repo, dir } = fixture();
  unlinkSync(join(dir, "demo", "references", "notes.md"));
  const text = check(dir, "--base", "HEAD");
  const lint = validate(dir, "--prose-base", "HEAD");
  drop(repo);
  assert.equal(text.status, 0, text.stdout + text.stderr);
  assert.equal(lint.status, 0, lint.stdout);
  assert.doesNotMatch(lint.stdout, /\(prose bytes\)/);
  assert.match(lint.stdout, /^INFO {2}prose bytes: compared with HEAD; no covered file grew$/m);
});

test("--allow-growth and --allow-prose-growth pass and still print the growth", () => {
  const { repo, dir } = fixture();
  appendFileSync(join(dir, "demo", "SKILL.md"), "four");
  const text = check(dir, "--base", "HEAD", "--allow-growth");
  const json = check(dir, "--base", "HEAD", "--allow-growth", "--json");
  const lint = validate(dir, "--prose-base", "HEAD", "--allow-prose-growth");
  drop(repo);
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^WARN {2}demo\/SKILL\.md: \d+ bytes at HEAD, \d+ bytes now \(\+4\)$/m);
  assert.equal(json.status, 0, json.stderr);
  const out = JSON.parse(json.stdout);
  assert.deepEqual([out.result, out.allow_growth, out.growths.map((g) => g.delta)], ["pass", true, [4]]);
  assert.equal(lint.status, 0, lint.stdout);
  assert.match(lint.stdout, /^WARN {2}demo\/SKILL\.md \(prose bytes\): \d+ bytes at HEAD, \d+ bytes now \(\+4\)$/m);
});

test("a ref that cannot be read exits 2 from prose-size check and fails validate-adapters, growth allowed or not", () => {
  const { repo, dir } = fixture();
  const checks = [check(dir, "--base", "no-such-ref"), check(dir, "--base", "no-such-ref", "--allow-growth")];
  const lints = [validate(dir, "--prose-base", "no-such-ref"), validate(dir, "--prose-base", "no-such-ref", "--allow-prose-growth")];
  drop(repo);
  for (const r of checks) {
    assert.equal(r.status, 2, r.stdout);
    assert.match(r.stderr, /cannot resolve no-such-ref to a commit/);
  }
  for (const r of lints) {
    assert.equal(r.status, 1, r.stdout);
    assert.ok(r.stdout.includes("FAIL  --prose-base no-such-ref (prose bytes)\n        ✗ cannot resolve no-such-ref to a commit"), r.stdout);
  }
});

test("growthAgainstRef fails when git cannot list the tree at the ref, never reading it as an empty base", () => {
  const sha = "a".repeat(40);
  const git = (dir, args) => (args[0] === "ls-tree" ? { status: 128, stdout: "" } : { status: 0, stdout: `${sha}\n` });
  assert.deepEqual(prose.growthAgainstRef(SKILLS, "main", git), { ok: false, reason: `git ls-tree failed at ${sha}` });
});

test("prose-size check exits 2 outside a git repository, without --base, on an unknown flag and for the removed baseline subcommand", () => {
  const dir = mkdtempSync(join(tmpdir(), "faff-prose-plain-"));
  mkdirSync(join(dir, "demo"));
  writeFileSync(join(dir, "demo", "SKILL.md"), "# Demo\n");
  // The ceiling keeps git from finding a repository above the temporary directory.
  const outside = run(["prose-size", "check", "--skills-dir", dir, "--base", "HEAD"], { env: { ...process.env, GIT_CEILING_DIRECTORIES: dirname(dir) } });
  drop(dir);
  assert.equal(outside.status, 2, outside.stdout);
  assert.match(outside.stderr, /not a git repository/);
  assert.equal(run(["prose-size", "check"]).status, 2);
  assert.equal(run(["prose-size", "check", "--base", "HEAD", "--bogus"]).status, 2);
  assert.equal(run(["prose-size", "baseline", "--lower"]).status, 2);
});

test("validate-adapters without --prose-base says prose size was not compared and passes, even after growth", () => {
  const { repo, dir } = fixture();
  appendFileSync(join(dir, "demo", "SKILL.md"), "0123456789");
  const lint = validate(dir);
  drop(repo);
  assert.equal(lint.status, 0, lint.stdout);
  assert.match(lint.stdout, /^INFO {2}prose bytes: not compared with a base; pass --prose-base REF/m);
  assert.doesNotMatch(lint.stdout, /\(prose bytes\)/);
});

test("validate-adapters --configured rejects --prose-base and --allow-prose-growth as a usage error", () => {
  for (const flags of [["--configured", "--prose-base", "no-such-ref"], ["--prose-base", "HEAD", "--configured"], ["--configured", "--allow-prose-growth"]]) {
    const r = run(["validate-adapters", ...flags]);
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /--prose-base and --allow-prose-growth cannot be used with --configured/);
    assert.equal(r.stdout, "");
  }
});

test("a 601-line SKILL.md still fails the line cap when no covered file grew", () => {
  const { repo, dir } = fixture({ "zz-long/SKILL.md": Array.from({ length: 601 }, (_, i) => `line ${i}`).join("\n") });
  const lint = validate(dir, "--prose-base", "HEAD");
  drop(repo);
  assert.equal(lint.status, 1);
  assert.match(lint.stdout, /601 lines \(cap 600\)/);
  assert.doesNotMatch(lint.stdout, /\(prose bytes\)/);
});

test("a covered directory that cannot be read is a failure, growth allowed or not, never a throw", { skip: process.getuid && process.getuid() === 0 ? "root ignores directory permissions" : false }, () => {
  const { repo, dir } = fixture();
  const refs = join(dir, "demo", "references");
  chmodSync(refs, 0o000);
  let res;
  try { res = prose.proseGrowthLint(dir, "HEAD", true); } finally { chmodSync(refs, 0o755); }
  drop(repo);
  assert.equal(res.failed, true);
  assert.equal(res.lines[0], "FAIL  --prose-base HEAD (prose bytes)");
  assert.match(res.lines[1], /✗ could not measure the covered files/);
});

// The validate-adapters step of the validate workflow, as its `run:` script.
const WORKFLOW = readFileSync(join(REPO, ".github", "workflows", "validate.yml"), "utf8");
const stepScript = () => extractRunCommandsWithContext(WORKFLOW)
  .filter((r) => r.step_name === "Validate slot-skill contracts").map((r) => r.command).join("\n");

// The workflow lines from the first line matching `start` up to the next line indented no deeper.
function workflowBlock(start) {
  const lines = WORKFLOW.split("\n");
  const at = lines.findIndex((l) => start.test(l));
  assert.ok(at >= 0, `the workflow has a line matching ${start}`);
  const indent = lines[at].search(/\S/);
  let end = at + 1;
  while (end < lines.length && !(lines[end].trim() !== "" && lines[end].search(/\S/) <= indent)) end++;
  return lines.slice(at, end).join("\n");
}

// Run the step's script under bash with stub `git` and `node` first on PATH. The stubs log the git and
// bin/faff calls and pass every other node call to real node. STUB_GIT_FAIL makes every git call fail.
function runStep(env) {
  const d = mkdtempSync(join(tmpdir(), "faff-prose-wf-"));
  try {
    const log = join(d, "calls.log");
    writeFileSync(join(d, "git"), `#!/bin/sh\nprintf 'git %s\\n' "$*" >> "${log}"\nif [ -n "$STUB_GIT_FAIL" ]; then exit 1; fi\n`);
    writeFileSync(join(d, "node"), `#!/bin/sh\ncase "$1" in\n  */bin/faff) shift; printf 'faff %s\\n' "$*" >> "${log}"; exit 0 ;;\nesac\nexec "${process.execPath}" "$@"\n`);
    chmodSync(join(d, "git"), 0o755);
    chmodSync(join(d, "node"), 0o755);
    writeFileSync(join(d, "step.sh"), stepScript());
    const r = spawnSync("bash", [join(d, "step.sh")], {
      encoding: "utf8", cwd: d, env: { PATH: `${d}:${process.env.PATH}`, EVENT: "", PROSE_GROWTH: "", ...env },
    });
    let calls = [];
    try { calls = readFileSync(log, "utf8").trim().split("\n"); } catch { calls = []; }
    return { status: r.status, calls, stdout: r.stdout };
  } finally { drop(d); }
}

test("workflow, static: label changes re-run the checks, the event and label reach the step only through env, and the checkout holds HEAD^1", () => {
  assert.match(WORKFLOW, /\n  pull_request:\n(?: *#.*\n)* {4}types: \[opened, synchronize, reopened, labeled, unlabeled\]\n/);
  assert.match(workflowBlock(/^ {2}contracts:$/), /\n {6}- uses: actions\/checkout@v\d+\n {8}with:\n(?: *#.*\n)* {10}fetch-depth: 2\n/);
  const step = workflowBlock(/^ {6}- name: Validate slot-skill contracts$/);
  assert.match(step, /\n {10}EVENT: \$\{\{ github\.event_name \}\}\n/);
  assert.match(step, /\n {10}PROSE_GROWTH: \$\{\{ contains\(github\.event\.pull_request\.labels\.\*\.name, 'prose-growth'\) \}\}\n/);
  const script = stepScript();
  assert.match(script, /^if \[\[ "\$EVENT" != "pull_request" \]\]; then$/m, "the script takes the event name from EVENT");
  assert.ok(!script.includes("${{"), "no ${{ expression inside the run: script");
  assert.doesNotMatch(script, /git fetch/);
  assert.equal(script.split("\n").find((l) => l.includes("validate-adapters")), "node plugin/skills/faff/bin/faff validate-adapters",
    "the bare command comes first, so gate discovery takes it as the local rung");
  const { rungs } = selectRunnableRungs(REPO, readGatesConfig(REPO), "linux");
  assert.ok(!rungs.some((r) => r.command.includes("--prose-base")), "no --prose-base line becomes a local gate rung");
});

test("workflow, behavioural: a pull request compares prose with HEAD^1, and only the label allows growth", () => {
  const parents = "git rev-parse --verify --quiet HEAD^2";
  for (const unlabelled of ["false", ""]) {
    const plain = runStep({ EVENT: "pull_request", PROSE_GROWTH: unlabelled });
    assert.equal(plain.status, 0);
    assert.deepEqual(plain.calls, [parents, "faff validate-adapters --prose-base HEAD^1"]);
  }
  const labelled = runStep({ EVENT: "pull_request", PROSE_GROWTH: "true" });
  assert.equal(labelled.status, 0);
  assert.deepEqual(labelled.calls, [parents, "faff validate-adapters --prose-base HEAD^1 --allow-prose-growth"]);
});

test("workflow, behavioural: a pull request checkout whose HEAD^2 does not resolve fails the step with no faff call", () => {
  const r = runStep({ EVENT: "pull_request", STUB_GIT_FAIL: "1" });
  assert.equal(r.status, 1);
  assert.deepEqual(r.calls, ["git rev-parse --verify --quiet HEAD^2"]);
  assert.match(r.stdout, /^::error::HEAD\^2 does not resolve/m);
});

test("workflow, behavioural: push and every other event run validate-adapters without a base", () => {
  for (const EVENT of ["push", "workflow_dispatch"]) {
    const r = runStep({ EVENT, PROSE_GROWTH: "true" });
    assert.equal(r.status, 0);
    assert.deepEqual(r.calls, ["faff validate-adapters"]);
  }
});

// A synthetic repo: A adds x/SKILL.md (100 bytes); B grows it to 160 (FAFF-1); C shrinks it to 130 and adds
// x/references/r.md (20) (FAFF-2); D deletes r.md and adds an uncovered file (FAFF-3).
function syntheticRepo() {
  const repo = mkdtempSync(join(tmpdir(), "faff-prose-git-"));
  const git = (...a) => {
    const r = spawnSync("git", ["-C", repo, ...a], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  git("init", "-q");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  const skill = join(repo, "plugin", "skills", "x");
  mkdirSync(join(skill, "references"), { recursive: true });
  const commit = (msg) => { git("add", "-A"); git("commit", "-q", "-m", msg); return git("rev-parse", "HEAD"); };
  writeFileSync(join(skill, "SKILL.md"), "a".repeat(100));
  const A = commit("base");
  writeFileSync(join(skill, "SKILL.md"), "a".repeat(160));
  const B = commit("feat: grow (FAFF-1)");
  writeFileSync(join(skill, "SKILL.md"), "a".repeat(130));
  writeFileSync(join(skill, "references", "r.md"), "r".repeat(20));
  const C = commit("feat: trim (FAFF-2) (#9)");
  unlinkSync(join(skill, "references", "r.md"));
  writeFileSync(join(skill, "notes.txt"), "n".repeat(50));
  const D = commit("chore: drop r (FAFF-3)");
  return { repo, A, B, C, D };
}

test("prose-size tally reports rows, start, end, net, groups and other from git history", () => {
  const { repo, A, C } = syntheticRepo();
  const r = run(["prose-size", "tally", "--repo", repo, "--from", A, "--to", C, "--group", "ext=FAFF-2", "--json"]);
  assert.equal(r.status, 0, r.stderr);
  const t = JSON.parse(r.stdout);
  assert.equal(t.start_bytes, 100);
  assert.equal(t.end_bytes, 150);
  assert.equal(t.net, 50);
  assert.deepEqual(t.rows.map((row) => [row.ticket, row.delta, row.total]), [["FAFF-1", 60, 160], ["FAFF-2", -10, 150]]);
  assert.deepEqual(t.rows[1].files, { "x/SKILL.md": -30, "x/references/r.md": 20 });
  assert.deepEqual(t.groups, [{ label: "ext", tickets: ["FAFF-2"], net: -10 }]);
  assert.equal(t.other_net, 60);
  rmSync(repo, { recursive: true, force: true });
});

test("prose-size tally counts a deleted file to 0, ignores uncovered files, and prints a text form", () => {
  const { repo, A, D } = syntheticRepo();
  const t = JSON.parse(run(["prose-size", "tally", "--repo", repo, "--from", A, "--to", D, "--json"]).stdout);
  const last = t.rows[t.rows.length - 1];
  assert.equal(last.ticket, "FAFF-3");
  assert.deepEqual(last.files, { "x/references/r.md": -20 });
  assert.equal(t.end_bytes, 130);
  const text = run(["prose-size", "tally", "--repo", repo, "--from", A, "--to", D]);
  assert.equal(text.status, 0);
  assert.match(text.stdout, /^start 100$/m);
  assert.match(text.stdout, /^end 130$/m);
  assert.match(text.stdout, /^net \+30$/m);
  assert.equal(run(["prose-size", "tally", "--repo", repo, "--from", "no-such-ref", "--to", D]).status, 2);
  assert.equal(run(["prose-size", "tally", "--repo", repo, "--from", A, "--to", D, "--group", "bad"]).status, 2);
  rmSync(repo, { recursive: true, force: true });
});

test("ticketOf takes the last parenthesised key; parseLsTree keeps covered blobs in scope", () => {
  assert.equal(prose.ticketOf("feat: trim (FAFF-2) (#9)"), "FAFF-2");
  assert.equal(prose.ticketOf("a (FAFF-1) then (FAFF-7)"), "FAFF-7");
  assert.equal(prose.ticketOf("no ticket here"), "untagged");
  const ls = [
    "100644 blob aaa     120\tplugin/skills/faff-graft/SKILL.md",
    "100644 blob bbb      30\tplugin/skills/faff/references/kernel.md",
    "100644 blob ccc      10\tplugin/skills/faff/bin/faff",
  ].join("\n");
  assert.deepEqual(prose.parseLsTree(ls, "all"), { "faff-graft/SKILL.md": 120, "faff/references/kernel.md": 30 });
  assert.deepEqual(prose.parseLsTree(ls, "hot"), { "faff-graft/SKILL.md": 120 });
});

test("parseLsTree reads NUL-separated -z output, so a path git would C-quote is still counted", () => {
  const z = ["100644 blob aaa      12\tplugin/skills/my skill/SKILL.md", "100644 blob bbb       5\tplugin/skills/x/references/é.md", ""].join("\0");
  assert.deepEqual(prose.parseLsTree(z, "all"), { "my skill/SKILL.md": 12, "x/references/é.md": 5 });
});

test("parseLsTree with an empty prefix reads a listing made inside the skills dir", () => {
  const z = ["100644 blob aaa      12\tx/SKILL.md", "100644 blob bbb       5\tplugin/skills/x/SKILL.md", ""].join("\0");
  assert.deepEqual(prose.parseLsTree(z, "all", ""), { "x/SKILL.md": 12 });
});

test(".gitattributes keeps git from converting line endings in every covered file", () => {
  const files = prose.coveredFiles(SKILLS).map((rel) => `plugin/skills/${rel}`);
  const r = spawnSync("git", ["-C", REPO, "check-attr", "text", "--", ...files], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.trim().split("\n");
  assert.equal(lines.length, files.length);
  for (const line of lines) assert.match(line, /: text: unset$/, line);
});
