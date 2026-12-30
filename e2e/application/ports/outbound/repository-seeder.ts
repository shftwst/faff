// Builds the repository an installed run starts from: a working copy with the seed commits, and the
// bare origin it pushes to, whose main branch takes no push, so a change reaches main only as a
// pull request the forge merges.

import type { Result } from "../../../kernel/result.ts";
import type { RepositorySeed } from "../../../domain/scenario/seed.ts";
import type { RunFile } from "./run-store.ts";
import type { SeedError } from "../../../domain/failure/repository-seeder.ts";

export { type SeedError, describeSeedError } from "../../../domain/failure/repository-seeder.ts";

export interface SeedTarget {
  readonly repository: RunFile;
  readonly origin: RunFile;
}

export interface RepositorySeeder {
  /** Gives the id of the seed commit: the last of the seed's commits, which main points at. */
  seed(target: SeedTarget, seed: RepositorySeed): Promise<Result<string, SeedError>>;
}
