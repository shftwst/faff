// What the application offers a contributor or CI: run the scripted journeys against one copy of
// the plugin and say, for each, whether faff held to it.

import type { Result } from "../../../kernel/result.ts";
import { unreachable } from "../../../kernel/defect.ts";
import { type SiteError, describeSiteError } from "../../../domain/failure/journey-site.ts";
import { type ProcessError, describeProcessError } from "../../../domain/failure/process.ts";
import type { Journey } from "../../../domain/journey/journey.ts";
import type { Failure, Status, SuiteVerdict } from "../../../domain/journey/verdict.ts";
import { type BuildFixtureError, type FakePrograms, describeBuildFixtureError } from "./build-fixture.ts";
import { type TrackerCallError, describeTrackerCallError } from "./call-tracker.ts";

export interface RunJourneysRequest {
  /** The names of the journeys to run. None means all of them. */
  readonly only: readonly string[];
  /** The plugin folder under test, which holds `skills/faff/bin/faff`. */
  readonly plugin: string;
  /** The entry programs of the two fakes, and the node that runs them and faff. */
  readonly programs: FakePrograms;
  /** The PATH the journeys' programs find git and jq on. */
  readonly hostPath: string;
  /** How many journeys run at once. */
  readonly jobs: number;
  /** Leave each journey's folder in place afterwards, for a person to look at. */
  readonly keepFolders: boolean;
}

/** Why a write to the world could not be made. */
export type WorldFault =
  | { readonly kind: "site"; readonly cause: SiteError }
  | { readonly kind: "not-json"; readonly path: string }
  | { readonly kind: "bad-instant"; readonly text: string }
  | { readonly kind: "program-not-run"; readonly cause: ProcessError }
  | { readonly kind: "program-failed"; readonly code: number; readonly stderr: string }
  | { readonly kind: "tracker-refused"; readonly cause: TrackerCallError }
  | { readonly kind: "nothing-to-capture"; readonly name: string };

/** Why a journey could not be run. None of these says anything about faff. */
export type NotRun =
  | { readonly kind: "site-not-opened"; readonly cause: SiteError }
  | { readonly kind: "fixture-not-built"; readonly cause: BuildFixtureError }
  | { readonly kind: "repository-not-made"; readonly fault: WorldFault }
  | { readonly kind: "unknown-placeholder"; readonly step: string; readonly names: readonly string[] }
  | { readonly kind: "world-step-failed"; readonly step: string; readonly fault: WorldFault }
  | { readonly kind: "program-not-started"; readonly step: string; readonly cause: ProcessError }
  | { readonly kind: "fault-not-armed"; readonly step: string; readonly cause: SiteError }
  /** The step ran to its end and never came to the point where the fault was to happen. */
  | { readonly kind: "fault-not-reached"; readonly step: string }
  | { readonly kind: "evidence-unreadable"; readonly step: string; readonly cause: SiteError }
  | { readonly kind: "capture-failed"; readonly step: string; readonly name: string };

const describeWorldFault = (fault: WorldFault): string => {
  switch (fault.kind) {
    case "site":
      return describeSiteError(fault.cause);
    case "not-json":
      return `${fault.path} is not a JSON document`;
    case "bad-instant":
      return `"${fault.text}" is not an instant`;
    case "program-not-run":
      return describeProcessError(fault.cause);
    case "program-failed":
      return `the program exited with ${fault.code}: ${fault.stderr.trim()}`;
    case "tracker-refused":
      return describeTrackerCallError(fault.cause);
    case "nothing-to-capture":
      return `there was nothing to keep as {${fault.name}}`;
    default:
      return unreachable(fault, "describeWorldFault");
  }
};

export const describeNotRun = (reason: NotRun): string => {
  switch (reason.kind) {
    case "site-not-opened":
      return `its folder could not be made: ${describeSiteError(reason.cause)}`;
    case "fixture-not-built":
      return describeBuildFixtureError(reason.cause);
    case "repository-not-made":
      return `its repository could not be made: ${describeWorldFault(reason.fault)}`;
    case "unknown-placeholder":
      return `step "${reason.step}" names ${reason.names.map((name) => `{${name}}`).join(", ")}, which nothing before it gave a value`;
    case "world-step-failed":
      return `step "${reason.step}" could not change the world: ${describeWorldFault(reason.fault)}`;
    case "program-not-started":
      return `step "${reason.step}" could not start its program: ${describeProcessError(reason.cause)}`;
    case "fault-not-armed":
      return `the fault of step "${reason.step}" could not be set up: ${describeSiteError(reason.cause)}`;
    case "fault-not-reached":
      return `step "${reason.step}" never came to the point where its fault was to happen`;
    case "evidence-unreadable":
      return `what step "${reason.step}" left could not be read: ${describeSiteError(reason.cause)}`;
    case "capture-failed":
      return `step "${reason.step}" did not print the value later steps need as {${reason.name}}`;
    default:
      return unreachable(reason, "describeNotRun");
  }
};

export type JourneyOutcome =
  | { readonly kind: "held" }
  /** Every expectation of `step` that faff did not meet. The journey stopped there. */
  | { readonly kind: "broken"; readonly step: string; readonly failures: readonly Failure[] }
  | { readonly kind: "not-run"; readonly reason: NotRun };

export interface JourneyReport {
  readonly journey: Journey;
  readonly outcome: JourneyOutcome;
  readonly status: Status;
  readonly durationMs: number;
  /** Where the journey ran, when the folder was kept. */
  readonly folder: string;
}

export interface JourneysReport {
  readonly verdict: SuiteVerdict;
  /** In the catalogue's order. */
  readonly journeys: readonly JourneyReport[];
  readonly durationMs: number;
}

export type RunJourneysError = { readonly kind: "unknown-journey"; readonly names: readonly string[]; readonly known: readonly string[] };

export const describeRunJourneysError = (error: RunJourneysError): string => `no journey is named ${error.names.join(", ")}. The journeys are: ${error.known.join(", ")}`;

export interface RunJourneys {
  /** The journeys a request selects, without running any. */
  select(only: readonly string[]): Result<readonly Journey[], RunJourneysError>;
  execute(request: RunJourneysRequest): Promise<Result<JourneysReport, RunJourneysError>>;
}
