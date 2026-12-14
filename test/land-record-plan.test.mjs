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
  env.RECORD_LOG = join(dir, "calls.jsonl");
  writeFileSync(join(dir, "gh"), `#!/usr/bin/env node
const args = process.argv.slice(2).join(" ");
require("node:fs").appendFileSync(process.env.RECORD_LOG, args + "\\n");
const view = JSON.parse(process.env.RECORD_PR);
if (args.startsWith("repo view")) console.log(JSON.stringify({ nameWithOwner: "o/r" }));
else if (args.startsWith("api graphql ")) {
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
else if (args === "pr update-branch 71") process.exit(view.updateFails ? 1 : 0);
else if (args.startsWith("pr view 71 --json ")) {
  const fields = args.split(" ").at(-1).split(",");
  console.log(JSON.stringify(view, fields));
} else if (args.includes("/check-runs")) {
  const row = { head_sha: view.headRefOid, name: "unit", status: "completed", conclusion: "success" };
  console.log(JSON.stringify(args.includes("--paginate") ? row : [row]));
} else if (args.includes("/status")) console.log(JSON.stringify({ state: "success", count: 0 }));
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
      headRefOid: git("rev-parse", "HEAD"), headRefName: "work", mergeStateStatus: "CLEAN", mergeable: "MERGEABLE",
      reviewDecision: "APPROVED", ...data });
  };
  const pr = (data, code) => {
    view(data);
    return plan(["--pr", "71"], code);
  };
  const land = (data, flags = ["--json", "--loop"], code = 0) => {
    view(data);
    writeFileSync(env.RECORD_LOG, "");
    const r = run("land", "--pr", "71", "--issue", "EX-1", "--run-dir", join(dir, "run"), "--slice-secs", "10", ...flags);
    assert.equal(r.status, code, r.stderr + r.stdout);
    const calls = readFileSync(env.RECORD_LOG, "utf8").trim().split("\n").filter(Boolean);
    return { body: code === 0 ? JSON.parse(r.stdout) : null, calls };
  };
  return { dir, root, git, record, write, commit, plan, pr, run, land };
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

test("the optional landing guard shares one PR view, with no extra forge calls on the clean path", t => {
  const { git, record, write, commit, land } = fixture(t);
  record("adr", "0001", "base");
  commit("target");
  git("switch", "-qc", "work");
  write("feature", "done");
  commit("feature");
  for (const mode of ["off", "shadow", "unattended"]) {
    write(".faffrc.yaml", "graft:\n  landing:\n    autofix: " + mode + "\n");
    const extra = mode === "off" ? [] : ["--fix-checks"];
    const ordinary = land({}, ["--json", ...extra]);
    const guarded = land({}, ["--json", "--loop"]);
    assert.equal(ordinary.body.token, "ready");
    assert.equal(ordinary.calls.filter(arg => arg.startsWith("pr view")).length, 1);
    assert.equal(ordinary.calls.some(arg => arg.includes("baseRefOid")), false);
    assert.deepEqual(guarded.body, { ...ordinary.body, autofix: mode, record_plan: { token: "clear" } });
    assert.equal(guarded.calls.filter(x => x.startsWith("api graphql ")).length, 1);
    assert.ok(guarded.calls[0].includes("nameWithOwner"));
    assert.ok(!guarded.calls[0].includes("baseRefOid"));
    assert.deepEqual(guarded.calls.slice(1).sort(),
      ordinary.calls.filter(x => !x.startsWith("pr view") && !x.startsWith("repo view")).sort());
    assert.equal(guarded.calls.length, ordinary.calls.length - 1);
  }
});

test("a live collision stops before CI or fix accounting and preserves both files", t => {
  const { git, record, commit, land, pr } = fixture(t);
  record("adr", "0001", "target");
  commit("target");
  git("switch", "-qc", "work");
  record("adr", "0001", "incoming");
  const head = commit("new");
  const { body, calls } = land({}, ["--loop", "--json"]);
  assert.equal(body.token, "needs-renumber");
  assert.equal(body.head_sha, head);
  assert.equal(body.ci_state, undefined);
  assert.deepEqual(body.record_plan, pr());
  assert.deepEqual(calls.map(s => s.split(" ").slice(0, 2).join(" ")), ["api graphql"]);
  assert.equal(git("status", "--porcelain"), "");
});

test("the current target wins over the PR snapshot during standalone and loop observations", t => {
  const { git, record, commit, pr, land } = fixture(t);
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
  const { body, calls } = land(stale);
  assert.equal(body.reason, "record-check");
  assert.equal(calls.length, 1);
  const updated = land({ ...stale, mergeStateStatus: "BEHIND" });
  assert.equal(updated.body.token, "branch-updated");
  assert.equal(updated.body.base_sha, liveBase);

  git("rebase", "-q", "trunk");
  const plan = pr(stale);
  assert.equal(plan.token, "renumber");
  assert.equal(plan.actions[0].incoming, "0002-incoming.md");
  assert.equal(git("status", "--porcelain"), "");
});

test("an incomplete live ref observation never falls back to the recorded target", t => {
  const { git, write, commit, land, pr } = fixture(t);
  write("source", "before");
  commit("parent");
  git("switch", "-qc", "work");
  write("source", "after");
  commit("feature");
  for (const invalid of [{ liveBase: null }, { targetName: "wrong" }, { tipName: "wrong" }, { liveHead: "b".repeat(40) },
      { number: 70 }, { errors: [{ message: "denied" }] }]) {
    assert.equal(pr(invalid, 1).token, "blocked");
    const { body, calls } = land(invalid);
    assert.equal(body.token, "leave-for-human");
    assert.equal(body.reason, "record-check");
    assert.equal(calls.length, 1);
  }
});

test("a verified comparison handles a target absent from the clone without fetching or updating refs", t => {
  const { git, write, record, commit, land, pr } = fixture(t);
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
  const { body, calls } = land(data);
  assert.equal(body.token, "ready");
  assert.deepEqual(body.record_plan, { token: "clear" });
  assert.equal(calls.filter(x => x.includes("/compare/" + base + "..." + head)).length, 1);
  assert.equal(git("show-ref"), refs);
  assert.equal(git("status", "--porcelain"), "");
  assert.ok(!land({}).calls.some(x => x.includes("/compare/")));

  // The forge can corroborate the fork, never pick an incoming record to renumber.
  record("adr", "0002", "proposed");
  compare.head = commit("new record");
  compare.count++;
  const refusal = pr(data, 1);
  assert.equal(refusal.token, "blocked");
  assert.match(refusal.reason, /refresh the branch/);
  assert.equal(refusal.actions, undefined);
});

test("a stale or incomplete comparison cannot clear the record check or start CI", t => {
  const { git, write, commit, land, pr } = fixture(t);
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
  const { body, calls } = land({ baseRefOid: base, compare: {} });
  assert.equal(body.token, "leave-for-human");
  assert.equal(body.reason, "record-check");
  assert.equal(calls.length, 2);
  assert.ok(calls[1].includes("/compare/"));
});

test("an invalid PR view cannot green-light a merge, even for a branch without records", t => {
  const { git, write, commit, land } = fixture(t);
  write("base", "base");
  commit("target");
  git("switch", "-qc", "work");
  write("work", "done");
  commit("change");
  for (const data of [{ state: "CLOSED" }, { state: undefined }, { baseRefOid: undefined },
    { headRefOid: "f".repeat(40) }, { baseRefOid: "e".repeat(40) }]) {
    const { body, calls } = land(data);
    assert.equal(body.token, "leave-for-human");
    assert.equal(body.reason, "record-check");
    assert.ok(body.detail);
    assert.equal(body.record_plan, undefined);
    // Only a well-formed but locally missing target warrants an exact comparison.
    assert.match(calls[0], /^api graphql /);
    if (data.baseRefOid === "e".repeat(40)) {
      assert.equal(calls.length, 2);
      assert.ok(calls[1].includes("/compare/"));
    } else assert.equal(calls.length, 1);
  }
  const { body } = land({ mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" });
  assert.equal(body.token, "needs-fix");
  assert.equal(body.reason, "conflict");
  assert.equal(body.record_plan, undefined);
  for (const flags of [[], ["--json", "--dry-run"], ["--json", "--fix-checks"], ["--json", "--fix-checks", "--expect-head", "a".repeat(40)]]) {
    assert.deepEqual(land({}, ["--loop", ...flags], 2).calls, []);
  }
});

test("loop uses the config overlay, defaults unknown modes to off, and still observes when fixes are off", t => {
  const { git, write, commit, land } = fixture(t);
  write("base", "base");
  commit("target");
  git("switch", "-qc", "work");
  write("feature", "done");
  commit("done");
  for (const mode of [null, "guess"]) {
    if (mode) write(".faffrc.yaml", "graft:\n  landing:\n    autofix: " + mode + "\n");
    const { body } = land({});
    assert.equal(body.token, "ready");
    assert.equal(body.autofix, "off");
    assert.match(body.warning, mode ? /guess/ : /unset/);
  }
  write(".faffrc.local.yaml", "graft:\n  landing:\n    autofix: shadow\n");
  const { body, calls } = land({});
  assert.equal(body.token, "ready");
  assert.equal(body.autofix, "shadow");
  assert.equal(body.warning, undefined);
  assert.ok(calls.some(s => s.includes("--paginate")));
});

test("a remote update hands back the two parents before another observation on the refreshed checkout", t => {
  const { git, record, commit, land, write } = fixture(t);
  record("adr", "0001", "original");
  commit("start");
  git("switch", "-qc", "work");
  record("adr", "0002", "incoming");
  const from = commit("feature");
  git("switch", "-q", "trunk");
  record("adr", "0002", "target");
  const base = commit("other");
  git("switch", "-q", "work");
  const behind = { mergeStateStatus: "BEHIND" };
  const update = /pr update-branch/;
  const blocked = view => {
    const { body, calls } = land({ ...behind, ...view });
    assert.equal(body.token, "leave-for-human");
    assert.equal(body.reason, "record-check");
    assert.equal(calls.some(c => update.test(c)), false);
  };
  blocked({ headRefOid: "a".repeat(40) });
  blocked({ headRefName: "not-this-checkout" });
  blocked({ baseRefOid: undefined });
  write("draft", "pending edits");
  blocked({});
  git("add", "draft");
  blocked({});
  git("rm", "-q", "-f", "draft");
  const refused = land({ ...behind, updateFails: true });
  assert.equal(refused.body.reason, "rebase-conflict");
  const { body, calls } = land(behind);
  assert.equal(body.token, "branch-updated");
  assert.equal(body.head_sha, from);
  assert.equal(body.base_sha, base);
  assert.equal(body.record_plan, undefined);
  assert.equal(body.ci_state, undefined);
  assert.equal(calls.filter(c => update.test(c)).length, 1);
  assert.equal(git("rev-parse", "HEAD"), from);
  git("switch", "-qc", "server-merge");
  git("merge", "--no-ff", "-qm", "update branch", base);
  const fresh = git("rev-parse", "HEAD");
  assert.equal(git("show", "-s", "--format=%P", fresh), from + " " + base);
  git("switch", "-q", "work");
  git("merge", "--ff-only", "-q", fresh);
  const replay = land({});
  assert.equal(replay.body.head_sha, fresh);
  assert.equal(replay.body.token, "needs-renumber");
  assert.equal(replay.body.record_plan.actions[0].incoming, "0002-incoming.md");
  assert.equal(replay.calls.some(c => c.includes("check-runs")), false);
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

test("a stale checkout cannot start a conflict fix or inspect CI on a behind head", t => {
  const { git, write, commit, land } = fixture(t);
  write("base", "base");
  commit("target");
  git("switch", "-qc", "work");
  write("feature", "done");
  const feature = commit("feature");
  for (const mode of [{ mergeStateStatus: "DIRTY", mergeable: "CONFLICTING" }, { mergeStateStatus: "BEHIND" }]) {
    for (const stale of [{ headRefOid: "a".repeat(40) }, { headRefName: "other" }]) {
      const { body, calls } = land({ ...mode, ...stale });
      assert.deepEqual([body.token, body.reason], ["leave-for-human", "record-check"]);
      assert.equal(calls.length, 1);
      assert.match(calls[0], /^api graphql /);
      assert.equal(git("rev-parse", "HEAD"), feature);
    }
  }
});
