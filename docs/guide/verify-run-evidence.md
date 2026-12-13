# Verify run evidence

A pull request can show a passing review before the factory even asks to
merge. To check what shipped, start with the snapshot in the pull request
and finish with the original run and the repository.

| Question | Evidence to use |
|---|---|
| What did the factory submit for review? | The **anchor**, a snapshot committed under `.faff/anchors/<run-id>/<issue>/` |
| What did the runner request and record afterwards? | The private run directory at `.faff/runs/<run-id>/` |
| Which revision actually merged? | The pull request on GitHub or the target branch in a Git-only repository |

Keep the run directory private. It can contain the signing key and producer
secrets. The anchor carries only public key material, but its logs and
checklists can still contain sensitive project details.

## Check a pull request

In the pull request's checkout, find the anchor in the changed files. Use its
run ID and issue directory. For the [CSV export example](unattended.md#run-one-ticket),
the issue is `APP-42`. Use a trusted installation of the [CLI](cli.md).

```sh
run_id='replace-with-your-run-id'
issue=APP-42
anchor=".faff/anchors/$run_id/$issue"
run_dir=".faff/runs/$run_id"

faff governance-check --anchor-dir "$anchor" --anchors-root .faff/anchors \
  --require-evidence-schema --json
faff commissaire audit verify --run-dir "$anchor" --json
```

1. Read `pass` and `reasons` from `governance-check`. Inspect `runs[].legs`
   for the integrity of the logs, the evidence format and the issue's merge
   requirements. For a format error, run
   `faff evidence validate "$anchor" --require-evidence-schema --json`.
2. Read `records` in `audit verify`. A snapshot with one verified `admission`
   and no producer claims tells you the runner was admitted. It contains no
   signed merge decision. A batch can also contain earlier issues' records.
3. Check `ac-checklist.json` and `review-verdict.json` against the diff and
   tests. In this example, look for both the empty result and the header on a
   non-empty export. A well-formed checklist can still omit a case.

The [GitHub check](governance-check.md) also checks changes against the base
commit. The local commands above examine the supplied directory.

## Read the signature report

`faff commissaire audit verify` checks the signed and authenticated
`schema:3` records in `declared-effects.jsonl`. Older records can share the
same log. The hash checks in `governance-check` cover the log as a whole.

| Exit | Meaning | What to inspect |
|---|---|---|
| `0` | `result: pass` | Look at which records were present and which claims could be verified. A signed denial can verify successfully. |
| `1` | `result: fail` | Preserve the files. Read `ledger_failures` and the `reason` on failed records. Compare with the original before retrying. |
| `2` | Setup or usage error | Check the path, arguments and presence of governance material. Use the issue directory inside an anchor. |

The `commissaire_decisions` counts cover records signed with the governor's
Ed25519 key. The `producer_claims` counts cover declarations, requests and
observations authenticated with a shared secret. Without the governor's
master secret, those claims fall under `unverifiable_without_secret`. They
count as neither verified nor failed. Never copy a secret into the anchor
to change that count.

If you moved a snapshot outside the usual directory structure, add
`--run-id "$run_id"` to `audit verify` so it can check the admission against
the original run ID.

## Check the signer

The default signer runs in the same process as the runner. Someone who can
change both its keys and its records could rewrite the signed history.
To check a separate governor, compare the signer with the keys approved on
the pull request's base branch. Use your repository and base in place of
`OWNER/REPO` and `main`. This read uses an authenticated `gh`.

```sh
faff commissaire audit verify --run-dir "$anchor" \
  --base main --repo OWNER/REPO --json
```

| Field | What to check |
|---|---|
| `custody` | `in-process` means the runner held the signing key. `governor` records use of a separate signer. |
| `signer_fingerprint` | The key bound to the signed admission. The standalone `pk_fingerprint` field just repeats the copy in `pk.json`. |
| `trust.source` | Look for `remote-base` and `trust.present: true` to confirm the CLI read `.commissaire/trust.toml` on the remote base. Omitting `--base` gives `not-read`. Using `--trust-transport local` with a base gives `local-ref`. |
| `records[].key_classification` | Look for `pinned` on the verified decision and `remote-base` above. `unpinned` and `in-process` give no independent confirmation. |

A signature can pass without a pin. To check a later merge grant, repeat
the same command on the runner with `--run-dir "$run_dir"`. Confirm the
runner cannot change the governor's key or bypass review of the trust file.
See [signing outside the runner](commissaire-reuse.md#separate-the-signing-key).

## Check the completed run

On the runner, use the same run and issue IDs as above. For a quick account
of every issue, start with [Review an automated run](inspect-a-run.md).

```sh
faff commissaire contract status --run-dir "$run_dir" --json
faff commissaire audit verify --run-dir "$run_dir" --json
faff commissaire effect reconcile --run-dir "$run_dir" --unit-id "$issue"
faff effects reconcile-merges --run-dir "$run_dir" --json
```

- If `governed` is `false`, report that the run lacks governed evidence.
  A status query alone does not verify a signature.
- Match each signed verdict in `records` by `seq` to `declared-effects.jsonl`.
  Check `unit_id`, `step`, `payload.effect` and `payload.verdict`. For a
  protected action, look for a grant before the observation.
- A clean reconciliation returns `{"escapes":[],"any_escape":false}`.
  Investigate any observation that has no matching declaration for that unit
  and step. Reconciliation compares what the runner logged.
- `reconcile-merges` compares the log with local Git history. Check
  `reconciled`, `any_escape`, `uncovered` and `fault` even on exit `0`.
  It uses local refs and can miss recent remote changes. Attribution to an
  issue can be uncertain.

For a shipped issue, compare `$run_dir/$issue/merge-record.json` with
`gh pr view NUMBER --json state,headRefOid,mergedBy`. The state should be
`MERGED` and `headRefOid` should match `head_sha`. Compare the actor as well.
The recorded `github_actor`, when present, is a hint. A squash merge can
give the resulting commit a different SHA. In Git-only mode use
`git merge-base --is-ancestor HEAD_SHA BASE_BRANCH` with the recorded SHA
and the target branch. Exit `0` confirms ancestry.

If the records disagree, keep the original evidence, link the pull request
and run ID on the issue, and ask the operator to resolve the discrepancy
before another attempt.

## Keep a copy

| Record | What to keep |
|---|---|
| Pull request anchor | The original snapshot, including `chain-head.json` and `effects-chain-head.json` when the corresponding logs are present. The [manifest](https://github.com/shftwst/faff/blob/main/verification/evidence/v0.3/anchor-manifest.md) lists the files. |
| Recovery bundle | The selected evidence that `faff bundle publish` saves through `bundle_store`. Check the publication result before discarding local files. |
| Standalone export | `commissaire audit seal` and `audit export` use the local store only. See [the standalone workflow](commissaire-reuse.md#keep-the-evidence). |
