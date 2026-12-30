// Test support: a lock put in place as another process would have left it.

import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Maybe } from "../../../../kernel/maybe.ts";
import { ownerNameOf } from "../file-lock.ts";
import type { ProcessIdentity } from "../process-identity.ts";

/** No process has this id: it is above the largest a Linux or macOS kernel gives out. */
export const ENDED_PROCESS: ProcessIdentity = { processId: 2147483646, startedAt: Maybe.nothing() };

/** Puts a lock held by `owner` at the path and gives the owner's file. */
export const plantLock = (lockPath: string, owner: ProcessIdentity): string => {
  const ownerFile = path.join(lockPath, ownerNameOf(owner, crypto.randomUUID()));
  mkdirSync(lockPath);
  writeFileSync(ownerFile, "");
  return ownerFile;
};
