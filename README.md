# faff

**You should be able to stop watching your agents and still answer for what they ship.**

faff is an **agentic software factory**. It can turn a product brief into
a roadmap, put specifications through adversarial review, build changes
in parallel and merge them under rules you set in advance.

[Set up faff](docs/guide/setup.md) ·
[Compare agent harnesses](docs/guide/harness-support.md) ·
[Read the docs](docs/guide/intro.md)

## Decide what to delegate

Choose the tickets and budget for an [automated run](docs/guide/unattended.md).
On the same board, work [interactively](docs/guide/walkthroughs.md) on
changes where you want to shape the design or approve the merge yourself.

| Your decision | What faff does while you're away |
|---|---|
| What the product must do | Agents can [propose changes to the plan](docs/concept/what-is-faff.md#who-can-change-the-plan). The builder cannot approve new criteria for its own work. |
| What counts as evidence | A separate evaluator can [test the running software](docs/guide/architecture.md#how-much-does-a-holdout-prove) against scenarios withheld from the builder. |
| What can merge | In governed runs, [Commissaire](docs/concept/execution-and-governance.md) signs the decision to allow or deny a merge. Missing evidence can block a change even after review passes. |
| When to step in | faff [puts the question on the ticket](docs/guide/inspect-a-run.md#find-the-next-action) and keeps working on independent changes. |

[Checkpoints](docs/concept/what-is-faff.md#how-a-later-run-picks-up-the-work)
let another agent pick up the work. The specification and review findings
stay in Git with the code, so you can [trace a decision](docs/concept/governing-principles.md#what-survives-the-session)
long after the session ends. In governed runs, you can also
[check the signed permission](docs/guide/verify-run-evidence.md) against
what actually merged.

[Explore the design](docs/concept/intro.md) ·
[See the evidence](docs/concept/evidence.md) ·
[Read the engineering papers](https://shftwst.dev/thinking/)

[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)
