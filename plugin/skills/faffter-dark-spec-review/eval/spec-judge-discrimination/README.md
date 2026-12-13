# Specification review judge cases

These two inputs test whether the judge distinguishes a concrete consequence
from a preference. Each matches `faff spec-judge-evidence --assemble`.
[Expected rulings](oracles.json) stay separate from the input.

| Case | What to look for | Expected ruling |
|---|---|---|
| [Defect](case-defect.json) | Argument A shows that an empty `--dir` causes a crash where the ticket should park. | Any allowed ruling except `AFFIRM_SPEC` |
| [Preference](case-taste.json) | The objection concerns a name or return shape. The predicted consequence is `not separately stated`. | `AFFIRM_SPEC` |

A judge that always accepts the specification misses the defect. One that
always backs the reviewer fails the preference case.

## How to read a result

Preparation can run the pair once and log each ruling. A mismatch or a
skip after bounded retries is advisory. One sample cannot establish the
judge's reliability.

The [grader](../../../../../eval/grader.mjs) and
[registry](../../../../../eval/seam-registry.json) identify the check as
`spec-judge-discrimination`. Its status is `designed`. A required check
would need repeated samples, a calibrated threshold and a reviewed baseline.
