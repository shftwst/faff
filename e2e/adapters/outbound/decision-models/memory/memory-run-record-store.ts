// Run files held in memory, for tests of collecting an arm. Every record written is kept in
// order, so a test can see what was saved before and after each attempt.

import type { HeldRunFile, RunRecordStore, RunRecordStoreError } from "../../../../application/ports/outbound/run-record-store.ts";
import type { RunRecord } from "../../../../domain/decision-models/run-record.ts";
import { Maybe } from "../../../../kernel/maybe.ts";
import { Result } from "../../../../kernel/result.ts";

export class MemoryRunRecordStore implements RunRecordStore {
  readonly #records = new Map<string, RunRecord>();
  readonly #held = new Set<string>();
  readonly #writes: RunRecord[] = [];

  /** Puts a run file in place, as an earlier collection would have left it. */
  seed(path: string, record: RunRecord): void {
    this.#records.set(path, record);
  }

  recordAt(path: string): Maybe<RunRecord> {
    return Maybe.fromNullable(this.#records.get(path));
  }

  /** Every record written, oldest first. */
  writes(): readonly RunRecord[] {
    return [...this.#writes];
  }

  async holding<T>(path: string, session: (file: HeldRunFile) => Promise<T>): Promise<Result<T, RunRecordStoreError>> {
    if (this.#held.has(path)) return Result.err({ kind: "held-by-another-process", path });
    this.#held.add(path);
    try {
      return Result.ok(
        await session({
          read: async () => Result.ok(this.recordAt(path)),
          write: async (record) => {
            this.#records.set(path, record);
            this.#writes.push(record);
            return Result.ok(record);
          },
        }),
      );
    } finally {
      this.#held.delete(path);
    }
  }
}
