# Evidence and its limits

A merged pull request tells you which change reached a branch. It leaves
other questions open. Did the review cover that revision? Did every
accepted ticket get an outcome? Could the runner change the evidence?

## What the published runs show

| Record | What happened | What remains open |
|---|---|---|
| [Two factory runs](../guide/run-outcomes.md) | One reached its attempt limit and another merged seven changes. Both recorded outcomes for admitted tickets. | The ledger alone cannot establish that a change met the customer's need. |
| [Fly.io delivery](https://github.com/shftwst/faff/blob/main/verification/external-verification/results/2026-08-12-fly-l3-faff-472/README.md) | A pull request merged. A builder had edited the run ledger and the full suite failed after merge. | The case failed its own test for a clean governed delivery. It measured one run. |
| [Interactive Codex run](https://github.com/shftwst/faff/pull/510) | A person guided the change through merge. Work escaped the intended worktree. | The run leaves automated operation and isolation unproven. See [agent harnesses](../guide/harness-support.md). |
| [Public claims audit](https://github.com/shftwst/faff/blob/main/verification/audits/2026-08-07-FAFF-732-public-trust-claims.md) | The audit mapped specific claims to enforcing checks and observations. | Its findings apply to the versions reviewed. Full lights-out delivery remains a preview. |

The [external verification protocol](https://github.com/shftwst/faff/blob/main/verification/external-verification/protocol/v0.1/README.md)
defines how to report a result. The [case index](https://github.com/shftwst/faff/blob/main/verification/external-verification/README.md)
separates results from planned tests and examples. A reproducible independent
demonstration of the complete lights-out path is still outstanding.

## How a review changed a rule

During an interactive build for [PR #1178](https://github.com/shftwst/faff/pull/1178),
we changed how faff retries a review when the service goes offline. The
proposed code let an agent raise its own retry limit with a command-line
flag.

| Record | What happened |
|---|---|
| [First review](https://github.com/shftwst/faff/blob/dc23bdf283b1d8d0db983d22791a151bd6753a2c/.faff/anchors/run-20261101-152316-graft-FAFF-1417/FAFF-1417/review-verdict.json#L183-L205) | The reviewer flagged the risk. The record lists it as `accepted-risk` because the skill never passed the flag. |
| [Second review](https://github.com/shftwst/faff/blob/dc23bdf283b1d8d0db983d22791a151bd6753a2c/.faff/anchors/run-20261101-152316-graft-FAFF-1417/FAFF-1417/review-verdict.json#L308-L332) | An independent reviewer raised the same issue as `major`. |
| [Amended spec](https://github.com/shftwst/faff/blob/dc23bdf283b1d8d0db983d22791a151bd6753a2c/records/specs/2026-11-01-FAFF-1417-faff-spec-review-round-and-hold-move-prep-s-round-write-convergence-and-outage-rules-from-prose-into-commands-design.md#L9) | The operator amended the rule so the flag could only lower the limit during a run. |
| [Regression test](https://github.com/shftwst/faff/blob/dc23bdf283b1d8d0db983d22791a151bd6753a2c/test/spec-review-hold.test.mjs#L187-L201) | With the limit set to two retries, the CLI accepts one and refuses five. |

The final verdict was `pass`. Both reviews and the operator's decision
are in the same commit as [the code that enforces the limit](https://github.com/shftwst/faff/blob/dc23bdf283b1d8d0db983d22791a151bd6753a2c/plugin/skills/faff/bin/lib/spec-review-hold.ts#L281-L285).

## Which record answers which question?

**Outcomes.** A ledger accounts for tickets admitted to a particular run.
An earlier snapshot can differ from the state after a later recovery.
The [recorded run tutorial](../guide/first-run.md) uses a specific checkpoint
so you can reproduce the decision.

**Integrity.** A signature can establish which key signed a record. A key
held by the runner gives you less separation than a key held by a different
service. Even a valid signature covers only what was recorded.

**Correctness.** A reviewer can compare the requirements with the tests
and the merged revision. A deployment needs its own evidence. A green
check in one repository says little about a second project with different
rules and credentials.

See [verify run evidence](../guide/verify-run-evidence.md) for the commands
and [the record formats](https://github.com/shftwst/faff/blob/main/verification/evidence/README.md)
for the underlying files.
