# Acceptance assessment

Acceptance assessment separates what the delivered work must prove from workflow
bookkeeping, pending consent and later human QA. Existing author/reviewer judgement
supplies facts; deterministic code folds them. This adds no model invocation.

```sh
faff verification assess < assessments.json
```

Input is one object or an array. Output has the same shape, with `status`, `passed`
and `action` per object. Invalid input exits 2 without a partial result; valid
negative decisions exit 0. Consumers inspect the decision.

```json
{
  "purpose": "delivery",
  "kind": "machine",
  "alignment": "conflict",
  "evidence": "violated",
  "conflict": {
    "requirement_ref": "DONE 2: grep must print nothing",
    "scope_ref": "Scope 2: preserve DOOR_LINE_PREFIX"
  }
}
```

| Fact | Values |
|---|---|
| `purpose` | `delivery`, `workflow` |
| `kind` | `machine`, `human-qa`, `approval` |
| `alignment` | `consistent`, `conflict` |
| `evidence` | `satisfied`, `violated`, `unavailable` |

A conflict requires nonempty `requirement_ref` and `scope_ref`; a consistent
assessment cannot carry them. Unknown fields and enum values are refused.

The first matching rule wins:

| Facts | Status | Action |
|---|---|---|
| Workflow purpose | `workflow-obligation` | Record outside DONE |
| Scope conflict | `spec-conflict` | Repair spec |
| Evidence violated | `failed` | Fix work |
| Evidence satisfied | `passed` | Continue |
| Approval unavailable | `approval-pending` | Obtain recorded consent |
| Human QA unavailable | `qa-pending` | Retain later QA |
| Machine evidence unavailable | `unverified` | Obtain evidence |

During planning, evidence may be unavailable because implementation has not
started. The optional `--assessment FILE` on `prep attach --spec` and
`spec-review round` returns `action:revise`, exit 1, before writes for scope
conflicts or workflow-only DONE items. Other decisions leave normal spec gates
in charge. Assessment cannot grant readiness or replace a review verdict.

Graft includes `assessment` on each `record-criteria` row. Its `passed` must
match the fold. Machine facts cannot use a human method; human QA must also be
declared by the authoritative source criterion. Existing source joins, evidence
proofs, approval guards and PR-content binding still apply.

The checklist anchor preserves the facts and the rendered AC includes the
result. Merge readers refuse contradictory assessments; unattended QA deferral
allows only genuine `qa-pending` rows that satisfy existing source/stamp rules.
It cannot waive scope conflicts, failed evidence or missing consent.

Historical records without `assessment` remain readable under existing checks.
The CLI cannot discover arbitrary semantic contradictions or prove an observation
true. Authors and reviewers must compare each predicate with the scope, record
actual observations, and retain evidence. This change does not rewrite history.
