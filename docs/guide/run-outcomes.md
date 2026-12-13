# Why a finished run can still need you

One automated run shipped every ticket it admitted. Another reached its
stopping point before either build began. In both snapshots the owner
recorded `done`, `faff runcheck` passed and `faff disposition` returned
`needs-attention`.

Those results describe different parts of the same job.

| Question | Evidence | What a positive result means |
|---|---|---|
| Did the worker finish? | `owner.status: done` | The worker closed its run. |
| Is every admitted ticket accounted for? | `runcheck` | Each admitted ticket has a recognised outcome. A budget stop counts. |
| Is anything waiting for an operator? | `disposition` | The local records show a problem or a decision to follow up. |
| Did the change work? | Pull request, tests and observations after merge | The available checks support a claim about the behaviour they covered. |

## Two real runs, both marked done

The [paired run records](https://github.com/shftwst/faff/blob/main/verification/evidence/paired-run-walkthroughs.md)
come from the same repository ten days apart. They show how admission
and permission to start a build can differ.

| What the ledger recorded | 24 July 2026 | 3 August 2026 |
|---|---|---|
| Tickets admitted to build | 2 | 7 |
| Attempt limit | 0 | 500 |
| Admitted tickets at this checkpoint | Both `unreached-budget` | All seven `shipped` |
| Other tickets | Two routed out | Ten parked |
| Human follow-up | Decide whether to fund another run | Investigate parked tickets and the recorded abort |

### July's run stopped after admission

The operator had allowed automation to consider the work. Two tickets
passed preparation and qualified for the build queue. The next budget
check found a zero-attempt limit with instructions to escalate.

Both outcomes were `unreached-budget` at the [checkpoint used in the
tutorial](first-run.md). A later snapshot from the same run records one
ticket as `shipped` after the run ended. A decision about retrying either
ticket needs the latest tracker and repository state.

The ledger records `budget-escalated(max_attempts)`. It shows which limit
stopped the run. It cannot tell us who chose that value or whether they
intended it. Zero is a historical setting here. The current `--max` flag
requires a positive number, and [prep alone](unattended.md#expand-the-queue)
has its own option.

### August's run delivered the admitted work

The attempt limit left room for all seven builds. For one change, the
event log records admission at sequence 27, a build start at 31 and
`shipped` at 38. The pull request confirms a merge. The acceptance
checklist and review verdict record what the builder and reviewer judged.

The ten parked tickets were outside that admitted set. They still appear
in the report. An earlier `aborted-resumable` marker also remains in the
ledger alongside the final `done` owner status. The current CLI flags that
marker independently. Neither check erases the seven merges.

## What the operator owns

The operator chooses which tickets may run and how much work to allow.
The factory records decisions within those limits. A later reviewer can
compare those records with the change that reached the repository.

Both stored event chains verify. That establishes the recorded sequence
against its saved witness. It cannot establish whether a test covered
the right behaviour. For the [CSV example](unattended.md#run-one-ticket),
a passing test for an empty result leaves the header in a non-empty export
unexamined. The ticket requires both.

To check a job of your own, [review the run](inspect-a-run.md) and
[verify the evidence](verify-run-evidence.md).
