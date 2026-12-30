// Whether a process is still running, which is how a lock file whose owner has gone is told from one that is held.

import { Result } from "../../../kernel/result.ts";
import { codeOf } from "./system-error.ts";

/** Signal 0 is sent to nothing; it only asks. EPERM means the process is there and belongs to someone else. */
export const isRunning = (processId: number): boolean => {
  const signalled = Result.attempt(() => process.kill(processId, 0));
  return signalled.isOk() || codeOf(signalled.error) === "EPERM";
};
