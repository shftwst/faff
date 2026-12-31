// Scores one finished installed run: gathers its evidence through the outbound ports, then asks the
// pure checks what that evidence shows.

import { Result } from "../../kernel/result.ts";
import { faffBuildOf } from "../../domain/evidence/faff-build.ts";
import { parseForge } from "../../domain/evidence/forge.ts";
import { parseIdentity } from "../../domain/evidence/identity.ts";
import { parseInvocation } from "../../domain/evidence/invocation.ts";
import type { RunEvidence } from "../../domain/evidence/run-evidence.ts";
import { parseTracker } from "../../domain/evidence/tracker.ts";
import type { Mode } from "../../domain/scenario/mode.ts";
import { type Scenario, builtTickets } from "../../domain/scenario/scenario.ts";
import { score } from "../../domain/scoring/check.ts";
import { installedRunChecks } from "../../domain/scoring/checks/installed-run-checks.ts";
import { soleDeliveries } from "../../domain/scoring/deliveries.ts";
import type { ScoreRun, ScoreRunError, ScoreRunRequest, ScoredRun } from "../ports/inbound/score-run.ts";
import type { BehaviourProbe } from "../ports/outbound/behaviour-probe.ts";
import type { GitRepository } from "../ports/outbound/git-repository.ts";
import type { RunStore, StoreError } from "../ports/outbound/run-store.ts";
import type { TextDigest } from "../ports/outbound/text-digest.ts";
import { GitFactsGatherer } from "./git-facts-gatherer.ts";
import { RunLayout } from "./run-layout.ts";
import { RunRecordsReader } from "./run-records-reader.ts";
import type { UntrustedCodePlacement } from "../../domain/untrusted-code/placement.ts";

export interface ScoreInstalledRunDependencies {
  readonly scenario: Scenario;
  readonly store: RunStore;
  readonly git: GitRepository;
  readonly probe: BehaviourProbe;
  readonly digest: TextDigest;
  /** Where the probe runs the code the run's agent wrote, as decided before scoring. */
  readonly untrustedCode: UntrustedCodePlacement;
}

const requestError = (runFolder: string, error: StoreError): ScoreRunError =>
  error.kind === "not-found" ? { kind: "run-folder-not-found", runFolder } : { kind: "run-folder-unreadable", runFolder, cause: error };

export class ScoreInstalledRun implements ScoreRun {
  readonly #scenario: Scenario;
  readonly #store: RunStore;
  readonly #records: RunRecordsReader;
  readonly #gitFacts: GitFactsGatherer;
  readonly #digest: TextDigest;
  readonly #untrustedCode: UntrustedCodePlacement;

  constructor(dependencies: ScoreInstalledRunDependencies) {
    this.#scenario = dependencies.scenario;
    this.#store = dependencies.store;
    this.#records = new RunRecordsReader(dependencies.store);
    this.#gitFacts = new GitFactsGatherer(dependencies.git, dependencies.probe);
    this.#digest = dependencies.digest;
    this.#untrustedCode = dependencies.untrustedCode;
    Object.freeze(this);
  }

  async execute(request: ScoreRunRequest): Promise<Result<ScoredRun, ScoreRunError>> {
    const layout = new RunLayout(request.runFolder);
    const folder = await this.#store.list(layout.root());
    if (folder.isErr()) return Result.err(requestError(request.runFolder, folder.error));
    const evidence = await this.#gather(layout, request.mode);
    return Result.ok({
      mode: request.mode,
      runFolder: request.runFolder,
      run: evidence.run.map((run) => run.name).toMaybe(),
      faff: faffBuildOf(evidence),
      score: score(installedRunChecks(this.#scenario, request.mode), evidence),
      untrustedCode: this.#untrustedCode,
    });
  }

  async #gather(layout: RunLayout, mode: Mode): Promise<RunEvidence> {
    const scenario = this.#scenario;
    const built = builtTickets(scenario, mode);
    const [invocation, identity, tracker, forge, run, specs] = await Promise.all([
      this.#records.required(layout.invocation(), parseInvocation),
      this.#records.required(layout.identity(), parseIdentity),
      this.#records.required(layout.tracker(), parseTracker),
      this.#records.required(layout.forge(), parseForge),
      this.#records.orchestratorRun(layout, scenario, built),
      this.#records.specRecords(layout, built, this.#digest),
    ]);
    const deliveries = soleDeliveries(forge, run, built);
    const git = await this.#gitFacts.gather({ repository: layout.origin(), scenario, built, identity, deliveries });
    return { invocation, identity, tracker, forge, run, specs, git };
  }
}
