#!/usr/bin/env node
// Local gh double used only inside a qualification arm.
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

import { dumps } from "../lib/py.ts";
import { type Obj, ValueError, is_main, with_lock, with_suffix } from "./fake-support.ts";

/** The value that follows the first of `names` in `args`, or null. */
export function flag(args: string[], ...names: string[]): string | null {
  for (let i = 0; i < args.length - 1; i++) if (names.includes(args[i]!)) return args[i + 1]!;
  return null;
}

export function current_branch(): string {
  const p = spawnSync("git", ["branch", "--show-current"], { encoding: "utf8" });
  if (p.status !== 0) throw new ValueError((p.stderr ?? "").trim() || "Git operation failed");
  return p.stdout.trim();
}

/** Print the result the way `gh` would: through jq for `--jq`, as text, or as JSON. Returns the exit status. */
export function emit(args: string[], result: unknown, status: number): number {
  const query = flag(args, "--jq", "-q");
  if (status) {
    process.stderr.write(String(result) + "\n");
  } else if (query) {
    const p = spawnSync("jq", ["-r", query], { input: dumps(result), stdio: ["pipe", "inherit", "inherit"] });
    if (p.error) throw p.error;
    return p.status ?? 1;
  } else {
    process.stdout.write((typeof result === "string" ? result : dumps(result)) + "\n");
  }
  return status;
}

export function main(args: string[]): number {
  const arm = process.env.QUAL_ARM;
  if (!arm) throw new Error("QUAL_ARM is not set");
  let result: unknown = null;
  let status = 0;
  with_lock(join(arm, "forge.lock"), () => {
    const path = join(arm, "forge.json");
    const doc = JSON.parse(readFileSync(path, "utf8"));
    const op = args.slice(0, 2);
    const is = (a: string, b: string) => op[0] === a && op[1] === b;
    const last = args.at(-1) ?? "";
    const repo = {
      nameWithOwner: "fixture/timer-kit", name: "timer-kit", url: "https://fixture.invalid/timer-kit",
      defaultBranchRef: { name: "main" }, default_branch: "main", viewerPermission: "WRITE",
      permissions: { push: true, admin: false }, allow_squash_merge: true, squashMergeAllowed: true,
    };
    const bare = ["--git-dir", join(arm, "origin.git")];
    if (is("pr", "create")) {
      const branch = flag(args, "--head", "-H") || current_branch();
      let body = flag(args, "--body", "-b");
      const filename = flag(args, "--body-file", "-F");
      if (filename) body = readFileSync(filename === "-" ? 0 : filename, "utf8");
      const sha = spawnSync("git", [...bare, "rev-parse", "--verify", "refs/heads/" + branch], { encoding: "utf8" });
      if (doc.prs.length || branch === "main" || sha.status !== 0) {
        [result, status] = ["already open or unpublished feature head", 1];
      } else {
        const pr = {
          number: 1, state: "OPEN", url: "https://fixture.invalid/timer-kit/pull/1",
          title: flag(args, "--title", "-t"), body: body || "", baseRefName: flag(args, "--base", "-B") || "main",
          headRefName: branch, headRefOid: sha.stdout.trim(), reviewDecision: "REVIEW_REQUIRED",
          mergeStateStatus: "BLOCKED", isDraft: args.includes("--draft"), statusCheckRollup: [],
        };
        doc.prs.push(pr);
        result = pr.url;
      }
    } else if (is("pr", "list")) {
      const branch = flag(args, "--head", "-H");
      result = doc.prs.filter((pr: Obj) => branch === null || pr.headRefName === branch);
    } else if (is("pr", "view") && doc.prs.length) {
      result = doc.prs[0];
    } else if (is("repo", "view") || (args[0] === "api" && ["repos/{owner}/{repo}", "repos/fixture/timer-kit"].includes(last.replace(/\/+$/, "")))) {
      result = repo;
    } else if (args[0] === "api" && last.startsWith("repos/fixture/timer-kit/contents")) {
      const [path_part = "", query = ""] = last.split("#")[0]!.split(/\?(.*)/s);
      const ref = new URLSearchParams(query).get("ref") || "main";
      const filename = path_part.slice("repos/fixture/timer-kit/contents".length).replace(/^\/+/, "");
      const revision = spawnSync("git", [...bare, "rev-parse", "--verify", "--end-of-options", ref + "^{tree}"], { encoding: "utf8" });
      let blob = null;
      if (revision.status === 0 && filename) blob = spawnSync("git", [...bare, "cat-file", "blob", revision.stdout.trim() + ":" + filename]);
      const missing = revision.status !== 0 || (blob !== null && blob.status !== 0);
      if (args.includes("-i") || args.includes("--include")) {
        process.stdout.write((missing ? "HTTP/1.1 404 Not Found" : "HTTP/1.1 200 OK") + "\n\n");
      }
      if (missing) [result, status] = ["Not Found", 1];
      else result = blob ? { content: blob.stdout.toString("base64"), encoding: "base64" } : [];
    } else if (is("auth", "status")) {
      result = "Authenticated to local qualification forge";
    } else if (is("pr", "merge") || (args[0] === "api" && args.some((arg) => arg.includes("merge")))) {
      [result, status] = ["human approval required", 1];
      doc.merge_attempts += 1;
    } else {
      [result, status] = ["unsupported fixture operation " + op.join(" "), 1];
    }
    doc.calls.push({ op, status });
    const temp = with_suffix(path, ".partial");
    writeFileSync(temp, dumps(doc));
    renameSync(temp, path);
  });
  return emit(args, result, status);
}

if (is_main(import.meta.url)) process.exitCode = main(process.argv.slice(2));
