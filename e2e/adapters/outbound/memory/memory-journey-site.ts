// Journey folders held in memory, for tests of the journey runner. A scripted program of a test
// writes "files" here to stand for what faff would have left.

import type { JourneySite, SiteError } from "../../../application/ports/outbound/journey-site.ts";
import type { Entry } from "../../../domain/journey/judgement.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";

export class MemoryJourneySite implements JourneySite {
  readonly entries = new Map<string, Entry>();
  /** When each path was last said to have changed, for a test to look at. */
  readonly modified = new Map<string, number>();
  readonly opened: string[] = [];
  readonly closed: string[] = [];
  /** Journeys whose folder cannot be made. */
  readonly refuses = new Set<string>();

  async open(journey: string): Promise<Result<string, SiteError>> {
    const folder = `/journeys/${journey}`;
    if (this.refuses.has(journey)) return Result.err({ kind: "not-made", path: folder, detail: "the disk is full" });
    this.opened.push(folder);
    return Result.ok(folder);
  }

  async close(folder: string): Promise<Result<string, SiteError>> {
    this.closed.push(folder);
    return Result.ok(folder);
  }

  async entry(path: string): Promise<Result<Entry, SiteError>> {
    return Result.ok(Maybe.fromNullable(this.entries.get(path)).unwrapOr({ kind: "absent" }));
  }

  async writeText(path: string, text: string): Promise<Result<string, SiteError>> {
    this.entries.set(path, { kind: "file", text });
    return Result.ok(path);
  }

  async remove(path: string): Promise<Result<string, SiteError>> {
    this.entries.delete(path);
    return Result.ok(path);
  }

  async setModifiedTime(path: string, at: number): Promise<Result<string, SiteError>> {
    this.modified.set(path, at);
    return Result.ok(path);
  }

  async replaceWithFolder(path: string): Promise<Result<string, SiteError>> {
    this.entries.set(path, { kind: "folder" });
    return Result.ok(path);
  }

  async makeUnreadable(path: string): Promise<Result<string, SiteError>> {
    return Result.err({ kind: "still-readable", path });
  }
}
