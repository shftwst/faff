# Require evidence on GitHub pull requests

A factory pull request carries an **anchor**, a snapshot of one issue's
evidence. The `governance-check` GitHub Action checks the snapshot in the
pull request. As repository administrator, you decide which branches
require the check and what to do when a pull request has no evidence.

## Choose a policy

| Target branch | `on-missing` | Result when the pull request carries no anchor or run |
|---|---|---|
| Only factory changes land here | `fail` | Block the pull request. |
| People also submit changes by hand | `pass` (default) | Allow it and report `no governance artifacts carried`. |

The Action uses changed files to find evidence. It cannot tell a human pull
request from an automated one that omitted its anchor. If every change must
carry evidence, use `fail`. Both policies check an anchor when present.

A run directory alone triggers `anchor-missing-for-run-dir`. The Action
warns and checks the run under `pass`, or blocks it under `fail`. **Keep live
run directories out of Git.** They can contain private signing keys. Use
`.faff/anchors/<run-id>/<issue>/` for factory pull requests.

## 1. Add the workflow

Copy the [Action](https://github.com/shftwst/faff/blob/main/.github/actions/governance-check/action.yml)
and the full `plugin/skills/faff/` directory from one reviewed faff revision.
The Action's `faff-version` download fetches only the launcher. The launcher
also needs its neighbouring modules and schemas.

From the root of your project, set `source_repo` to a local clone of faff
and `revision` to the reviewed commit. Skip this copy inside faff itself.

```sh
source_repo=../faff
revision='replace-with-reviewed-commit-sha'
git -C "$source_repo" archive "$revision" \
  .github/actions/governance-check plugin/skills/faff | tar -xk
node plugin/skills/faff/bin/faff evidence capabilities --json
```

The `-k` option keeps existing files. Resolve any conflicts before using
the copied files. Merge both paths into the base branch **before the first
pull request with an anchor**. The Action needs the validator in that commit.
Review both paths together when upgrading. If you use the Action directly
from `shftwst/faff`, pin `uses` to the same full commit SHA and keep the
full CLI directory at the path above.

Add `.github/workflows/governance.yml`. This example expects evidence on
every pull request. For a mixed branch, change `on-missing` to `pass` before
the first run.

```yaml
name: governance-check

on:
  pull_request:
    types: [opened, synchronize, reopened, edited]

permissions:
  contents: read

jobs:
  governance-check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - uses: ./.github/actions/governance-check
        with:
          on-missing: fail
          evidence-schema: require
```

Full history lets the Action compare base and head commits. If you use
different evidence paths, set `anchors-path` and `artifacts-path`. Defaults
are `.faff/anchors` and `.faff/runs`. Downloading files into the checkout
alone will not put them in the pull request diff.

## 2. Require the check on the base branch

1. Run the workflow on a test pull request. Check the job summary for the
   expected issue and anchor. Try a pull request without an anchor too,
   and confirm it receives the outcome you chose.
2. Add human maintainers to `.github/CODEOWNERS` for `/.github/`,
   `/plugin/skills/faff/`, `/verification/` if present and
   `/.commissaire/trust.toml` if you use a separate signer. Keep the runner
   out of those owner groups.
3. Under Settings, Rules, Rulesets, choose the rule for the target branch.
   Require pull requests, code owner review and the `governance-check`
   status. Keep existing required checks. Use the exact job name GitHub
   reported. Review who can bypass the rules.
4. With `gh` authenticated, check what faff can read. Replace `main` with
   your base branch.

```sh
faff branch-protection-check --branch main --json
```

Look for `governance-check` in `required_checks` and
`"code_owner_review": true`. A `protected` result alone can mean another
check is required. A `null` code owner setting means the probe found no
applicable pull request rule. The command only reports settings.

## Read the job summary

| Check | What to look for |
|---|---|
| `integrity` | Event and effect logs match their recorded hashes and chain heads. Where signed decisions are present, the validator also checks their signatures. |
| `merge_floor` | Check for a complete acceptance checklist, a `pass` review that stands and, when a strict holdout applies, a `meets-spec` evaluation. The check skips a run-level snapshot if the ledger explicitly records that the issue did not ship. |
| `evidence_schema` | The [evidence files](https://github.com/shftwst/faff/blob/main/verification/evidence/v0.3/anchor-manifest.md) conform to their schemas. |
| Evidence schema (base commit) | A second check uses the validator from the base commit to find and check anchors. It accepts only compatible additions from proposed schemas. |

When a run directory is present the Action also checks completeness, budget
and the run owner's recorded status. Heartbeat age and inconsistencies
between the timeline and ledger are reported for review. Those run-wide
checks do not apply to a pull request snapshot.

`evidence-schema: require` is the default. `report` turns schema failures
into warnings during a rollout. The `evidence-result` output still reports
the base validator's result. Integrity failures block either way. For old
logs, `legacy-policy` controls how to treat an [unverifiable or mixed
chain](https://github.com/shftwst/faff/blob/main/verification/evidence/v0.2/anchor-integrity.md)
(`pass` by default, `warn` or `fail`). A mismatched chain head always fails.

## Criteria about the pull request description

A criterion about the pull request's own description is graded against the
description text recorded at grading. On a `pull_request` event the Action
hands the description to `faff governance-check` as data, through the
`--pr-body-file FILE` option. The file holds the published description as
UTF-8 text. An unreadable file exits 2 before any check runs. Without the
option, a passing criterion of this kind fails with `ac-checklist.json
incomplete: PR narrative is unavailable for its passing content criteria`.

The `edited` trigger runs the check again whenever the description changes,
so the result follows the text the merge gate will read. Some edit paths,
such as an edit through the API by an app, start no run. If a check shows
the old result after an edit, start a new run with the new text: push a
commit, edit the description again in the web interface, or close and reopen
the pull request. The merge gate still reads the live description.

To check by hand:

```sh
gh pr view 123 --json body -q .body > body.md
faff governance-check --anchor-dir .faff/anchors/RUN/ISSUE --pr-body-file body.md
```

## Resolve a failure

| Finding | Next action |
|---|---|
| `PR narrative differs from the evidence for <criterion>` | Restore the description text that was graded, or have the factory verify the criterion again against the new text. |
| Missing or failed `review-verdict` | Have the factory review the change and produce a fresh anchor. Keep the failed evidence for diagnosis. |
| `review-verdict needs-human` with `review finding` lines | The pass does not stand. A finding with no settled outcome needs a new review that settles it. A `major` or `critical` accepted risk needs an acceptance: a person runs `faff review-acceptance record` at a terminal (the record is self-declared), then the factory mints a fresh anchor. `faff review-acceptance status` names each blocking finding. |
| A criterion reported `unmet by exception` | The merge stays refused until a person runs `faff ac-exception ratify` at a terminal for it on an attended run (L1 or L2) and the anchor is minted again. The record is self-declared. The anchor leg's merge floor accepts it only when the stamped ratification matches the anchored checklist on an attended run; the run-directory leg never does, and reports such a row as `not ratified, no trusted anchored level`. A regrade or a reworded criterion voids it, and `faff ac-exception status` shows the state. |
| `anchor-discovery-failed` | Check that both commits and their common ancestor are available and the validator runs. |
| `evidence-validator-unavailable` | Restore the full CLI on the base branch before submitting evidence. |
| `anchor-path-unvalidated` | Check for misplaced files or symlinks. The only run-level file exception is `<run-id>/summary.md`. |
| `anchor-immutable` | Restore the merged snapshot unchanged. Run the build again to record a correction under a new run ID. |
| `auth-failed` or a chain mismatch | Preserve the original files. [Verify the run](verify-run-evidence.md) and compare the signer, logs and committed snapshot. |

## What the check can prove

A green job says the submitted evidence passed the configured rules.
Check for `no-artifacts` before citing it. The snapshot predates the merge,
and a runner that holds its own key can sign inaccurate records. A change
to the workflow itself can also change what runs, which is why human review
of those files matters.

Before treating the issue as delivered, [compare the run with the merged
revision](verify-run-evidence.md#check-the-completed-run). The
[faff workflow](https://github.com/shftwst/faff/blob/main/.github/workflows/governance.yml)
shows the mixed-branch policy in use.
