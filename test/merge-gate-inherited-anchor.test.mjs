// FAFF-1545: the merge gate refuses a head whose merge base already holds the named run's anchor for the
// issue, and never replaces a merge record that names another change.
//
// Three groups:
//   - the reader (`merge-gate-inherited-anchor`) called directly: git-only reads against real
//     repositories, pull-request reads against a `gh` double that records every call;
//   - the pull-request entry point driven through the real `faff merge-gate` against the shared stub
//     `gh`, which answers the base ref, compare and object reads (and logs each call);
//   - the stacked-dependency interlock, to show that a refusal comes before its fetch, rebase and push.
// Nothing here reaches a real forge.

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, chmodSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, basename, dirname, delimiter } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { runCli } from "./helpers/run-cli.mjs";
import { installStubGh, INHERITED_IDS } from "./helpers/stub-gh.mjs";

const require = createRequire(import.meta.url);
const HERE = dirname(fileURLToPath(import.meta.url));
const LIB = join(HERE, "..", "plugin", "skills", "faff", "bin", "lib");
const reader = require(join(LIB, "merge-gate-inherited-anchor.js"));
const floor = require(join(LIB, "merge-gate-floor.js"));

const ISSUE = "FAFF-1545";
const REPO = "owner/repo";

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
  return r.stdout.trim();
};

function initRepo(dir) {
  mustGit(dir, "init", "-q", "-b", "main");
  mustGit(dir, "config", "user.email", "t@t.t");
  mustGit(dir, "config", "user.name", "t");
  mustGit(dir, "config", "commit.gpgsign", "false");
}

function commitFile(dir, file, content, message = file) {
  mkdirSync(dirname(join(dir, file)), { recursive: true });
  writeFileSync(join(dir, file), content);
  mustGit(dir, "add", "-f", file);
  mustGit(dir, "commit", "-qm", message);
  return gitOut(dir, "rev-parse", "HEAD");
}

const anchorFile = (runDir, issue = ISSUE) => `.faff/anchors/${basename(runDir)}/${issue}/run-ledger.json`;
const anchorPath = (runDir, issue = ISSUE) => `.faff/anchors/${basename(runDir)}/${issue}`;
const commitAnchor = (dir, runDir, issue = ISSUE) => commitFile(dir, anchorFile(runDir, issue), JSON.stringify({ run_id: basename(runDir), level: "L3" }), `anchor ${issue}`);

function seedFloor(runDir, issue = ISSUE) {
  mkdirSync(join(runDir, issue), { recursive: true });
  writeFileSync(join(runDir, issue, "ac-checklist.json"), JSON.stringify({ all_verified: true }));
  writeFileSync(join(runDir, issue, "review-verdict.json"), JSON.stringify({ signal: "pass", findings: [] }));
}

const recordPath = (runDir) => join(runDir, ISSUE, "merge-record.json");
const writeRecord = (runDir, body) => {
  mkdirSync(join(runDir, ISSUE), { recursive: true });
  writeFileSync(recordPath(runDir), typeof body === "string" ? body : JSON.stringify(body));
};

// A git-only repository: `main` holds a base commit; `localRepo` returns it with the run directory.
function localRepo() {
  const dir = mkTmp("ia-local-");
  const runDir = join(mkTmp("ia-run-"), "run-r");
  mkdirSync(runDir, { recursive: true });
  initRepo(dir);
  const base = commitFile(dir, "README.md", "base\n");
  return { dir, runDir, base };
}

const readLocal = (fx, headSha, over = {}) => reader.readInheritedAnchor({ transport: "local", cwd: fx.dir, runDir: fx.runDir, issue: ISSUE, headSha, base: "main", ...over });

// --- the reader, git-only ------------------------------------------------------------------------------

test("git-only: an anchor the head added is its own", () => {
  const fx = localRepo();
  mustGit(fx.dir, "checkout", "-qb", "y");
  const head = commitAnchor(fx.dir, fx.runDir);

  const read = readLocal(fx, head);

  assert.deepEqual(read, { state: "own", anchor_path: anchorPath(fx.runDir), base_ref: "refs/heads/main", merge_base: null, source: "local-ref", detail: null });
  assert.equal(reader.inheritedAnchorBlocker(read), null);
});

test("git-only: an anchor already on the base branch is inherited, and the merge base is named", () => {
  const fx = localRepo();
  const anchored = commitAnchor(fx.dir, fx.runDir);
  mustGit(fx.dir, "checkout", "-qb", "y");
  const head = commitFile(fx.dir, "y.txt", "y\n");

  const read = readLocal(fx, head);

  assert.equal(read.state, "inherited");
  assert.equal(read.merge_base, anchored);
  assert.equal(read.base_ref, "refs/heads/main");
  const line = reader.inheritedAnchorBlocker(read);
  assert.match(line, /^inherited anchor: /);
  for (const part of [anchorPath(fx.runDir), anchored, "refs/heads/main"]) assert.ok(line.includes(part), `${part} in ${line}`);
});

test("git-only: the check is for the named issue, so a later issue of the same run is its own", () => {
  const fx = localRepo();
  commitAnchor(fx.dir, fx.runDir, "FAFF-1");
  mustGit(fx.dir, "checkout", "-qb", "y");
  const head = commitAnchor(fx.dir, fx.runDir, "FAFF-2");

  assert.equal(readLocal(fx, head, { issue: "FAFF-2" }).state, "own");
  assert.equal(readLocal(fx, head, { issue: "FAFF-1" }).state, "inherited");
});

test("git-only: a head with no history shared with the base branch is its own, and the fast-forward refusal answers", () => {
  const fx = localRepo();
  commitAnchor(fx.dir, fx.runDir);
  mustGit(fx.dir, "checkout", "-q", "--orphan", "z");
  const head = commitFile(fx.dir, "z.txt", "z\n");

  assert.equal(readLocal(fx, head).state, "own");
});

test("git-only: every merge base is checked, so one holding the anchor is enough", () => {
  const fx = localRepo();
  mustGit(fx.dir, "checkout", "-qb", "b1");
  const withAnchor = commitAnchor(fx.dir, fx.runDir);
  mustGit(fx.dir, "checkout", "-q", "main");
  mustGit(fx.dir, "checkout", "-qb", "b2");
  const without = commitFile(fx.dir, "other.txt", "other\n");
  // Two different merges of the same two commits: neither contains the other, so both are merge bases.
  mustGit(fx.dir, "checkout", "-qb", "y", "b1");
  mustGit(fx.dir, "merge", "-q", "--no-ff", "-m", "merge one", "b2");
  const head = gitOut(fx.dir, "rev-parse", "HEAD");
  mustGit(fx.dir, "checkout", "-q", "b2");
  mustGit(fx.dir, "merge", "-q", "--no-ff", "-m", "merge two", "b1");
  mustGit(fx.dir, "branch", "-f", "main", "HEAD");
  assert.deepEqual(gitOut(fx.dir, "merge-base", "--all", head, "main").split("\n").sort(), [withAnchor, without].sort());

  const read = readLocal(fx, head);

  assert.equal(read.state, "inherited");
  assert.equal(read.merge_base, withAnchor);
});

test("git-only: a replace ref that grafts the head onto an earlier commit does not hide the anchor", () => {
  const fx = localRepo();
  commitAnchor(fx.dir, fx.runDir);
  mustGit(fx.dir, "checkout", "-qb", "y");
  const head = commitFile(fx.dir, "y.txt", "y\n");
  const grafted = mustGit(fx.dir, "commit-tree", `${head}^{tree}`, "-p", fx.base, "-m", "y on the earlier commit");
  mustGit(fx.dir, "replace", head, grafted);
  assert.equal(gitOut(fx.dir, "merge-base", head, "main"), fx.base, "the replace ref moves the merge base off the anchor");

  const read = readLocal(fx, head);

  assert.equal(read.state, "inherited");
});

test("git-only: a tag named like the base branch does not stand in for it", () => {
  const fx = localRepo();
  commitAnchor(fx.dir, fx.runDir);
  mustGit(fx.dir, "checkout", "-qb", "y");
  const head = commitFile(fx.dir, "y.txt", "y\n");
  mustGit(fx.dir, "tag", "main", fx.base);
  assert.equal(gitOut(fx.dir, "rev-parse", "main"), fx.base, "the bare name now reads the tag");

  const read = readLocal(fx, head);

  assert.equal(read.state, "inherited");
});

test("git-only: a base git does not accept, a missing base, a tag-only base and a missing head all read as unreadable", () => {
  const fx = localRepo();
  mustGit(fx.dir, "checkout", "-qb", "y");
  const head = commitFile(fx.dir, "y.txt", "y\n");
  mustGit(fx.dir, "tag", "release-1", fx.base);

  for (const base of ["main~1", "no-such-branch", "release-1", "", null, "a\0b"]) {
    const read = readLocal(fx, head, { base });
    assert.equal(read.state, "unreadable", String(base));
    assert.match(read.detail, /^base tip read failed/, String(base));
  }
  const missing = readLocal(fx, "f".repeat(40));
  assert.equal(missing.state, "unreadable");
  assert.match(missing.detail, /^merge base read failed/);
  const line = reader.inheritedAnchorBlocker(missing);
  assert.match(line, /^inherited anchor check failed: merge base read failed/);
  assert.ok(line.includes(anchorPath(fx.runDir)));
});

// --- the reader, pull request --------------------------------------------------------------------------

const HEAD_ID = "a".repeat(40);

// A `gh` double with the stub's default answers; `over` replaces one answer by name, each a CallResult.
function ghDouble(over = {}) {
  const calls = [];
  const answer = (body) => ({ status: 0, stdout: JSON.stringify(body) });
  const answers = {
    base: answer({ data: { repository: { pullRequest: { number: 2, baseRefName: "main", baseRef: { name: "main", target: { __typename: "Commit", oid: INHERITED_IDS.base } } } } } }),
    compare: answer({ base: INHERITED_IDS.base, merge_base: INHERITED_IDS.mergeBase }),
    object: answer({ data: { repository: { mergeBase: { __typename: "Commit" }, anchor: null } } }),
    ...over,
  };
  const gh = (args, options) => {
    calls.push({ args, options });
    const query = args.find((a) => a.startsWith("query=")) ?? "";
    if (query.includes("pullRequest(")) return answers.base;
    if (query.includes("mergeBase:object(")) return answers.object;
    return answers.compare;
  };
  return { gh, calls };
}

const readRemote = (gh, over = {}) => reader.readInheritedAnchor({
  transport: "remote", cwd: tmpdir(), runDir: "/runs/run-r", issue: ISSUE, headSha: HEAD_ID, base: "main", repoSlug: REPO, pr: 2, gh, ...over,
});

test("pull request: three reads by commit id, values passed as variables, and no local ref is read", () => {
  const { gh, calls } = ghDouble();

  const read = readRemote(gh);

  assert.deepEqual(read, { state: "own", anchor_path: `.faff/anchors/run-r/${ISSUE}`, base_ref: "refs/heads/main", merge_base: null, source: "remote-base", detail: null });
  assert.equal(calls.length, 3);
  const [base, compare, object] = calls.map((c) => c.args);
  assert.deepEqual(base.slice(0, 8), ["api", "graphql", "-f", "owner=owner", "-f", "name=repo", "-F", "number=2"]);
  assert.deepEqual(compare, ["api", `repos/${REPO}/compare/${INHERITED_IDS.base}...${HEAD_ID}`, "--jq", "{base: .base_commit.sha, merge_base: .merge_base_commit.sha}"]);
  assert.deepEqual(object.slice(0, 10), ["api", "graphql", "-f", "owner=owner", "-f", "name=repo", "-f", `mergeBase=${INHERITED_IDS.mergeBase}`, "-f", `expression=${INHERITED_IDS.mergeBase}:.faff/anchors/run-r/${ISSUE}`]);
  for (const text of [base, object].map((a) => a.find((x) => x.startsWith("query=")))) {
    for (const value of ["owner/repo", "run-r", ISSUE, INHERITED_IDS.mergeBase, INHERITED_IDS.base]) assert.equal(text.includes(value), false, `${value} is not in the query text`);
  }
  assert.ok(calls.every((c) => c.options.cwd === tmpdir()));
});

test("pull request: an object at the anchor path at the merge base is inherited", () => {
  const { gh } = ghDouble({ object: { status: 0, stdout: JSON.stringify({ data: { repository: { mergeBase: { __typename: "Commit" }, anchor: { __typename: "Tree" } } } }) } });

  const read = readRemote(gh);

  assert.equal(read.state, "inherited");
  assert.equal(read.merge_base, INHERITED_IDS.mergeBase);
  const line = reader.inheritedAnchorBlocker(read);
  for (const part of [`.faff/anchors/run-r/${ISSUE}`, INHERITED_IDS.mergeBase, "refs/heads/main"]) assert.ok(line.includes(part), `${part} in ${line}`);
});

const ok = (body) => ({ status: 0, stdout: JSON.stringify(body) });
const baseBody = (over = {}) => ({ data: { repository: { pullRequest: { number: 2, baseRefName: "main", baseRef: { name: "main", target: { __typename: "Commit", oid: INHERITED_IDS.base } }, ...over } } } });

const REMOTE_FAILURES = [
  ["base ref read fails", { base: { status: 1, stdout: "" } }, {}, "base tip"],
  ["base ref read is not JSON", { base: { status: 0, stdout: "nope" } }, {}, "base tip"],
  ["base ref read carries errors", { base: ok({ ...baseBody(), errors: [{ message: "x" }] }) }, {}, "base tip"],
  ["base ref is gone", { base: ok(baseBody({ baseRef: null })) }, {}, "base tip"],
  ["base ref differs from its own name", { base: ok(baseBody({ baseRef: { name: "release", target: { __typename: "Commit", oid: INHERITED_IDS.base } } })) }, {}, "base tip"],
  ["base ref differs from the pull request view", { base: ok(baseBody({ baseRefName: "release", baseRef: { name: "release", target: { __typename: "Commit", oid: INHERITED_IDS.base } } })) }, {}, "base tip"],
  ["base ref names a tag", { base: ok(baseBody({ baseRef: { name: "main", target: { __typename: "Tag", oid: INHERITED_IDS.base } } })) }, {}, "base tip"],
  ["base ref has a short id", { base: ok(baseBody({ baseRef: { name: "main", target: { __typename: "Commit", oid: "abc" } } })) }, {}, "base tip"],
  ["another pull request comes back", { base: ok(baseBody({ number: 3 })) }, {}, "base tip"],
  ["no repository slug", {}, { repoSlug: null }, "base tip"],
  ["a slug that is not a repository", {}, { repoSlug: "owner" }, "base tip"],
  ["no pull request number", {}, { pr: null }, "base tip"],
  ["compare fails", { compare: { status: 1, stdout: "" } }, {}, "merge base"],
  ["compare base differs from the base tip", { compare: ok({ base: "9".repeat(40), merge_base: INHERITED_IDS.mergeBase }) }, {}, "merge base"],
  ["compare names no merge base", { compare: ok({ base: INHERITED_IDS.base, merge_base: null }) }, {}, "merge base"],
  ["the head is not a commit id", {}, { headSha: "main" }, "merge base"],
  ["object read fails", { object: { status: 1, stdout: "" } }, {}, "anchor presence"],
  ["object read carries errors", { object: ok({ errors: [{ message: "x" }], data: null }) }, {}, "anchor presence"],
  ["object read finds no commit for the merge base", { object: ok({ data: { repository: { mergeBase: null, anchor: null } } }) }, {}, "anchor presence"],
  ["object read finds a merge base that is not a commit", { object: ok({ data: { repository: { mergeBase: { __typename: "Tree" }, anchor: null } } }) }, {}, "anchor presence"],
];

for (const [name, answers, args, what] of REMOTE_FAILURES) {
  test(`pull request: ${name} reads as unreadable at ${what}`, () => {
    const { gh } = ghDouble(answers);

    const read = readRemote(gh, args);

    assert.equal(read.state, "unreadable");
    assert.match(read.detail, new RegExp(`^${what} read failed`));
    assert.equal(read.merge_base, null);
    assert.match(reader.inheritedAnchorBlocker(read), /^inherited anchor check failed: /);
  });
}

test("pull request: a call that throws reads as unreadable instead of throwing", () => {
  const read = readRemote(() => { throw new Error("boom"); });
  assert.equal(read.state, "unreadable");
  assert.match(read.detail, /^base tip read failed/);
});

// --- the merge record check ---------------------------------------------------------------------------

const HEAD_X = "1".repeat(40);
const HEAD_Y = "2".repeat(40);

test("merge record check: no record, the same pull request and head, and the git-only zero all pass", () => {
  const runDir = join(mkTmp("ia-rec-"), "run-r");
  assert.equal(floor.mergeRecordConflict(runDir, ISSUE, 2, HEAD_X), null);
  writeRecord(runDir, { pr: 2, head_sha: HEAD_X, merged: true });
  assert.equal(floor.mergeRecordConflict(runDir, ISSUE, 2, HEAD_X), null);
  assert.equal(floor.mergeRecordConflict(runDir, ISSUE, "2", HEAD_X.toUpperCase()), null, "a string pull request number and upper-case id compare equal");
  writeRecord(runDir, { pr: 0, head_sha: HEAD_X, merged: true });
  assert.equal(floor.mergeRecordConflict(runDir, ISSUE, null, HEAD_X), null);
});

test("merge record check: another head or another pull request is a conflict that names both", () => {
  const runDir = join(mkTmp("ia-rec-"), "run-r");
  writeRecord(runDir, { pr: 1, head_sha: HEAD_X, merged: true });

  const otherPr = floor.mergeRecordConflict(runDir, ISSUE, 2, HEAD_X);
  assert.equal(otherPr.unreadable, false);
  assert.match(otherPr.line, /^merge record: run-r\/FAFF-1545 already records pull request 1 at head 1{40}; this call is for pull request 2 at head 1{40}/);

  const otherHead = floor.mergeRecordConflict(runDir, ISSUE, 1, HEAD_Y);
  assert.equal(otherHead.unreadable, false);
  assert.ok(otherHead.line.includes(HEAD_X) && otherHead.line.includes(HEAD_Y));

  writeRecord(runDir, { pr: 0, head_sha: HEAD_X, merged: true });
  assert.match(floor.mergeRecordConflict(runDir, ISSUE, null, HEAD_Y).line, /already records a git-only merge at head/);
});

test("merge record check: a record that cannot be read as a merge record is a conflict that is flagged unreadable", () => {
  const runDir = join(mkTmp("ia-rec-"), "run-r");
  const bad = ["{not json", "[]", "null", JSON.stringify({ pr: 1, head_sha: HEAD_X }), JSON.stringify({ pr: 1, head_sha: HEAD_X, merged: false }),
    JSON.stringify({ pr: "1", head_sha: HEAD_X, merged: true }), JSON.stringify({ pr: 1, head_sha: "abc", merged: true }), JSON.stringify({ pr: 1, merged: true })];
  for (const body of bad) {
    writeRecord(runDir, body);
    const conflict = floor.mergeRecordConflict(runDir, ISSUE, 1, HEAD_X);
    assert.equal(conflict.unreadable, true, body);
    assert.match(conflict.line, /^merge record: .*merge-record\.json cannot be read as a merge record \(.+\); reconcile it before calling the gate again$/, body);
  }
});

test("writeMergeRecord leaves another change's record byte-identical, warns on stderr and returns the line", () => {
  const runDir = join(mkTmp("ia-rec-"), "run-r");
  writeRecord(runDir, { pr: 1, head_sha: HEAD_X, merged: true, note: "kept" });
  const before = readFileSync(recordPath(runDir), "utf8");
  const written = [];
  const realWrite = process.stderr.write;
  process.stderr.write = (chunk) => { written.push(String(chunk)); return true; };
  let line;
  try { line = floor.writeMergeRecord(runDir, ISSUE, 2, HEAD_Y, "unasserted"); } finally { process.stderr.write = realWrite; }

  assert.match(line, /^merge record: /);
  assert.equal(readFileSync(recordPath(runDir), "utf8"), before);
  assert.deepEqual(written, [`faff merge-gate: warning: ${line}\n`]);
});

test("writeMergeRecord with the recorded pull request and head rewrites the file as before", () => {
  const runDir = join(mkTmp("ia-rec-"), "run-r");
  writeRecord(runDir, { pr: 2, head_sha: HEAD_X, merged: true, merged_at: "2020-01-01T00:00:00.000Z" });

  const line = floor.writeMergeRecord(runDir, ISSUE, 2, HEAD_X, "unasserted");

  assert.equal(line, null);
  const after = JSON.parse(readFileSync(recordPath(runDir), "utf8"));
  assert.equal(after.pr, 2);
  assert.equal(after.head_sha, HEAD_X);
  assert.notEqual(after.merged_at, "2020-01-01T00:00:00.000Z");
});

// --- the pull request entry point, through the real gate ---------------------------------------------

function prRepo() {
  const dir = mkTmp("ia-pr-");
  const runDir = join(mkTmp("ia-prrun-"), "run-r");
  mkdirSync(runDir, { recursive: true });
  initRepo(dir);
  commitFile(dir, "README.md", "pull request fixture\n");
  const head = commitAnchor(dir, runDir);
  seedFloor(runDir);
  return { dir, runDir, head };
}

const prView = (fx, over = {}) => ({ headRefOid: fx.head, headRefName: "feature", baseRefName: "main", state: "OPEN", url: "https://github.com/owner/repo/pull/2", ...over });

function runPr(fx, gh, { extra = ["--check-only"], env } = {}) {
  const r = runCli(["merge-gate", "--pr", "2", "--issue", ISSUE, "--run-dir", fx.runDir, "--level", "L3", "--repo", REPO, "--json", "--squash", ...extra], { env: env ?? gh.env, cwd: fx.dir });
  let out = null;
  try { out = JSON.parse(r.stdout.trim()); } catch { /* the caller asserts on stdout */ }
  return { code: r.code, out, stdout: r.stdout, stderr: r.stderr };
}

const expectRefusal = (r, prefix, { merged = false } = {}) => {
  assert.equal(r.code, 1, r.stdout + r.stderr);
  assert.equal(r.out.verdict, "refuse");
  assert.equal(r.out.merged, merged);
  assert.equal(r.out.blockers.length, 1, JSON.stringify(r.out.blockers));
  assert.ok(r.out.blockers[0].startsWith(prefix), r.out.blockers[0]);
  assert.deepEqual(r.out.warnings, []);
};

for (const extra of [["--check-only"], ["--execute"]]) {
  test(`pull request ${extra[0]}: a merge base holding the anchor refuses, names it, and merges nothing`, () => {
    const fx = prRepo();
    const gh = stubGh({ prView: prView(fx), inherited: { anchorPresent: true } });

    const r = runPr(fx, gh, { extra });

    expectRefusal(r, "inherited anchor:");
    assert.equal(r.out.ci_state, "not-observed");
    assert.equal(r.out.head_sha, fx.head);
    for (const part of [anchorPath(fx.runDir), INHERITED_IDS.mergeBase, "refs/heads/main"]) assert.ok(r.out.blockers[0].includes(part), part);
    assert.equal(gh.merged(), false);
    assert.equal(existsSync(recordPath(fx.runDir)), false);
  });
}

test("pull request --execute: a change that carries its own anchor merges, and the record names it", () => {
  const fx = prRepo();
  const gh = stubGh({ prView: prView(fx) });

  const r = runPr(fx, gh, { extra: ["--execute"] });

  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.equal(r.out.verdict, "merge-ok");
  assert.equal(r.out.merged, true);
  assert.equal(gh.merged(), true);
  const record = JSON.parse(readFileSync(recordPath(fx.runDir), "utf8"));
  assert.equal(record.pr, 2);
  assert.equal(record.head_sha, fx.head);
});

test("forge stub: a GraphQL query other than the inherited-anchor reads is still a call the stub does not know", () => {
  const fx = prRepo();
  const gh = stubGh({ prView: prView(fx) });
  const landing = "query=query FaffLanding($owner:String!,$repo:String!,$number:Int!){repository(owner:$owner,name:$repo){pullRequest(number:$number){number}}}";

  const r = spawnSync("gh", ["api", "graphql", "-f", landing, "-F", "number=2"], { cwd: fx.dir, env: gh.env, encoding: "utf8" });

  assert.notEqual(r.status, 0, r.stdout);
  assert.doesNotMatch(r.stdout, /baseRef/);
});

test("pull request: a passing call makes one base ref read, one compare by two commit ids and one object read, in that order", () => {
  const fx = prRepo();
  const gh = stubGh({ prView: prView(fx) });

  const r = runPr(fx, gh, { extra: ["--check-only"] });

  assert.equal(r.code, 0, r.stdout + r.stderr);
  const reads = gh.inheritedReads();
  assert.equal(reads.length, 3);
  assert.ok(reads[0].join(" ").includes("query=query FaffInheritedBase("));
  assert.equal(reads[1][1], `repos/${REPO}/compare/${INHERITED_IDS.base}...${fx.head}`);
  assert.ok(reads[2].join(" ").includes("query=query FaffInheritedAnchor("));
  assert.ok(reads[2].includes(`mergeBase=${INHERITED_IDS.mergeBase}`));
  for (const read of reads) assert.doesNotMatch(read.join(" "), /\/git\/(ref|trees|blobs)\//);
});

const GATE_FAILURES = [
  ["the base ref read fails", { baseRef: { fail: { status: 1, stderr: "gh: boom" } } }, "base tip"],
  ["the base ref differs from the pull request view", { baseRef: { body: baseBody({ baseRefName: "release", baseRef: { name: "release", target: { __typename: "Commit", oid: INHERITED_IDS.base } } }) } }, "base tip"],
  ["the compare fails", { compare: { fail: { status: 1, stderr: "gh: boom" } } }, "merge base"],
  ["the compare base differs from the base tip", { compare: { body: { base: "9".repeat(40), merge_base: INHERITED_IDS.mergeBase } } }, "merge base"],
  ["the object read fails", { object: { fail: { status: 1, stderr: "gh: boom" } } }, "anchor presence"],
  ["the object read finds no commit for the merge base", { object: { body: { data: { repository: { mergeBase: null, anchor: null } } } } }, "anchor presence"],
];

for (const [name, inherited, what] of GATE_FAILURES) {
  test(`pull request --execute: ${name}, so the gate refuses and merges nothing`, () => {
    const fx = prRepo();
    const gh = stubGh({ prView: prView(fx), inherited });

    const r = runPr(fx, gh, { extra: ["--execute"] });

    expectRefusal(r, "inherited anchor check failed:");
    assert.ok(r.out.blockers[0].includes(`${what} read failed`), r.out.blockers[0]);
    assert.equal(gh.merged(), false);
    assert.equal(existsSync(recordPath(fx.runDir)), false);
  });
}

test("pull request: a record naming another pull request refuses before any read, and is left as it was", () => {
  const fx = prRepo();
  writeRecord(fx.runDir, { pr: 1, head_sha: fx.head, merged: true });
  const before = readFileSync(recordPath(fx.runDir), "utf8");
  const gh = stubGh({ prView: prView(fx), inherited: { anchorPresent: true } });

  for (const extra of [["--check-only"], ["--execute"]]) {
    const r = runPr(fx, gh, { extra });
    expectRefusal(r, "merge record:");
    assert.equal(r.out.ci_state, "not-observed");
    assert.match(r.out.blockers[0], /already records pull request 1 .* this call is for pull request 2/);
  }
  assert.equal(readFileSync(recordPath(fx.runDir), "utf8"), before);
  assert.equal(gh.merged(), false);
  assert.equal(gh.inheritedReads().length, 0);
});

test("pull request: a record naming the same pull request at another head refuses", () => {
  const fx = prRepo();
  writeRecord(fx.runDir, { pr: 2, head_sha: "3".repeat(40), merged: true });
  const gh = stubGh({ prView: prView(fx) });

  const r = runPr(fx, gh, { extra: ["--execute"] });

  expectRefusal(r, "merge record:");
  assert.equal(gh.merged(), false);
});

test("pull request: an unreadable record refuses and is left as it was", () => {
  const fx = prRepo();
  writeRecord(fx.runDir, "{not json");
  const gh = stubGh({ prView: prView(fx) });

  const r = runPr(fx, gh, { extra: ["--execute"] });

  expectRefusal(r, "merge record:");
  assert.match(r.out.blockers[0], /cannot be read as a merge record/);
  assert.equal(readFileSync(recordPath(fx.runDir), "utf8"), "{not json");
  assert.equal(gh.merged(), false);
});

test("pull request: a merged pull request whose run records another change refuses and still reports merged", () => {
  const fx = prRepo();
  writeRecord(fx.runDir, { pr: 1, head_sha: fx.head, merged: true });
  const gh = stubGh({ prView: prView(fx, { state: "MERGED" }) });

  const r = runPr(fx, gh, { extra: ["--check-only"] });

  expectRefusal(r, "merge record:", { merged: true });
  assert.equal(r.out.ci_state, "not-observed-already-merged");
});

test("pull request: a second call after the merge answers already merged, reads nothing new and keeps the record", () => {
  const fx = prRepo();
  const first = stubGh({ prView: prView(fx) });
  assert.equal(runPr(fx, first, { extra: ["--execute"] }).code, 0);
  const recorded = readFileSync(recordPath(fx.runDir), "utf8");
  const second = stubGh({ prView: prView(fx, { state: "MERGED" }), inherited: { anchorPresent: true } });

  const r = runPr(fx, second, { extra: ["--execute"] });

  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.equal(r.out.verdict, "merge-ok");
  assert.equal(r.out.note, "already merged");
  assert.equal(second.inheritedReads().length, 0);
  const after = JSON.parse(readFileSync(recordPath(fx.runDir), "utf8"));
  const before = JSON.parse(recorded);
  assert.deepEqual([after.pr, after.head_sha], [before.pr, before.head_sha]);
});

test("pull request: a run's later issue merges after an earlier issue of the same run", () => {
  const fx = prRepo();
  const later = "FAFF-1546";
  commitAnchor(fx.dir, fx.runDir, later);
  seedFloor(fx.runDir, later);
  const head = gitOut(fx.dir, "rev-parse", "HEAD");
  // The forge reports a merge base that holds the earlier issue's anchor only.
  const gh = stubGh({ prView: prView(fx, { headRefOid: head }), inherited: { anchorPresent: false } });

  const r = runCli(["merge-gate", "--pr", "2", "--issue", later, "--run-dir", fx.runDir, "--level", "L3", "--repo", REPO, "--json", "--squash", "--execute"], { env: gh.env, cwd: fx.dir });

  assert.equal(r.code, 0, r.stdout + r.stderr);
  const object = gh.inheritedReads().at(-1).join(" ");
  assert.ok(object.includes(`${anchorPath(fx.runDir, later)}`), object);
  assert.equal(object.includes(anchorPath(fx.runDir, ISSUE)), false);
});

// --- the stacked-dependency interlock ----------------------------------------------------------------

// A checkout with a bare `origin`, a stacked head (`faff-d`) whose stack anchor names a parent pull request that
// merged, and a `main` that holds the parent's squash. A `git` shim on PATH logs every git call.
function stackedRepo({ stackAnchor } = {}) {
  const stack = mkTmp("ia-stack-");
  const bare = mkTmp("ia-bare-");
  const runDir = join(mkTmp("ia-stackrun-"), "run-r");
  mkdirSync(runDir, { recursive: true });
  spawnSync("git", ["init", "-q", "-b", "main", "--bare", bare]);
  initRepo(stack);
  commitFile(stack, "README.md", "seed\n");
  mustGit(stack, "remote", "add", "origin", bare);
  mustGit(stack, "push", "-q", "origin", "main");
  mustGit(stack, "checkout", "-qb", "faff-b");
  const pinned = commitFile(stack, "b.txt", "L1\nL2\nL3\n", "B work");
  mustGit(stack, "push", "-q", "origin", "faff-b");
  mustGit(stack, "checkout", "-qb", "faff-d", pinned);
  commitFile(stack, "d.txt", "d1\n", "D work");
  const body = stackAnchor ?? JSON.stringify({ dependent: ISSUE, parent_issue: "FAFF-B", parent_pr: 7, parent_branch: "faff-b", parent_tip_sha: pinned, stacked_at: "2026-12-30T00:00:00Z" }) + "\n";
  commitFile(stack, `${anchorPath(runDir)}/stack-parent.json`, body, "stack anchor");
  const head = commitAnchor(stack, runDir);
  mustGit(stack, "push", "-q", "origin", "faff-d");
  seedFloor(runDir);
  // The parent's squash merge lands on main, so a rebase of the dependent would apply cleanly.
  mustGit(stack, "checkout", "-q", "main");
  commitFile(stack, "b.txt", "L1\nL2\nL3\n", "squash B");
  mustGit(stack, "push", "-q", "origin", "main");
  mustGit(stack, "checkout", "-q", "faff-d");

  const shimDir = mkTmp("ia-gitshim-");
  const log = join(shimDir, "git-argv.log");
  const real = spawnSync("bash", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
  writeFileSync(join(shimDir, "git"), `#!/usr/bin/env bash\nprintf '%s\\n' "$*" >> "${log}"\nexec "${real}" "$@"\n`);
  chmodSync(join(shimDir, "git"), 0o755);
  return {
    dir: stack, bare, runDir, head,
    withShim: (gh) => ({ ...gh.env, PATH: `${shimDir}${delimiter}${gh.env.PATH}` }),
    gitCalls: () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : []),
    mutations: () => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter((line) => /^(fetch|rebase|push)\b/.test(line)) : []),
    remoteRefs: () => gitOut(stack, "ls-remote", bare),
  };
}

const STACK_PARENT_MERGED = { state: "MERGED", mergeCommit: { oid: "f".repeat(40) } };
const stackedGh = (fx, inherited = {}, extra = {}) => stubGh({ prView: prView(fx, { headRefName: "faff-d" }), parentView: STACK_PARENT_MERGED, inherited, ...extra });

test("pull request --execute: a refusal runs no fetch, rebase or push for a stacked head whose parent has merged", () => {
  const fx = stackedRepo();
  const head = fx.head;
  const originBefore = gitOut(fx.dir, "rev-parse", "origin/faff-d");

  const refused = stackedGh(fx, { anchorPresent: true });
  const r = runPr(fx, refused, { extra: ["--execute"], env: fx.withShim(refused) });

  expectRefusal(r, "inherited anchor:");
  assert.deepEqual(fx.mutations(), []);
  assert.equal(gitOut(fx.dir, "rev-parse", "HEAD"), head);
  assert.equal(gitOut(fx.dir, "rev-parse", "origin/faff-d"), originBefore);
  assert.equal(refused.merged(), false);

  // Control: the same stack with no inherited anchor does run the interlock's fetch, rebase and push.
  const control = stackedGh(fx);
  runPr(fx, control, { extra: ["--execute"], env: fx.withShim(control) });
  const ran = fx.mutations().map((line) => line.split(" ")[0]);
  for (const verb of ["fetch", "rebase", "push"]) assert.ok(ran.includes(verb), `${verb} in ${ran.join(",")}`);
});

// --- a stacked head, checked at the tip of the branch its rebase targets ---------------------------------

const gateArgs = (fx, extra) => ["merge-gate", "--pr", "2", "--issue", ISSUE, "--run-dir", fx.runDir, "--level", "L3", "--repo", REPO, "--json", ...extra];
const runGate = (fx, gh, extra) => {
  const r = runCli(gateArgs(fx, extra), { env: fx.withShim ? fx.withShim(gh) : gh.env, cwd: fx.dir });
  let out = null;
  try { out = JSON.parse(r.stdout.trim()); } catch { /* the caller asserts on stdout */ }
  return { code: r.code, out, stdout: r.stdout, stderr: r.stderr };
};
const prMerges = (gh) => gh.calls().filter((a) => a[0] === "pr" && a[1] === "merge");

for (const [label, extra] of [["--check-only", ["--check-only"]], ["--execute --merge-args --squash", ["--execute", "--merge-args", "--squash"]]]) {
  test(`pull request ${label}: a merge base holding the anchor refuses with one blocker and asks the forge for no merge`, () => {
    const fx = prRepo();
    const gh = stubGh({ prView: prView(fx), inherited: { anchorPresent: true } });

    const r = runGate(fx, gh, extra);

    expectRefusal(r, "inherited anchor:");
    assert.ok(r.out.blockers[0].includes(INHERITED_IDS.mergeBase));
    assert.deepEqual(prMerges(gh), []);
    assert.equal(gh.merged(), false);
  });
}

test("pull request --execute: a record naming another change runs no fetch, rebase or push for a stacked head whose parent has merged", () => {
  const fx = stackedRepo();
  writeRecord(fx.runDir, { pr: 1, head_sha: fx.head, merged: true });
  const before = readFileSync(recordPath(fx.runDir), "utf8");
  const remoteBefore = fx.remoteRefs();
  const gh = stackedGh(fx);

  const r = runGate(fx, gh, ["--execute", "--merge-args", "--squash"]);

  expectRefusal(r, "merge record:");
  assert.deepEqual(fx.mutations(), []);
  assert.equal(fx.remoteRefs(), remoteBefore);
  assert.deepEqual(prMerges(gh), []);
  assert.equal(readFileSync(recordPath(fx.runDir), "utf8"), before);
});

for (const [label, extra] of [["--check-only", ["--check-only"]], ["--execute --merge-args --squash", ["--execute", "--merge-args", "--squash"]]]) {
  test(`stacked head ${label}: the rebase target's tip holding the anchor refuses, names the tip, and runs no fetch, rebase, push or merge`, () => {
    const fx = stackedRepo();
    const remoteBefore = fx.remoteRefs();
    const gh = stackedGh(fx, { rebaseAnchorPresent: true });

    const r = runGate(fx, gh, extra);

    expectRefusal(r, "inherited anchor:");
    assert.ok(r.out.blockers[0].includes(INHERITED_IDS.base), "the rebase target tip's id");
    assert.ok(r.out.blockers[0].includes("refs/heads/main"));
    assert.ok(r.out.blockers[0].includes(anchorPath(fx.runDir)));
    assert.doesNotMatch(r.out.blockers[0], /merge base/);
    assert.deepEqual(fx.mutations(), []);
    assert.equal(fx.remoteRefs(), remoteBefore);
    assert.deepEqual(prMerges(gh), []);
    assert.equal(gh.merged(), false);
    assert.equal(existsSync(recordPath(fx.runDir)), false);
  });
}

test("stacked head: the merge base is checked before the rebase target's tip", () => {
  const fx = stackedRepo();
  const gh = stackedGh(fx, { anchorPresent: true, rebaseAnchorPresent: true });

  const r = runGate(fx, gh, ["--check-only"]);

  expectRefusal(r, "inherited anchor:");
  assert.ok(r.out.blockers[0].includes(INHERITED_IDS.mergeBase));
  assert.ok(!r.out.blockers[0].includes(INHERITED_IDS.base), "the rebase target's tip is not named when the merge base already holds the anchor");
});

test("stacked head: its own anchor only is not inherited, and the interlock runs as before", () => {
  const fx = stackedRepo();
  const gh = stackedGh(fx);

  const r = runGate(fx, gh, ["--execute", "--merge-args", "--squash"]);

  assert.doesNotMatch(r.stdout + r.stderr, /inherited anchor/);
  const ran = fx.mutations().map((line) => line.split(" ")[0]);
  for (const verb of ["fetch", "rebase", "push"]) assert.ok(ran.includes(verb), `${verb} in ${ran.join(",")}`);
});

test("query shape: an unstacked head sends the base ref and object queries without the rebase fields, a stacked head with them, three requests in both", () => {
  const plain = prRepo();
  const plainGh = stubGh({ prView: prView(plain) });
  assert.equal(runPr(plain, plainGh, { extra: ["--check-only"] }).code, 0);
  const plainReads = plainGh.inheritedReads();
  assert.equal(plainReads.length, 3);
  assert.ok(plainReads[0].join(" ").includes("query=query FaffInheritedBase("));
  assert.ok(plainReads[2].join(" ").includes("query=query FaffInheritedAnchor("));
  assert.doesNotMatch(plainReads.map((a) => a.join(" ")).join("\n"), /rebaseRef|rebaseAnchor|rebaseExpression/);

  const fx = stackedRepo();
  const gh = stackedGh(fx);
  assert.equal(runGate(fx, gh, ["--check-only"]).code, 0);
  const reads = gh.inheritedReads();
  assert.equal(reads.length, 3);
  const [base, compare, object] = reads;
  assert.ok(base.join(" ").includes("query=query FaffInheritedBaseStacked("));
  assert.ok(base.some((a) => a.includes("rebaseRef:ref(qualifiedName:$rebaseRef)")));
  assert.ok(base.includes("rebaseRef=refs/heads/main"), "the rebase ref is a variable");
  assert.equal(compare[1], `repos/${REPO}/compare/${INHERITED_IDS.base}...${fx.head}`);
  assert.ok(object.join(" ").includes("query=query FaffInheritedAnchorStacked("));
  assert.ok(object.some((a) => a.includes("rebaseAnchor:object(expression:$rebaseExpression)")));
  assert.ok(object.includes(`rebaseExpression=${INHERITED_IDS.base}:${anchorPath(fx.runDir)}`), "the rebase expression is a variable");
  for (const text of [base, object].map((a) => a.find((x) => x.startsWith("query=")))) {
    for (const value of [INHERITED_IDS.base, "refs/heads/main", anchorPath(fx.runDir)]) assert.equal(text.includes(value), false, `${value} is not in the query text`);
  }
});

test("stacked head: a rebase ref that is gone, and an answer that lacks a field the query asked for, are unreadable", () => {
  const fx = stackedRepo();
  const gone = stackedGh(fx, { rebase: { "owner/repo": null } });
  const first = runGate(fx, gone, ["--check-only"]);
  expectRefusal(first, "inherited anchor check failed:");
  assert.ok(first.out.blockers[0].includes("base tip read failed"), first.out.blockers[0]);

  const objectWithoutField = { body: { data: { repository: { mergeBase: { __typename: "Commit" }, anchor: null } } } };
  const missing = stackedGh(fx, { object: objectWithoutField });
  const second = runGate(fx, missing, ["--check-only"]);
  expectRefusal(second, "inherited anchor check failed:");
  assert.ok(second.out.blockers[0].includes("anchor presence read failed"), second.out.blockers[0]);
});

test("stacked head with a malformed stack anchor: unstacked query texts, the interlock's exit 2, and no inherited-anchor blocker", () => {
  const fx = stackedRepo({ stackAnchor: "{ not json\n" });
  const gh = stackedGh(fx, { rebaseAnchorPresent: true });

  const r = runGate(fx, gh, ["--check-only"]);

  assert.equal(r.code, 2, r.stdout + r.stderr);
  assert.doesNotMatch(r.stdout + r.stderr, /inherited anchor/);
  assert.match(r.stderr, /stack anchor for FAFF-1545 at head .* is malformed/);
  const reads = gh.inheritedReads().map((a) => a.join(" ")).join("\n");
  assert.equal(gh.inheritedReads().length, 3);
  assert.match(reads, /FaffInheritedBase\(/);
  assert.doesNotMatch(reads, /rebaseRef|rebaseAnchor|rebaseExpression/);
});

// --- the same stacked head with the checkout's origin a fork -----------------------------------------------

function forkOrigin(fx) {
  const fork = join(mkTmp("ia-fork-"), "fork", "repo.git");
  mkdirSync(dirname(fork), { recursive: true });
  spawnSync("git", ["init", "-q", "-b", "main", "--bare", fork]);
  mustGit(fx.dir, "remote", "set-url", "origin", fork);
  mustGit(fx.dir, "push", "-q", "origin", "main");
  return fork;
}

const rebaseReads = (gh) => gh.inheritedReads().filter((a) => a.some((x) => x.startsWith("rebaseRef=") || x.startsWith("rebaseExpression=")));

test("stacked head, checkout origin a fork: the base repository's tip holding the anchor refuses, naming that tip and refs/heads/main", () => {
  const fx = stackedRepo();
  forkOrigin(fx);
  const forkMain = gitOut(fx.dir, "rev-parse", "origin/main");
  const gh = stackedGh(fx, { rebase: { "owner/repo": { oid: INHERITED_IDS.base, anchor: true }, "fork/repo": { oid: forkMain, anchor: false } } });
  assert.notEqual(git(fx.dir, "cat-file", "-e", `${forkMain}:${anchorPath(fx.runDir)}`).status, 0, "the fork's origin/main lacks the anchor");

  const r = runGate(fx, gh, ["--check-only"]);

  expectRefusal(r, "inherited anchor:");
  assert.ok(r.out.blockers[0].includes(INHERITED_IDS.base));
  assert.ok(r.out.blockers[0].includes("refs/heads/main"));
  assert.doesNotMatch(r.out.blockers[0], /merge base/);
  assert.equal(rebaseReads(gh).length, 2);
  for (const read of rebaseReads(gh)) assert.ok(read.includes("owner=owner") && read.includes("name=repo"), `read for the base repository: ${read.join(" ")}`);
  assert.deepEqual(fx.gitCalls().filter((line) => /origin/.test(line)), [], "no git call names origin");
});

test("stacked head, checkout origin a fork: the fork's origin/main holding the anchor does not refuse when the base repository's tip and the merge base lack it", () => {
  const fx = stackedRepo();
  forkOrigin(fx);
  // The fork's main really holds the anchor in git: committed on main and pushed to the fork after the head was cut.
  mustGit(fx.dir, "checkout", "-q", "main");
  commitAnchor(fx.dir, fx.runDir);
  mustGit(fx.dir, "push", "-q", "origin", "main");
  mustGit(fx.dir, "checkout", "-q", "faff-d");
  const forkMain = gitOut(fx.dir, "rev-parse", "origin/main");
  assert.equal(git(fx.dir, "cat-file", "-e", `${forkMain}:${anchorPath(fx.runDir)}`).status, 0, "the fork's origin/main holds the anchor");
  const forkBase = gitOut(fx.dir, "merge-base", fx.head, forkMain);
  assert.notEqual(git(fx.dir, "cat-file", "-e", `${forkBase}:${anchorPath(fx.runDir)}`).status, 0, "the merge base lacks the anchor");
  const gh = stackedGh(fx, { rebase: { "owner/repo": { oid: INHERITED_IDS.base, anchor: false }, "fork/repo": { oid: forkMain, anchor: true } } });

  const r = runGate(fx, gh, ["--check-only"]);

  assert.doesNotMatch(r.stdout + r.stderr, /inherited anchor/);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.equal(rebaseReads(gh).length, 2);
  for (const read of rebaseReads(gh)) assert.ok(read.includes("owner=owner") && read.includes("name=repo"), `read for the base repository: ${read.join(" ")}`);
  assert.deepEqual(fx.gitCalls().filter((line) => /origin/.test(line)), [], "no git call names origin");
});

// --- what a refusal line may carry ------------------------------------------------------------------------

const MARKER = "MARKER-7c1e9a-SECRET";
const FIXED_PHRASES = ["it vanished", "it is not JSON", "it cannot be read", "it is not an object", "it does not say merged", "its pull request is not a number", "its head is not a commit id"];
const MARKED_RECORDS = [
  ["not JSON", `{ this is not json ${MARKER}`, "it is not JSON"],
  ["JSON with the marker as its pull request", { pr: MARKER, head_sha: "1".repeat(40), merged: true }, "its pull request is not a number"],
  ["JSON with the marker as its head", { pr: 2, head_sha: MARKER, merged: true }, "its head is not a commit id"],
];

for (const [name, body, phrase] of MARKED_RECORDS) {
  test(`merge record that is ${name}: the gate blocker starts merge record:, carries one fixed phrase and none of the file's text`, () => {
    const fx = prRepo();
    writeRecord(fx.runDir, body);
    const before = readFileSync(recordPath(fx.runDir), "utf8");
    const gh = stubGh({ prView: prView(fx) });

    const r = runPr(fx, gh, { extra: ["--execute"] });

    expectRefusal(r, "merge record:");
    const line = r.out.blockers[0];
    assert.equal(line.includes(MARKER), false, line);
    assert.equal(r.stdout.includes(MARKER) || r.stderr.includes(MARKER), false);
    const phrases = FIXED_PHRASES.filter((p) => line.includes(`(${p})`));
    assert.deepEqual(phrases, [phrase], line);
    assert.equal(readFileSync(recordPath(fx.runDir), "utf8"), before);
  });
}

// --- a run directory whose base name holds a newline -------------------------------------------------------

const hasControl = (text) => /[\u0000-\u001f\u007f-\u009f]/.test(text);

function newlineRun() {
  const dir = mkTmp("ia-nl-");
  const runDir = join(mkTmp("ia-nlrun-"), "run\nr");
  mkdirSync(runDir, { recursive: true });
  initRepo(dir);
  commitFile(dir, "README.md", "newline fixture\n");
  const head = commitAnchor(dir, runDir);
  seedFloor(runDir);
  return { dir, runDir, head };
}

test("a run directory whose name holds a newline: a conflicting merge record gives a one-line gate blocker", () => {
  const fx = newlineRun();
  writeRecord(fx.runDir, { pr: 1, head_sha: fx.head, merged: true });
  const gh = stubGh({ prView: prView(fx) });

  const r = runPr(fx, gh, { extra: ["--check-only"] });

  expectRefusal(r, "merge record:");
  assert.equal(hasControl(r.out.blockers[0]), false, JSON.stringify(r.out.blockers[0]));
  assert.ok(r.out.blockers[0].includes("run r/FAFF-1545"), r.out.blockers[0]);
});

test("a run directory whose name holds a newline: an unreadable merge record gives a one-line gate blocker", () => {
  const fx = newlineRun();
  writeRecord(fx.runDir, "{not json");
  const gh = stubGh({ prView: prView(fx) });

  const r = runPr(fx, gh, { extra: ["--check-only"] });

  expectRefusal(r, "merge record:");
  assert.equal(hasControl(r.out.blockers[0]), false, JSON.stringify(r.out.blockers[0]));
});

test("a run directory whose name holds a newline: an inherited anchor gives a one-line gate blocker", () => {
  const fx = newlineRun();
  const gh = stubGh({ prView: prView(fx), inherited: { anchorPresent: true } });

  const r = runPr(fx, gh, { extra: ["--check-only"] });

  expectRefusal(r, "inherited anchor:");
  assert.equal(hasControl(r.out.blockers[0]), false, JSON.stringify(r.out.blockers[0]));
  assert.ok(r.out.blockers[0].includes(".faff/anchors/run r/FAFF-1545"), r.out.blockers[0]);
});

// --- land-default, pull request path -----------------------------------------------------------------

test("land-default --pr: an ungoverned run reports failed with the inherited-anchor reason and merges nothing", () => {
  const fx = prRepo();
  const bare = mkTmp("ia-landbare-");
  spawnSync("git", ["init", "-q", "-b", "main", "--bare", bare]);
  mustGit(fx.dir, "remote", "add", "origin", bare);
  const gh = stubGh({ prView: prView(fx), inherited: { anchorPresent: true } });

  const r = runCli(["merge", "land-default", "--execute", "--issue", ISSUE, "--run-dir", fx.runDir, "--level", "L3", "--pr", "2"], { env: gh.env, cwd: fx.dir });

  const contract = JSON.parse(r.stdout.split("```faff-contract:delivery-outcome\n")[1].split("\n```")[0]);
  assert.equal(contract.outcome, "failed", r.stdout + r.stderr);
  assert.ok(contract.reason.startsWith("inherited anchor:"), contract.reason);
  assert.equal(gh.merged(), false);
  assert.equal(existsSync(recordPath(fx.runDir)), false);
});

test("land-default --pr: a record naming another pull request stops before the gate, and nothing merges", () => {
  const fx = prRepo();
  const bare = mkTmp("ia-landbare-");
  spawnSync("git", ["init", "-q", "-b", "main", "--bare", bare]);
  mustGit(fx.dir, "remote", "add", "origin", bare);
  writeRecord(fx.runDir, { pr: 1, head_sha: fx.head, merged: true });
  const gh = stubGh({ prView: prView(fx), inherited: { anchorPresent: true } });

  const r = runCli(["merge", "land-default", "--execute", "--issue", ISSUE, "--run-dir", fx.runDir, "--level", "L3", "--pr", "2"], { env: gh.env, cwd: fx.dir });

  assert.equal(r.code, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /land-default \(receipt\)/);
  assert.equal(gh.merged(), false);
  assert.equal(gh.inheritedReads().length, 0);
});
