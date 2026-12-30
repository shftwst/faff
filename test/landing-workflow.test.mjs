import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ghRoot = fileURLToPath(new URL("../.github/", import.meta.url));
const action = readFileSync(join(ghRoot, "actions/faff-landing-comment/action.yml"), "utf8");
const workflow = readFileSync(join(ghRoot, "workflows/faff-landing-comment.yml"), "utf8");

function scratch(t) {
  const cwd = mkdtempSync(join(tmpdir(), "faff-landing-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = { PATH: cwd + ":" + process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
  return { cwd, env };
}

function fixture(t, link = false) {
  const { cwd, env } = scratch(t);
  const git = (...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
  const put = (name, text) => {
    mkdirSync(dirname(join(cwd, name)), { recursive: true });
    writeFileSync(join(cwd, name), text);
  };
  const ledger = ".faff/anchors/run-1/FAFF-4/run-ledger.json";
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Fixture");
  git("config", "user.email", "fixture@example.invalid");
  const tools = [".github/actions/faff-landing-comment/action.yml", "plugin/skills/faff/bin/faff", ".faff/config.yaml"];
  for (const name of tools) put(name, "base");
  put(ledger, "{}");
  git("add", "-f", ".");
  git("commit", "-qm", "base");
  const base = git("rev-parse", "HEAD");
  for (const name of tools) put(name, "branch");
  put(ledger, '{"level":"L3"}');
  if (link) symlinkSync("run-ledger.json", join(cwd, dirname(ledger), "alias.json"));
  git("add", "-f", ".");
  git("commit", "-qm", "PR");
  const sha = git("rev-parse", "HEAD");
  git("checkout", "--detach", "-q", base);
  const head = { repo: { id: 7 }, sha, ref: "FAFF-4/topic" };
  const pr = { number: 4, head, base: { repo: { id: 7 } }, state: "open" };
  const run = { event: "pull_request", conclusion: "success", head_repository: head.repo,
    head_sha: sha, head_branch: head.ref, pull_requests: [pr] };
  Object.assign(env, { GITHUB_SHA: base, GITHUB_EVENT_PATH: join(cwd, "event"),
    GITHUB_REPOSITORY_ID: "7", GITHUB_REPOSITORY: "sample/repo", GITHUB_OUTPUT: join(cwd, "output") });
  writeFileSync(join(cwd, "gh"), '#!/bin/sh\ntest "$*" = "api repos/sample/repo/pulls/4" || exit 9\ncat live\n', { mode: 0o755 });
  const prepare = (event = run, live = pr) => {
    put("output", "");
    put("event", JSON.stringify({ workflow_run: event }));
    put("live", JSON.stringify(live));
    const r = spawnSync(process.execPath, [join(ghRoot, "scripts/landing-inputs.mjs")], { cwd, env, encoding: "utf8" });
    return { ...r, output: readFileSync(env.GITHUB_OUTPUT, "utf8") };
  };
  return { cwd, env, prepare, git, run, pr, base, ledger, tools };
}

test("the comment action and CLI stay on the workflow commit while anchor reads see the PR", t => {
  assert.ok(workflow.includes("ref: ${{ github.sha }}"));
  assert.ok(workflow.includes("persist-credentials: false"));
  assert.ok(workflow.includes("expected-head: ${{ github.event.workflow_run.head_sha }}"));
  assert.ok(workflow.includes("if: steps.pr.outputs.pr != ''"));
  assert.ok(!workflow.includes("ref: ${{ github.event.workflow_run.head_sha }}"));
  const { cwd, prepare, git, base, ledger, tools, pr } = fixture(t);
  const r = prepare();
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.output, "pr=4\n");
  assert.equal(git("rev-parse", "HEAD"), base);
  for (const path of tools) assert.equal(readFileSync(join(cwd, path), "utf8"), "base");
  assert.equal(readFileSync(join(cwd, ledger), "utf8"), '{"level":"L3"}');
  assert.equal(git("show", pr.head.ref + ":" + ledger), '{"level":"L3"}');
});

test("only one current, successful same-repository PR can reach rendering", t => {
  const { prepare, run, pr } = fixture(t);
  for (const e of [{ event: "push" }, { conclusion: "failure" }, { head_repository: { id: 2 } },
    { pull_requests: [] }, { pull_requests: [pr, pr] }, { head_sha: "a".repeat(40) }]) {
    const r = prepare({ ...run, ...e });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.output, "");
  }
  for (const patch of [{ state: "closed" }, { head: { ...pr.head, repo: { id: 2 } } },
    { head: { ...pr.head, sha: "b".repeat(40) } }]) {
    const r = prepare(run, { ...pr, ...patch });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.output, "");
  }
});

test("links are rejected before writing the first anchor", t => {
  const { prepare, ledger, cwd } = fixture(t, true);
  const r = prepare();
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /Unexpected anchor tree/);
  assert.equal(r.output, "");
  assert.equal(readFileSync(join(cwd, ledger), "utf8"), "{}");
});

test("the real publish step skips a moved head and keeps the optional input backwards compatible", t => {
  const { cwd, env } = scratch(t);
  const step = action.split("    - name: Upsert landing comment")[1].split("      run: |\n")[1]
    .replace(/^        /gm, "").replace('${{ steps.render.outputs.body_file }}', "body");
  writeFileSync(join(cwd, "gh"), '#!/bin/sh\ncase "$*" in\n' +
    ' *--method*) echo called >> attempts ;;\n *pulls/4*) echo "$LIVE" ;;\n *issues/4/comments*) exit 0 ;;\n *) exit 9 ;; esac\n', { mode: 0o755 });
  const sha = "a".repeat(40);
  for (const [expected, live, sent] of [[sha, "", false], [sha, "b".repeat(40), false], [sha, sha, true], ["", sha, true]]) {
    writeFileSync(join(cwd, "attempts"), "");
    const r = spawnSync("bash", ["-c", step], { cwd, env: { ...env, EXPECTED_HEAD: expected, LIVE: live, PR: "4" }, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readFileSync(join(cwd, "attempts"), "utf8"), sent ? "called\n" : "");
  }
});
