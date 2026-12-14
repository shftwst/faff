import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../plugin/skills/faff/bin/faff", import.meta.url));

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "faff-records-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, "working");
  mkdirSync(root);
  const env = { ...process.env, PATH: dir + ":" + process.env.PATH, GIT_ALLOW_PROTOCOL: "file" };
  const exec = (cmd, args) => spawnSync(cmd, args, { cwd: root, env, encoding: "utf8" });
  const git = (...args) => {
    const r = exec("git", args);
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  git("init", "-q", "-b", "trunk");
  git("config", "user.name", "Record test");
  git("config", "user.email", "records@example.invalid");
  git("config", "commit.gpgsign", "false");
  writeFileSync(join(dir, "gh"), `#!/usr/bin/env node
const args = process.argv.slice(2).join(" ");
const view = JSON.parse(process.env.RECORD_PR);
if (args.startsWith("api graphql ")) {
  if (!args.includes("number=71") || !args.includes("baseRef{") || !args.includes("headRef{")) process.exit(7);
  const base = Object.hasOwn(view, "liveBase") ? view.liveBase : view.baseRefOid;
  const baseRef = base ? { name: view.targetName ?? "trunk", target: { oid: base } } : null;
  const headRef = { name: view.tipName ?? view.headRefName, target: { oid: view.liveHead ?? view.headRefOid } };
  const pullRequest = { number: 71, baseRefName: "trunk", ...view, headRef, baseRef };
  console.log(JSON.stringify({ data: { repository: { nameWithOwner: "o/r", pullRequest } }, errors: view.errors }));
}
else if (args.startsWith("api repos/{owner}/{repo}/compare/")) {
  if (!args.startsWith("api repos/{owner}/{repo}/compare/" + (view.liveBase || view.baseRefOid) + "..." + view.headRefOid + " --jq ") ||
      !view.compare) process.exit(7);
  console.log(JSON.stringify(view.compare));
}
else process.exit(7);
`, { mode: 0o755 });
  const write = (file, text) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  };
  const record = (kind, id, name, path = "docs/" + kind) => {
    const body = "# " + kind.toUpperCase() + " " + id + " — " + name +
      "\n\n- **Status:** Proposed\n- **Provenance:** human\n- **Date:** 2026-12-12\n";
    write(path + "/" + id + "-" + name + ".md", body + (kind === "prdr"
      ? '- **Container:** EX-1\n- **PRD-goals:** ["traceability"]\n## Context\n## Decision\n## Scope\n## Definition of done\n' : ""));
  };
  const commit = name => {
    git("add", "--", ".");
    git("commit", "-qm", name);
    return git("rev-parse", "HEAD");
  };
  const run = (...args) => exec(process.execPath, [cli, ...args]);
  const plan = (args = ["--local", "--branch", "work", "--base", "trunk"], code = 0) => {
    const r = run("land", "record-plan", ...args);
    assert.equal(r.status, code, r.stderr + r.stdout);
    return JSON.parse(r.stdout);
  };
  const view = data => {
    env.RECORD_PR = JSON.stringify({ state: "OPEN", baseRefOid: git("rev-parse", "trunk"),
      headRefOid: git("rev-parse", "HEAD"), headRefName: "work", ...data });
  };
  const pr = (data, code) => {
    view(data);
    return plan(["--pr", "71"], code);
  };
  return { dir, root, git, record, write, commit, plan, pr, run };
}

test("a pushed, rebased PR repairs only incoming ADRs and PRDRs, never the tracking branch's copies", t => {
  const { dir, root, git, record, commit, pr, run, plan } = fixture(t);
  const kinds = ["adr", "prdr"];
  git("init", "-q", "--bare", join(dir, "origin.git"));
  git("remote", "add", "origin", join(dir, "origin.git"));
  for (const k of kinds) record(k, "0001", "first");
  commit("base");
  git("switch", "-qc", "work");
  for (const k of kinds) record(k, "0002", "incoming");
  commit("incoming");
  git("switch", "-q", "trunk");
  for (const k of kinds) record(k, "0002", "target");
  commit("concurrent");
  git("switch", "-q", "work");
  git("rebase", "-q", "trunk");
  git("push", "-qu", "origin", "work");
  assert.equal(git("diff", "--name-only", "@{u}", "HEAD"), "");
  assert.equal(plan(undefined, 1).token, "blocked");
  const result = pr();
  assert.equal(result.token, "renumber");
  assert.equal(result.head, git("rev-parse", "HEAD"));
  assert.deepEqual(result.actions.map(x => x.kind), kinds);
  assert.equal(git("status", "--porcelain"), "");
  for (const action of result.actions) {
    const k = action.kind;
    const before = readFileSync(join(root, "docs", k, "0002-target.md"), "utf8");
    assert.equal(action.incoming, "0002-incoming.md");
    assert.equal(action.ref_scope, "0002-incoming.md");
    assert.deepEqual(action.paths, ["docs/" + k + "/0002-incoming.md", "docs/" + k + "/0003-incoming.md"]);
    const repaired = run(k, "renumber", action.incoming, "--to", "next", "--ref-scope", action.ref_scope);
    assert.equal(repaired.status, 0, repaired.stderr);
    assert.equal(run(k, "validate").status, 0);
    assert.equal(readFileSync(join(root, "docs", k, "0002-target.md"), "utf8"), before);
    git("add", "--", ...action.paths);
  }
  git("commit", "-qm", "renumber");
  assert.deepEqual(pr(), { token: "clear" });
});

test("local custom target and configured active and superseded paths share one ADR number space", t => {
  const { git, write, record, commit, plan } = fixture(t);
  write(".faffrc.yaml", "tracking:\n  adr_docs_path: records/active\n  adr_superseded_docs_path: records/history\n");
  record("adr", "0001", "first", "records/active");
  record("adr", "0002", "older", "records/history");
  record("adr", "0003", "other", "records/active");
  commit("history");
  git("switch", "-qc", "work");
  record("adr", "0002", "incoming", "records/active");
  write("records/active/0001-first.md", "# ADR 0001 — first\n\nSee ADR 0002\n");
  write("records/active/notes.md", "Unrelated");
  commit("changes");
  const result = plan();
  assert.equal(result.token, "renumber");
  assert.deepEqual(result.actions, [{
    kind: "adr", incoming: "0002-incoming.md", ref_scope: "0001-first.md 0002-incoming.md",
    paths: ["records/active/0001-first.md", "records/active/0002-incoming.md", "records/active/0004-incoming.md"],
  }]);
  write("records/active/0003-other.md", "unsaved");
  assert.equal(plan(undefined, 1).token, "blocked");
  assert.equal(git("status", "--porcelain"), "M records/active/0003-other.md");
});

test("no record additions stay a no-op, target duplicates never authorise partial repairs", t => {
  const { git, write, record, commit, plan } = fixture(t);
  record("prdr", "0001", "one");
  record("prdr", "0001", "other");
  record("adr", "0001", "first");
  commit("pre-existing");
  git("switch", "-qc", "work");
  write("docs/adr/README.md", "Plain docs");
  commit("docs");
  assert.deepEqual(plan(), { token: "clear" });
  record("prdr", "0002", "new");
  record("adr", "0001", "incoming");
  commit("two kinds");
  const got = plan(undefined, 1);
  assert.equal(got.token, "blocked");
  assert.match(got.reason, /target.*PRDR 0001/);
  assert.equal(got.actions, undefined);
  assert.equal(git("status", "--porcelain"), "");
});

test("stale heads, wrong branches, missing targets and divergent bases cannot supply a repair", t => {
  const { git, record, write, commit, plan, pr, run } = fixture(t);
  record("adr", "0001", "first");
  commit("base");
  git("switch", "-qc", "work");
  record("adr", "0002", "new");
  commit("incoming");
  for (const data of [{ state: "MERGED" }, { headRefOid: "f".repeat(40) }, { baseRefOid: "bad" },
    { baseRefOid: "e".repeat(40) }]) assert.equal(pr(data, 1).token, "blocked");
  assert.equal(plan(["--local", "--branch", "trunk", "--base", "work"], 1).token, "blocked");
  git("switch", "-q", "trunk");
  write("other", "unrelated");
  commit("advance target");
  git("switch", "-q", "work");
  assert.equal(pr(undefined, 1).token, "blocked");
  for (const args of [[], ["--pr", "-1"], ["--pr", "71", "--local"], ["--base", "trunk"],
    ["--local"], ["--pr", "71", "--base", "trunk"], ["--pr", "71", "--branch", "work"]]) {
    const result = run("land", "record-plan", ...args);
    assert.equal(result.status, 2, args.join(" "));
  }
});

test("two incoming records keep one deterministic survivor, ambiguous names require a human", t => {
  const { git, record, commit, plan } = fixture(t);
  record("adr", "0001", "first");
  commit("original");
  git("switch", "-qc", "work");
  record("adr", "0002", "a");
  record("adr", "0002", "b");
  commit("conflict");
  assert.equal(plan().actions[0].incoming, "0002-b.md");
  record("adr", "0002", "c");
  commit("ambiguous");
  assert.equal(plan(undefined, 1).token, "blocked");
});

test("a target record moved into the archive cannot be mistaken for an incoming record", t => {
  const { git, write, record, commit, plan } = fixture(t);
  write(".faffrc.yaml", "tracking:\n  adr_superseded_docs_path: docs/archive\n");
  record("adr", "0001", "original");
  commit("target");
  git("switch", "-qc", "work");
  git("rm", "-q", "docs/adr/0001-original.md");
  record("adr", "0001", "original", "docs/archive");
  record("adr", "0001", "incoming");
  commit("move plus addition");
  const outcome = plan(undefined, 1);
  assert.equal(outcome.token, "blocked");
  assert.match(outcome.reason, /moved|removed/);
  assert.equal(outcome.actions, undefined);
});

test("active and archive copies with the same basename or overlapping record types never produce a selector", t => {
  const { git, write, record, commit, plan } = fixture(t);
  write(".faffrc.yaml", "tracking:\n  adr_superseded_docs_path: docs/archive\n");
  record("adr", "0001", "shared");
  commit("target");
  git("switch", "-qc", "work");
  record("adr", "0001", "shared", "docs/archive");
  commit("ambiguous selector");
  assert.equal(plan(undefined, 1).token, "blocked");
  write(".faffrc.yaml", "tracking:\n  prdr_docs_path: docs/adr\n");
  record("adr", "0001", "duplicate");
  commit("overlap");
  assert.equal(plan(undefined, 1).token, "blocked");
});

test("the next number cannot be taken by an untracked decision or leak outside the configured directory", t => {
  const { git, write, record, commit, plan } = fixture(t);
  write(".faffrc.yaml", "tracking:\n  prdr_docs_path: records/product decisions\n");
  record("prdr", "0001", "main", "records/product decisions");
  commit("target");
  git("switch", "-qc", "work");
  record("prdr", "0001", "incoming", "records/product decisions");
  commit("incoming");
  write("records/product decisions/untracked-notes.md", "Preserve these unrelated notes.");
  assert.equal(plan().actions[0].ref_scope, "0001-incoming.md");
  record("prdr", "0002", "reserved", "records/product decisions");
  assert.equal(plan(undefined, 1).token, "blocked");
});

test("ambiguous reference scope and more than one required move produce no partial plan", t => {
  const { git, record, commit, plan } = fixture(t);
  record("adr", "0001", "one");
  record("adr", "0002", "two");
  commit("target");
  git("switch", "-qc", "work");
  record("adr", "0001", "incoming name");
  commit("not expressible as one selector");
  assert.match(plan(undefined, 1).reason, /scope/);
  record("adr", "0002", "other");
  commit("two repairs");
  const result = plan(undefined, 1);
  assert.equal(result.token, "blocked");
  assert.equal(result.actions, undefined);
});

test("unrelated docs and edits to older records cannot trigger collision repair", t => {
  const { git, record, write, commit, plan } = fixture(t);
  record("adr", "0001", "first");
  record("adr", "0001", "existing");
  commit("existing collision");
  git("switch", "-qc", "work");
  write("docs/adr/0001-first.md", "# ADR 0001 — revised wording\n");
  write("docs/adr/index.md", "Index");
  commit("wording");
  git("switch", "-q", "trunk");
  write("more", "unrelated changes on the target");
  commit("later");
  git("switch", "-q", "work");
  assert.deepEqual(plan(), { token: "clear" });
});

test("a local target resolved by the merge gate works without an explicit base and preserves an untouched record", t => {
  const { git, record, commit, plan } = fixture(t);
  record("prdr", "0001", "main");
  commit("original");
  git("branch", "-m", "main");
  git("switch", "-qc", "work");
  record("prdr", "0002", "feature");
  commit("feature");
  const result = plan(["--local", "--branch", "work"]);
  assert.deepEqual(result, { token: "clear" });
  assert.equal(git("status", "--porcelain"), "");
});

test("the live target wins over the recorded PR snapshot", t => {
  const { git, record, commit, pr } = fixture(t);
  record("adr", "0001", "original");
  const snapshot = commit("base");
  git("switch", "-qc", "work");
  record("adr", "0002", "incoming");
  commit("on the original target");
  git("switch", "-q", "trunk");
  record("adr", "0002", "landed-first");
  const liveBase = commit("advance target");
  git("switch", "-q", "work");
  const stale = { baseRefOid: snapshot, liveBase };
  assert.match(pr(stale, 1).reason, /refresh the branch/);
  git("rebase", "-q", "trunk");
  const plan = pr(stale);
  assert.equal(plan.token, "renumber");
  assert.equal(plan.actions[0].incoming, "0002-incoming.md");
  assert.equal(git("status", "--porcelain"), "");
});

test("an incomplete live ref observation never falls back to the recorded target", t => {
  const { git, write, commit, pr } = fixture(t);
  write("source", "before");
  commit("parent");
  git("switch", "-qc", "work");
  write("source", "after");
  commit("feature");
  for (const invalid of [{ liveBase: null }, { targetName: "wrong" }, { tipName: "wrong" }, { liveHead: "b".repeat(40) },
      { number: 70 }, { errors: [{ message: "denied" }] }]) {
    assert.equal(pr(invalid, 1).token, "blocked");
  }
});

test("a verified comparison handles a target absent from the clone without fetching or updating refs", t => {
  const { git, write, record, commit, pr } = fixture(t);
  record("adr", "0001", "accepted");
  const fork = commit("shared history");
  git("switch", "-qc", "work");
  write("source", "the feature");
  const head = commit("feature");
  const refs = git("show-ref");
  const base = "a".repeat(40);
  const compare = { state: "diverged", base, head, fork, count: 1, behind: 2 };
  const data = { baseRefOid: fork, liveBase: base, compare };
  assert.deepEqual(pr(data), { token: "clear" });
  assert.equal(git("show-ref"), refs);
  assert.equal(git("status", "--porcelain"), "");

  // The forge can corroborate the fork, never pick an incoming record to renumber.
  record("adr", "0002", "proposed");
  compare.head = commit("new record");
  compare.count++;
  const refusal = pr(data, 1);
  assert.equal(refusal.token, "blocked");
  assert.match(refusal.reason, /refresh the branch/);
  assert.equal(refusal.actions, undefined);
});

test("a stale or incomplete comparison cannot clear the record check", t => {
  const { git, write, commit, pr } = fixture(t);
  write("source", "base");
  const fork = commit("shared");
  git("switch", "-qc", "work");
  write("source", "feature");
  const head = commit("head");
  const base = "e".repeat(40);
  git("switch", "-q", "trunk");
  write("another", "other");
  const unrelated = commit("other side");
  git("switch", "-q", "work");
  for (const invalid of [{ head: fork }, { base: head }, { state: "behind" }, { behind: 0 }, { count: 2 },
      { fork: head }, { fork: unrelated }, { fork: "9".repeat(40) }, { fork: "--all" }, { fork: null }]) {
    const compare = { state: "diverged", base, head, fork, count: 1, behind: 1, ...invalid };
    assert.equal(pr({ baseRefOid: base, compare }, 1).token, "blocked");
  }
});

test("a matching commit on another checkout cannot authorise edits, and staged work stays separate", t => {
  const { git, pr, write, record, commit } = fixture(t);
  record("adr", "0001", "settled");
  commit("base");
  git("switch", "-qc", "work");
  record("adr", "0001", "incoming");
  const head = commit("colliding number");
  assert.equal(pr().token, "renumber");
  git("switch", "-qc", "unrelated");
  assert.equal(pr(undefined, 1).token, "blocked");
  git("switch", "-q", "work");
  write("other", "unrelated change");
  git("add", "--", "other");
  const status = git("status", "--porcelain");
  const refusal = pr(undefined, 1);
  assert.equal(refusal.token, "blocked");
  assert.equal(refusal.actions, undefined);
  assert.equal(git("rev-parse", "HEAD"), head);
  assert.equal(git("status", "--porcelain"), status);
});
