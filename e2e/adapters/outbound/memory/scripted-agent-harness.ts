// An agent harness that installs and runs what a test scripts, for tests of the code that drives one.

import type { AgentHarness, EntryObserver, HarnessError, HarnessHome, InstalledPlugin, PluginInstallRequest, SessionEnd, SessionEnding } from "../../../application/ports/outbound/agent-harness.ts";
import type { LaunchPlan } from "../../../domain/installed-run/launch-plan.ts";
import type { ObservedEntry } from "../../../domain/session/session-entry.ts";
import type { ToolVocabulary } from "../../../domain/session/tool-vocabulary.ts";
import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";

/** What a scripted session reports before it ends. */
export interface ScriptedSession {
  readonly ending: SessionEnding;
  readonly entries: readonly ObservedEntry[];
}

export interface HarnessScript {
  readonly credentialVariables: readonly string[];
  readonly tools: ToolVocabulary;
  readonly home: Result<HarnessHome, HarnessError>;
  readonly install: (request: PluginInstallRequest) => Result<InstalledPlugin, HarnessError>;
  readonly session: (plan: LaunchPlan) => Result<ScriptedSession, HarnessError>;
  readonly closeHome: (home: HarnessHome) => Result<HarnessHome, HarnessError>;
}

export class ScriptedAgentHarness implements AgentHarness {
  readonly credentialVariables: readonly string[];
  readonly #script: HarnessScript;

  constructor(script: HarnessScript) {
    this.credentialVariables = script.credentialVariables;
    this.#script = script;
    Object.freeze(this);
  }

  tools(): ToolVocabulary {
    return this.#script.tools;
  }

  async openHome(): Promise<Result<HarnessHome, HarnessError>> {
    return this.#script.home;
  }

  async closeHome(home: HarnessHome): Promise<Result<HarnessHome, HarnessError>> {
    return this.#script.closeHome(home);
  }

  async installPlugin(request: PluginInstallRequest): Promise<Result<InstalledPlugin, HarnessError>> {
    return this.#script.install(request);
  }

  /** Hands the observer each entry in turn, and stops handing them over at its first error, as a real harness adapter does. */
  async launch<ObserverError>(plan: LaunchPlan, observe: EntryObserver<ObserverError>): Promise<Result<SessionEnd<ObserverError>, HarnessError>> {
    return this.#script.session(plan).andThenAsync(async ({ ending, entries }) => {
      let observerError: Maybe<ObserverError> = Maybe.nothing();
      for (const observed of entries) {
        if (observerError.isSome()) break;
        observerError = (await observe(observed)).match({ ok: () => observerError, err: (error) => Maybe.some(error) });
      }
      return Result.ok({ ending, entries, observerError });
    });
  }
}
