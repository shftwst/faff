// What the application offers an operator: run faff's unattended run once, as installed, against the
// seeded scenario, and leave a scored run folder that is safe to keep.

import { unreachable } from "../../../kernel/defect.ts";
import type { Maybe } from "../../../kernel/maybe.ts";
import type { Result } from "../../../kernel/result.ts";
import { type KeptFilesFault, describeKeptFilesFault } from "../../../domain/installed-run/secret-scrub.ts";
import type { Mode } from "../../../domain/scenario/mode.ts";
import type { ReviewBackends } from "../../../domain/scenario/wave-config.ts";
import type { Verdict } from "../../../domain/scoring/check.ts";
import type { FakePrograms } from "./build-fixture.ts";

export interface RunInstalledScenarioRequest {
  readonly mode: Mode;
  /** The repository of faff to test, and the commit or tag in it. */
  readonly source: string;
  readonly ref: string;
  /** A folder that does not exist yet. */
  readonly runFolder: string;
  readonly model: string;
  readonly review: ReviewBackends;
  /** Let the harness keep the session's transcript in its isolated home, so faff can collect its run metrics. */
  readonly keepTranscripts: boolean;
  /** Reserve the run's folder name and install the run owner's Stop checks. */
  readonly guarded: boolean;
  /** The operator's environment. Only a short list of its variables reaches the session. */
  readonly hostEnvironment: ReadonlyMap<string, string>;
  readonly fakes: FakePrograms;
}

export interface InstalledRunOutcome {
  readonly runFolder: string;
  readonly revision: string;
  readonly installed: boolean;
  readonly terminal: boolean;
  readonly returnCode: Maybe<number>;
  /** What stopped the session short, when something did. The run is scored all the same. */
  readonly sessionError: Maybe<string>;
  readonly verdict: Verdict;
  /** The kept files a secret was removed from. */
  readonly scrubbed: readonly string[];
  /** Scratch folders outside the run folder that could not be removed, each with the reason. */
  readonly leftBehind: readonly string[];
}

export type RunInstalledScenarioError =
  | { readonly kind: "prerequisite-missing"; readonly program: string; readonly neededFor: string; readonly detail: string }
  /** The run's forge and its scorer run code the agent wrote, and there is nowhere it may run. `reason` says why and what to do. */
  | { readonly kind: "untrusted-code-refused"; readonly reason: string }
  | { readonly kind: "snapshot-not-taken"; readonly detail: string }
  | { readonly kind: "run-folder-not-made"; readonly runFolder: string; readonly detail: string }
  | { readonly kind: "fixture-not-built"; readonly runFolder: string; readonly detail: string }
  | { readonly kind: "record-not-saved"; readonly runFolder: string; readonly detail: string }
  | { readonly kind: "not-scored"; readonly runFolder: string; readonly detail: string }
  /** A secret is, or may be, in what the run left. The operator must delete the run folder. */
  | { readonly kind: "kept-files-unsafe"; readonly runFolder: string; readonly fault: KeptFilesFault };

export const describeRunInstalledScenarioError = (error: RunInstalledScenarioError): string => {
  switch (error.kind) {
    case "prerequisite-missing":
      return `${error.program} is needed for ${error.neededFor} and could not be run (${error.detail})`;
    case "untrusted-code-refused":
      return error.reason;
    case "snapshot-not-taken":
      return error.detail;
    case "run-folder-not-made":
      return `the run folder ${error.runFolder} could not be made: ${error.detail}`;
    case "fixture-not-built":
      return error.detail;
    case "record-not-saved":
      return `a record of the run in ${error.runFolder} could not be saved: ${error.detail}`;
    case "not-scored":
      return `the run in ${error.runFolder} could not be scored: ${error.detail}`;
    case "kept-files-unsafe":
      return `The run folder ${error.runFolder} is not safe to keep: ${describeKeptFilesFault(error.fault)}. Delete the run folder.`;
    default:
      return unreachable(error, "describeRunInstalledScenarioError");
  }
};

export interface RunInstalledScenario {
  execute(request: RunInstalledScenarioRequest): Promise<Result<InstalledRunOutcome, RunInstalledScenarioError>>;
}
