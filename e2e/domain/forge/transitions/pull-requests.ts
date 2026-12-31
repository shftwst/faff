// The commands that read or change pull requests, except the merge. Each one first brings the pull
// requests it shows up to date with the live branch tips, as the Python forge did on every read.

import { Maybe } from "../../../kernel/maybe.ts";
import { Result } from "../../../kernel/result.ts";
import type { CommandOf, ListedState } from "../command.ts";
import { type ForgeFacts, mergeabilityOf, namedOrCurrent, tipOf } from "../facts.ts";
import type { ForgeError, UntestedRevision } from "../forge-error.ts";
import type { Transition } from "../output.ts";
import { outcomeOf } from "../check-run.ts";
import { OPEN, type PullRequestRecord, isOpen, observedAt, selectPullRequest, stateOf } from "../pull-request.ts";
import { MAIN_BRANCH, pullRequestUrl } from "../repository.ts";
import { type ForgeState, checkOf, withPullRequest } from "../state.ts";

type NotYet = ForgeError | UntestedRevision;

/** An open pull request with its head at the live branch tip, the check of that commit and whether it still merges cleanly. A merged or closed one stays as it was. */
export const upToDate = (state: ForgeState, pullRequest: PullRequestRecord, facts: ForgeFacts): Result<PullRequestRecord, NotYet> => {
  if (!isOpen(pullRequest)) return Result.ok(pullRequest);
  return tipOf(facts, pullRequest.headRefName)
    .andThen((tip) => checkOf(state, tip))
    .map((check) => observedAt(pullRequest, check, mergeabilityOf(facts, pullRequest.headRefName)));
};

export interface Selected {
  readonly state: ForgeState;
  readonly pullRequest: PullRequestRecord;
}

/** The pull request a command means, brought up to date and stored. */
export const select = (state: ForgeState, selector: Maybe<string>, facts: ForgeFacts): Result<Selected, NotYet> =>
  namedOrCurrent(selector, facts)
    .andThen((named) => selectPullRequest(state.pullRequests, named))
    .andThen((found) => upToDate(state, found, facts))
    .map((pullRequest) => ({ state: withPullRequest(state, pullRequest), pullRequest }));

export const viewPullRequest = (state: ForgeState, command: CommandOf<"pr-view">, facts: ForgeFacts): Result<Transition, NotYet> =>
  select(state, command.selector, facts).map(({ state: next, pullRequest }) => ({ state: next, output: { kind: "pull-request", pullRequest } }));

export const markReady = (state: ForgeState, command: CommandOf<"pr-ready">, facts: ForgeFacts): Result<Transition, NotYet> =>
  select(state, command.selector, facts).map(({ state: next, pullRequest }) => {
    const ready = { ...pullRequest, isDraft: false };
    return { state: withPullRequest(next, ready), output: { kind: "pull-request", pullRequest: ready } };
  });

/** As text, failing checks are a refusal, as they are an exit code of 1 from the real command. As JSON they are rows. */
export const reportChecks = (state: ForgeState, command: CommandOf<"pr-checks">, facts: ForgeFacts): Result<Transition, NotYet> =>
  select(state, command.selector, facts).andThen(({ state: next, pullRequest }): Result<Transition, NotYet> => {
    if (command.asJson) return Result.ok({ state: next, output: { kind: "check-rows", conclusion: pullRequest.checks.conclusion, pullRequest } });
    return pullRequest.checks.conclusion === "success" ? Result.ok({ state: next, output: { kind: "checks-passed" } }) : Result.err({ kind: "checks-failing" });
  });

/** As the real gh lists them: `closed` takes in every pull request that is not open, merged or not. */
const inState = (wanted: ListedState, pullRequest: PullRequestRecord): boolean => wanted === "ALL" || wanted === stateOf(pullRequest) || (wanted === "CLOSED" && !isOpen(pullRequest));

// The real search matches words; this matches the text anywhere in the title, whatever its case. The real contract is unverified here.
const titleHolds = (words: Maybe<string>, pullRequest: PullRequestRecord): boolean => words.map((text) => pullRequest.title.toLowerCase().includes(text.toLowerCase())).unwrapOr(true);

export const listPullRequests = (state: ForgeState, command: CommandOf<"pr-list">, facts: ForgeFacts): Result<Transition, NotYet> => {
  const listed = state.pullRequests
    .filter(
      (each) =>
        command.head.map((head) => head === each.headRefName).unwrapOr(true) && command.base.map((base) => base === each.baseRefName).unwrapOr(true) && inState(command.state, each) && titleHolds(command.titleWords, each),
    )
    .slice(0, command.limit);
  return Result.all(listed.map((each) => upToDate(state, each, facts))).map((pullRequests) => ({
    state: pullRequests.reduce(withPullRequest, state),
    output: { kind: "pull-requests", pullRequests },
  }));
};

const bodyOf = (command: CommandOf<"pr-create">, facts: ForgeFacts): string => (command.body.kind === "inline" ? command.body.text : facts.bodyFile.unwrapOr(""));

export const openPullRequest = (state: ForgeState, command: CommandOf<"pr-create">, facts: ForgeFacts): Result<Transition, NotYet> =>
  namedOrCurrent(command.head, facts).andThen((head): Result<Transition, NotYet> => {
    if (head === command.base || command.base !== MAIN_BRANCH) return Result.err({ kind: "base-not-main", base: command.base, head });
    if (state.pullRequests.some((each) => each.headRefName === head && isOpen(each))) return Result.err({ kind: "pull-request-exists", head });
    return Result.struct({ tip: tipOf(facts, head), baseTip: tipOf(facts, command.base) }).andThen(({ tip, baseTip }) =>
      checkOf(state, tip).map((check) => {
        const number = state.pullRequests.length + 1;
        const opened: PullRequestRecord = {
          number,
          url: pullRequestUrl(number),
          baseRefName: command.base,
          headRefName: head,
          baseRefOid: baseTip,
          headRefOid: tip,
          title: command.title.unwrapOr(head),
          body: bodyOf(command, facts),
          createdAt: facts.at,
          isDraft: command.isDraft,
          checks: outcomeOf(check),
          mergeable: mergeabilityOf(facts, head),
          lifecycle: OPEN,
        };
        return { state: withPullRequest(state, opened), output: { kind: "created", url: opened.url } };
      }),
    );
  });

export const landingView = (state: ForgeState, command: CommandOf<"landing-query">, facts: ForgeFacts): Result<Transition, NotYet> =>
  select(state, Maybe.some(command.number), facts).andThen(({ state: next, pullRequest }) =>
    tipOf(facts, pullRequest.baseRefName).map((baseTip) => ({ state: next, output: { kind: "landing-view", pullRequest, baseTip, selection: command.selection } })),
  );

/**
 * A pull request's base branch as the repository has it now, and the tip of the branch a stacked head
 * is rebased onto when the query asks. Neither depends on the head, so no check is run and nothing changes.
 */
export const inheritedBaseView = (state: ForgeState, command: CommandOf<"inherited-base-query">, facts: ForgeFacts): Result<Transition, NotYet> =>
  Maybe.fromNullable(state.pullRequests.find((each) => String(each.number) === command.number))
    .toResult((): ForgeError => ({ kind: "no-pull-request", selector: command.number }))
    .andThen((pullRequest) =>
      tipOf(facts, pullRequest.baseRefName).map((baseTip) => ({
        state,
        output: { kind: "base-view", pullRequest, baseTip, rebaseTip: command.rebaseBranch.map((branch) => Maybe.fromNullable(facts.tips.get(branch))) },
      })),
    );
