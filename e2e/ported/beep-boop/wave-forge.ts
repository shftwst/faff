#!/usr/bin/env node
// Local gh double for installed multi-wave qualification, with tested merges into the arm's own bare main.
import { spawnSync, type SpawnSyncOptions } from "node:child_process";
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { dumps, utcNowIso } from "../lib/py.ts";
import * as delivery_forge from "./delivery-forge.ts";
import { type Obj, ValueError, is_main, message, with_lock, with_suffix } from "./fake-support.ts";

export const SLUG = "fixture/timer-kit";
export const URL = "https://fixture.invalid/" + SLUG;
export const CHECK = "unit";
export const flag = delivery_forge.flag;

export function now(): string {
  return utcNowIso();
}

export function git(arm: string, args: string[], input?: string): string {
  const p = spawnSync("git", ["--git-dir", join(arm, "origin.git"), ...args], { encoding: "utf8", input, timeout: 30_000 });
  if (p.error) throw new ValueError(message(p.error));
  if (p.status !== 0) throw new ValueError(p.stderr.trim() || "Git operation failed");
  return p.stdout.trim();
}

export function head(arm: string, branch: string): string {
  return git(arm, ["rev-parse", "--verify", "--end-of-options", "refs/heads/" + branch + "^{commit}"]);
}

function checked(command: string[], options: SpawnSyncOptions): void {
  const p = spawnSync(command[0]!, command.slice(1), options);
  if (p.error) throw new ValueError(`Command '${command.join(" ")}' failed: ${message(p.error)}`);
  if (p.status !== 0) throw new ValueError(`Command '${command.join(" ")}' returned non-zero exit status ${p.status}.`);
}

/** Run the fixture's tests at `sha` once and remember the result as that commit's check run. */
export function test_revision(arm: string, doc: Obj, sha: string): Obj {
  const results: Obj = (doc.checks ??= {});
  if (!Object.hasOwn(results, sha)) {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => ["PATH", "LANG", "LC_ALL", "TMPDIR"].includes(k)));
    const tmp = mkdtempSync(join(tmpdir(), "wave-forge-"));
    try {
      checked(["git", "clone", "--quiet", "--no-checkout", join(arm, "origin.git"), tmp], { stdio: "pipe", timeout: 30_000 });
      // The proposed merge commit can still be unreachable from published refs.
      checked(["git", "-C", tmp, "fetch", "-q", "origin", sha], { stdio: "pipe", timeout: 30_000 });
      checked(["git", "-C", tmp, "checkout", "-q", "--detach", sha], { stdio: ["ignore", "inherit", "inherit"], timeout: 30_000 });
      const test = spawnSync("node", ["--test"], { cwd: tmp, env, encoding: "utf8", timeout: 60_000 });
      if (test.error) throw new ValueError(`Command 'node --test' failed: ${message(test.error)}`);
      const passed = test.status === 0 && /^# pass [1-9][0-9]*$/m.test(test.stdout);
      results[sha] = { head_sha: sha, name: CHECK, status: "completed", conclusion: passed ? "success" : "failure", completed_at: now() };
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }
  return results[sha];
}

export function refresh(arm: string, doc: Obj, pr: Obj): Obj {
  if (pr.state === "OPEN") {
    pr.headRefOid = head(arm, pr.headRefName);
    const check = test_revision(arm, doc, pr.headRefOid);
    pr.testedHeadOid = check.head_sha;
    pr.statusCheckRollup = [{ __typename: "CheckRun", name: CHECK, status: "COMPLETED", conclusion: check.conclusion.toUpperCase() }];
    pr.mergeStateStatus = check.conclusion === "success" && !pr.isDraft ? "CLEAN" : "BLOCKED";
  }
  return pr;
}

export function select(arm: string, doc: Obj, args: string[]): Obj {
  const value = args.length > 2 && !args[2]!.startsWith("-") ? args[2]! : delivery_forge.current_branch();
  for (const pr of [...doc.prs].reverse()) {
    if (value === pr.url || value === String(pr.number) || value === pr.headRefName) return refresh(arm, doc, pr);
  }
  throw new ValueError("no pull request found");
}

export function merge(arm: string, doc: Obj, args: string[], pr: Obj): Obj {
  doc.merge_attempts += 1;
  const sha = pr.headRefOid;
  if (pr.state !== "OPEN" || pr.isDraft || pr.mergeStateStatus !== "CLEAN") throw new ValueError("PR is closed, draft, or has failing checks");
  if (flag(args, "--match-head-commit") !== sha) throw new ValueError("expected published feature head (--match-head-commit)");
  const base = head(arm, "main");
  const tree = git(arm, ["merge-tree", "--write-tree", base, sha]).split("\n")[0]!;
  const commit = ["commit-tree", tree, "-p", base];
  if (!args.includes("--squash")) commit.push("-p", sha);
  const merged = git(arm, commit, pr.title + "\n");
  if (test_revision(arm, doc, merged).conclusion !== "success") throw new ValueError("combined tree fails tests");
  if (head(arm, pr.headRefName) !== sha) throw new ValueError("head changed while checking merge");
  const updates = ["start", `update refs/heads/main ${merged} ${base}`];
  updates.push(`${args.includes("--delete-branch") ? "delete" : "verify"} refs/heads/${pr.headRefName} ${sha}`);
  git(arm, ["update-ref", "--stdin"], [...updates, "prepare", "commit", ""].join("\n"));
  Object.assign(pr, { state: "MERGED", mergedAt: now(), mergeCommit: { oid: merged }, baseBeforeMerge: base });
  return { merged: true, sha: merged, head_sha: sha, number: pr.number };
}

export function operate(arm: string, doc: Obj, args: string[], endpoint: string): unknown {
  const is = (a: string, b: string) => args[0] === a && args[1] === b;
  if (is("repo", "view") || ["repos/" + SLUG, "repos/{owner}/{repo}"].includes(endpoint)) {
    return {
      nameWithOwner: SLUG, name: "timer-kit", owner: { login: "fixture" }, url: URL,
      defaultBranchRef: { name: "main" }, default_branch: "main", viewerPermission: "ADMIN",
      permissions: { push: true, admin: true }, allow_squash_merge: true, allow_merge_commit: true,
      squashMergeAllowed: true, mergeCommitAllowed: true, isPrivate: true,
    };
  }
  if (is("api", "graphql")) {
    const query = args.find((a) => a.startsWith("query=query FaffLanding(")) ?? "";
    const number = (args.find((a) => a.startsWith("number=")) ?? "number=").slice(7);
    if (!/^\d+$/.test(number) || !["baseRef{", "headRef{"].every((field) => query.includes(field))) {
      throw new ValueError("expected the landing ref query");
    }
    const pr = select(arm, doc, ["pr", "view", number]);
    // The stored PR target can lag the branch. Resolve the live tip at observation time.
    const base = pr.baseRefName;
    const view = {
      ...pr, baseRef: { name: base, target: { oid: head(arm, base) } },
      headRef: pr.state === "OPEN" ? { name: pr.headRefName, target: { oid: pr.headRefOid } } : null,
    };
    return { data: { repository: { nameWithOwner: SLUG, pullRequest: view } } };
  }
  const compare = /^repos\/fixture\/timer-kit\/compare\/([a-f0-9]{40})\.\.\.([a-f0-9]{40})$/.exec(endpoint);
  if (compare) {
    const [, base, tip] = compare as unknown as [string, string, string];
    const fork = git(arm, ["merge-base", base, tip]);
    const [behind, ahead] = git(arm, ["rev-list", "--left-right", "--count", base + "..." + tip]).split(/\s+/).map(Number) as [number, number];
    const commits = git(arm, ["rev-list", "--reverse", base + ".." + tip]).split("\n").filter(Boolean);
    return {
      status: behind && ahead ? "diverged" : behind ? "behind" : ahead ? "ahead" : "identical",
      base_commit: { sha: base }, merge_base_commit: { sha: fork }, ahead_by: ahead, behind_by: behind,
      commits: commits.map((oid) => ({ sha: oid })),
    };
  }
  if (endpoint === "user") return { login: "fixture-runner", id: 1, type: "User" };
  if (endpoint === `repos/${SLUG}/rules/branches/main`) {
    return [
      { type: "pull_request", parameters: { required_approving_review_count: 0, require_code_owner_review: false } },
      { type: "required_status_checks", parameters: { required_status_checks: [{ context: CHECK }] } },
    ];
  }
  const match = /^repos\/fixture\/timer-kit\/commits\/([a-f0-9]{40})\/(status|check-runs)$/.exec(endpoint);
  if (match) {
    if (match[2] === "status") return { state: "pending", statuses: [] };
    return { total_count: 1, check_runs: [test_revision(arm, doc, match[1]!)] };
  }
  if (is("pr", "create")) {
    const branch = flag(args, "--head", "-H") || delivery_forge.current_branch();
    const base = flag(args, "--base", "-B") || "main";
    if (branch === base || base !== "main") throw new ValueError("base must be main; head must be a published feature branch");
    if (doc.prs.some((p: Obj) => p.headRefName === branch && p.state === "OPEN")) throw new ValueError("PR already exists for head");
    const sha = head(arm, branch);
    let body = flag(args, "--body", "-b") || "";
    const fname = flag(args, "--body-file", "-F");
    if (fname) body = readFileSync(fname === "-" ? 0 : fname, "utf8");
    const number = doc.prs.length + 1;
    const pr = {
      number, url: `${URL}/pull/${number}`, baseRefName: base, headRefName: branch,
      baseRefOid: head(arm, base),
      headRefOid: sha, title: flag(args, "--title", "-t") || branch, body, state: "OPEN",
      author: { login: "fixture-runner" }, createdAt: now(), mergedAt: null, mergeCommit: null,
      reviewDecision: "", isDraft: args.includes("--draft"), mergeable: "MERGEABLE",
    };
    doc.prs.push(refresh(arm, doc, pr));
    return pr.url;
  }
  if (is("pr", "list")) {
    const state = (flag(args, "--state", "-s") || "open").toUpperCase();
    const branch = flag(args, "--head", "-H");
    const base = flag(args, "--base", "-B");
    return doc.prs
      .filter((pr: Obj) => (!branch || pr.headRefName === branch) && (!base || base === pr.baseRefName)
        && (state === "ALL" || state === pr.state || (state === "CLOSED" && pr.state === "MERGED")))
      .map((pr: Obj) => refresh(arm, doc, pr));
  }
  if (args[0] === "pr" && ["view", "merge", "checks", "ready"].includes(args[1]!)) {
    const pr = select(arm, doc, args);
    if (args[1] === "view") return pr;
    if (args[1] === "merge") return merge(arm, doc, args, pr);
    if (args[1] === "ready") {
      pr.isDraft = false;
      return refresh(arm, doc, pr);
    }
    const check = pr.statusCheckRollup[0];
    if (args.includes("--json")) return [{ name: CHECK, state: check.conclusion, bucket: check.conclusion === "SUCCESS" ? "pass" : "fail" }];
    if (check.conclusion !== "SUCCESS") throw new ValueError("unit\tfail\t0s");
    return "unit\tpass\t0s";
  }
  throw new ValueError("unsupported qualification forge operation " + args.slice(0, 3).join(" "));
}

export function main(args: string[]): number {
  if (!process.env.QUAL_ARM) throw new Error("QUAL_ARM is not set");
  const arm = resolve(process.env.QUAL_ARM);
  const raw = args.slice(1).find((x) => x.startsWith("repos/") || x.startsWith("/repos/") || x === "user") ?? "";
  const bare = raw.replace(/^\/+/, "");
  const endpoint = bare.split(/[?#]/)[0]!.replace(/\/+$/, "").replace("{owner}/{repo}", SLUG);
  if ((args[0] === "api" && endpoint.startsWith(`repos/${SLUG}/contents`)) || (args[0] === "auth" && args[1] === "status")) {
    // The one-arm forge implements these read operations with the real bare Git tree.
    let forwarded = args;
    if (raw) forwarded = [...args.filter((a) => a !== raw).map((a) => (a === "-I" ? "-i" : a)), bare.replace("{owner}/{repo}", SLUG)];
    return delivery_forge.main(forwarded);
  }
  let result: unknown;
  let status = 0;
  with_lock(join(arm, "forge.lock"), () => {
    const path = join(arm, "forge.json");
    const doc = JSON.parse(readFileSync(path, "utf8"));
    try {
      result = operate(arm, doc, args, endpoint);
    } catch (err) {
      [result, status] = [message(err), 1];
    }
    const receipt: Obj = { op: args.slice(0, 2), status, at: now() };
    if (endpoint) receipt.endpoint = endpoint;
    if (status) receipt.error = result;
    if (args[0] === "pr" && args[1] === "merge" && !status) receipt.result = result;
    doc.calls.push(receipt);
    const temp = with_suffix(path, ".partial");
    writeFileSync(temp, dumps(doc));
    renameSync(temp, path);
  });
  return delivery_forge.emit(args, result, status);
}

if (is_main(import.meta.url)) process.exitCode = main(process.argv.slice(2));
