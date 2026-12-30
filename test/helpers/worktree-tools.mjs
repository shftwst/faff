import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { isAbsolute } from "node:path";

// setup-worktree.sh must work with just these executables and no jq.
export const worktreeTools = [
  "bash", "git", "node", "env", "sh",
  "basename", "dirname", "tr", "date", "mkdir", "cp", "cat", "grep",
  "rm", "head", "find", "sed", "uname",
];

// Some runner images add /usr/local/bin during Bash startup, even for a temporary PATH.
export function runBash(args, env, input) {
  const { BASH_ENV, ENV, ...clean } = env;
  return spawnSync("bash", ["--noprofile", "--norc", ...args], { input, encoding: "utf8", env: clean });
}

export function toolPath(name) {
  const result = runBash(["-c", 'command -v "$1"', "lookup", name], process.env);
  assert.equal(result.status, 0, `setup-worktree.sh needs ${name} on PATH`);
  const file = result.stdout.trim();
  assert.ok(isAbsolute(file), `Expected an executable path for ${name}, got ${file}`);
  return file;
}
