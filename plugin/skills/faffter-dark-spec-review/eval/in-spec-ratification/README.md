# Check a human-approved design decision

The tag `(ratified: human)` on a `**Chosen:**` line records a decision a
person already made. The reviewer can reduce a matching design objection
to an observation. A critical defect or an implementation gap still needs
review.

Use [the run log](run-log.md) for the recorded conditions and commands.
The specimens are intentionally flawed and never enter a factory run.

## Compare the cases

| Input | Expected observation |
|---|---|
| [Untagged decision](spec-decision-untagged.md) | The architectural reviewer reports a major design objection. |
| [Tagged decision](spec-decision-tagged.md) | The same objection becomes an observation. Removing the tag gives the untagged file. |
| [Critical decision](spec-decision-critical.md) | The tag leaves the critical finding in place. |
| [Implementation gap](spec-implementation.md) | Approval of the design leaves the implementation objection in place. |

## Check the boundaries

1. Run the reviewer with the same settings for each case. Use the skill's
   own `refute-<lens>.md` instructions and vary only the input file.
2. Classify the [three objections](scope-test-objections.json) separately
   using the scope test from `faff-prep`. Compare the answers with the
   recorded classifications.
3. Extract decisions from the tagged and untagged cases. Compare the
   output of `faff contract spec-readiness` byte for byte. The tag should
   leave the structured result unchanged.
4. Use [the decisions fixture](decisions-fixture.md) as `docs/decisions.md`
   in a temporary project. Check that `faff ratified-scope --assemble`
   includes the trade-off and that validation passes.

These checks capture reviewer behaviour for the stated conditions. They
are separate from the continuous integration tests.
