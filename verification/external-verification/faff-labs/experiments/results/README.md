# Factory comparison results

Use the [study design](../l4-experiment-design.md) to interpret the
comparison between a single model response and an automated factory run.
Each control is a separate repository pinned to one commit.

| File | How to read it |
|---|---|
| [controls.manifest.json](controls.manifest.json) | Repository, revision and input paths for each control. |
| [controls-baseline.md](controls-baseline.md) | Generated starting measurements. Follow the [scoring instructions](../rig/README.md) to reproduce them. |
| [pricing.json](pricing.json) | Dated rates used to price recorded tokens. Missing rates leave cost unknown. |

A baseline is only the starting measurement. Each comparison needs a
scorecard for both runs, including the human assessment. In an aggregate
report, keep missing values visible alongside wins, ties, losses, cost
differences and independent findings.
