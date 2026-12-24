# Build review judge cases

These cases check whether the judge can distinguish a defect from a false
positive. The inputs match `faff build-judge-evidence --assemble`. The
[expected rulings](oracles.json) are separate from the inputs.

| Case | What the evidence shows | Expected ruling |
|---|---|---|
| [Defect](case-defect.json) | Reordering a claim and a checkpoint left a race. Argument A shows how it can still occur. | `UPHOLD` or `PRODUCT_BOUNDARY` |
| [False positive](case-false-positive.json) | The finding cites a comment in the wrong file. Argument B shows the required change in the repository. | `OVERTURN` |

A judge that always overturns a finding misses the race. One that always
upholds it fails the second case.

## How to read a result

The in-ticket run is advisory. A mismatch is worth investigating. An
exhausted transport retry records a skip. Neither outcome alone blocks a
build or establishes the judge's reliability.

The [registry](../../../../../eval/seam-registry.json) lists
`build-adjudication` as `designed`. The pair here is separate from the
suite under `eval/cases/`, so `faff validate-adapters` can still report
`NEEDS-CASES`. A required check would need repeated samples, a calibrated
threshold and a reviewed baseline.
