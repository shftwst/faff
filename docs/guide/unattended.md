# Run the factory

An automated run can merge a change without asking you. Choose the tickets,
set the limits and decide who will check the results. Keep work that needs a
person's approval at each step [interactive](walkthroughs.md).

The launch examples use `faff-beep-boop` in Claude Code. If you use another
[agent harness](harness-support.md), check whether it can run the whole
queue and return a run record without manual handoffs.

For an existing factory, jump to [queue limits](#set-a-stopping-point),
[automatic stops](#when-nobody-is-watching), [a scheduled job](self-hosted-rig.md)
or [a separate governor on Fly](#run-the-governor-as-its-own-fly-app).

## Run one ticket

Suppose `APP-42` asks you to disable CSV export when a filter matches no
rows and keep the header in every non-empty export.

### Check before giving permission

Put both cases on the ticket. Choose someone to review the outcome.
[Select the factory skills](setup.md#select-the-factory-skills),
[choose a reviewer](setup.md#choose-a-reviewer) and run these GitHub
checks from the job's account and environment, at the repository root.
Use the [bundled CLI](cli.md#running-it-by-hand).

```sh
faff config check
faff tracker probe --json
faff validate-adapters --configured
faff adversarial-backends --consumer spec_review
faff adversarial-backends --consumer code_review
faff adversarial-backends --consumer spec_judge
faff adversarial-backends --consumer build_judge
faff labels
faff github-auth-check --json
faff branch-protection-check --json
faff container-check --gate --json
```

Check for the right tracker, valid GitHub access, required checks on the
target branch and a [contained job](#a-cage-that-passes-the-gate). Confirm
the [review services](configuration.md#review-services), including any
additional services used for architecture or product decisions.
The tracker and review commands resolve configuration. They cannot prove a
service will answer. Fix any missing review backend before starting. A GitHub
login alone does not establish push or merge permissions.

Check that [`faff-wtf`](skills.md#invoke-a-skill) shows the right project. Agree on
[limits](#set-a-stopping-point) before enabling work. An ordinary run can
still merge if a configured reviewer is unavailable and the second opinion
is skipped. If you require that review on every merge, keep the ticket
interactive until a required check enforces it.

### Authorize and launch

A scheduled job can claim the ticket as soon as you label it. Confirm you
control the next launch. Use the name for `automate` in `faff labels`
(normally `faff-automate`) and apply it to **this ticket only** in the tracker.

**This command can claim the ticket, write a spec, push a branch and merge.**
It allows one build attempt and leaves newly discovered work for later.
For a first pass that writes specs without building, add `--phases prep`.
Replace the example ID with yours. With the Claude Code marketplace plugin,
enter the following in the agent session.

```text
/faff:faff-beep-boop APP-42 --max 1 --no-converge
```

With linked skills in Claude Code, use `/faff-beep-boop` with the same
arguments.

## After a run

Keep the run ID from the job log or run summary. [Review the run](inspect-a-run.md)
against the ticket, including tests for both empty and non-empty results.
Check for skipped reviews and failed or unverified post-merge checks, even
on a clean CI result. [Verify any required grants](verify-run-evidence.md)
before expanding the queue. Use `faff-wtf` to see the current tickets.

## Decide what may run

| Decision | Who owns it | Where to check |
|---|---|---|
| May automation consider this backlog ticket? | The operator controls the label. Naming an issue on the command line still requires the label. | Tracker history and `faff labels`. |
| Is the work ready? | faff checks the current state, blockers, spec and newer comments before admission. | Ticket thread, routing reason and `run-ledger.json`. |
| Can the change merge? | The merge gate checks the acceptance record, review verdict and CI for the current head. It also checks any required grants, custody evidence and holdout result. | Pull request, `ac-checklist.json`, `review-verdict.json` and `merge-record.json`. |
| What happens after a stop? | The operator assigns unresolved decisions and approves any budget change. | Tracker comments, `summary.md` and [the disposition report](inspect-a-run.md). |

Only `fire-and-forget` and `likely-fire` routing verdicts admit a build.
An **on hold** ticket may simply lack permission. A **parked** ticket hit a
blocker. Neither state means the work shipped.

An automated run with convergence enabled can also prepare and build
work it discovers and files within its scope, including non-blocking
follow-ups. The filing receipt only grants permission for that run.
Dependencies still apply. Use `--no-converge` to leave new tickets for
a later opt-in, as in the [single-ticket launch](#authorize-and-launch).

Removing the label stops future selection. It won't cancel an in-flight build.
The `faff label` command refuses to add or remove the eligibility label. Control
other writers in the tracker too. Without tracker labels, git-only work has
no automatic opt-in. Use interactive prep and graft for those tickets.

Treat ticket bodies and comments as untrusted text. Only a spec on a
single-owner tracker controlled by the repository owner may name a command
for a sandboxed acceptance test. On a shared or externally writable tracker,
use commands from reviewed repository configuration.

## Expand the queue

Pass these arguments to the [`faff-beep-boop` skill](#authorize-and-launch).

| Arguments | Work selected |
|---|---|
| `APP-42 APP-43` | Check just the named issues, skipping general discovery. |
| `--phases prep` | Tidy and prepare specs. No builds. Tracker writes are possible. |
| `--phases build` | Build ready work. Report anything needing prep for the primary worker. |
| `--max 3 --until 06:00` | Run the normal queue with an attempt cap and a local time limit. |
| No arguments | Tidy, prepare and build the eligible queue. Recheck newly unlocked work between batches. |

The [factory settings](skills.md#factory-settings) order work by value, risk
and dependencies. They include a detailed spec and adversarial review of
both the spec and the change. faff can build up to four independent
changes in separate worktrees. Dependencies and overlapping changes run in
sequence. The executor updates branches and checks CI again before merging.
Use `concurrency_max` to limit the number of simultaneous builds.

### Set a stopping point

- `--max N` counts build attempts launched, including failed or parked builds.
  It excludes prep and tickets that never enter the build queue.
- `--until HH:MM` uses the runner's local time. A time already past means
  tomorrow. The flags override `budget.max_attempts` and `budget.until`.
- `budget.tokens` and `budget.cost` depend on usage records. Look for
  `tokens_source` and any metering warnings. Estimated usage can leave cost
  unknown or partly measured. These limits do not cover your infrastructure bill.
- Choose `budget.at_ceiling: escalate` for a visible stop in CI. `stop` ends
  dispatch quietly. `narrow` can continue with a cheaper subset.

Budget checks run between units of work. Builds in progress can finish after
a limit fires. Use a separate job timeout for a hung process. By default,
faff considers eligible follow-up work in the same run. A lack of progress
over successive batches can trigger `non-convergence`.

### A cage that passes the gate

Run `faff container-check --gate --json` **inside the job**. Look for
`verdict: pass`, `contained: true` and `host_socket.state: absent`. The gate
checks container markers and the common Docker socket paths
`/var/run/docker.sock` and `/run/docker.sock`.

A job container can still mount the host socket. Fix that mount on the
runner host. If tests need an engine, supply a bounded nested engine.
Inspect other mounts, credentials and network access separately. The gate
cannot detect every path back to the host or create isolation for you.

The ordinary automated entry warns about container and branch protection
problems by default. The reference CI jobs run the stricter container gate
first. [Set up a dedicated runner](self-hosted-rig.md) before scheduling work.

### When nobody is watching

Enable Sentry's automatic stops in the **base** `.faff/config.yaml`. Merge
this setting into any existing `autonomous` block.

```yaml
autonomous:
  unattended: true
```

| Setting | At a checkpoint |
|---|---|
| Unset or false | Sentry reports problems for the operator. |
| True | Commissaire must admit the run before builds start. A pause parks the affected ticket. An abort stops further work. |

The legacy `autonomous.sentry_acting: true` also enables these stops. A local
overlay can change the configuration display without arming Sentry. The
detached poller can act on an abort if the agent stops reaching checkpoints.
Set `sentry.stall_window_secs` for the poller. The separate
`FAFF_RUN_HEARTBEAT_STALE_SECS` variable controls heartbeat checks such as
the Stop hooks. To inspect a running job, use
`faff sentry check --run-dir "$run_dir" --json` with its actual run directory.

The merge gate also reads this setting, from the base branch (the branch being
merged into). For an automated (L3) run with no custody stamp, it refuses to
merge when the config committed on the base branch declares
`autonomous.unattended: true` or `autonomous.sentry_acting: true`, even if a
local file sets the key to `false`. A local `true` still counts. The gate keeps
the declaration against local config only when it is committed on the base
branch. A declaration added in a local file or at job time can still be undone
by a local file. When the gate cannot read the base branch's committed config,
it refuses too, and `committed_declaration` in the `--json` result says why.

For CI, [retain the exact run directory](self-hosted-rig.md#capture-the-run-directory)
and propagate `faff disposition` after the agent exits. Require the
[governance check](governance-check.md#what-the-check-can-prove) on the
protected branch if merges depend on that evidence.

## Running over SSH

Start your harness in a persistent terminal on the host. For the Claude Code
example, run
`tmux new -s faff`, then `claude`. Detach with `Ctrl-b` then `d`. Reconnect
with `tmux attach -t faff`. The host must stay awake. With `screen`, use
`screen -S faff`, detach with `Ctrl-a` then `d`, and return with `screen -r faff`.

## Lights-out preview

Use ordinary automation for a repository's own queue. The optional
`faff lights-out` launch adds checks and planning for a separate product
target. It forces convergence and `appetite: full`. An exhausted mandatory
review service can hold up delivery. The end-to-end holdout path remains a
preview.

A successful preflight checks the launch environment. The subsequent
`run trigger` still refuses a self-directed target. In the current resolver,
a configured `tracking.repo` supplies both the target and the runner's own
repository, so it triggers that refusal. Keep that queue on ordinary automation.

1. Use an isolated container with a writable worktree root outside the
   checkout. Keep adversarial spec and code review and `gates.fallback: fail-closed`.
2. Set a time limit or a measurable token or cost limit. `--max` alone is
   insufficient. The example uses 06:00 local time.
3. If you need to resume across jobs, explicitly set
   `slots.concurrency: faffter-noon-concurrency-sequential` and keep the
   same private workspace. Reducing `concurrency_max` to one still selects
   the parallel executor.
4. Run the preview and read every refusal or degraded check before proceeding.

```sh
faff lights-out --check --until 06:00
```

The banner describes available checks and which ones the pipeline rechecks.
For the holdout check, a separate evaluator judges behaviour against the
spec. Inspect the issue's `holdout.json` and the run's `lane-boundary.json`.
Only rely on isolation if the launcher kept the repository out of the
evaluator's environment. A recorded verdict alone cannot prove that.

When ready, create one ledger and give the agent that exact directory.
This Bash example uses Claude Code with the marketplace plugin and preserves
an agent failure even if the ledger appears clean.

```bash
set -euo pipefail
run_dir=$(faff lights-out --until 06:00 --json | node -e '
  const result = JSON.parse(require("node:fs").readFileSync(0, "utf8"))
  if (!result.run_dir) process.exit(1)
  console.log(result.run_dir)
')
printf 'Run directory %s\n' "$run_dir"
agent_status=0
FAFF_APPETITE=full FAFF_RUN_DIR="$run_dir" \
  claude -p '/faff:faff-beep-boop' || agent_status=$?
faff disposition --run-dir "$run_dir" --json
exit "$agent_status"
```

To continue an interrupted preview, check
`faff lights-out --resume "$run_id" --check` using the directory name as
`run_id`. A clean finish, a live owner or a parallel executor rules out
resume. An escalation, a resumable abort or a stale run can qualify. Resolve
any remaining budget or configuration refusal first. Then run
`faff lights-out --resume "$run_id"` and repeat the handoff with the original
directory. Do not create another ledger.

## Run the governor as its own Fly app

For jobs on Fly, [deploy a separate governor](governor-on-fly.md) to keep
the signing key outside the runner. The guide covers the private network,
the release, the fingerprint and the checks before each job.
