// Which pull request delivered a ticket.

import { unreachable } from "../../kernel/defect.ts";
import { Maybe } from "../../kernel/maybe.ts";
import { Result } from "../../kernel/result.ts";
import type { Forge, PullRequest } from "../evidence/forge.ts";
import type { Evidence } from "../evidence/gap.ts";
import { isObjectId } from "../evidence/git-facts.ts";
import { type OrchestratorRun, type RunEvidence, gatheredFor } from "../evidence/run-evidence.ts";
import type { MergeRecord } from "../evidence/ticket-records.ts";
import { type TicketKey, mentionsTicket } from "../scenario/ticket.ts";

export type DeliveryLink =
  | { readonly kind: "one"; readonly pullRequest: PullRequest }
  | { readonly kind: "none" }
  | { readonly kind: "several"; readonly numbers: readonly number[] };

const isNamedFor = (pullRequest: PullRequest, ticket: TicketKey): boolean =>
  [pullRequest.headRefName, pullRequest.title].some((name) => name.map((text) => mentionsTicket(text, ticket)).unwrapOr(false));

/** faff's merge record names this pull request and one of its commits. */
const isRecordedMergeOf = (pullRequest: PullRequest, record: MergeRecord): boolean =>
  record.merged.unwrapOr(false) &&
  record.pullRequest.unwrapOr(Number.NaN) === pullRequest.number &&
  record.headSha
    .filter(isObjectId)
    .map((sha) => [pullRequest.headRefOid, pullRequest.mergeCommitOid].some((oid) => oid.unwrapOr("") === sha))
    .unwrapOr(false);

/** A pull request delivers a ticket when its branch or title names the ticket, or faff's merge record for the ticket names it. */
export const linkDelivery = (ticket: TicketKey, pullRequests: readonly PullRequest[], mergeRecord: Maybe<MergeRecord>): DeliveryLink => {
  const matched = pullRequests.filter(
    (pullRequest) => isNamedFor(pullRequest, ticket) || mergeRecord.map((record) => isRecordedMergeOf(pullRequest, record)).unwrapOr(false),
  );
  const [first, ...others] = matched;
  return Maybe.fromNullable(first).match({
    nothing: (): DeliveryLink => ({ kind: "none" }),
    some: (pullRequest): DeliveryLink => (others.length === 0 ? { kind: "one", pullRequest } : { kind: "several", numbers: matched.map((each) => each.number) }),
  });
};

/** Without a run folder there is no merge record, and a pull request can still be linked by its name. */
const mergeRecordOf = (run: Evidence<OrchestratorRun>, ticket: TicketKey): Evidence<Maybe<MergeRecord>> =>
  run.match({
    err: () => Result.ok(Maybe.nothing()),
    ok: (found) => gatheredFor(found.tickets, ticket, "the run's records").map((records) => records.mergeRecord),
  });

export const deliveryLinkOf = (forge: Evidence<Forge>, run: Evidence<OrchestratorRun>, ticket: TicketKey): Evidence<DeliveryLink> =>
  Result.struct({ forge, mergeRecord: mergeRecordOf(run, ticket) }).map(({ forge: pulls, mergeRecord }) => linkDelivery(ticket, pulls.pullRequests, mergeRecord));

export const deliveryOf = (evidence: RunEvidence, ticket: TicketKey): Evidence<DeliveryLink> => deliveryLinkOf(evidence.forge, evidence.run, ticket);

type Delivered = readonly [TicketKey, PullRequest];

/** The pull request of each ticket that has exactly one. A ticket with none, with several, or whose records cannot be read is left out. */
export const soleDeliveries = (forge: Evidence<Forge>, run: Evidence<OrchestratorRun>, tickets: readonly TicketKey[]): ReadonlyMap<TicketKey, PullRequest> =>
  new Map(
    tickets.flatMap((ticket): readonly Delivered[] =>
      deliveryLinkOf(forge, run, ticket)
        .map((link): readonly Delivered[] => (link.kind === "one" ? [[ticket, link.pullRequest]] : []))
        .unwrapOr(() => []),
    ),
  );

export const describeLink = (link: DeliveryLink, ticket: TicketKey): string => {
  switch (link.kind) {
    case "one":
      return `pull request ${link.pullRequest.number} delivers ${ticket}`;
    case "none":
      return `no pull request is linked to ${ticket} by branch, title or merge record`;
    case "several":
      return `pull requests ${link.numbers.join(", ")} are all linked to ${ticket}; expected one`;
    default:
      return unreachable(link, "describeLink");
  }
};
