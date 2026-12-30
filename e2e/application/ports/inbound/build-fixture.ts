// What the application offers a harness before a run: build the fixture the run starts from.

import type { Result } from "../../../kernel/result.ts";
import type { Mode } from "../../../domain/scenario/mode.ts";
import type { ReviewBackends } from "../../../domain/scenario/wave-config.ts";

/** The programs the fixture's files point at, as paths on this machine. */
export interface FixturePrograms {
  readonly node: string;
  /** The fake tracker's entry program. */
  readonly tracker: string;
  /** The fake forge's entry program. */
  readonly forge: string;
  /** The faff command line under test. */
  readonly faff: string;
}

/** The entry programs of the two fakes, which the fixture's files start. The faff under test is named for each fixture. */
export type FakePrograms = Omit<FixturePrograms, "faff">;

export interface BuildFixtureRequest {
  readonly mode: Mode;
  /** A folder that does not hold a fixture yet. */
  readonly runFolder: string;
  readonly programs: FixturePrograms;
  readonly review: ReviewBackends;
}

export interface BuiltFixture {
  readonly runFolder: string;
  /** The commit the repository was seeded at. */
  readonly seed: string;
  /** The folder to put at the front of the run's PATH: it holds `gh` and `faff`. */
  readonly binFolder: string;
  /** The other variables the run needs, by name. */
  readonly environment: ReadonlyMap<string, string>;
}

/** `part` names what was being built, and `detail` says what stopped it. */
export interface BuildFixtureError {
  readonly kind: "not-built";
  readonly part: "folders" | "repository" | "identity" | "tracker state" | "forge state" | "tracker server configuration" | "launchers";
  readonly detail: string;
}

export const describeBuildFixtureError = (error: BuildFixtureError): string => `the fixture's ${error.part} could not be built: ${error.detail}`;

export interface BuildFixture {
  execute(request: BuildFixtureRequest): Promise<Result<BuiltFixture, BuildFixtureError>>;
}
