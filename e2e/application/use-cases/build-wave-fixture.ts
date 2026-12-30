// Builds the Timer Kit fixture in a fresh run folder: the seeded repository with its origin, the
// starting states of the tracker and the forge, and the files that point an agent harness at the fakes.

import type { Result } from "../../kernel/result.ts";
import { EMPTY_FORGE_STATE, type ForgeState } from "../../domain/forge/state.ts";
import { runEnvironment } from "../../domain/scenario/run-environment.ts";
import type { Scenario } from "../../domain/scenario/scenario.ts";
import { waveConfig } from "../../domain/scenario/wave-config.ts";
import { SEED_IDENTITY, waveRepository } from "../../domain/scenario/wave-repository.ts";
import { waveTickets } from "../../domain/scenario/wave-tickets.ts";
import { timestampOf } from "../../domain/time/timestamp.ts";
import { startingTrackerState } from "../../domain/tracker/starting-state.ts";
import type { TrackerState } from "../../domain/tracker/state.ts";
import type { BuildFixture, BuildFixtureError, BuildFixtureRequest, BuiltFixture } from "../ports/inbound/build-fixture.ts";
import type { Clock } from "../ports/outbound/clock.ts";
import { type FixtureFolder, describeFolderError } from "../ports/outbound/fixture-folder.ts";
import { type RepositorySeeder, describeSeedError } from "../ports/outbound/repository-seeder.ts";
import { type StateStore, describeStateStoreError } from "../ports/outbound/state-store.ts";
import { RunLayout } from "./run-layout.ts";

export interface BuildWaveFixtureDependencies {
  readonly scenario: Scenario;
  readonly folder: FixtureFolder;
  readonly seeder: RepositorySeeder;
  readonly trackerStore: StateStore<TrackerState>;
  readonly forgeStore: StateStore<ForgeState>;
  readonly clock: Clock;
}

/** The name an agent harness knows the tracker by. */
export const TRACKER_SERVER = "qualification-tracker";

const notBuilt =
  <E>(part: BuildFixtureError["part"], describe: (error: E) => string) =>
  (error: E): BuildFixtureError => ({ kind: "not-built", part, detail: describe(error) });

export class BuildWaveFixture implements BuildFixture {
  readonly #scenario: Scenario;
  readonly #folder: FixtureFolder;
  readonly #seeder: RepositorySeeder;
  readonly #trackerStore: StateStore<TrackerState>;
  readonly #forgeStore: StateStore<ForgeState>;
  readonly #clock: Clock;

  constructor(dependencies: BuildWaveFixtureDependencies) {
    this.#scenario = dependencies.scenario;
    this.#folder = dependencies.folder;
    this.#seeder = dependencies.seeder;
    this.#trackerStore = dependencies.trackerStore;
    this.#forgeStore = dependencies.forgeStore;
    this.#clock = dependencies.clock;
    Object.freeze(this);
  }

  async execute(request: BuildFixtureRequest): Promise<Result<BuiltFixture, BuildFixtureError>> {
    const layout = new RunLayout(request.runFolder);
    const folders = await this.#folders(layout);
    const seed = await folders.andThenAsync(() => this.#repository(layout, request));
    const states = await seed.andThenAsync((commit) => this.#states(layout, request, commit));
    const pointers = await states.andThenAsync((commit) => this.#pointers(layout, request, commit));
    return pointers.map((commit) => ({
      runFolder: this.#folder.locate(layout.root()),
      seed: commit,
      binFolder: this.#folder.locate(layout.bin()),
      environment: runEnvironment({ runFolder: this.#folder.locate(layout.root()), worktrees: this.#folder.locate(layout.worktrees()) }, SEED_IDENTITY),
    }));
  }

  async #folders(layout: RunLayout): Promise<Result<string, BuildFixtureError>> {
    const bin = await this.#folder.makeFolder(layout.bin());
    const worktrees = await bin.andThenAsync(() => this.#folder.makeFolder(layout.worktrees()));
    return worktrees.map((made) => made.path).mapErr(notBuilt("folders", describeFolderError));
  }

  /** Gives the seed commit. */
  async #repository(layout: RunLayout, request: BuildFixtureRequest): Promise<Result<string, BuildFixtureError>> {
    const seed = waveRepository(request.mode, this.#scenario.mainBranch, waveConfig(request.mode, request.review));
    const seeded = await this.#seeder.seed({ repository: layout.repository(), origin: layout.origin() }, seed);
    return seeded.mapErr(notBuilt("repository", describeSeedError));
  }

  /** The record of the seed commit, which the scorer reads, and the two states the fakes start from. */
  async #states(layout: RunLayout, request: BuildFixtureRequest, seed: string): Promise<Result<string, BuildFixtureError>> {
    const identity = (await this.#folder.writeJson(layout.identity(), { seed })).mapErr(notBuilt("identity", describeFolderError));
    const tracker = await identity.andThenAsync(async () => {
      const starting = startingTrackerState(waveTickets(request.mode), this.#scenario.automationLabel, timestampOf(this.#clock.now()));
      return (await this.#trackerStore.create(layout.tracker(), starting)).mapErr(notBuilt("tracker state", describeStateStoreError));
    });
    const forge = await tracker.andThenAsync(async () => (await this.#forgeStore.create(layout.forge(), EMPTY_FORGE_STATE)).mapErr(notBuilt("forge state", describeStateStoreError)));
    return forge.map(() => seed);
  }

  /** What leads an agent harness to the fakes: the tracker as an MCP server, and `gh` and `faff` on the PATH. */
  async #pointers(layout: RunLayout, request: BuildFixtureRequest, seed: string): Promise<Result<string, BuildFixtureError>> {
    const { programs } = request;
    const server = { command: programs.node, args: [programs.tracker, "--state", this.#folder.locate(layout.tracker())] };
    const config = (await this.#folder.writeJson(layout.trackerServerConfig(), { mcpServers: { [TRACKER_SERVER]: server } })).mapErr(notBuilt("tracker server configuration", describeFolderError));
    const gh = await config.andThenAsync(async () => (await this.#folder.writeLauncher(layout.launcher("gh"), [programs.node, programs.forge])).mapErr(notBuilt("launchers", describeFolderError)));
    const faff = await gh.andThenAsync(async () => (await this.#folder.writeLauncher(layout.launcher("faff"), [programs.faff])).mapErr(notBuilt("launchers", describeFolderError)));
    return faff.map(() => seed);
  }
}
