// What one unattended agent session is started with. The plan names no harness: an adapter turns it
// into its own harness's command.

import type { Maybe } from "../../kernel/maybe.ts";

/** Where an agent harness may read settings from: the user's home, the project's shared settings, the project's local settings. */
export type SettingSource = "user" | "project" | "local";

/**
 * The reference driver's choice, kept. With `user` alone the session reads no project settings, so
 * it does not load the hooks `faff run open` writes into the project's settings: the only Stop hooks
 * a session has are the ones a guarded run passes in its plan.
 */
export const HOME_SETTINGS_ONLY: readonly SettingSource[] = ["user"];

/** The longest a session may run before the harness is stopped: two hours. */
export const SESSION_TIME_LIMIT_MS = 7_200_000;

/** A guarded run: the session has a known id, and these commands run each time the agent tries to stop. */
export interface StopGuard {
  readonly sessionId: string;
  /** Each command as its words. */
  readonly stopChecks: readonly (readonly string[])[];
}

export interface LaunchPlan {
  readonly prompt: string;
  readonly model: string;
  readonly workingFolder: string;
  readonly environment: ReadonlyMap<string, string>;
  /** The name the tracker's server goes by, and the file that tells a harness how to start it. */
  readonly trackerServer: string;
  readonly trackerServerConfig: string;
  readonly settingSources: readonly SettingSource[];
  /** Whether the harness may keep the session's transcript in its home, which faff reads for its run metrics. */
  readonly keepTranscripts: boolean;
  readonly guard: Maybe<StopGuard>;
  readonly timeLimitMs: number;
}
