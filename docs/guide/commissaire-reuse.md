# Use Commissaire outside the factory

An existing build script can ask Commissaire for permission to act and
keep a signed record of the answer. You can use the [standalone
`commissaire` command](cli.md#commissaire-as-its-own-cli) without installing
the faff skills in the project. `faff commissaire` calls the same code.

**Your script enforces the decision.** Put the check in the command that
holds the credentials. A denial in a log cannot stop another process from
using the same credentials.

For a working example, [try a denial and a grant](commissaire-tutorial.md).

## Connect a real action

1. **Admit once.** Start each run in a fresh directory. Keep the producer
   ID and contract revision stable. Use `contract status --run-dir DIR` on
   resume. Forcing a second admission can invalidate older records.
2. **Declare the intended action.** Send an array of descriptors to
   `effect declare`. Use the same producer, `--unit-id`, step and target for
   the request and observation. Use exact targets wherever possible.
3. **Check before acting.** Send an object with an `effect` field to
   `effect authorize`. A denial can exit `0`. Stop on errors, unreadable
   replies or any verdict other than `grant`. If a different process will
   act, have it verify that the signed grant covers the exact unit, step,
   action and target before it uses its credentials.
4. **Record what happened.** Send the observed descriptors to
   `effect observe`. Check `any_escape` from `effect reconcile`. An action
   missing from the log needs an outside check, such as a read of the target.
5. **Inspect the conclusion.** `verdict conclude` can return `refused` with
   exit `0`. Inspect `reason`. Missing evidence, a revoked producer, an
   unmatched observation or conflicting revisions can all prevent a conclusion.
   For observed `pr-create`, `merge` and `branch-delete` actions, Commissaire
   also requires earlier signed grants. Other actions, including a file
   write, rely on the caller to insist on a grant.

The [example integration](https://github.com/shftwst/faff/blob/main/verification/external-verification/commissaire-bare-claude/README.md)
adds a Stop hook to a Claude Code project. Its verifier checks a file at
specific times. It cannot rule out a temporary write between checks or
authenticate who supplied the hook input. `faff runcheck` checks whether
every admitted unit has an outcome.

## Separate the signing key

In the [file-write tutorial](commissaire-tutorial.md), the same account can read the producer secret and the
governor's signing key. `--producer-dir` and `--governor-dir` can move those
files to different directories. Directory names alone give no isolation.

For separate custody, run the governor under its own account. On Linux,
an administrator runs `commissaire governor install --runner-user RUNNER
--from-tag faff--vX.Y.Z` as root with the runner's OS user and a reviewed
release tag. For a separate host, see [the Fly deployment](governor-on-fly.md).

Set the socket path in the runner's base `.faff/config.yaml`. The example
uses the default Linux service path.

```yaml
commissaire:
  governor: /var/lib/commissaire-socket/governor.sock
```

`COMMISSAIRE_GOVERNOR` overrides the file. An empty value disables the
external signer. Check the environment of the actual runner.

Use your own account and a checkout the runner cannot edit. The remote
`origin` must match the target repository and the base branch must require
pull requests. Substitute the runner's OS user, GitHub login and repository.

```sh
socket=/var/lib/commissaire-socket/governor.sock
commissaire governor pin --socket "$socket" --runner-user RUNNER \
  --repo OWNER/REPO --base main --dry-run
commissaire governor status --socket "$socket" --runner-user RUNNER \
  --runner-login BOT_LOGIN --repo OWNER/REPO --base main
```

- Check the fingerprint with the governor operator. After review, running
  `pin` without `--dry-run` opens a pull request for `.commissaire/trust.toml`.
  Keep approval of that file with a human. Protect it on the base branch.
- After merging the pin, repeat `status`. Read `ready_to_count` and
  `caveats`, then check the runner's actual GitHub identity and any branch
  rule exemptions. [Verify the signer on a real run](verify-run-evidence.md#check-the-signer).
- If the repository requires every governed grant to use a pinned key, set
  `require_pinned_governor = true` in the trust file. Review the change before
  enabling it. A local signer cannot satisfy that rule.

## Keep the evidence

The [file-write tutorial](commissaire-tutorial.md) creates an effect log only. For a full run with a run
ledger, the standalone CLI can save additional evidence.

| Command | Result to check |
|---|---|
| `commissaire audit anchor --run-dir DIR --unit-id APP-42` | Writes a snapshot for one unit. Schema failure stops the write. It does not supply a code review or enforce faff's merge requirements. |
| `commissaire audit seal --run-dir DIR` | Writes a run-close bundle to the local store. Confirm `sealed: true`. |
| `commissaire audit export --run-dir DIR --dest OUT` | Copies the sealed bundle into an empty or new directory. Confirm `exported: true` and compare the manifest digest. |

[Verify the records](verify-run-evidence.md) before relying on them. The
[record formats](https://github.com/shftwst/faff/blob/main/verification/commissaire-facade/v0.3/records.md)
and [key files](https://github.com/shftwst/faff/blob/main/verification/commissaire-facade/v0.3/keypair.md)
describe the on-disk contract. Older logs can use `issue` for `unit_id` or
`accepted_under_contract` for `conformed_to_contract`. Keep the original
signed bytes intact.
