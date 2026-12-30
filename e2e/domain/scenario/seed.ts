// What a fixture is seeded with before faff runs: the tickets in the tracker and the commits in the
// repository. A scenario supplies the data; these are its shapes.

import type { TicketKey } from "./ticket.ts";

export interface SeededTicket {
  readonly key: TicketKey;
  /** The tracker's own id for the issue. Fixed, so a seeded tracker is the same on every run. */
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly blockedBy: readonly TicketKey[];
  /** Whether the ticket carries the label that opts it into automation. */
  readonly automated: boolean;
}

export interface SeedCommit {
  readonly message: string;
  /** The files written before the commit, by path. A file an earlier commit wrote is replaced. */
  readonly files: ReadonlyMap<string, string>;
}

export interface GitIdentity {
  readonly name: string;
  readonly email: string;
}

export interface RepositorySeed {
  readonly mainBranch: string;
  readonly identity: GitIdentity;
  /** The author and committer date of every seed commit, so the seed commit's id is the same on every run. */
  readonly date: string;
  /** Oldest first. The last one is the seed commit. */
  readonly commits: readonly SeedCommit[];
}
