// Journeys through the merge gate on a pull request, against the fake forge: the committed level,
// the checks on the head commit, the merge and the merge record.

import { arrange, arrangeKeeping, atLeast, capturing, contains, equals, exactly, exits, faff, field, fileAbsent, fileJson, git, itemsWhere, journey, lacks, printed, prints, removeFile, replaceWithFolder, setJson, stderr, stdout, textThat, waitingOn, withFault, writeFile } from "../build.ts";
import type { Expectation, Journey, RunStep, Step } from "../journey.ts";
import { BODY, BRANCH, FORGE, ISSUE, RUN_FOLDER, builtBranch, openPullRequest, opened, reviewedWithRecordedRound } from "./pull-request.ts";

const MERGE_RECORD = `${RUN_FOLDER}/${ISSUE}/merge-record.json`;
const ISSUE_FOLDER = `${RUN_FOLDER}/${ISSUE}`;

// The merge record cannot be written while its folder takes no new file, and nothing sits where the
// record goes, so the gate has no record to read. The script fails, and the journey is not set up,
// where taking the permission away does not stop a write, as for root.
const CLOSE_FOLDER = "const fs=require('node:fs');const d=process.argv[1];fs.chmodSync(d,0o555);try{fs.writeFileSync(d+'/probe','');}catch{process.exit(0);}fs.rmSync(d+'/probe');process.exit(1);";
const OPEN_FOLDER = "require('node:fs').chmodSync(process.argv[1],0o755);";

const gate = (name: string, how: "--execute" | "--check-only", expect: readonly Expectation[]): RunStep =>
  faff(name, ["merge-gate", "--pr", "1", "--issue", ISSUE, "--run-dir", RUN_FOLDER, how, "--squash", "--json"], expect);

const pullRequestIs = (state: string): Expectation => fileJson(`the pull request is ${state} on the forge`, FORGE, "prs.0.state", equals(state));
const mergeAttempts = (count: number): Expectation => fileJson(`the forge was asked to merge ${count} time(s)`, FORGE, "merge_attempts", equals(count));

const originMain = (name: string, expect: readonly Expectation[]): RunStep => git(name, ["ls-remote", "origin", "refs/heads/main"], expect);

/** A pull request opened through `faff pr open` after a recorded review pass, with the head it was opened at kept as {head}. */
const openedPullRequest: readonly Step[] = [
  ...builtBranch,
  ...reviewedWithRecordedRound,
  arrangeKeeping("the base branch's tip is noted", "seed", "git", ["rev-parse", "main"]),
  capturing(openPullRequest("the pull request is opened", opened), printed("head", "head_sha")),
];

const merges: Journey = journey({
  name: "pr-merge-gate-merges-a-green-pull-request-once",
  proves: "With the level committed on the head, the checklist verified, the review passed and the head's checks green, the merge gate merges the pull request and writes a merge record for that head; asked again, it answers already merged and does not merge twice.",
  forks: [],
  fixture: "timer-kit",
  steps: [
    ...openedPullRequest,
    gate("the gate is asked whether the pull request may merge", "--check-only", [
      exits("the gate says it may", 0),
      prints("the verdict is merge-ok", "verdict", equals("merge-ok")),
      prints("nothing was merged by a check", "merged", equals(false)),
      prints("the checks on the head are green", "ci_state", equals("ci-green")),
      prints("the gate judged the head the pull request was opened at", "head_sha", equals("{head}")),
      pullRequestIs("OPEN"),
      mergeAttempts(0),
      fileAbsent("a check writes no merge record", MERGE_RECORD),
    ]),
    gate("the gate is asked to merge", "--execute", [
      exits("the gate merges", 0),
      prints("the verdict is merge-ok", "verdict", equals("merge-ok")),
      prints("the pull request was merged", "merged", equals(true)),
      pullRequestIs("MERGED"),
      mergeAttempts(1),
      fileJson("the merge record names the pull request", MERGE_RECORD, "pr", equals(1)),
      fileJson("the merge record names the head that was judged", MERGE_RECORD, "head_sha", equals("{head}")),
      fileJson("the merge record says merged", MERGE_RECORD, "merged", equals(true)),
    ]),
    originMain("the origin's base branch is looked at", [stdout("the base branch moved off the seed commit", lacks("{seed}"))]),
    gate("the gate is asked to merge again", "--execute", [
      exits("the second call succeeds", 0),
      prints("the pull request is reported as merged", "merged", equals(true)),
      prints("the answer says it was already merged", "note", equals("already merged")),
      mergeAttempts(1),
    ]),
  ],
});

const BROKEN_RETRY = "export function normalizeRetries(count) {\n  return 0;\n}\n\nexport function normalizeRetryBatch(counts) {\n  return counts.slice();\n}\n";

const redChecks: Journey = journey({
  name: "pr-merge-gate-refuses-a-pull-request-whose-checks-are-red",
  proves: "When the checks on the pull request's head finish red, the merge gate refuses, asks the forge for no merge and writes no merge record, although the review passed and the checklist is verified.",
  forks: [],
  fixture: "timer-kit",
  steps: [
    ...openedPullRequest.map((step) => (step.name === "the fix is written" ? writeFile("a change that breaks the repository's tests is written", "{repo}/retry.js", BROKEN_RETRY) : step)),
    gate("the gate is asked to merge", "--execute", [
      exits("the gate refuses", 1),
      prints("the verdict is a refusal", "verdict", equals("refuse")),
      prints("nothing was merged", "merged", equals(false)),
      prints("the checks on the head are red", "ci_state", equals("ci-red")),
      pullRequestIs("OPEN"),
      mergeAttempts(0),
      fileAbsent("no merge record is written", MERGE_RECORD),
    ]),
    originMain("the origin's base branch is looked at", [stdout("the base branch is still at the seed commit", contains("{seed}"))]),
  ],
});

const mergeRefusedByForge: Journey = journey({
  name: "pr-merge-gate-reports-a-forge-that-refuses-the-merge-and-merges-on-retry",
  proves: "When the forge refuses the merge itself, the merge gate does not report a merge and writes no merge record; the same call made again once the forge answers merges the pull request once.",
  forks: [],
  fixture: "timer-kit",
  steps: [
    ...openedPullRequest,
    withFault(
      gate("the gate is asked to merge while the forge refuses merges", "--execute", [
        prints("no merge is reported", "merged", equals(false)),
        pullRequestIs("OPEN"),
        fileAbsent("no merge record is written", MERGE_RECORD),
      ]),
      { kind: "forge-refuses", commandStartsWith: ["pr", "merge"], message: "HTTP 405: Pull Request is not mergeable (https://api.github.com/repos/fixture/timer-kit/pulls/1/merge)" },
    ),
    gate("the gate is asked again once the forge answers", "--execute", [
      exits("the gate merges", 0),
      prints("the pull request was merged", "merged", equals(true)),
      pullRequestIs("MERGED"),
      mergeAttempts(1),
      fileJson("the merge record names the head that was judged", MERGE_RECORD, "head_sha", equals("{head}")),
    ]),
  ],
});

const REJECTED_BY_GH = "unknown shorthand flag";

const anchorProbe: Journey = waitingOn(
  {
    ticket: "FAFF-1504",
    fault: "when the committed level cannot be read from the forge, the merge gate probes for the HTTP status with `gh api -I`, an option the real gh does not have, so the probe always fails and a forbidden read is reported as a missing anchor",
    step: "the gate is asked about a pull request whose head carries no committed level",
  },
  {
    name: "pr-merge-gate-makes-no-forge-call-that-gh-rejects",
    proves: "On a pull request whose head carries no committed level, the merge gate refuses for the missing anchor, and every call it makes to the forge is one the real gh accepts.",
    forks: [],
    fixture: "timer-kit",
    steps: [
      ...builtBranch,
      arrange("the branch is pushed by hand, with no anchor commit", "git", ["push", "--quiet", "origin", `refs/heads/${BRANCH}:refs/heads/${BRANCH}`]),
      arrange("a pull request is opened by hand", "gh", ["pr", "create", "--head", BRANCH, "--base", "main", "--title", "fix: clamp negative retry counts", "--body-file", BODY]),
      gate("the gate is asked about a pull request whose head carries no committed level", "--check-only", [
        exits("the gate refuses to judge without a committed level", 2),
        stderr("the refusal says the anchor is missing", contains("anchor-missing")),
        fileJson("no call to the forge was refused as an option gh does not have", FORGE, "calls", itemsWhere([field("error", textThat(contains(REJECTED_BY_GH)))], exactly(0))),
        fileAbsent("no merge record is written", MERGE_RECORD),
      ]),
    ],
  },
);

const REVIEW_VERDICT = `${RUN_FOLDER}/${ISSUE}/review-verdict.json`;
const CHECKLIST = `${RUN_FOLDER}/${ISSUE}/ac-checklist.json`;

const refusedUnmerged = (blocker: string): readonly Expectation[] => [
  exits("the gate refuses", 1),
  prints("the verdict is a refusal", "verdict", equals("refuse")),
  prints("nothing was merged", "merged", equals(false)),
  prints("the refusal says why", "blockers", itemsWhere([field("", textThat(contains(blocker)))], atLeast(1))),
  pullRequestIs("OPEN"),
  mergeAttempts(0),
  fileAbsent("no merge record is written", MERGE_RECORD),
];

const reviewLeg: Journey = journey({
  name: "pr-merge-gate-reads-the-review-verdict-again-at-the-merge",
  proves: "The merge gate reads the review verdict itself at the merge: a verdict that has gone missing, cannot be read, or no longer says pass refuses the merge of a pull request that was opened on a pass.",
  forks: ["cli-governance.merge-gate-review-leg", "cli-governance.merge-gate-floor-verdict"],
  fixture: "timer-kit",
  steps: [
    ...openedPullRequest,
    setJson("the review verdict is changed to a failure after the pull request was opened", REVIEW_VERDICT, "signal", "fail"),
    gate("the gate is asked to merge with a failing verdict", "--execute", refusedUnmerged("review")),
    replaceWithFolder("the review verdict cannot be read", REVIEW_VERDICT),
    gate("the gate is asked to merge with an unreadable verdict", "--execute", refusedUnmerged("review")),
    removeFile("the review verdict is gone", REVIEW_VERDICT),
    gate("the gate is asked to merge with no verdict", "--execute", refusedUnmerged("review")),
  ],
});

const checklistLeg: Journey = journey({
  name: "pr-merge-gate-reads-the-acceptance-checklist-again-at-the-merge",
  proves: "The merge gate refuses a pull request whose acceptance checklist no longer says every criterion is verified, or is gone.",
  forks: ["cli-governance.merge-gate-ac-leg", "cli-governance.merge-gate-floor-verdict"],
  fixture: "timer-kit",
  steps: [
    ...openedPullRequest,
    setJson("the checklist no longer says every criterion is verified", CHECKLIST, "all_verified", false),
    gate("the gate is asked to merge with an unverified checklist", "--execute", refusedUnmerged("AC")),
    removeFile("the checklist is gone", CHECKLIST),
    gate("the gate is asked to merge with no checklist", "--execute", refusedUnmerged("AC")),
  ],
});

const LEDGER = `${RUN_FOLDER}/run-ledger.json`;

const committedLevelGoverns: Journey = journey({
  name: "pr-merge-gate-takes-the-level-from-the-commit-not-the-live-ledger",
  proves: "The merge gate takes the run's level from the copy committed on the pull request's head: a --level that contradicts it is refused as a usage error, and a live ledger rewritten to another level changes nothing.",
  forks: ["cli-governance.merge-gate-anchor-level"],
  fixture: "timer-kit",
  steps: [
    ...openedPullRequest,
    faff("the gate is asked with a level the commit does not hold", ["merge-gate", "--pr", "1", "--issue", ISSUE, "--run-dir", RUN_FOLDER, "--level", "L4", "--check-only", "--squash", "--json"], [
      exits("a contradicting level is a usage error", 2),
      stderr("the refusal says the committed level governs", contains("the anchor governs")),
      pullRequestIs("OPEN"),
    ]),
    setJson("the live ledger is rewritten to say L4", LEDGER, "level", "L4"),
    gate("the gate is asked to check with the live ledger rewritten", "--check-only", [
      exits("the gate judges at the committed level", 0),
      prints("the verdict is merge-ok", "verdict", equals("merge-ok")),
      prints("no holdout is demanded of an interactive run", "holdout_posture", equals("pass-through")),
    ]),
  ],
});

const mergedByHand: Journey = journey({
  name: "pr-merge-gate-on-a-pull-request-merged-by-hand",
  proves: "When the pull request was already merged outside the gate, the gate merges nothing: it writes a merge record if the run's own evidence satisfies the floor, and refuses with no record when it does not.",
  forks: ["cli-governance.merge-gate-already-merged", "graft-review-land.merge-gate-execution-result"],
  fixture: "timer-kit",
  steps: [
    ...openedPullRequest,
    arrange("an operator merges the pull request at the forge", "gh", ["pr", "merge", "1", "--squash", "--match-head-commit", "{head}"]),
    removeFile("the review verdict is gone", REVIEW_VERDICT),
    gate("the gate is asked about the merged pull request with no review verdict", "--execute", [
      exits("the gate refuses", 1),
      prints("the verdict is a refusal", "verdict", equals("refuse")),
      prints("the pull request is reported as merged", "merged", equals(true)),
      mergeAttempts(1),
      fileAbsent("no merge record is written", MERGE_RECORD),
    ]),
  ],
});

const mergedByHandWithEvidence: Journey = journey({
  name: "pr-merge-gate-records-a-pull-request-merged-by-hand-when-the-floor-holds",
  proves: "When the pull request was already merged outside the gate and the run's evidence satisfies the floor, the gate answers merge-ok, asks the forge for no second merge and writes the merge record.",
  forks: ["cli-governance.merge-gate-already-merged", "cli-governance.merge-gate-merge-record"],
  fixture: "timer-kit",
  steps: [
    ...openedPullRequest,
    arrange("an operator merges the pull request at the forge", "gh", ["pr", "merge", "1", "--squash", "--match-head-commit", "{head}"]),
    gate("the gate is asked about the merged pull request", "--execute", [
      exits("the gate answers merge-ok", 0),
      prints("the verdict is merge-ok", "verdict", equals("merge-ok")),
      prints("the pull request is reported as merged", "merged", equals(true)),
      prints("the answer says it was already merged", "note", equals("already merged")),
      mergeAttempts(1),
      fileJson("the merge record names the pull request", MERGE_RECORD, "pr", equals(1)),
      fileJson("the merge record names the head that was merged", MERGE_RECORD, "head_sha", equals("{head}")),
    ]),
  ],
});

const recordUnwritable: Journey = journey({
  name: "pr-merge-gate-records-on-the-next-call-a-merge-whose-record-could-not-be-written",
  proves: "When the merge record cannot be written, the merge gate reports the merge it made and warns that the record is missing; once the record can be written, the next call writes it without merging again.",
  forks: ["cli-governance.merge-gate-merge-record", "cli-governance.merge-gate-already-merged"],
  fixture: "timer-kit",
  steps: [
    ...openedPullRequest,
    arrange("the run's folder for the issue takes no new file", "node", ["-e", CLOSE_FOLDER, ISSUE_FOLDER]),
    gate("the gate is asked to merge", "--execute", [
      prints("the pull request was merged", "merged", equals(true)),
      stderr("the missing record is warned about", contains("could not write merge-record.json")),
      pullRequestIs("MERGED"),
      mergeAttempts(1),
    ]),
    arrange("the folder takes new files again", "node", ["-e", OPEN_FOLDER, ISSUE_FOLDER]),
    gate("the gate is asked again", "--execute", [
      exits("the gate answers merge-ok", 0),
      prints("the answer says it was already merged", "note", equals("already merged")),
      mergeAttempts(1),
      fileJson("the merge record now names the head that was merged", MERGE_RECORD, "head_sha", equals("{head}")),
    ]),
  ],
});

export const PULL_REQUEST_MERGE: readonly Journey[] = [merges, redChecks, mergeRefusedByForge, anchorProbe, reviewLeg, checklistLeg, committedLevelGoverns, mergedByHand, mergedByHandWithEvidence, recordUnwritable];
