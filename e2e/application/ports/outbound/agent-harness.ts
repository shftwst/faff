// The agent harness faff runs under, such as Claude Code or Codex. The application asks it for an
// isolated home, to install the faff plugin there, and to run one unattended session. Flags,
// settings files and the format of the session stream stay inside each harness's adapter.

import type { Maybe } from "../../../kernel/maybe.ts";
import type { Result } from "../../../kernel/result.ts";
import type { LaunchPlan } from "../../../domain/installed-run/launch-plan.ts";
import type { ObservedEntry } from "../../../domain/session/session-entry.ts";
import type { ToolVocabulary } from "../../../domain/session/tool-vocabulary.ts";
import type { HarnessError } from "../../../domain/failure/agent-harness.ts";

export { type HarnessError, describeHarnessError } from "../../../domain/failure/agent-harness.ts";

/** A home made for one run, so the operator's own settings, plugins and transcripts play no part and nothing of the run stays behind. */
export interface HarnessHome {
  readonly folder: string;
  /** The variables that point the harness at this home. */
  readonly environment: ReadonlyMap<string, string>;
}

export interface PluginInstallRequest {
  /** The checkout of faff to install the plugin from. */
  readonly source: string;
  readonly workingFolder: string;
  readonly environment: ReadonlyMap<string, string>;
}

export interface InstalledPlugin {
  /** The folder the harness copied the plugin into. */
  readonly installPath: string;
}

/** How the harness's process ended. */
export type SessionEnding =
  | { readonly kind: "exited"; readonly code: number }
  | { readonly kind: "timed-out"; readonly afterMs: number }
  | { readonly kind: "killed"; readonly signal: string };

/** Called with each entry as it is read, one at a time and in order. */
export type EntryObserver<ObserverError> = (observed: ObservedEntry) => Promise<Result<ObservedEntry, ObserverError>>;

/** However the session ended, the entries read up to then are kept. */
export interface SessionEnd<ObserverError> {
  readonly ending: SessionEnding;
  readonly entries: readonly ObservedEntry[];
  /** The first error the observer gave. It is not called again after one. */
  readonly observerError: Maybe<ObserverError>;
}

export interface AgentHarness {
  /** The variables that hold the harness's own credentials. They are passed to the session, kept from other programs, and swept from what the run keeps. */
  readonly credentialVariables: readonly string[];
  /** The harness's names for the tools the metrics tell apart, given the name of the tracker's server. */
  tools(trackerServer: string): ToolVocabulary;
  openHome(): Promise<Result<HarnessHome, HarnessError>>;
  closeHome(home: HarnessHome): Promise<Result<HarnessHome, HarnessError>>;
  /** Installs the faff plugin for the user of the home named in the request's environment, and checks the harness lists it as enabled. */
  installPlugin(request: PluginInstallRequest): Promise<Result<InstalledPlugin, HarnessError>>;
  launch<ObserverError>(plan: LaunchPlan, observe: EntryObserver<ObserverError>): Promise<Result<SessionEnd<ObserverError>, HarnessError>>;
}
