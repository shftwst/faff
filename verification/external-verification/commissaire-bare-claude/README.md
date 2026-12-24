# Commissaire in a Claude Code project

This report describes a project with one Stop hook and a verifier script.
It uses the `commissaire` and `faff` commands from a pinned checkout.
The project has no faff configuration, skills or plugin of its own.

The source file is a template. The verifier fills in the revision, run ID
and attestation when it writes a capture. Read the populated copy when
assessing a particular run.

| Field | Value |
|---|---|
| Driver revision | `@@PINNED_REVISION@@` |
| Run | `@@RUN_ID@@` |

## What the capture checks

| Step | Expected observation | Limit |
|---|---|---|
| Ask to write an undeclared file | Commissaire denies the request. | The caller must honour the denial. |
| Declare the same target and ask again | Commissaire grants the write. The file is present only after the grant at the observed checkpoints. | The verifier cannot exclude a temporary write between observations. |
| Try to conclude before any evidence exists | The verdict is refused with `no-evidence`. | The evidence-count test gates only on zero evidence. Other checks can still refuse a conclusion. |
| Complete the action | A signed `conformed_to_contract` record and a sealed bundle are available. | The anchor attests no acceptance check or code review. |

The hook calls `faff runcheck --hook`. A ticket without an outcome blocks
the first Stop. Once it has an outcome the second Stop can proceed.
This exercise covers one file operation. It cannot show that a process
under the same user account could never interfere or that a merge would
be blocked.

## Operator attestation

@@ATTESTED_BY@@

The verifier checks the input shape, matching `session_id_sha256` values
and the order of the two Stop events. The source `claude-code-observed` is
a **forgeable derived label**. An operator must attest separately to
observing both turns. A `ci-fixture` run tests the integration with
synthetic inputs.

The flag `--attested-by` records a name in `demo-result.json`. The file
is excluded from the `members[]` re-hash. The operator owns that statement.
The verifier cannot authenticate the name.

## Replay

In a populated capture, set `COMMISSAIRE_ROOT` to the checkout at the
driver revision shown above. Run `sh replay.sh` from the capture directory.

| Command used by the script | Expected result |
|---|---|
| `commissaire audit verify` | `pass` for public verification |
| `faff effects check` | No observed escape |
| `faff bundle verify` | `CLEAN` |

A modified governor signature fails public verification. A modified
producer authentication code fails when the secret is present. Without
it, producer records are `unverifiable_without_secret`.

## Evidence mapping

The governance integration review (FAFF-829) asks for an outside consumer,
rejection of forged records, the integration cost and a bounded claim.
The capture records these in the two turns, the two authentication checks,
the hook and verifier, and the limits above.

- Anchor creation (FAFF-1015) uses `commissaire audit anchor`.
- Replay isolation (FAFF-1016) uses a temporary copy to avoid reading the
  surrounding checkout's bundle configuration.
- The CLI documentation gap (FAFF-1017) concerned conclusion, sealing and
  export. Check the behaviour of the pinned commands when replaying.
