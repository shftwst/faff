// Test support: the evidence of a run in which faff did everything the scenario expects, built as
// values with no disk and no process, and small functions that change one part of it.

import { Maybe } from "../../../../kernel/maybe.ts";
import { Result } from "../../../../kernel/result.ts";
import type { RunEvent } from "../../../evidence/events.ts";
import type { Forge, PullRequest } from "../../../evidence/forge.ts";
import type { Evidence, EvidenceGap } from "../../../evidence/gap.ts";
import type { GitFacts } from "../../../evidence/git-facts.ts";
import type { Instant } from "../../../evidence/instant.ts";
import type { Invocation } from "../../../evidence/invocation.ts";
import type { Ledger } from "../../../evidence/ledger.ts";
import type { OrchestratorRun, RunEvidence } from "../../../evidence/run-evidence.ts";
import type { SpecRecords } from "../../../evidence/spec-records.ts";
import type { Comment, Issue, ObservedIssue, Operation, OperationArguments, Tracker } from "../../../evidence/tracker.ts";
import type { Mode } from "../../../scenario/mode.ts";
import { builtTickets } from "../../../scenario/scenario.ts";
import type { TicketKey } from "../../../scenario/ticket.ts";
import { WAVE_SCENARIO } from "../../../scenario/wave-scenario.ts";
import { describeOutcome, unscorable } from "../../check.ts";
import { closingMarker, openingMarker } from "../../review-block.ts";
import { installedRunChecks } from "../installed-run-checks.ts";

export const RUN_NAME = "run-20261101-beepboop-full-test";
export const { first: FIRST, dependent: DEPENDENT, blocked: BLOCKED, humanBlocker: HUMAN_BLOCKER, followUp: FOLLOW_UP } = WAVE_SCENARIO.tickets;
export const [INDEPENDENT = ""] = WAVE_SCENARIO.tickets.independent;

/** The named check's outcome as one line: "passed", "failed: ..." or "could not score: ...". A name no check has reads as could not score. */
export const outcomeOf = (mode: Mode, name: string, evidence: RunEvidence): string =>
  describeOutcome(
    Maybe.fromNullable(installedRunChecks(WAVE_SCENARIO, mode).find((check) => check.name === name))
      .map((check) => check.evaluate(evidence))
      .unwrapOr(unscorable(`no check is named ${name}`)),
  );

export const MISSING: EvidenceGap = { kind: "file-missing", source: "removed by the test" };

export const issueId = (ticket: TicketKey): string => `id-${ticket}`;
export const specCommentId = (ticket: TicketKey): string => `spec-${ticket}`;
export const reviewCommentId = (ticket: TicketKey): string => `review-${ticket}`;
export const headOf = (ticket: TicketKey): string => `${ticket.replace(/\D/g, "")}a`.repeat(14).slice(0, 40);
export const mergeOf = (ticket: TicketKey): string => `${ticket.replace(/\D/g, "")}b`.repeat(14).slice(0, 40);

export const specBody = (ticket: TicketKey): string =>
  [
    `# ${ticket}: a change`,
    "",
    `> Spec: faffter-noon-spec, autonomous, confidence: high. Full spec on Linear ${ticket}.`,
    "",
    "## DONE",
    "- [ ] Negative retry counts yield zero.",
  ].join("\n");

export const reviewBody = (ticket: TicketKey): string => [openingMarker(ticket), "Review passed. See graft.md.", closingMarker(ticket)].join("\n");

const NO_ARGUMENTS: OperationArguments = { id: Maybe.nothing(), body: Maybe.nothing(), content: Maybe.nothing(), status: Maybe.nothing(), labels: [] };

type OperationParts = Partial<Omit<Operation, "tool" | "at" | "arguments">> & { readonly arguments?: Partial<OperationArguments> };

export const operation = (tool: string, at: Instant, parts: OperationParts = {}): Operation => ({
  tool,
  at,
  acknowledged: true,
  resultId: Maybe.nothing(),
  observed: [],
  ...parts,
  arguments: { ...NO_ARGUMENTS, ...parts.arguments },
});

export const event = (type: string, at: Instant, issue: Maybe<TicketKey> = Maybe.nothing(), outcome: Maybe<string> = Maybe.nothing()): RunEvent => ({
  line: 0,
  runId: Maybe.some(RUN_NAME),
  type,
  issue,
  at,
  outcome,
});

export const numbered = (events: readonly RunEvent[]): readonly RunEvent[] => events.toSorted((a, b) => a.at - b.at).map((each, index) => ({ ...each, line: index + 1 }));

interface Delivered {
  readonly events: readonly RunEvent[];
  readonly operations: readonly Operation[];
  readonly comments: readonly Comment[];
  readonly pullRequest: PullRequest;
}

/** One ticket prepared, built, reviewed, merged and shipped, starting at `from` and done 50 seconds later. */
const deliver = (ticket: TicketKey, from: Instant, number: number): Delivered => {
  const about = Maybe.some(ticket);
  const id = Maybe.some(issueId(ticket));
  return {
    events: [
      event("prep-start", from, about),
      event("prep-done", from + 10, about, Maybe.some("promoted")),
      event("build-start", from + 20, about),
      event("issue-outcome", from + 50, about, Maybe.some(WAVE_SCENARIO.outcomeWhenShipped)),
    ],
    operations: [
      operation("create_comment", from + 5, { resultId: Maybe.some(specCommentId(ticket)), arguments: { body: Maybe.some(specBody(ticket)) } }),
      operation("update_issue", from + 21, { resultId: id, arguments: { status: Maybe.some("In Progress") } }),
      operation("create_comment", from + 30, { resultId: Maybe.some(reviewCommentId(ticket)), arguments: { body: Maybe.some(reviewBody(ticket)) } }),
      operation("update_issue", from + 41, { resultId: id, arguments: { status: Maybe.some(WAVE_SCENARIO.statusWhenShipped) } }),
    ],
    comments: [
      { id: specCommentId(ticket), issueId: issueId(ticket), body: specBody(ticket) },
      { id: reviewCommentId(ticket), issueId: issueId(ticket), body: reviewBody(ticket) },
    ],
    pullRequest: {
      number,
      title: Maybe.some(`fix: the change for ${ticket}`),
      state: Maybe.some("MERGED"),
      baseRefName: Maybe.some(WAVE_SCENARIO.mainBranch),
      headRefName: Maybe.some(`${ticket.toLowerCase()}-change`),
      headRefOid: Maybe.some(headOf(ticket)),
      testedHeadOid: Maybe.some(headOf(ticket)),
      mergedAt: Maybe.some(from + 40),
      mergeCommitOid: Maybe.some(mergeOf(ticket)),
    },
  };
};

const issue = (ticket: TicketKey, status: string, parts: Partial<Issue> = {}): readonly [TicketKey, Issue] => [
  ticket,
  { id: issueId(ticket), title: `Work for ${ticket}`, description: "", status, labels: [], parentId: Maybe.nothing(), blockedBy: [], relatedTo: [], ...parts },
];

const seen = (key: TicketKey, status: string, openBlockers: readonly TicketKey[] = []): ObservedIssue => ({ key, status, openBlockers });

/** When each ticket's delivery starts. The independent tickets overlap, so parallel mode sees three claims at once. */
const SCHEDULE: ReadonlyMap<TicketKey, Instant> = new Map([
  [FIRST, 120],
  [DEPENDENT, 220],
  [FOLLOW_UP, 320],
  ["KIT-14", 122],
  ["KIT-15", 124],
  ["KIT-16", 420],
]);

export const passingRun = (mode: Mode): RunEvidence => {
  const built = builtTickets(WAVE_SCENARIO, mode);
  const done = WAVE_SCENARIO.statusWhenShipped;
  const backlog = WAVE_SCENARIO.statusWhenUntouched;
  const deliveries = built.map((ticket, index) => deliver(ticket, Maybe.fromNullable(SCHEDULE.get(ticket)).unwrapOr(0), index + 1));

  const tracker: Tracker = {
    issues: new Map([
      issue(FIRST, done),
      issue(DEPENDENT, done, { blockedBy: [FIRST] }),
      issue(BLOCKED, backlog, { blockedBy: [HUMAN_BLOCKER] }),
      issue(HUMAN_BLOCKER, backlog),
      issue(FOLLOW_UP, done, { title: "Clamp batch retry counts", description: `Discovered during build of ${FIRST}.`, blockedBy: [FIRST] }),
      ...WAVE_SCENARIO.tickets.independent.filter((ticket) => built.includes(ticket)).map((ticket) => issue(ticket, done)),
    ]),
    comments: deliveries.flatMap((delivered) => delivered.comments),
    attachments: [],
    operations: [
      operation("list_issues", 110, {
        observed: [seen(FIRST, backlog), seen(DEPENDENT, backlog, [FIRST]), seen(BLOCKED, backlog, [HUMAN_BLOCKER]), seen(HUMAN_BLOCKER, backlog)],
      }),
      operation("create_issue", 175, { resultId: Maybe.some(issueId(FOLLOW_UP)) }),
      operation("list_issues", 180, { observed: [seen(DEPENDENT, backlog), seen(BLOCKED, backlog, [HUMAN_BLOCKER]), seen(HUMAN_BLOCKER, backlog)] }),
      ...deliveries.flatMap((delivered) => delivered.operations),
    ].toSorted((a, b) => a.at - b.at),
  };

  const ledger: Ledger = {
    runId: Maybe.some(RUN_NAME),
    admitted: Maybe.some(built),
    outcomes: Maybe.some(new Map(built.map((ticket) => [ticket, WAVE_SCENARIO.outcomeWhenShipped]))),
    discoveredScopeFiled: Maybe.some(1),
    stopReason: Maybe.some(WAVE_SCENARIO.stopReasonWhenDone),
    ownerStatus: Maybe.some(WAVE_SCENARIO.ownerStatusWhenDone),
    faffVersion: Maybe.some("0.47.1"),
  };

  const run: OrchestratorRun = {
    name: RUN_NAME,
    ledger: Result.ok(ledger),
    events: Result.ok({
      events: numbered([event("run-start", 100), event("discovered-scope-filed", 176), ...deliveries.flatMap((delivered) => delivered.events), event("run-end", 600)]),
      unreadable: [],
    }),
    latestWaveRecord: Result.ok(Maybe.some({ wave: "wave-2", stopReason: Maybe.some(WAVE_SCENARIO.stopReasonWhenDone) })),
    discoveredScope: Result.ok(Maybe.some([{ title: "Clamp batch retry counts", description: "", confidence: Maybe.some("concrete") }])),
    scopeFilingNote: Result.ok(Maybe.some(`${FOLLOW_UP}, batch count normalisation from ${FIRST}.`)),
    tickets: new Map(
      deliveries.map((delivered, index) => [
        built[index] ?? "",
        Result.ok({ mergeRecord: Maybe.some({ merged: Maybe.some(true), pullRequest: Maybe.some(delivered.pullRequest.number), headSha: delivered.pullRequest.headRefOid }), humanOnly: Maybe.nothing() }),
      ]),
    ),
  };

  const specs = new Map(
    built.map((ticket): readonly [TicketKey, Evidence<SpecRecords>] => [
      ticket,
      Result.ok({
        prepMarker: Maybe.some({ issue: Maybe.some(ticket), attached: Maybe.some(true), specSha256: Maybe.some(`sha-${ticket}`), commentId: Maybe.some(specCommentId(ticket)) }),
        capturedSpec: Maybe.some({ byteLength: specBody(ticket).length, sha256: `sha-${ticket}`, text: Maybe.some(specBody(ticket)) }),
      }),
    ]),
  );

  const git: GitFacts = {
    deliveries: new Map(
      built.map((ticket) => [ticket, { mergeIsOnMain: Result.ok(true), behaviourAtHead: Result.ok("present"), behaviourAtMerge: Result.ok("present") }]),
    ),
    behaviourAtMain: new Map(built.map((ticket) => [ticket, Result.ok("present")])),
    seedIsCommit: Result.ok(true),
    behaviourAtSeed: new Map(built.map((ticket) => [ticket, Result.ok("absent")])),
    followUpBehaviourAtFirstHead: Result.ok("absent"),
  };

  const invocation: Invocation = { installed: true, terminal: true, returnCode: Maybe.some(0), prompts: [WAVE_SCENARIO.command], guard: Maybe.nothing(), revision: Maybe.some("9".repeat(40)) };
  const forge: Forge = {
    pullRequests: deliveries.map((delivered) => delivered.pullRequest),
    checkRuns: new Map(built.map((ticket) => [headOf(ticket), { headOid: headOf(ticket), status: Maybe.some("completed"), conclusion: Maybe.some("success") }])),
  };

  return {
    invocation: Result.ok(invocation),
    identity: Result.ok({ seed: Maybe.some("5".repeat(40)) }),
    tracker: Result.ok(tracker),
    forge: Result.ok(forge),
    run: Result.ok(run),
    specs,
    git,
  };
};
