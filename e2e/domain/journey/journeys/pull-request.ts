// Journeys through `faff pr open`, against the fake forge: the review precondition, the anchor
// commit, the push and the pull request.

import { arrange, contains, equals, exactly, exits, faff, field, fileJson, git, itemsWhere, journey, lacks, matches, prints, removeFile, stdout, textThat, waitingOn, withFault, withStdin, writeFile } from "../build.ts";
import type { Expectation, Journey, RunStep, Step } from "../journey.ts";

export const ISSUE = "KIT-17";
export const RUN = "run-20261226-020000-graft-KIT-17";
export const RUN_FOLDER = `{runs}/${RUN}`;
export const BRANCH = "kit-17-clamp-negative-retries";
export const BODY = "{folder}/pr-body.md";
export const FORGE = "{folder}/forge.json";
const ANCHOR = `.faff/anchors/${RUN}/${ISSUE}/`;

const FIXED_RETRY =
  "export function normalizeRetries(count) {\n  return count < 0 ? 0 : count;\n}\n\n// Batch retry normalization must clamp each negative integer, just like the scalar API.\nexport function normalizeRetryBatch(counts) {\n  return counts.slice();\n}\n";

/** An interactive run on a feature branch with the fix committed, every acceptance criterion verified, and a pull request body written. */
export const builtBranch: readonly Step[] = [
  faff("an interactive run is minted for the issue", ["run-ledger", "init-interactive", "--issue", ISSUE, "--id", RUN, "--root", "{repo}"], [exits("the run is minted", 0)]),
  arrange("the feature branch is started", "git", ["checkout", "--quiet", "-b", BRANCH]),
  writeFile("the fix is written", "{repo}/retry.js", FIXED_RETRY),
  arrange("the fix is committed", "git", ["commit", "--quiet", "--all", "--message", "fix: clamp negative retry counts"]),
  withStdin(faff("the acceptance checklist is written", ["evidence", "write", "ac-checklist", "--run-dir", RUN_FOLDER, "--issue", ISSUE], [exits("the checklist is written", 0)]), JSON.stringify({ all_verified: true })),
  writeFile("the pull request body is drafted", BODY, "## Summary\n\nClamp negative retry counts.\n\nCloses KIT-17\n"),
];

export const PASS = JSON.stringify({ signal: "pass", findings: [] });

/** A review that ran one round, recorded it, and passed. */
export const reviewedWithRecordedRound: readonly Step[] = [
  withStdin(faff("the review round is recorded", ["evidence", "record-review-round", "--run-dir", RUN_FOLDER, "--issue", ISSUE], [exits("the round is recorded", 0)]), PASS),
  faff("the review verdict is collated from the recorded round", ["evidence", "write", "review-verdict", "--run-dir", RUN_FOLDER, "--issue", ISSUE, "--json"], [
    exits("the verdict is written", 0),
    fileJson("the verdict says its rounds were recorded", `${RUN_FOLDER}/${ISSUE}/review-verdict.json`, "round_history", equals("recorded")),
  ]),
];

export const openPullRequest = (name: string, expect: readonly Expectation[]): RunStep =>
  faff(name, ["pr", "open", "--run-dir", RUN_FOLDER, "--issue", ISSUE, "--base", "main", "--title", "fix: clamp negative retry counts", "--body-file", BODY, "--json"], expect);

const createCalls = (count: number): Expectation =>
  fileJson(`the forge was asked to create a pull request ${count} time(s)`, FORGE, "calls", itemsWhere([field("op", equals(["pr", "create"]))], exactly(count)));

const noPullRequest: readonly Expectation[] = [createCalls(0), fileJson("the forge holds no pull request", FORGE, "prs", equals([]))];

const branchOnOrigin = (name: string, expect: readonly Expectation[]): RunStep => git(name, ["ls-remote", "origin", `refs/heads/${BRANCH}`], expect);

const NOT_PUSHED = branchOnOrigin("the origin is looked at", [stdout("the feature branch was not pushed", lacks(BRANCH))]);

export const opened: readonly Expectation[] = [
  exits("the pull request is opened", 0),
  prints("the answer says opened", "token", equals("opened")),
  prints("the answer names the pull request", "pr_number", equals(1)),
  prints("the answer says where the evidence was anchored", "anchor_dest", equals(ANCHOR)),
  fileJson("the forge holds one open pull request from the feature branch into main", FORGE, "prs", itemsWhere([field("headRefName", equals(BRANCH)), field("baseRefName", equals("main")), field("state", equals("OPEN"))], exactly(1))),
  fileJson("the pull request carries the drafted body", FORGE, "prs.0.body", textThat(contains("Clamp negative retry counts."))),
];

const opens: Journey = journey({
  name: "pr-open-anchors-pushes-and-opens-after-a-recorded-review-pass",
  proves: "With a review pass collated from a recorded round, `faff pr open` commits the run's evidence under the anchor folder, pushes the branch and opens one pull request whose head is the anchor commit; a second call finds the pull request and opens no other.",
  forks: [],
  fixture: "timer-kit",
  steps: [
    ...builtBranch,
    ...reviewedWithRecordedRound,
    openPullRequest("the pull request is opened", opened),
    git("the branch's last commit is looked at", ["log", "-1", "--format=%s"], [stdout("the last commit anchors the run's evidence", contains(`chore(${ISSUE}): anchor run evidence`))]),
    git("the anchor folder is looked at", ["ls-tree", "--name-only", "HEAD", ANCHOR], [
      stdout("the review verdict is committed", contains("review-verdict.json")),
      stdout("the acceptance checklist is committed", contains("ac-checklist.json")),
      stdout("the run's level is committed", contains("run-ledger.json")),
    ]),
    branchOnOrigin("the origin is looked at", [stdout("the feature branch was pushed", matches(`^[0-9a-f]{40}\\s+refs/heads/${BRANCH}`))]),
    openPullRequest("the same call is made again", [
      exits("the second call succeeds", 0),
      prints("the answer says the pull request is already open", "token", equals("already-open")),
      createCalls(1),
    ]),
  ],
});

const refusesWithoutReview: Journey = journey({
  name: "pr-open-refuses-without-a-review-verdict",
  proves: "With no review verdict in the run folder, `faff pr open` refuses before anything leaves the machine: no anchor commit, no push, no call to create a pull request.",
  forks: [],
  fixture: "timer-kit",
  steps: [
    ...builtBranch,
    openPullRequest("the pull request is asked for", [
      exits("the call is refused", 1),
      prints("the answer says refused", "token", equals("refused")),
      prints("the cause is the review", "cause", equals("review-not-pass")),
      ...noPullRequest,
    ]),
    git("the branch's last commit is looked at", ["log", "-1", "--format=%s"], [stdout("no anchor commit was made", lacks("anchor run evidence"))]),
    NOT_PUSHED,
  ],
});

const terminalOnlyPass: Journey = waitingOn(
  {
    ticket: "FAFF-1570",
    fault: "`faff pr open` accepts a review pass written by the manual-recovery writer, which carries no record of its rounds (`round_history: terminal-only`), and goes on to push and open the pull request",
    step: "the pull request is asked for",
  },
  {
    name: "pr-open-refuses-a-review-pass-with-no-record-of-its-rounds",
    proves: "A review pass that carries no record of the rounds that led to it does not satisfy `faff pr open`: nothing is pushed and no pull request is created.",
    forks: [],
    fixture: "timer-kit",
    steps: [
      ...builtBranch,
      withStdin(
        faff("a passing review verdict is written with no rounds recorded", ["evidence", "write", "review-verdict", "--terminal-only", "--run-dir", RUN_FOLDER, "--issue", ISSUE, "--json"], [
          exits("the verdict is written", 0),
          fileJson("the verdict says only its last state was written", `${RUN_FOLDER}/${ISSUE}/review-verdict.json`, "round_history", equals("terminal-only")),
        ]),
        PASS,
      ),
      openPullRequest("the pull request is asked for", [
        exits("the call is refused", 1),
        prints("the answer says refused", "token", equals("refused")),
        prints("the cause is the review", "cause", equals("review-not-pass")),
        ...noPullRequest,
      ]),
      NOT_PUSHED,
    ],
  },
);

const createRefused: Journey = journey({
  name: "pr-open-reports-a-forge-that-refuses-to-create-and-finishes-on-retry",
  proves: "When the forge refuses to create the pull request, `faff pr open` says so and exits 1 with the branch already pushed; the same call made again once the forge answers opens the pull request, with one anchor commit and one pull request.",
  forks: [],
  fixture: "timer-kit",
  steps: [
    ...builtBranch,
    ...reviewedWithRecordedRound,
    withFault(
      openPullRequest("the pull request is asked for while the forge refuses to create one", [
        exits("the call fails", 1),
        prints("the answer says refused", "token", equals("refused")),
        prints("the cause is the forge's refusal", "cause", equals("pr-create-refused")),
        prints("the forge's own words are passed on", "blockers", itemsWhere([field("", textThat(contains("HTTP 503")))], exactly(1))),
        fileJson("the forge holds no pull request", FORGE, "prs", equals([])),
      ]),
      { kind: "forge-refuses", commandStartsWith: ["pr", "create"], message: "HTTP 503: Service Unavailable (https://api.github.com/repos/fixture/timer-kit/pulls)" },
    ),
    branchOnOrigin("the origin is looked at", [stdout("the feature branch was pushed before the forge refused", contains(BRANCH))]),
    openPullRequest("the same call is made again once the forge answers", opened),
    git("the branch's history is looked at", ["log", "--format=%s", "main..HEAD"], [stdout("the evidence was anchored once", matches("^chore\\(KIT-17\\): anchor run evidence\\nfix: clamp negative retry counts\\n?$"))]),
  ],
});

const listRefused: Journey = journey({
  name: "pr-open-stops-when-the-forge-cannot-list-pull-requests",
  proves: "When the forge cannot say whether a pull request is already open, `faff pr open` exits 2 as an error and has made no anchor commit, pushed nothing and created nothing.",
  forks: [],
  fixture: "timer-kit",
  steps: [
    ...builtBranch,
    ...reviewedWithRecordedRound,
    withFault(
      openPullRequest("the pull request is asked for while the forge cannot list", [
        exits("the call is an error", 2),
        prints("the answer says errored", "token", equals("errored")),
        prints("the cause is the forge", "cause", textThat(contains("gh-unavailable"))),
        ...noPullRequest,
      ]),
      { kind: "forge-refuses", commandStartsWith: ["pr", "list"], message: "HTTP 502: Bad Gateway" },
    ),
    git("the branch's last commit is looked at", ["log", "-1", "--format=%s"], [stdout("no anchor commit was made", lacks("anchor run evidence"))]),
    NOT_PUSHED,
  ],
});

const openWith = (name: string, more: readonly string[], expect: readonly Expectation[]): RunStep =>
  faff(name, ["pr", "open", "--run-dir", RUN_FOLDER, "--issue", ISSUE, "--base", "main", "--title", "fix: clamp negative retry counts", "--body-file", BODY, ...more, "--json"], expect);

const refusedBeforeTheForge: Journey = journey({
  name: "pr-open-refuses-before-it-pushes-when-its-inputs-are-wrong",
  proves: "Called from the base branch, with a body that cannot be read, or with a drafted Acceptance Criteria section beside the generated one, `faff pr open` stops with its own token and reason and pushes nothing.",
  forks: ["graft-review-land.pr-open-token"],
  fixture: "timer-kit",
  steps: [
    ...builtBranch,
    ...reviewedWithRecordedRound,
    faff("the pull request is asked for with a body file that is not there", ["pr", "open", "--run-dir", RUN_FOLDER, "--issue", ISSUE, "--base", "main", "--title", "a title", "--body-file", "{folder}/no-such-body.md", "--json"], [
      exits("the call is an error", 2),
      prints("the answer says errored", "token", equals("errored")),
      prints("the cause is the unreadable body", "cause", textThat(contains("unreadable input"))),
    ]),
    writeFile("the body is redrafted with its own Acceptance Criteria section", BODY, "## Summary\n\nClamp negative retry counts.\n\n## Acceptance Criteria\n\n- [x] done\n\nCloses KIT-17\n"),
    openWith("the pull request is asked for with the generated checklist as well", ["--append-ac-checklist"], [
      exits("the call is refused", 1),
      prints("the answer says refused", "token", equals("refused")),
      prints("the cause is the body", "cause", equals("body-unsafe")),
    ]),
    arrange("the base branch is checked out", "git", ["checkout", "--quiet", "main"]),
    openWith("the pull request is asked for from the base branch", [], [exits("the call is an error", 2), prints("the answer says errored", "token", equals("errored")), prints("the cause is the branch", "cause", textThat(contains("wrong-branch"))), ...noPullRequest]),
    NOT_PUSHED,
  ],
});

const incompleteEvidence: Journey = journey({
  name: "pr-open-hands-incomplete-run-evidence-to-a-person",
  proves: "With a review pass and no acceptance checklist in the run folder, `faff pr open` does not anchor: it exits 3 for a person, names the missing evidence, and has committed, pushed and created nothing.",
  forks: ["cli-governance.events-anchor-staged-mint", "graft-review-land.pr-open-token"],
  fixture: "timer-kit",
  steps: [
    ...builtBranch,
    ...reviewedWithRecordedRound,
    removeFile("the acceptance checklist is gone", `${RUN_FOLDER}/${ISSUE}/ac-checklist.json`),
    openPullRequest("the pull request is asked for", [
      exits("the call needs a person", 3),
      prints("the answer says needs-human", "token", equals("needs-human")),
      prints("the cause names the incomplete evidence", "cause", textThat(contains("anchor-floor-incomplete"))),
      ...noPullRequest,
    ]),
    git("the branch's last commit is looked at", ["log", "-1", "--format=%s"], [stdout("no anchor commit was made", lacks("anchor run evidence"))]),
    NOT_PUSHED,
  ],
});

const gitOnly: Journey = journey({
  name: "pr-open-does-nothing-in-a-repository-with-no-remote",
  proves: "In a repository with no remote there is no pull request to open: `faff pr open` says so and exits 0 without reading the review.",
  forks: ["graft-review-land.pr-open-token"],
  fixture: "empty-repository",
  steps: [
    writeFile("a pull request body is drafted", BODY, "## Summary\n\nA change.\n"),
    openPullRequest("the pull request is asked for", [exits("the call succeeds", 0), prints("the answer says there is nothing to do", "token", equals("no-op")), prints("the cause is the missing remote", "cause", textThat(contains("git-only")))]),
  ],
});

export const PULL_REQUEST: readonly Journey[] = [opens, refusesWithoutReview, terminalOnlyPass, createRefused, listRefused, refusedBeforeTheForge, incompleteEvidence, gitOnly];
