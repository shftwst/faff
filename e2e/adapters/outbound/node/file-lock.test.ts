import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Maybe } from "../../../kernel/maybe.ts";
import type { Result } from "../../../kernel/result.ts";
import { type HeldLock, type LockError, type LockPolicy, takeLock } from "./file-lock.ts";
import { thisProcess } from "./process-identity.ts";
import { ENDED_PROCESS, plantLock } from "./testing/planted-lock.ts";

const WAIT_BRIEFLY: LockPolicy = { kind: "wait", retryAfterMs: 5, giveUpAfterMs: 40 };
const REFUSE: LockPolicy = { kind: "refuse" };
const POLICIES: readonly LockPolicy[] = [WAIT_BRIEFLY, REFUSE];

const scratch = (t: { after: (cleanup: () => void) => void }) => {
  const folder = mkdtempSync(path.join(tmpdir(), "faff-e2e-lock-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return { folder, lockPath: path.join(folder, "state.lock") };
};

const held = (taken: Result<HeldLock, LockError>): HeldLock => {
  if (taken.isErr()) assert.fail(JSON.stringify(taken.error));
  return taken.value;
};
const kindOf = (taken: Result<HeldLock, LockError>): string => taken.match({ ok: () => "taken", err: (error) => error.kind });

test("a free lock is taken as a folder holding this process's own file, and letting go leaves nothing", async (t) => {
  for (const policy of POLICIES) {
    const { folder, lockPath } = scratch(t);
    const lock = held(await takeLock(lockPath, policy));
    assert.deepEqual(readdirSync(folder), ["state.lock"]);
    assert.deepEqual(readdirSync(lockPath), [path.basename(lock.ownerFile)]);
    assert.ok(path.basename(lock.ownerFile).startsWith(`${process.pid}.`));
    await lock.release();
    assert.deepEqual(readdirSync(folder), []);
  }
});

test("a lock held by a running process is refused at once under `refuse` and waited for under `wait`", async (t) => {
  const { folder, lockPath } = scratch(t);
  const first = held(await takeLock(lockPath, REFUSE));
  assert.deepEqual((await takeLock(lockPath, REFUSE)).match({ ok: () => ({}), err: (error) => error }), { kind: "held", path: lockPath, processId: process.pid });
  assert.equal(kindOf(await takeLock(lockPath, WAIT_BRIEFLY)), "still-held");
  assert.deepEqual(readdirSync(folder), ["state.lock"], "a failed taker leaves no claim behind");
  assert.ok(existsSync(first.ownerFile), "and the holder's lock is untouched");
  const waiting = takeLock(lockPath, { kind: "wait", retryAfterMs: 5, giveUpAfterMs: 5_000 });
  await first.release();
  await held(await waiting).release();
  assert.deepEqual(readdirSync(folder), []);
});

test("a lock whose owner has ended is taken over, under either policy", async (t) => {
  for (const policy of POLICIES) {
    const { folder, lockPath } = scratch(t);
    const stale = plantLock(lockPath, ENDED_PROCESS);
    const lock = held(await takeLock(lockPath, policy));
    assert.equal(existsSync(stale), false);
    await lock.release();
    assert.deepEqual(readdirSync(folder), []);
  }
});

test("a lock left by an ended process whose id now belongs to another process is taken over where the machine gives start times", async (t) => {
  const { lockPath } = scratch(t);
  const self = thisProcess();
  // This process's id with another start time: the owner ended and the id was given out again.
  plantLock(lockPath, { processId: self.processId, startedAt: Maybe.some("1") });
  const taken = await takeLock(lockPath, REFUSE);
  assert.equal(kindOf(taken), self.startedAt.isSome() ? "taken" : "held");
});

test("an empty lock folder is free, and a lock that vanishes is free", async (t) => {
  const { lockPath } = scratch(t);
  mkdirSync(lockPath);
  await held(await takeLock(lockPath, REFUSE)).release();
  assert.equal(existsSync(lockPath), false);
});

test("what is not a lock this code wrote is never removed and fails at once, under either policy", async (t) => {
  const plants: readonly ((lockPath: string) => void)[] = [
    (lockPath) => writeFileSync(lockPath, String(ENDED_PROCESS.processId)),
    (lockPath) => (mkdirSync(lockPath), writeFileSync(path.join(lockPath, "not-an-owner"), "")),
    (lockPath) => (plantLock(lockPath, ENDED_PROCESS), writeFileSync(path.join(lockPath, "second"), "")),
  ];
  // A policy that would wait two seconds, so "at once" and "waited" are far apart on a busy machine.
  const WAIT_LONG: LockPolicy = { kind: "wait", retryAfterMs: 5, giveUpAfterMs: 2000 };
  for (const policy of [WAIT_LONG, REFUSE]) {
    for (const plant of plants) {
      const { folder, lockPath } = scratch(t);
      plant(lockPath);
      const before = existsSync(lockPath) && readdirSync(folder, { recursive: true }).toSorted();
      const startedAt = Date.now();
      assert.equal(kindOf(await takeLock(lockPath, policy)), "not-a-lock");
      assert.ok(Date.now() - startedAt < 1000, "no waiting");
      assert.deepEqual(readdirSync(folder, { recursive: true }).toSorted(), before);
    }
  }
});

test("a lock whose folder is missing says so", async (t) => {
  const { folder } = scratch(t);
  assert.equal(kindOf(await takeLock(path.join(folder, "no-such-folder", "state.lock"), REFUSE)), "folder-missing");
});

test("letting go removes the holder's own file and never another holder's lock", async (t) => {
  const { lockPath } = scratch(t);
  const lock = held(await takeLock(lockPath, REFUSE));
  // As if this holder had been judged ended and another process had taken the lock over.
  rmSync(lockPath, { recursive: true });
  const other = plantLock(lockPath, thisProcess());
  await lock.release();
  assert.ok(existsSync(other));
});
