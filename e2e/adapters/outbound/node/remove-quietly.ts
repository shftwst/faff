// Removes a file or folder this program made for itself (a lock, a scratch folder, a half-written
// file). A removal that fails is passed over: what is left is stale and harms nothing, and the
// outcome of the work it served must still reach the caller as a value.

import { rm } from "node:fs/promises";
import { Result } from "../../../kernel/result.ts";

export const removeQuietly = async (target: string): Promise<void> => {
  await Result.attemptAsync(() => rm(target, { recursive: true, force: true }));
};
