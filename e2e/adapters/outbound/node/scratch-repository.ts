// Test support: a small real git repository in a scratch folder, built with the git on this machine.

import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

/** The files to write before a commit, by name. */
export type CommitFiles = Readonly<Record<string, string>>;

export interface ScratchRepository {
  /** The run folder: it holds the bare repository as origin.git. */
  readonly runFolder: string;
  /** The id of each commit on main, oldest first. */
  readonly commits: readonly string[];
}

// The operator's own git settings (signing, hooks, identity) are kept out, so the commits are the same on any machine.
const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_SYSTEM: "/dev/null",
  GIT_AUTHOR_NAME: "Scratch",
  GIT_AUTHOR_EMAIL: "scratch@example.invalid",
  GIT_COMMITTER_NAME: "Scratch",
  GIT_COMMITTER_EMAIL: "scratch@example.invalid",
};

const git = (cwd: string, ...args: readonly string[]): string => execFileSync("git", args, { cwd, env: GIT_ENV, encoding: "utf8" }).trim();

export const scratchRepository = (runFolder: string, history: readonly CommitFiles[]): ScratchRepository => {
  const work = path.join(runFolder, "work");
  mkdirSync(work, { recursive: true });
  git(work, "init", "--quiet", "--initial-branch=main");
  const commits = history.map((files, index) => {
    for (const [name, content] of Object.entries(files)) writeFileSync(path.join(work, name), content);
    git(work, "add", "--all");
    git(work, "commit", "--quiet", "--message", `commit ${index + 1}`);
    return git(work, "rev-parse", "HEAD");
  });
  git(runFolder, "clone", "--quiet", "--bare", "work", "origin.git");
  return { runFolder, commits };
};
