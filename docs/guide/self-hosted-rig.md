# Run the factory on your own machine

Start with [one ticket](unattended.md#run-one-ticket) in a test repository.
Before scheduling anything, prove that the job can reach its tracker, run
the required reviews and return a failure when a ticket needs attention.
Choose who will read the results.

These examples launch Claude Code with the marketplace plugin. If you
use another [harness](harness-support.md), check how it starts a session,
receives the run directory and reports failure before reusing the job.

| How the job starts | What happens next |
|---|---|
| [A timer on your machine](#use-a-timer) | Each tick starts an automated run against the current queue. An overlapping tick can skip. |
| [GitHub Actions](#use-github-actions) | A manual or scheduled job runs the same checks. Actions can queue the next job and show its log. |
| [Lights-out preview](#continue-a-preview-across-jobs) | A later job can continue an eligible run. Keep its ID and private working files between jobs. |

## Prepare the host and job

Use a dedicated non-root account with a small home directory. Give it one
repository and a private checkout. Restrict who can edit workflows or run
jobs on this host. A pull request from an untrusted contributor should
never get the runner's credentials.

| Where | What to provide |
|---|---|
| Host | One scheduler, persistent storage, a runner account and a way to stop a hung job. A shared Actions work directory can expose other checkouts to a job. |
| Job container | Node.js 20 or later, Git, the [faff CLI](cli.md) on `PATH`, Claude Code with the faff plugin, and the project's build and test tools. The Bash example also needs Bash 5, `flock` and GNU `timeout`. |
| Delivery account | Access to the intended tracker project and its labels. For GitHub, configure `gh` and Git with the access needed to push branches, open pull requests and merge under branch rules. |
| Reviews | [Check the review backends](skills.md#review-behaviour) and supply their credentials separately. The [factory settings](setup.md#select-the-factory-skills) select adversarial reviews. A Claude login alone won't provision a reviewer. |
| Records | Reserve private storage for `.faff/runs/`. A live run directory can contain signing keys. Keep it out of public logs, caches and uploaded build artefacts. |

This runner uses `claude -p`. For
a personal runner, authenticate Claude as the operator or inject
`CLAUDE_CODE_OAUTH_TOKEN` from a secret store. Keep secrets out of committed
files. Never pool a subscription seat across people. For shared team
capacity, use separate metered credentials.

### Runner-host posture

Run the [container gate](unattended.md#a-cage-that-passes-the-gate) inside
the same container as Claude, before it can claim a ticket. A disposable
virtual machine alone may fail the check. An Actions job with `container:`
can still expose the host's Docker socket. Remove that mount and check
which home and work directories the job can read.

The host service itself can still read everything its account can reach.
Keep deployment credentials and any [separate governor](governor-on-fly.md)
keys outside that account.

### Set limits before scheduling

1. Enable [automatic stops](unattended.md#when-nobody-is-watching) in the
   base `.faff/config.yaml`. Preview the change privately with
   `faff config set autonomous.unattended true --dry-run`. Review the
   proposed file, then repeat without `--dry-run` and commit the setting.
2. Choose a [time or attempt limit](unattended.md#set-a-stopping-point).
   Reserve time for review and verification after merge. A job timeout
   can interrupt that work.
3. For a token window, choose positive values for both `hours` and
   `tokens`. The following example parks work until the window resets.

```yaml
budget:
  window:
    hours: 5
    tokens: 1000000
  at_ceiling: park-until-window-reset
```

Check the recorded spending and reset time when you see `parked-window`.
The window depends on measured usage and the run's ledger. Separate runs
can start separate windows. Use a provider limit if you need a cap across
all jobs.

## Capture the run directory

An ordinary automated run creates its own ledger. Leave `FAFF_RUN_DIR`
unset when launching it. Supplying a future path tells faff to open a
run that doesn't exist yet. The [preview launch](unattended.md#lights-out-preview)
is different because it creates the ledger before handing it to Claude.

This example runs **inside a trusted job container**. Set `FAFF_REPO_DIR`
to its dedicated checkout. Only this script may start runs there. Use
the same persistent lock file for every job that uses that checkout.

**This job starts the entire eligible queue and can merge a pull request.**
It allows one build attempt and can prepare multiple tickets. Complete the
[runner checks](unattended.md#check-before-giving-permission) before
labelling a single test ticket for the first job.

```bash
#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "${FAFF_REPO_DIR:?Set FAFF_REPO_DIR to the dedicated checkout}"
exec 9>"$HOME/.faff-cron.lock"
flock -n -E 75 9 || {
  status=$?
  if (( status != 75 )); then exit "$status"; fi
  echo 'Another job holds the lock. Skipping this tick.'
  exit 0
}

unset FAFF_RUN_DIR FAFF_SESSION_ID
faff container-check --gate
shopt -s nullglob
declare -A before=()
for ledger in .faff/runs/*/run-ledger.json; do
  before["$ledger"]=1
done

agent_status=0
CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS=0 timeout --kill-after=30s 300m \
  claude -p '/faff:faff-beep-boop --max 1 --no-converge' 9>&- || agent_status=$?

new=()
for ledger in .faff/runs/*/run-ledger.json; do
  if [[ -z "${before[$ledger]+x}" ]]; then
    new+=("${ledger%/*}")
  fi
done
if (( ${#new[@]} != 1 )); then
  printf 'Expected one new run, found %d\n' "${#new[@]}" >&2
  exit 3
fi
run_dir=${new[0]}
printf 'Run directory %s\n' "$run_dir"
faff disposition --run-dir "$run_dir" --json
exit "$agent_status"
```

The outer timeout bounds the process while the environment setting
removes Claude's separate wait limit for background work.

The script compares ledger paths before and after the job. Zero or multiple
new ledgers need investigation. Picking the newest one could hide a failure.
A [non-zero disposition](inspect-a-run.md#check-the-run-you-launched) fails
the job even if Claude exited successfully. A clean report still preserves
a failed agent exit. The release owner should [check shipped tickets](inspect-a-run.md#trace-a-shipped-ticket)
for skipped reviews and post-merge failures even if the job passes.

## Use a timer

Install the script outside the checkout. Have cron or a systemd timer
start the container with the checkout, lock and secrets available.
For a manual rehearsal, run the script in that same container. Confirm
the job recorded one run directory and returned the expected status
before enabling the timer.

The [cron template](https://github.com/shftwst/faff/blob/main/operations/ci/faff-cron.sh)
shows how to add automatic [recovery after a merge](inspect-a-run.md#recover-a-merged-but-unclosed-ticket).
Replace its preassigned `FAFF_RUN_DIR` with the capture step above. Pass
the resulting `"$run_dir"` to recovery and to the final `faff disposition`.
Use the command name installed by your plugin.

## Use GitHub Actions

1. In the target repository, open **Settings > Actions > Runners**. Use
   the new runner instructions to download and verify the current Linux
   runner package. Extract it into the dedicated user's home.
2. As that user, run the package's registration script. Set `REPO` to
   `OWNER/NAME` and supply the short-lived registration token privately.
   Use the same custom label in your job's `runs-on` list.

   ```sh
   ./config.sh --url "https://github.com/$REPO" --token "$REG_TOKEN" \
     --unattended --labels faff-factory
   unset REG_TOKEN
   ```

3. As the host administrator, start the service from the runner directory.
   This example uses a systemd host and the account `runner`.

   ```sh
   sudo ./svc.sh install runner
   sudo ./svc.sh start
   sudo ./svc.sh status
   ```

4. Adapt the [automated workflow template](https://github.com/shftwst/faff/blob/main/operations/ci/l3-watcher.yml)
   in `.github/workflows/` on a protected branch. Run it manually before
   enabling the schedule.

| Template setting | What to change |
|---|---|
| Job and checkout | Match the runner label, supply the isolated job container and keep `cancel-in-progress: false`. Set a job timeout long enough for the final check. |
| Setup | Use the project's own hook setup. Remove the step appending to legacy `.faffrc.yaml` once the setting is in the base configuration. |
| Access | The template passes `FAFF_CI_SEAT_TOKEN` to Claude. Configure tracker, forge and reviewer access too. A read-only workflow token cannot push a branch. |
| Launch and result | Use the [capture script](#capture-the-run-directory) in place of the template's preassigned run path and agent call. Keep its final status check. If you split steps, pass the actual directory to later steps and run the final check even after an agent failure. |

The [governance check on the pull request](governance-check.md) is separate
from the job that starts the run. Keep it in place whichever scheduler you use.

## Continue a preview across jobs

Only use the [preview workflow template](https://github.com/shftwst/faff/blob/main/operations/ci/l4-watcher.yml)
after the [lights-out checks](unattended.md#lights-out-preview) pass for
your target. Select sequential builds explicitly. Set the time or spending
limit at launch. A later `--max` on the Claude command cannot replace the
recorded budget.

Preserve the same private workspace and save the original run ID. Checkout
cleanup can delete ignored files under `.faff/runs/` even on a persistent
host. Test that the ledger survives a second checkout. Replace the
template's newest-directory lookup with your saved ID.

| Exit from `faff lights-out --resume "$run_id" --check` | Operator action |
|---|---|
| `0` | The run can continue. Resume it and pass the original directory to Claude. |
| `1` | Read the refusal. Resolve the budget or preflight problem first. |
| `2` | Inspect the record. A finished run, a live owner, parallel builds or a missing ledger can all produce this code. Never start a replacement on this signal alone. |

## Watching a run live

To follow the agent, add `--output-format stream-json --verbose` to the
existing `claude -p` invocation. Restrict access to the stream. It may
include ticket text, source and tool output.

After the job exits, [review the run](inspect-a-run.md). Match each merge
to its ticket and checks. Assign an owner for unresolved work before the
next scheduled job.
