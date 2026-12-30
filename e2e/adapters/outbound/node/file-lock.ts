// A lock several programs can share: a folder that holds one file, named after the process that
// holds the lock and a random token. Node has no advisory file lock, so the lock is built from two
// operations the file system makes whole:
//
//   take      rename a private folder (already holding the owner's file) to the lock's path. This
//             succeeds only when no lock folder is there or the one there is empty.
//   take over remove the dead owner's file by its own name. A second contender that saw the same
//             dead owner removes nothing: the name is gone, and a new owner's file has another name.
//
// So a lock is identified by its owner's file name, never by the path alone, and no contender can
// remove a lock that a running process holds.
//
// The rules, the same for every user of the lock:
//   free (no folder, or an empty one)       it is taken
//   held by a running process               the `wait` policy tries again until its time is up; `refuse` fails at once
//   held by a process that has ended        the owner's file is removed and the lock is taken
//   gone while it was being looked at       it is free: tried again at once
//   not a lock this code wrote              never removed and never waited for: it fails at once and names the path,
//   (a file, or a folder holding anything   because nothing here can tell whose it is
//   but one owner's file)
//
// A lock whose owner has ended and whose process id now belongs to another process reads as held
// only where the machine cannot give a process's start time (see process-identity.ts).

import { mkdir, readdir, rename, rmdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { unreachable } from "../../../kernel/defect.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import { messageOf } from "../../../kernel/thrown.ts";
import { type ProcessIdentity, isStillRunning, thisProcess } from "./process-identity.ts";
import { codeOf } from "./system-error.ts";

export type LockPolicy =
  /** Take turns: try again every `retryAfterMs` while a running process holds the lock, for at most `giveUpAfterMs`. */
  | { readonly kind: "wait"; readonly retryAfterMs: number; readonly giveUpAfterMs: number }
  /** One holder at a time and no queue: a lock held by a running process is a refusal at once. */
  | { readonly kind: "refuse" };

export type LockError =
  | { readonly kind: "held"; readonly path: string; readonly processId: number }
  | { readonly kind: "still-held"; readonly path: string; readonly processId: number; readonly afterMs: number }
  /** What is at the path is not a lock this code wrote. */
  | { readonly kind: "not-a-lock"; readonly path: string; readonly detail: string }
  /** The folder the lock belongs in is not there. */
  | { readonly kind: "folder-missing"; readonly path: string }
  | { readonly kind: "failed"; readonly path: string; readonly detail: string };

export const describeLockError = (error: LockError): string => {
  switch (error.kind) {
    case "held":
      return `process ${error.processId} holds it`;
    case "still-held":
      return `process ${error.processId} still held it after ${error.afterMs} ms`;
    case "not-a-lock":
      return `${error.detail}; remove ${error.path} by hand once no program is using it`;
    case "folder-missing":
      return "its folder does not exist";
    case "failed":
      return error.detail;
    default:
      return unreachable(error, "describeLockError");
  }
};

export interface HeldLock {
  /** The owner's file inside the lock folder: what identifies this holding of the lock. */
  readonly ownerFile: string;
  /** Lets the lock go. It removes this holder's own file and nothing else. */
  release(): Promise<void>;
}

const OWNER_NAME = /^(\d+)\.(\d+|unknown)\.[0-9a-f-]{36}$/;

export const ownerNameOf = (owner: ProcessIdentity, token: string): string => `${owner.processId}.${owner.startedAt.unwrapOr("unknown")}.${token}`;

const ownerNamed = (name: string): Maybe<ProcessIdentity> =>
  Maybe.fromNullable(OWNER_NAME.exec(name)).map(([, processId = "", startedAt = ""]) => ({
    processId: Number(processId),
    startedAt: startedAt === "unknown" ? Maybe.nothing() : Maybe.some(startedAt),
  }));

type Seen =
  | { readonly kind: "free" }
  | { readonly kind: "owned"; readonly ownerFile: string; readonly owner: ProcessIdentity }
  | { readonly kind: "not-a-lock"; readonly detail: string };

const look = async (lockPath: string): Promise<Seen> => {
  const listed = await Result.attemptAsync(() => readdir(lockPath));
  if (listed.isErr()) {
    if (codeOf(listed.error) === "ENOENT") return { kind: "free" };
    return { kind: "not-a-lock", detail: codeOf(listed.error) === "ENOTDIR" ? "it is a file, not a lock folder" : `it could not be read (${messageOf(listed.error)})` };
  }
  const [name, ...others] = listed.value;
  if (name === undefined) return { kind: "free" };
  if (others.length > 0) return { kind: "not-a-lock", detail: `it holds ${listed.value.length} entries where a lock holds one` };
  return ownerNamed(name).match({
    some: (owner): Seen => ({ kind: "owned", ownerFile: path.join(lockPath, name), owner }),
    nothing: (): Seen => ({ kind: "not-a-lock", detail: `it holds ${name}, which names no owner` }),
  });
};

/** Removing a file or an empty folder that may already be gone. What fails here leaves nothing a later taker cannot handle. */
const removeOwn = async (ownerFile: string, lockPath: string): Promise<void> => {
  await Result.attemptAsync(() => unlink(ownerFile));
  await Result.attemptAsync(() => rmdir(lockPath));
};

/** How often a lock that keeps changing hands is tried again at once before the taker gives up. */
const MOST_TRIES_AT_ONCE = 1000;

export const takeLock = async (lockPath: string, policy: LockPolicy): Promise<Result<HeldLock, LockError>> => {
  const token = crypto.randomUUID();
  const ownerName = ownerNameOf(thisProcess(), token);
  const claim = `${lockPath}.claim.${ownerName}`;
  const prepared = await Result.attemptAsync(async () => {
    await mkdir(claim);
    await writeFile(path.join(claim, ownerName), "", { flag: "wx" });
  });
  if (prepared.isErr()) {
    await removeOwn(path.join(claim, ownerName), claim);
    return Result.err(codeOf(prepared.error) === "ENOENT" ? { kind: "folder-missing", path: lockPath } : { kind: "failed", path: lockPath, detail: messageOf(prepared.error) });
  }
  const outcome = await contend(lockPath, claim, ownerName, policy);
  if (outcome.isErr()) await removeOwn(path.join(claim, ownerName), claim);
  return outcome;
};

const contend = async (lockPath: string, claim: string, ownerName: string, policy: LockPolicy): Promise<Result<HeldLock, LockError>> => {
  const started = Date.now();
  const ownerFile = path.join(lockPath, ownerName);
  for (let triesAtOnce = 0; triesAtOnce < MOST_TRIES_AT_ONCE; triesAtOnce += 1) {
    const taken = await Result.attemptAsync(() => rename(claim, lockPath));
    if (taken.isOk()) return Result.ok({ ownerFile, release: () => removeOwn(ownerFile, lockPath) });
    const code = codeOf(taken.error);
    if (code !== "ENOTEMPTY" && code !== "EEXIST" && code !== "ENOTDIR") return Result.err({ kind: "failed", path: lockPath, detail: messageOf(taken.error) });
    const seen = await look(lockPath);
    if (seen.kind === "not-a-lock") return Result.err({ kind: "not-a-lock", path: lockPath, detail: seen.detail });
    if (seen.kind === "free") continue;
    if (!isStillRunning(seen.owner)) {
      await Result.attemptAsync(() => unlink(seen.ownerFile));
      continue;
    }
    const { processId } = seen.owner;
    if (policy.kind === "refuse") return Result.err({ kind: "held", path: lockPath, processId });
    const afterMs = Date.now() - started;
    if (afterMs > policy.giveUpAfterMs) return Result.err({ kind: "still-held", path: lockPath, processId, afterMs });
    await sleep(policy.retryAfterMs);
    triesAtOnce = 0;
  }
  return Result.err({ kind: "failed", path: lockPath, detail: `it changed hands ${MOST_TRIES_AT_ONCE} times without coming free` });
};
