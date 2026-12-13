# Glossary

Look up words that appear in a factory report, a skill or the
[CLI](../guide/cli.md). The [run review guide](../guide/inspect-a-run.md)
lists outcomes and who needs to act.

## Terms

| Term | Meaning | Where to look |
|---|---|---|
| Adapter | A skill that fills a slot and follows its contract. | `faff validate-adapters` |
| Admission | A decision to accept work into the build queue, or to accept a producer under a contract. | `run-ledger.json` or `commissaire contract status` |
| Admissibility | Whether the specification has checks the factory can evaluate for the requested run. | `faff admissible` |
| Anchor | A snapshot of a ticket's evidence committed with the change before merge. | [Verify a pull request](../guide/verify-run-evidence.md#check-a-pull-request) |
| Appetite | How much judgement the factory may exercise within authorized work. | [Configuration](../guide/configuration.md#appetite) |
| Automated | A mode in which the factory can act on eligible work without waiting for a person at each step. | [Run the factory](../guide/unattended.md) |
| Born-verifiable | A completion criterion that an evaluator can check directly, such as an assertion or scenario. | `faff dod classify` |
| Cage | The container supplied by the operator to restrict a worker's access. | `faff container-check` |
| Channel | One way Sentry can respond to a problem, such as stopping and reassigning a task. | `faff sentry check` |
| Commissaire | The subsystem that checks permissions and records signed decisions for governed actions. | [Who can approve a change?](../concept/execution-and-governance.md) |
| Concurrency | The number of independent builds that may run at once. The default cap is four. | `slots.concurrency` and `concurrency_max` |
| Conformed to contract | A signed conclusion about the recorded actions of a unit of work. | `conformed_to_contract` |
| Contract | The required shape of a worker's output, or the declared scope of permitted actions for a producer. | `faff contract NAME --describe` or `commissaire contract status` |
| Delegated | A criterion assigned to another check outside the independent evaluator's remit. | `verification_tier` |
| Dial | An older term for a setting such as appetite. | `appetite` |
| Disposition | Whether the run has recorded problems that need attention. | `faff disposition` |
| DoD | Definition of done. The criteria for accepting the change. | `faff dod classify` |
| Effect | An action with a target, such as a merge into a branch. | `commissaire effect authorize` |
| Envelope | The fields, types and structure of a contract payload, or the limits in a budget. | `faff contract NAME --describe` or `budget.envelope` |
| Escape | An observed action outside the declared scope. | `commissaire effect reconcile` |
| Evaluator | A worker that tests the result against the specification. | `slots.evaluator` |
| Factory | The part of faff that prepares, builds, reviews and delivers changes. | [How the factory works](../concept/what-is-faff.md) |
| Fence | A restraint that blocks a specific action, such as a worker merging independently. | [Agent lanes](../guide/architecture.md) |
| Floor | A minimum requirement. A merge floor lists checks required to merge. | `faff merge-gate` |
| Gate | A check that determines whether work may continue. | `faff gates run` or `faff merge-gate` |
| Graft | Build a ticket from its specification. | `faff-graft` skill |
| Governed action | An action that requires a recorded decision under an admitted contract. | [Commissaire](../concept/execution-and-governance.md) |
| Harness | The environment that loads skills and provides the agent's tools and permissions. | [Agent harnesses](../guide/harness-support.md) |
| Heartbeat | A progress signal that a worker is still active. | `faff heartbeat` |
| Holdout | An acceptance scenario withheld from the builder and checked separately. | `faff holdout verdict` |
| Implementor | The worker responsible for changing the code. | [Agent lanes](../guide/architecture.md) |
| Interactive | A mode in which you answer questions during the session and decide whether to merge. | [Interactive tutorial](../guide/walkthroughs.md) |
| Lane | One worker's job, with defined inputs, access and outputs. | [Who can see what](../guide/architecture.md#who-can-see-what) |
| Leash | A hold on closing a group of work until the required evaluation results arrive. | `faff holdout verdicts` |
| Ledger | The run's record of accepted tickets, outcomes, limits and status. | `run-ledger.json` |
| Lights-out | A preview of automated work with extra conditions for running without scheduled supervision. | [Preview requirements](../guide/unattended.md#lights-out-preview) |
| Mint | Create a new run record after preflight passes. | `faff lights-out` |
| Orchestrator | The agent coordinating the queue, workers and handoffs. | [Agent lanes](../guide/architecture.md) |
| Park | Set aside a ticket and record the decision it still needs. | `summary.md` and the tracker |
| Prep | Turn a ticket into a specification and attach it to the issue. | `faff-prep` skill |
| PRDR | Product requirements decision record. It records a decision that affects the product scope. | `faff prdr` |
| Producer | A worker or program that submits a claim, result or request under a contract. | `commissaire contract admit` |
| `reason_code` | A machine-readable reason attached to a decision. | Holdout record |
| Region | A section of a tracker comment faff can update, or a group of CLI commands with shared dependency rules. | Review comment markers or `faff regions check` |
| Rung | A step in a sequence of checks or isolation options. | `faff gates discover` |
| Seam | A handoff where one component can be replaced while preserving its interface. | [Change a skill](../guide/change-a-skill.md) |
| Sentry | The supervisor that detects stalled or repeatedly failing work and can stop a configured run. | `faff sentry check` |
| Slot | A setting that selects the skill to use for one job. | [Factory settings](../guide/skills.md#factory-settings) |
| Spec | The specification that records the expected behaviour and how to check it. | `faff-prep` skill |
| Tidy | Review the backlog for duplicates, dependencies and status changes. | `faff-tidy` skill |
| Tier | A classification such as build complexity or the scope of an external verification case. | `build-tier` or the [case index](https://github.com/shftwst/faff/blob/main/verification/external-verification/README.md) |
| Verdict | A result chosen from the values a contract allows. | `faff contract NAME --describe` |
| Wave | One pass through the queue, including a fresh check of tracker state. | `faff-beep-boop` skill |
| Worktree | A separate Git checkout for one change. It shares the repository's Git data. | `faff worktree-root` |

## Naming decisions

Use **interactive** and **automated** to describe how people work with faff.
Name the specific check when describing a minimum requirement. Use
**adapter** in prose and preserve spellings such as `routing_adaptor`
in configuration. See [names and language](../concept/positioning-and-language.md).
