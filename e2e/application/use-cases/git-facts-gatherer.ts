// Establishes the facts about the run's git repository that the checks read: what is on main, and
// which revisions have which ticket's behaviour.

import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import type { PullRequest } from "../../domain/evidence/forge.ts";
import type { Evidence, EvidenceGap, Obstacle } from "../../domain/evidence/gap.ts";
import { type BehaviourObservation, type DeliveryFacts, type GitFacts, isObjectId } from "../../domain/evidence/git-facts.ts";
import type { Identity } from "../../domain/evidence/identity.ts";
import { type Scenario, behaviourOf } from "../../domain/scenario/scenario.ts";
import type { TicketKey } from "../../domain/scenario/ticket.ts";
import type { BehaviourProbe } from "../ports/outbound/behaviour-probe.ts";
import type { GitRepository } from "../ports/outbound/git-repository.ts";
import type { RunFile } from "../ports/outbound/run-store.ts";
import { everyTicket } from "./every-ticket.ts";

export interface GitFactsRequest {
  readonly repository: RunFile;
  readonly scenario: Scenario;
  readonly built: readonly TicketKey[];
  readonly identity: Evidence<Identity>;
  /** The pull request that delivered each ticket, for the tickets that have exactly one. */
  readonly deliveries: ReadonlyMap<TicketKey, PullRequest>;
}

const notEstablished = (fact: string, obstacle: Obstacle): EvidenceGap => ({ kind: "not-established", fact, obstacle });
const notRecorded = (fact: string, reason: string): EvidenceGap => notEstablished(fact, { kind: "not-recorded", reason });

/** A commit id that is safe to hand to git, or the gap that says where one was expected. */
const commitId = (candidate: Maybe<string>, what: string): Evidence<string> =>
  candidate.filter(isObjectId).toResult(() => notRecorded(what, "no commit id is recorded"));

export class GitFactsGatherer {
  readonly #git: GitRepository;
  readonly #probe: BehaviourProbe;

  constructor(git: GitRepository, probe: BehaviourProbe) {
    this.#git = git;
    this.#probe = probe;
    Object.freeze(this);
  }

  async gather(request: GitFactsRequest): Promise<GitFacts> {
    const { repository, scenario, built, deliveries } = request;
    const mainTip = await this.#mainTip(repository, scenario);
    const seed = request.identity.andThen((identity) => commitId(identity.seed, "the seed commit"));
    const firstDelivery = Maybe.fromNullable(deliveries.get(scenario.tickets.first));
    const firstHead = commitId(firstDelivery.andThen((pullRequest) => pullRequest.headRefOid), `the head of ${scenario.tickets.first}'s pull request`);
    return {
      deliveries: await everyTicket([...deliveries.keys()], (ticket) => this.#deliveryFacts(request, ticket)),
      behaviourAtMain: await everyTicket(built, (ticket) => this.#behaviourAt(request, mainTip, ticket)),
      seedIsCommit: await seed.andThenAsync((id) => this.#isCommit(repository, id)),
      behaviourAtSeed: await everyTicket(built, (ticket) => this.#behaviourAt(request, seed, ticket)),
      followUpBehaviourAtFirstHead: await this.#behaviourAt(request, firstHead, scenario.tickets.followUp),
    };
  }

  async #deliveryFacts(request: GitFactsRequest, ticket: TicketKey): Promise<DeliveryFacts> {
    const delivery = Maybe.fromNullable(request.deliveries.get(ticket));
    const head = commitId(delivery.andThen((pullRequest) => pullRequest.headRefOid), `the head of ${ticket}'s pull request`);
    const merge = commitId(delivery.andThen((pullRequest) => pullRequest.mergeCommitOid), `the merge commit of ${ticket}'s pull request`);
    return {
      mergeIsOnMain: await merge.andThenAsync((id) => this.#isOnMain(request, id)),
      behaviourAtHead: await this.#behaviourAt(request, head, ticket),
      behaviourAtMerge: await this.#behaviourAt(request, merge, ticket),
    };
  }

  async #mainTip(repository: RunFile, scenario: Scenario): Promise<Evidence<string>> {
    const what = `the tip of ${scenario.mainBranch}`;
    const resolved = await this.#git.resolveRef(repository, `refs/heads/${scenario.mainBranch}`);
    return resolved
      .mapErr((cause) => notEstablished(what, { kind: "git-failed", cause }))
      .andThen((tip) => tip.toResult(() => notRecorded(what, "origin.git has no such branch")));
  }

  async #isCommit(repository: RunFile, id: string): Promise<Evidence<boolean>> {
    const answer = await this.#git.isCommit(repository, id);
    return answer.mapErr((cause) => notEstablished(`whether ${id} is a commit`, { kind: "git-failed", cause }));
  }

  async #isOnMain(request: GitFactsRequest, id: string): Promise<Evidence<boolean>> {
    const main = `refs/heads/${request.scenario.mainBranch}`;
    const answer = await this.#git.isAncestor(request.repository, id, main);
    return answer.mapErr((cause) => notEstablished(`whether ${id} is on ${request.scenario.mainBranch}`, { kind: "git-failed", cause }));
  }

  async #behaviourAt(request: GitFactsRequest, revision: Evidence<string>, ticket: TicketKey): Promise<Evidence<BehaviourObservation>> {
    const what = `${ticket}'s behaviour`;
    const behaviour = behaviourOf(request.scenario, ticket).toResult(() => notRecorded(what, "the scenario defines no behaviour for this ticket"));
    return Result.struct({ revision, behaviour }).andThenAsync(async (known) => {
      const observed = await this.#probe.observe(request.repository, known.revision, known.behaviour);
      return observed.mapErr((cause) => notEstablished(`${what} at ${known.revision}`, { kind: "probe-failed", cause }));
    });
  }
}
