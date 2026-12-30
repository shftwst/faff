// FAFF-762 checks the commands our worktree fixtures need on the runner.
import { test } from "node:test";
import { toolPath, worktreeTools } from "../helpers/worktree-tools.mjs";

for (const bin of worktreeTools) {
  test(`external binary resolves on PATH: ${bin}`, () => {
    toolPath(bin);
  });
}
