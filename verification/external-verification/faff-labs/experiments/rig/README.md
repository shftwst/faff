# Compare build coverage and cost

This tool measures the starting point for each project in the
[factory comparison](../l4-experiment-design.md). It uses a pinned
repository revision and its recorded usage. Human reviewers assess
the quality of the change separately.

Run these commands from this directory with Node.js, Git and read access to
the [listed repositories](../results/controls.manifest.json). The tool
fetches the specified commit into a temporary cache. It reuses that
checkout for later runs.

| Command | Result |
|---|---|
| `node score.mjs gaps quorum` | Signals present, missing or inapplicable to the named project. |
| `node score.mjs cost stall` | Token counts and cost when rates are available. |
| `node score.mjs baseline` | Fetch all controls and rewrite [the baseline](../results/controls-baseline.md). |

## Read the coverage report

Each signal has a status and supporting observation. Only absent signals
appear in `gap_set`. The checks depend on the project's language.

| Signal | Evidence sought |
|---|---|
| `unit_tests` | Test files or a working test runner for JavaScript, Go or Java |
| `adrs` | Architecture decision files or a decision directory |
| `spec_decomposition` | A separate specification or breakdown of work |
| `typed_interfaces` | TypeScript or schema validation in JavaScript. Typed languages such as Go and Java are marked inapplicable. |
| `ci` | Workflow files in `.github/workflows/` |
| `release_ladder` | At least three releases or tags |
| `error_handling` | Error guards and a range of HTTP status codes |

The presence of a test file tells you little about what it covers. Use
the evidence fields and the project revision to investigate a result.

## Read the cost report

The tool reads the model and token counts from `economics.json`. It
multiplies input, output, cache write and cache read counts by the matching
[price per million tokens](../results/pricing.json), divides by one million
and sums the amounts.

`priced_usd: null` means rates are missing. Record dated rates before
comparing costs. Preserve output token counts and any warning about an
unrecognized usage format. The tool currently measures only the signals
and costs listed here.
