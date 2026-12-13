# Automated runs and isolation

Both forms of automation use the same delivery loop. The operator sets the
scope and limits, the factory admits eligible work and the dispatcher records
one outcome per admitted ticket. The [agent lanes](../../guide/architecture.md)
describe who builds, who checks the evidence and who can merge.

## What changes in the lights-out preview

| Decision | Ordinary automated run | Lights-out preview |
|---|---|---|
| Who starts it? | The operator or a scheduled job invokes [`faff-beep-boop`](../../guide/unattended.md#authorize-and-launch). The Claude Code marketplace command is `/faff:faff-beep-boop`. | `faff lights-out --check` checks readiness only. A successful `faff lights-out` launch creates the run directory to pass to the same skill. |
| What limits the work? | The operator can cap attempts, time or spend and can defer follow-up work. | A time or spend limit is required. An attempt limit alone is insufficient. The run always considers follow-up work. |
| What happens when review is unavailable? | The factory asks for independent review by default. An outage can leave a recorded skip and still permit a merge. | Preflight requires the independent reviewers. A mandatory review outage can hold or park work. |
| What does the evaluator check? | A normal build supplies acceptance and review evidence. | The evaluator exercises the running change against the full spec. The recorded holdout posture determines what the merge gate enforces. |
| Who acts on a sentry intervention? | The operator sees advice. With `autonomous.unattended` enabled, the runner acts on a pause or abort. | The runner acts on a pause or abort. |
| How does work end? | Usually `faff run-done` assesses progress. A tracker run with convergence disabled can stop at an empty queue. | `faff run-done` also checks the product requirements and escalated limits. An empty queue alone cannot establish completion. |

For launch conditions, refusal reasons and recovery, see
[run the factory](../../guide/unattended.md#lights-out-preview).

## Which boundary protects what

| Boundary | What to verify |
|---|---|
| Host and runner | The operator supplies the runner environment. Inspect mounts, credentials and network access. A passing `faff container-check` covers only its own probes. |
| Parallel builds | Each build has a worktree. This separates edits. Workers on a shared host can still share access to credentials and files. |
| Evaluator | The intended inputs are the full spec and a running feature. Check `lane-boundary.json`, launcher evidence and `holdout_posture` before claiming the evaluator could not read the implementation. |
| Application under test | The `env` slot can launch Docker Compose services. The `transport` slot supplies the evaluator's path to the service. These containers host the application. |
| Signing authority | Identify who held the signing key when the action was approved. A key held by the runner gives less independent evidence than one held by a separately controlled governor. |

See [holdout evidence](../../guide/architecture.md#how-much-does-a-holdout-prove)
and [who can approve a change](../../concept/execution-and-governance.md).

## Earlier design drawings

The [delivery loop](l3-l4-architecture.svg) and
[container permissions](l4-container-permission-model.svg) show an earlier
design with numeric labels, a single reviewer and one shared environment.
Use the [skills reference](../../guide/skills.md#factory-settings) for the
current defaults and the run's own records for evidence of isolation.
