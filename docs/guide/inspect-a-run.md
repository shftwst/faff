# Review an automated run

After the factory finishes, check what merged, what passed review and who
owns the remaining decisions. A run marked `done` can still have open pull
requests, parked tickets or a budget stop. [Two recorded runs](run-outcomes.md)
show how that happens.

## Check the run you launched

Use the run ID from the automated run's summary or your job log. Several
runs can share a checkout. The newest directory might belong to another job.

```sh
run_id='replace-with-your-run-id'
run_dir=".faff/runs/$run_id"
cat "$run_dir/summary.md"
faff runcheck "$run_dir" --json
faff disposition --run-dir "$run_dir" --json
```

| Question | Where to look |
|---|---|
| What changed, and what did faff leave for me? | `summary.md` groups tickets by outcome and lists follow-ups. Lines marked `(reported)` use observations supplied by the agent. |
| Did every ticket admitted to the build queue get a valid outcome? | `runcheck` lists missing outcomes under `undispatched` and invalid ones under `invalid_outcomes`. A parked ticket counts as accounted for. |
| Should a human intervene? | `disposition` lists recorded problems under `attention`. Run it **after** the agent exits. A running owner then signals that the run never closed. |

Use the [exit code of `faff disposition`](cli.md#review-a-run) in CI.
If the report says `needs-attention`, check each item's `kind`, `issue`
and `cause`. If the ledger is missing or unreadable, preserve the existing
files and check the [job's handoff](self-hosted-rig.md#capture-the-run-directory).
The command reads local files. Check the pull request separately and use
the [`faff-wtf` skill](skills.md#invoke-a-skill) for the current tracker view.

**Even on exit 0**, read `summary.md` for skipped reviews, failed tests
after merge and unverified results. These can coexist with a clean
`disposition`. The release owner should [check each shipped ticket](#trace-a-shipped-ticket)
and resolve any gaps before releasing.

## Find the next action

| Report or tracker state | What to do |
|---|---|
| On hold | Check the automation label and intake requirements. Leave it off the queue if you want [interactive delivery](walkthroughs.md). |
| `routed-out` | Read why the ticket missed admission. Resolve the dependency or decision on the tracker. This outcome alone leaves CI green. |
| Claimed by peer | Check the other run and its branch before starting more work. Tidy can reclaim expired claims marked `faff-claimed`. Check unmarked claims with the owner. |
| `parked` | Read the ticket comment and `<issue>/park.md`. Resolve the blocker on the tracker. Tidy can clear resolved parks. |
| Awaiting review or adjudication | Check the review service and saved progress. If listed in `build_review_dialogue_pending`, a parked ticket can resume in another run and leaves CI green on its own. |
| `pr-open` | Review the pull request. If listed under `landing_resumable`, faff can retry the merge later. That case alone leaves CI green. |
| `unreached-budget` or `parked-window` | Check the limit and recorded spending. Wait for the window to reset or authorize a new budget before retrying. |
| `errored`, `incomplete-ledger` or `owner-still-running` | Compare the last events with the branch, pull request and tracker. Check for a live worker before reassigning anything. |
| `aborted` or `run-escalation` | Read `stop_reason` and the last checkpoint. Fix the reported cause before another [automated run](unattended.md). |
| `custody-non-clean` | Preserve the evidence and [check the signer](verify-run-evidence.md#check-the-signer), even if the ticket shipped. |
| `merged-unclosed` | [Recover the missing outcome](#recover-a-merged-but-unclosed-ticket). |
| `superseded` | Confirm which earlier changes delivered the work. This run opened no new pull request for it. |
| `shipped` | [Match the merge to the intended change](#trace-a-shipped-ticket) and check for warnings. The default shipping skill stops at merge. Check deployment separately. |

## Trace a shipped ticket

For the [CSV export example](unattended.md#run-one-ticket), the reviewer should
be able to check both cases. Export is disabled for zero rows, and a non-empty
CSV still has its header.

```sh
faff audit "$run_id" --issue APP-42 --json
```

1. Check the audit's `coherence` for gaps. Investigate any human merge
   override. Match the declared action to the recorded reason and the
   [merge evidence](cli.md#verify-a-merge).
2. Match the ticket's acceptance criteria to `APP-42/ac-checklist.json` and
   the tests in the pull request. The checklist records the builder's claim.
3. Read `APP-42/review-verdict.json`. If the ledger lists the issue in
   `review_adversarial_skipped`, the second opinion was unavailable. Arrange a
   follow-up review even when the recorded verdict is `pass`.
4. Compare `APP-42/merge-record.json` with the merged pull request and its
   head commit. Check `APP-42/post-merge-verification.json` for a test failure
   (`verified-fail`) or missing proof (`unverified`). Both can appear alongside
   `shipped`. A failed recheck does not automatically revert the change.

For an independent check of the recorded sequence and signed decisions, follow
[Verify run evidence](verify-run-evidence.md). Keep the live run directory
private. It can contain signing keys.

## Inspect a decision

If the project enabled `capture.decision_kernel: "on"` before the run,
inspect the recorded inputs and actions for the [run ID](#check-the-run-you-launched).

```sh
faff decision-capture list --run "$run_id"
```

Capture is optional and can miss events. A recording failure leaves the
decision in force. Check `.faff/logs/decision-capture.jsonl` for errors
and compare the events with the ticket and pull request. A missing entry
cannot tell you whether an action happened.

## Recover a merged but unclosed ticket

A worker can die between merging a pull request and recording the outcome.
First confirm the merge on the forge and that the worker has stopped. Use
the issue named in `attention` and the launch value from its ledger.

```sh
issue=APP-42
level=$(node -p 'JSON.parse(require("node:fs").readFileSync(0, "utf8")).level' \
  < "$run_dir/run-ledger.json")
faff reconcile-recover --run-dir "$run_dir" --issue "$issue" \
  --level "$level" --dry-run --json
```

The preview still runs the post-merge check. A live owner, missing merge
evidence or an unverified result blocks recovery. If the preview reports
`recoverable` and `verified-ok`, repeat it without `--dry-run`, then rerun
`faff disposition`. Recovery writes `shipped` only after a fresh successful
check. Other unfinished tickets can still keep the run open.
