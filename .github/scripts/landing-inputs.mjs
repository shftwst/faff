// The writer runs from the trusted workflow revision. Its CLI reads the
// committed ledger via git show and the remaining anchor files from disk.
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";

const env = process.env;
const { workflow_run: run } = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8"));
const repo = Number(env.GITHUB_REPOSITORY_ID);
const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });

function select() {
  if (run.event !== "pull_request" || run.conclusion !== "success" ||
      run.head_repository?.id !== repo || run.pull_requests?.length !== 1) return;
  const [link] = run.pull_requests;
  const sha = run.head_sha;
  const branch = run.head_branch;
  if (!Number.isSafeInteger(link.number) || link.number <= 0 ||
      link.head?.repo?.id !== repo || link.base?.repo?.id !== repo ||
      link.head.sha !== sha || link.head.ref !== branch || !/^[0-9a-f]{40}$/.test(sha)) return;
  if (git("rev-parse", "HEAD").trim() !== env.GITHUB_SHA) throw Error("Unexpected workflow checkout");

  const pr = JSON.parse(execFileSync("gh", ["api", `repos/${env.GITHUB_REPOSITORY}/pulls/${link.number}`]));
  if (pr.state !== "open" || pr.number !== link.number || pr.head?.repo?.id !== repo ||
      pr.base?.repo?.id !== repo || pr.head.sha !== sha || pr.head.ref !== branch) return;

  // No PR code, action definitions, Git attributes, symlinks or config.
  const paths = git("ls-tree", "-rz", sha, "--", ".faff/anchors").split("\0").filter(Boolean);
  const data = /^100644 blob [0-9a-f]{40}\t\.faff\/anchors\/(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*\/)+[A-Za-z0-9_-][A-Za-z0-9_.-]*\.jsonl?$/;
  if (!paths.length || !paths.every(line => data.test(line))) throw Error("Unexpected anchor tree");
  git("check-ref-format", "--branch", branch);
  git("branch", "--no-track", "--", branch, sha);
  git("restore", "--source=" + sha, "--worktree", "--", ".faff/anchors");
  appendFileSync(env.GITHUB_OUTPUT, `pr=${link.number}\n`);
  console.log(`Using committed anchor data from #${link.number} at ${sha}`);
}

select();
