// Journeys through the merge gate.

import { arrange, arrangeKeeping, atLeast, contains, equals, exits, faff, field, fileAbsent, fileJson, git, itemsWhere, journey, prints, stdout, textThat, waitingOn, writeFile } from "../build.ts";
import type { Journey, RunStep, Step } from "../journey.ts";

const ISSUE = "KIT-1";
const RUN = "run-20261225-070000-l3-cron";
const RUN_FOLDER = `{folder}/${RUN}`;
const MERGE_RECORD = `${RUN_FOLDER}/${ISSUE}/merge-record.json`;

/**
 * A repository with no remote whose base branch commits a configuration that declares runs
 * unattended, and a feature branch one commit ahead that carries the run's committed level, L3. The
 * run folder holds a passing acceptance checklist and review verdict and no custody verdict. The
 * local overlay, which is not committed, says the run is attended.
 */
const declaredRepository: readonly Step[] = [
  writeFile("the repository has a test script that passes", "{repo}/package.json", JSON.stringify({ scripts: { test: "true" } })),
  writeFile("the local overlay is not committed", "{repo}/.gitignore", ".faff/config.local.yaml\n"),
  writeFile("the base branch declares runs unattended", "{repo}/.faff/config.yaml", "autonomous:\n  unattended: true\n"),
  arrange("stage the base configuration", "git", ["add", "--all"]),
  arrange("commit the base configuration", "git", ["commit", "--quiet", "--message", "Base configuration"]),
  arrange("start the feature branch", "git", ["checkout", "--quiet", "-b", "feature"]),
  writeFile("the feature branch has work on it", "{repo}/feature.txt", "feature work\n"),
  writeFile("the feature branch commits the run's level", `{repo}/.faff/anchors/${RUN}/${ISSUE}/run-ledger.json`, JSON.stringify({ run_id: RUN, level: "L3" })),
  arrange("stage the feature work", "git", ["add", "--all"]),
  arrange("commit the feature work", "git", ["commit", "--quiet", "--message", "Feature work and the run's level"]),
  arrangeKeeping("the feature branch's tip is noted", "tip", "git", ["rev-parse", "HEAD"]),
  arrangeKeeping("the base branch's tip is noted", "base", "git", ["rev-parse", "main"]),
  writeFile("every acceptance criterion is verified", `${RUN_FOLDER}/${ISSUE}/ac-checklist.json`, JSON.stringify({ all_verified: true })),
  writeFile("the review passed", `${RUN_FOLDER}/${ISSUE}/review-verdict.json`, JSON.stringify({ signal: "pass", findings: [] })),
  writeFile("the local overlay says the run is attended", "{repo}/.faff/config.local.yaml", "autonomous:\n  unattended: false\n"),
];

const gate = (name: string, expect: RunStep["expect"]): RunStep =>
  faff(name, ["merge-gate", "--local", "--issue", ISSUE, "--run-dir", RUN_FOLDER, "--level", "L3", "--json", "--execute"], expect);

const DECLARED = contains("declares the run unattended in its committed config");

const refusesTheDeclaredRun: RunStep = gate("the gate is asked to merge the feature branch", [
  exits("the gate refuses an unattended run that has no custody stamp", 1),
  prints("the verdict is a refusal", "verdict", equals("refuse")),
  prints("nothing was merged", "merged", equals(false)),
  prints("the committed declaration was read from the base branch", "committed_declaration.state", equals("declared")),
  prints("the refusal names the committed declaration", "blockers", itemsWhere([field("", textThat(DECLARED))], atLeast(1))),
  fileAbsent("no merge record is written", MERGE_RECORD),
]);

const committedDeclarationHolds: Journey = journey({
  name: "git-only-merge-gate-keeps-a-committed-unattended-declaration",
  proves: "The git-only merge gate refuses an unstamped L3 run when the base branch's committed configuration declares runs unattended, although the local overlay says otherwise, and leaves the base branch where it was.",
  forks: [],
  fixture: "empty-repository",
  steps: [
    ...declaredRepository,
    refusesTheDeclaredRun,
    git("the base branch is looked at", ["rev-parse", "main"], [stdout("the base branch is where it was before the gate ran", contains("{base}"))]),
  ],
});

const alreadyMergedShortcut: Journey = waitingOn(
  {
    ticket: "FAFF-1493",
    fault: "the git-only merge gate's already-merged shortcut writes a merge record and answers merge-ok without checking the unattended declaration committed on the base branch",
    step: "the gate is asked again after the branch is already on the base",
  },
  {
    name: "git-only-merge-gate-already-merged-keeps-the-committed-declaration",
    proves: "When the feature branch is already on the base branch, the git-only merge gate still refuses an unstamped run the base branch declares unattended, and writes no merge record.",
    forks: [],
    fixture: "empty-repository",
    steps: [
      ...declaredRepository,
      refusesTheDeclaredRun,
      arrange("the base branch is moved to the feature branch's tip by hand", "git", ["update-ref", "refs/heads/main", "{tip}"]),
      gate("the gate is asked again after the branch is already on the base", [
        exits("the gate still refuses", 1),
        prints("the verdict is a refusal", "verdict", equals("refuse")),
        prints("the committed declaration was read from the base branch", "committed_declaration.state", equals("declared")),
        fileAbsent("no merge record is written", MERGE_RECORD),
      ]),
    ],
  },
);

const undeclaredAlreadyMerged: Journey = journey({
  name: "git-only-merge-gate-already-merged-records-an-undeclared-run",
  proves: "When nothing declares the run unattended and the feature branch is already on the base branch, the git-only merge gate answers merge-ok without merging again and writes the merge record for the head it saw.",
  forks: [],
  fixture: "empty-repository",
  steps: [
    ...declaredRepository.map((step) => (step.name === "the base branch declares runs unattended" ? writeFile(step.name, "{repo}/.faff/config.yaml", "appetite: high\n") : step)),
    arrange("the base branch is moved to the feature branch's tip by hand", "git", ["update-ref", "refs/heads/main", "{tip}"]),
    gate("the gate is asked after the branch is already on the base", [
      exits("the gate answers merge-ok", 0),
      prints("the verdict is merge-ok", "verdict", equals("merge-ok")),
      prints("the branch is reported as merged", "merged", equals(true)),
      prints("the committed read found no declaration", "committed_declaration.state", equals("not-declared")),
      fileJson("the merge record names the head the gate saw", MERGE_RECORD, "head_sha", equals("{tip}")),
      fileJson("the merge record says the run's integrity was not asserted", MERGE_RECORD, "integrity", equals("unasserted")),
    ]),
  ],
});

export const MERGE_GATE: readonly Journey[] = [committedDeclarationHolds, alreadyMergedShortcut, undeclaredAlreadyMerged];
