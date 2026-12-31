// A git command the daily suite needed an answer from and did not get one: git could not be run,
// or it ran and refused.

import { type ProcessError, describeProcessError } from "./process.ts";

export type GitFault =
  | { readonly kind: "not-run"; readonly args: readonly string[]; readonly cause: ProcessError }
  | { readonly kind: "refused"; readonly args: readonly string[]; readonly code: number; readonly stderr: string };

export const describeGitFault = (fault: GitFault): string =>
  fault.kind === "not-run" ? `git ${fault.args.join(" ")}: ${describeProcessError(fault.cause)}` : `git ${fault.args.join(" ")} exited with ${fault.code}: ${fault.stderr.trim().slice(0, 300)}`;
