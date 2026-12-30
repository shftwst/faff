// The agent harness faff runs under, such as Claude Code or Codex. The application asks it for an
// isolated home, to install the faff plugin there, and to run one unattended session. Flags,
// settings files and the format of the session stream stay inside each harness's adapter.

import { unreachable } from "../../../kernel/defect.ts";
import type { Maybe } from "../../../kernel/maybe.ts";
import type { Result } from "../../../kernel/result.ts";
import type { LaunchPlan } from "../../../domain/installed-run/launch-plan.ts";
import type { ObservedEntry } from "../../../domain/session/session-entry.ts";
import type { ToolVocabulary } from "../../../domain/session/tool-vocabulary.ts";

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

export type HarnessError =
  | { readonly kind: "home-not-made"; readonly detail: string }
  | { readonly kind: "home-not-removed"; readonly folder: string; readonly detail: string }
  /** `said` is the end of what the harness printed. */
  | { readonly kind: "plugin-command-failed"; readonly step: "install" | "list"; readonly said: string }
  | { readonly kind: "plugin-list-unreadable"; readonly detail: string }
  /** The harness listed its plugins and faff was not among the enabled ones. `enabled` is what it did list. */
  | { readonly kind: "plugin-not-enabled"; readonly plugin: string; readonly enabled: readonly string[] }
  | { readonly kind: "session-not-started"; readonly detail: string };

export const describeHarnessError = (error: HarnessError): string => {
  switch (error.kind) {
    case "home-not-made":
      return `the harness's isolated home could not be made (${error.detail})`;
    case "home-not-removed":
      return `the harness's isolated home ${error.folder} could not be removed (${error.detail}); it may hold the session's transcript`;
    case "plugin-command-failed":
      return `Plugin administration failed at ${error.step}: ${error.said}`;
    case "plugin-list-unreadable":
      return `the harness's plugin list could not be read (${error.detail})`;
    case "plugin-not-enabled":
      return `the plugin list has no enabled ${error.plugin}; enabled: ${error.enabled.length === 0 ? "none" : error.enabled.join(", ")}`;
    case "session-not-started":
      return `the session could not be started (${error.detail})`;
    default:
      return unreachable(error, "describeHarnessError");
  }
};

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
