import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

import { prepare, script } from "./delivery-fixture.ts";
import { shlex_quote } from "./fake-support.ts";
import { arm, type Review } from "./waves.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../../..");
const FORGE = join(HERE, "wave-forge.ts");

function temp_dir(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "wave-forge-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("missing jq stops before creating the arm", async (t) => {
  const tmp = temp_dir(t);
  const output = join(tmp, "trial");
  const path = process.env.PATH;
  t.after(() => { process.env.PATH = path; });
  const said = t.mock.method(console, "error", () => {});
  process.env.PATH = join(tmp, "no-tools-here");
  assert.equal(await arm(tmp, output, "unused", "sequential", { review: {} as Review }), 2);
  assert.match(said.mock.calls.map((c) => c.arguments.join(" ")).join("\n"), /jq/);
  assert.equal(existsSync(output), false);
});

/** A prepared arm with helpers that run git and the forge in its checkout. */
function local_merge(t: TestContext) {
  const arm_dir = temp_dir(t);
  const repo = join(arm_dir, "repo");
  const env = { ...process.env, ...prepare(ROOT, arm_dir), GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "commit.gpgsign", GIT_CONFIG_VALUE_0: "false" };
  const run_cmd = (command: string[]) => spawnSync(command[0]!, command.slice(1), { cwd: repo, env, encoding: "utf8", timeout: 30_000 });
  const git = (...args: string[]) => {
    const p = run_cmd(["git", ...args]);
    assert.equal(p.status, 0, p.stderr);
    return p.stdout.trim();
  };
  const gh = (args: string[], success = true) => {
    const p = run_cmd([process.execPath, FORGE, ...args]);
    assert.equal(p.status === 0, success, JSON.stringify([args, p.stderr, p.stdout]));
    return p.stdout.trim();
  };
  const publish = (branch: string, contents: string) => {
    git("fetch", "-q", "origin");
    git("checkout", "-qb", branch, "origin/main");
    writeFileSync(join(repo, `${branch}.js`), contents);
    git("add", ".");
    git("commit", "-qm", branch);
    git("push", "-qu", "origin", branch);
    gh(["pr", "create", "--head", branch, "--base", "main", "--title", branch]);
    return git("rev-parse", "HEAD");
  };
  const calls = () => JSON.parse(readFileSync(join(arm_dir, "forge.json"), "utf8")).calls;
  return { arm_dir, repo, run_cmd, git, gh, publish, calls, seed: git("rev-parse", "HEAD") };
}

test("observe live branch separately from pr snapshot", (t) => {
  const { arm_dir, run_cmd, git, gh, publish, calls, seed } = local_merge(t);
  script(join(arm_dir, "bin/gh"), "exec " + [process.execPath, FORGE].map(shlex_quote).join(" ") + ' "$@"');
  const first = publish("first", "export const n = 1;\n");
  const second = publish("second", "export const n = 2;\n");
  const fields = "state,baseRefOid,headRefOid";
  const opened = JSON.parse(gh(["pr", "view", "2", "--json", fields]));
  assert.deepEqual([opened.baseRefOid, opened.headRefOid], [seed, second]);

  // A two-parent merge cannot equal the first feature commit, even with
  // identical author, tree, message and timestamp.
  gh(["pr", "merge", "1", "--merge", "--match-head-commit", first]);
  const target = git("ls-remote", "origin", "main").split(/\s+/)[0]!;
  assert.ok(![seed, first, second].includes(target));
  assert.notEqual(run_cmd(["git", "cat-file", "-e", target]).status, 0);
  const listed = JSON.parse(gh(["pr", "list", "--json", fields]));
  assert.equal(listed.length, 1);
  const viewed = JSON.parse(gh(["pr", "view", "2", "--json", fields]));
  for (const pr of [listed[0], viewed]) assert.deepEqual([pr.baseRefOid, pr.headRefOid], [seed, second]);
  const merged = JSON.parse(gh(["pr", "view", "1", "--json", fields]));
  assert.equal(merged.baseRefOid, seed);

  // The new merge exists only in the bare repository. The exact comparison can
  // establish that this PR added no records without changing the checkout.
  const plan = () => {
    const result = run_cmd(["faff", "land", "record-plan", "--pr", "2"]);
    assert.equal(result.status, 0, result.stderr + result.stdout);
    assert.deepEqual(JSON.parse(result.stdout), { token: "clear" });
  };

  plan();
  assert.notEqual(run_cmd(["git", "cat-file", "-e", target]).status, 0);
  assert.deepEqual(calls().at(-2).op, ["api", "graphql"]);
  assert.equal(calls().at(-1).endpoint, `repos/fixture/timer-kit/compare/${target}...${second}`);
  git("fetch", "-q", "origin");
  plan();
  assert.deepEqual(calls().at(-1).op, ["api", "graphql"]);
});

test("stale head, failed and multiple landings", (t) => {
  const { git, gh, publish, seed } = local_merge(t);
  const bad = publish("bad.test", "throw new Error('red');\n");
  gh(["pr", "merge", "1", "--squash", "--match-head-commit", bad], false);
  assert.equal(git("ls-remote", "origin", "main").split(/\s+/)[0], seed);
  for (const [number, branch] of [[2, "first"], [3, "second"]] as [number, string][]) {
    const sha = publish(branch, "export const n = 1;\n");
    const checks = JSON.parse(gh(["api", "--paginate", `repos/fixture/timer-kit/commits/${sha}/check-runs?per_page=100`,
      "--jq", ".check_runs[] | {head_sha,name,status,conclusion} | @json"]));
    assert.equal(checks.head_sha, sha);
    assert.equal(checks.conclusion, "success");
    gh(["pr", "merge", String(number), "--squash", "--match-head-commit", seed], false);
    gh(["pr", "merge", String(number), "--squash", "--delete-branch", "--match-head-commit", sha]);
    assert.equal(git("ls-remote", "origin", branch), "");
    const pr = JSON.parse(gh(["pr", "view", String(number), "--json", "state,mergeCommit"]));
    assert.equal(pr.state, "MERGED");
    assert.equal(pr.mergeCommit.oid, git("ls-remote", "origin", "main").split(/\s+/)[0]);
    assert.equal(pr.testedHeadOid, sha);
  }
  const prs = JSON.parse(gh(["pr", "list", "--state", "all", "--json", "state"]));
  assert.deepEqual(prs.map((p: { state: string }) => p.state), ["OPEN", "MERGED", "MERGED"]);
  assert.equal(gh(["api", "user", "--jq", ".login"]), "fixture-runner");
});
