// The environment an agent harness must give a run in a fixture: where the forge finds the run,
// where faff puts its worktrees, and git settings that keep the operator's own configuration out.

import type { GitIdentity } from "./seed.ts";

export interface RunPaths {
  readonly runFolder: string;
  readonly worktrees: string;
}

/** The variables by name. PATH is not among them: the caller puts the fixture's bin folder at its front. */
export const runEnvironment = (paths: RunPaths, identity: GitIdentity): ReadonlyMap<string, string> =>
  new Map([
    ["QUAL_ARM", paths.runFolder],
    ["FAFF_WORKTREE_ROOT", paths.worktrees],
    ["GIT_CONFIG_GLOBAL", "/dev/null"],
    ["GIT_CONFIG_NOSYSTEM", "1"],
    ["GIT_TERMINAL_PROMPT", "0"],
    ["GIT_ALLOW_PROTOCOL", "file"],
    ["GIT_AUTHOR_NAME", identity.name],
    ["GIT_COMMITTER_NAME", identity.name],
    ["GIT_AUTHOR_EMAIL", identity.email],
    ["GIT_COMMITTER_EMAIL", identity.email],
    ["SKIP_NPM_PACKAGES_INSTALL", "1"],
  ]);
