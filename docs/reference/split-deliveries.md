# Split deliveries and acceptance evidence

A ticket can have multiple PRs without making every PR claim the whole ticket's
acceptance criteria. The approved source spec retains all criteria and their
original IDs. A delivery plan assigns each criterion to exactly one delivery.

If you decline holdouts during an interactive split delivery, move each
declined scenario into DONE as a normal testable criterion. Assign each new
ID to a delivery and get the updated plan approved before building. This
prevents the delivery filter from dropping unassigned criteria.

```text
Approved full spec
       |
       +-- layout PR: DONE 1, 2 verified
       |       anchor: checklist [1,2] + deferred [3 -> contract]
       |
       +-- contract PR: DONE 3 verified
               anchor: checklist [3] + deferred [1,2 -> layout]

PR gate: every assigned AC passes, full partition is valid
Ticket Done: every delivery's passing anchor is present on observed main
```

## Authorise the partition

Include exactly one fence in the full spec, using the IDs from `faff dod classify`:

```faff-contract:delivery-plan
{
  "schema_version": 1,
  "issue": "EX-3",
  "approval_ref": "tracker-comment:split-decision",
  "deliveries": [
    {
      "id": "layout",
      "title": "Module layout",
      "reason": "Separate mechanical moves from contract changes",
      "ac_ids": ["ex-3#done:1", "ex-3#done:2"],
      "depends_on": []
    },
    {
      "id": "contract",
      "title": "Contract update",
      "reason": "Apply the contract after the layout lands",
      "ac_ids": ["ex-3#done:3"],
      "depends_on": ["layout"]
    }
  ]
}
```

The spec must retain `spec-review: approve` outside a fence and be attached and
confirmed through the existing tracker prep flow. The command checks the confirmed
snapshot's exact bytes and digest. `approval_ref` records the source decision;
this is emitter-authored evidence, not an independent signature of human consent.
An arbitrary `approved: true` field grants nothing. Git-only source confirmation
is not supported for split delivery in this version.

## Execute a delivery

Use separate runs and isolated branches ending `-delivery-<id>`. Execute a
ticket's deliveries serially; the issue-only scheduler and resume store do not
select delivery-specific identities. Start from the confirmed source through
the commands below, keeping its full captured bytes unchanged across deliveries.
This version exposes explicit spec, grading, anchor and closeout commands. It does
not automatically split tickets, admit later deliveries through `/faff-graft`, or
schedule them. Ordinary graft status guards remain unchanged. Establish the
dedicated run, worktree and claim before using this lower-level flow.

```sh
faff spec commit --issue EX-3 --title 'Module layout' \
  --spec /path/to/full-captured-spec.md --worktree /path/to/layout-worktree \
  --run-dir /path/to/layout-run --delivery layout --json
faff spec verify --issue EX-3 --spec /path/to/full-captured-spec.md \
  --worktree /path/to/layout-worktree --run-dir /path/to/layout-run --criteria
```

Grade only the returned criteria through `faff graft record-criteria`. It derives
the selection from spec custody, never from the submitted grade array. Missing,
extra, duplicated or mismatched IDs refuse the write and revoke an old pass.
A different delivery cannot reuse the same run's custody.

Each `depends_on` delivery must have verified evidence on observed main before
its successor's spec commit. Missing or unreachable evidence refuses the start.

The anchor retains:

| Document | Meaning |
|---|---|
| `ac-checklist.json` | Current delivery's criteria and verification rollups |
| `delivery-scope.json` | Included IDs, deferred destinations and reasons, source/plan/approval binding |
| `spec-commit.json` | Exact committed builder spec and selected delivery's receipt digest |

`all_verified` describes the current checklist. It does not mean the whole ticket
is complete. Deferred criteria are neither unchecked rows nor human QA. The PR
body displays them in a separate table and ends with `Related to EX-3`, avoiding
a tracker closing keyword.

## Gate and closeout

Use the matching strict reader from this branch. Older aggregate-only consumers
cannot establish delivery-plan coverage. The new reader recomputes the partition
from the actual committed source at the observed head, checks exact source rows,
and checks the checklist, receipt and spec-custody bindings. Removing the receipt
and its metadata does not permit a committed split plan to pass as an ordinary PR.

After a confirmed merge, `faff shipped-closeout` observes origin's advertised
default-branch commit and examines its committed anchors. It leaves the issue
In Review until every delivery in this exact source/plan has passing evidence
there. Unreachable main or missing evidence cannot produce Done. Run closeout
again after the remaining deliveries land. A landed PR and a completed ticket
are distinct outcomes.
