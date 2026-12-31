// Where a journey runs: a folder of its own, made fresh for one run, and the writes and reads a
// journey makes in it besides starting programs. Every path is absolute.

import type { Result } from "../../../kernel/result.ts";
import type { SiteError } from "../../../domain/failure/journey-site.ts";
import type { Entry } from "../../../domain/journey/judgement.ts";

export { type SiteError, describeSiteError } from "../../../domain/failure/journey-site.ts";

export interface JourneySite {
  /** Makes an empty folder for one run of the journey, with `home` and `tmp` inside it, and gives its path. */
  open(journey: string): Promise<Result<string, SiteError>>;
  /** Removes the folder and everything in it. */
  close(folder: string): Promise<Result<string, SiteError>>;
  /** What is at a path: nothing, a folder, or a file with its text. */
  entry(path: string): Promise<Result<Entry, SiteError>>;
  /** Writes a file, making the folders above it. */
  writeText(path: string, text: string): Promise<Result<string, SiteError>>;
  /** Removes a file or a folder. One that is not there is not an error. */
  remove(path: string): Promise<Result<string, SiteError>>;
  /** Sets when a file or folder was last changed. `at` is milliseconds since the Unix epoch. */
  setModifiedTime(path: string, at: number): Promise<Result<string, SiteError>>;
  /** Puts an empty folder where a file was. */
  replaceWithFolder(path: string): Promise<Result<string, SiteError>>;
  /** Takes every permission off a file, and fails when this user can still read it. */
  makeUnreadable(path: string): Promise<Result<string, SiteError>>;
}
