// Journeys through the merge gate.

import { arrange, arrangeKeeping, atLeast, contains, equals, exactly, exits, faff, field, fileAbsent, fileJson, git, itemsWhere, journey, prints, stderr, stdout, textThat, writeFile } from "../build.ts";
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

/** The same repository with a base configuration that declares nothing about attendance. */
const undeclaredRepository: readonly Step[] = declaredRepository.map((step) => (step.name === "the base branch declares runs unattended" ? writeFile(step.name, "{repo}/.faff/config.yaml", "appetite: high\n") : step));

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

// Was marked as waiting on FAFF-1493 until the fix landed in pull request 1721.
const alreadyMergedShortcut: Journey = journey({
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
});

const undeclaredAlreadyMerged: Journey = journey({
  name: "git-only-merge-gate-already-merged-records-an-undeclared-run",
  proves: "When nothing declares the run unattended and the feature branch is already on the base branch, the git-only merge gate answers merge-ok without merging again and writes the merge record for the head it saw.",
  forks: [],
  fixture: "empty-repository",
  steps: [
    ...undeclaredRepository,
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

const baseIs = (name: string, place: string, claim: string): RunStep => git(name, ["rev-parse", "main"], [stdout(claim, contains(place))]);

const fastForwards: Journey = journey({
  name: "git-only-merge-gate-fast-forwards-the-base-after-its-own-gate-run",
  proves: "In a repository with no remote, the merge gate runs the repository's gates itself, moves the base branch to the feature branch's tip and writes a merge record for that tip; asked again, it answers already merged.",
  forks: ["cli-governance.merge-gate-local-gates-ci", "cli-governance.merge-gate-local-land", "cli-governance.merge-gate-local-already-merged"],
  fixture: "empty-repository",
  steps: [
    ...undeclaredRepository,
    gate("the gate is asked to merge the feature branch", [
      exits("the gate merges", 0),
      prints("the verdict is merge-ok", "verdict", equals("merge-ok")),
      prints("the branch was merged", "merged", equals(true)),
      prints("the gate judged the feature branch's tip", "head_sha", equals("{tip}")),
      fileJson("the merge record names the tip", MERGE_RECORD, "head_sha", equals("{tip}")),
    ]),
    baseIs("the base branch is looked at", "{tip}", "the base branch is at the feature branch's tip"),
    gate("the gate is asked again", [exits("the second call succeeds", 0), prints("the answer says it was already merged", "note", equals("already merged"))]),
  ],
});

const ownTestsFail: Journey = journey({
  name: "git-only-merge-gate-refuses-when-the-repositorys-own-tests-fail",
  proves: "In a repository with no remote, a feature branch whose tests fail is not merged: the base branch stays where it was and no merge record is written.",
  forks: ["cli-governance.merge-gate-local-gates-ci"],
  fixture: "empty-repository",
  steps: [
    ...undeclaredRepository.map((step) => (step.name === "the feature branch has work on it" ? writeFile("the feature branch breaks the test script", "{repo}/package.json", JSON.stringify({ scripts: { test: "false" } })) : step)),
    gate("the gate is asked to merge the feature branch", [
      exits("the gate refuses", 1),
      prints("the verdict is a refusal", "verdict", equals("refuse")),
      prints("nothing was merged", "merged", equals(false)),
      prints("the gate's own run of the tests was red", "ci_state", equals("ci-red")),
      fileAbsent("no merge record is written", MERGE_RECORD),
    ]),
    baseIs("the base branch is looked at", "{base}", "the base branch is where it was"),
  ],
});

const baseMoved: Journey = journey({
  name: "git-only-merge-gate-refuses-when-the-base-moved",
  proves: "In a repository with no remote, a feature branch that is behind the base branch is not merged: the gate asks for a rebase and moves nothing.",
  forks: ["cli-governance.merge-gate-local-ff-only"],
  fixture: "empty-repository",
  steps: [
    ...undeclaredRepository,
    arrange("the base branch is checked out", "git", ["checkout", "--quiet", "main"]),
    writeFile("another change lands on the base branch", "{repo}/later.txt", "the base moved on\n"),
    arrange("stage that change", "git", ["add", "--all"]),
    arrange("commit that change", "git", ["commit", "--quiet", "--message", "The base moves on"]),
    arrangeKeeping("the base branch's new tip is noted", "moved", "git", ["rev-parse", "main"]),
    arrange("the feature branch is checked out again", "git", ["checkout", "--quiet", "feature"]),
    gate("the gate is asked to merge the feature branch", [
      exits("the gate refuses", 1),
      prints("the verdict is a refusal", "verdict", equals("refuse")),
      prints("the refusal asks for a rebase", "blockers", itemsWhere([field("", textThat(contains("rebase 'feature' onto 'main' first")))], atLeast(1))),
      fileAbsent("no merge record is written", MERGE_RECORD),
    ]),
    baseIs("the base branch is looked at", "{moved}", "the base branch is where the other change left it"),
  ],
});

const refusesWithRemote: Journey = journey({
  name: "git-only-merge-gate-refuses-a-repository-that-has-a-remote",
  proves: "The git-only merge gate does nothing in a repository that has a remote: it exits 2 and points at the pull request path.",
  forks: ["cli-governance.merge-gate-local-remote-guard"],
  fixture: "timer-kit",
  steps: [
    arrangeKeeping("the base branch's tip is noted", "base", "git", ["rev-parse", "main"]),
    arrange("a feature branch is started", "git", ["checkout", "--quiet", "-b", "feature"]),
    writeFile("the feature branch has work on it", "{repo}/feature.txt", "feature work\n"),
    arrange("stage the work", "git", ["add", "--all"]),
    arrange("commit the work", "git", ["commit", "--quiet", "--message", "Feature work"]),
    gate("the git-only gate is asked to merge", [exits("the call is a usage error", 2), stderr("the refusal points at the pull request path", contains("use the PR path")), fileAbsent("no merge record is written", MERGE_RECORD)]),
    baseIs("the base branch is looked at", "{base}", "the base branch is where it was"),
  ],
});


// --- an excepted criterion that a person ratified ---------------------------------------------------------------------

const RATIFIED_RUN = "run-20270102-090000-l2-interactive";
const RATIFIED_FOLDER = `{folder}/${RATIFIED_RUN}`;
const RATIFIED_ANCHOR = `{repo}/.faff/anchors/${RATIFIED_RUN}/${ISSUE}`;
const RATIFIED_RECORD = `${RATIFIED_FOLDER}/${ISSUE}/merge-record.json`;
const EXCEPTED_ID = "kit-1#ac-2";

// The bytes of the acceptance checklist and of the ratification file a person's `faff ac-exception ratify` writes for
// it (documented in the ratification schema), and the SHA-256 of that file, which its stamp event carries.
const EXCEPTED_CHECKLIST = "{\"schema_version\":1,\"all_verified\":false,\"criteria\":[{\"ac\":\"the report opens\",\"verified\":\"npm test passes\",\"passed\":true,\"ac_id\":\"kit-1#ac-1\",\"human_only\":false,\"verifications\":[{\"kind\":\"command\",\"locator\":\"npm test\"}]},{\"ac\":\"the report lists every row\",\"verified\":\"Unverified: the source has no rows\",\"passed\":false,\"ac_id\":\"kit-1#ac-2\",\"human_only\":false,\"verifications\":null,\"text_sha256\":\"1aa65d6c39a8012a7f05c777e221946594aeea0d0d3e66386f8021a77ab1ff91\",\"exception\":{\"justification\":\"the source has no rows\",\"built_instead\":\"an empty report\",\"recorded_at\":\"2027-01-01T10:00:00.000Z\"}}]}";
const RATIFICATION_FILE = "{\"schema_version\":1,\"faff_version\":\"0.0.0\",\"issue\":\"KIT-1\",\"ratifications\":[{\"ac_id\":\"kit-1#ac-2\",\"text_sha256\":\"1aa65d6c39a8012a7f05c777e221946594aeea0d0d3e66386f8021a77ab1ff91\",\"outcome\":\"ratified\",\"subject\":{\"kind\":\"ac-checklist\",\"sha256\":\"2304271f00645ecd4ddd0bdd4cd92fc606159dd438521d1d6ffcf13c96ccd10c\"},\"decided_by\":\"Ada Lovelace <ada@example.com>\",\"role\":\"operator\",\"authentication\":\"self-declared\",\"reason\":\"Ada accepts the empty report for this release\",\"decision_ref\":null,\"recorded_at\":\"2027-01-02T09:00:00.000Z\"}]}";
const STAMP_EVENT = JSON.stringify({ type: "ac-exception-ratification-stamp", issue: ISSUE, data: { issue: ISSUE, sha256: "98723877dcae4c21b277d3fcab0d46a2dd012b7125d74a91967afef52b66fa19" } }) + "\n";

const ratifiedRepository = (ratified: boolean): readonly Step[] => [
  writeFile("the repository has a test script that passes", "{repo}/package.json", JSON.stringify({ scripts: { test: "true" } })),
  arrange("stage the base files", "git", ["add", "--all"]),
  arrange("commit the base files", "git", ["commit", "--quiet", "--message", "Base"]),
  arrange("start the feature branch", "git", ["checkout", "--quiet", "-b", "feature"]),
  writeFile("the feature branch has work on it", "{repo}/feature.txt", "feature work\n"),
  writeFile("the feature branch commits the run's level, L2", `${RATIFIED_ANCHOR}/run-ledger.json`, JSON.stringify({ run_id: RATIFIED_RUN, level: "L2" })),
  writeFile("the feature branch commits the checklist with one criterion unmet by exception", `${RATIFIED_ANCHOR}/ac-checklist.json`, EXCEPTED_CHECKLIST),
  writeFile("the feature branch commits the events", `${RATIFIED_ANCHOR}/events.jsonl`, ratified ? STAMP_EVENT : ""),
  ...(ratified ? [writeFile("the feature branch commits the person's ratification", `${RATIFIED_ANCHOR}/ac-exception-ratification.json`, RATIFICATION_FILE)] : []),
  arrange("stage the feature work", "git", ["add", "--all"]),
  arrange("commit the feature work", "git", ["commit", "--quiet", "--message", "Feature work and the run's evidence"]),
  writeFile("the run folder holds the same checklist", `${RATIFIED_FOLDER}/${ISSUE}/ac-checklist.json`, EXCEPTED_CHECKLIST),
  writeFile("the review passed", `${RATIFIED_FOLDER}/${ISSUE}/review-verdict.json`, JSON.stringify({ signal: "pass", findings: [] })),
];

const ratifiedGate = (name: string, expect: RunStep["expect"]): RunStep =>
  faff(name, ["merge-gate", "--local", "--issue", ISSUE, "--run-dir", RATIFIED_FOLDER, "--level", "L2", "--json", "--execute"], expect);

const ratifiedException: Journey = journey({
  name: "git-only-merge-gate-accepts-an-excepted-criterion-a-person-ratified",
  proves: "On an attended run (L2), the git-only merge gate merges when the only unmet criterion is recorded as an exception and the committed anchor holds a stamped ratification that still matches it, names the criterion in the result and the merge record, and leaves the criterion unmet in the checklist.",
  forks: [],
  fixture: "empty-repository",
  steps: [
    ...ratifiedRepository(true),
    ratifiedGate("the gate is asked to merge the feature branch", [
      exits("the gate merges", 0),
      prints("the verdict is merge-ok", "verdict", equals("merge-ok")),
      prints("the result names the ratified criterion", "ac_exceptions_ratified", equals([EXCEPTED_ID])),
      fileJson("the merge record names the criterion", RATIFIED_RECORD, "ac_exceptions_ratified", itemsWhere([field("ac_id", equals(EXCEPTED_ID))], exactly(1))),
      fileJson("the checklist still says the criterion is unmet", `${RATIFIED_FOLDER}/${ISSUE}/ac-checklist.json`, "all_verified", equals(false)),
    ]),
  ],
});

const unratifiedException: Journey = journey({
  name: "git-only-merge-gate-refuses-an-excepted-criterion-nobody-ratified",
  proves: "On an attended run (L2), the git-only merge gate refuses the same anchor without the ratification, names the criterion by its id only, merges nothing and writes no merge record.",
  forks: [],
  fixture: "empty-repository",
  steps: [
    ...ratifiedRepository(false),
    arrangeKeeping("the base branch's tip is noted", "base", "git", ["rev-parse", "main"]),
    ratifiedGate("the gate is asked to merge the feature branch", [
      exits("the gate refuses", 1),
      prints("the verdict is a refusal", "verdict", equals("refuse")),
      prints("nothing was merged", "merged", equals(false)),
      prints("the refusal names the unratified criterion", "blockers", itemsWhere([field("", textThat(contains(`${EXCEPTED_ID}: unmet by exception, not ratified`)))], exactly(1))),
      fileAbsent("no merge record is written", RATIFIED_RECORD),
    ]),
    baseIs("the base branch is looked at", "{base}", "the base branch is where it was"),
  ],
});

export const MERGE_GATE: readonly Journey[] = [committedDeclarationHolds, alreadyMergedShortcut, undeclaredAlreadyMerged, fastForwards, ownTestsFail, baseMoved, refusesWithRemote, ratifiedException, unratifiedException];
