# Evaluate a change to a faff skill

Use these checks to find out whether a skill still makes the expected
decisions and whether repeated runs agree. The cases cover ticket
classification, ordering and summaries. For timing and output format
against a particular reviewer, use [the review benchmark](review-bench/README.md).

## Start with the local tests

Run from the repository root. These tests use prepared answers and exercise
the grader, invocation settings and choice of driver.

```sh
node --import ./test/hermetic-env.mjs --test test/eval-grader.test.mjs test/eval-cli-driver.test.mjs test/eval-gate.test.mjs
```

**The commands below can send prompts to real models.** Run live checks
from a separate operator terminal. Nested `claude -p` sessions can compete
for quota and shared account state, even with a private configuration
directory per repetition. Check the data destination and budget first.

## Proportionate gate

Use `--gate` for a regression check. A complete frontier run takes
2,060 to 5,150 repetitions. Only an explicit frontier choice starts that
paid sweep in gate mode.

```sh
node eval/run-evals.mjs --gate --driver smart
```

| Driver in gate mode | Work | How to read the result |
|---|---|---|
| `smart` (default) | Inspects the diff and checks local availability. Can recommend a frontier run. | Read the recommendation. A skip is possible. |
| `local` | Tries a small selection on the configured local service. | Advisory. A regression or unavailable service can exit 0. |
| `frontier` | Runs the complete comparison against the baseline. | A regression returns a non-zero status. |

Use `--against PATH` to select a comparison baseline. If a local endpoint
fails preflight, the gate records the skip without switching providers.

## Running it

Without `--gate` the default driver is `frontier`. A full run can make
2,060 to 5,150 model calls. Start with one case and two repetitions.
Use a gateway that supports the Anthropic Messages API. Replace the URL
and model below. Load `FAFF_EVAL_LOCAL_API_KEY` or `LOCAL_API_KEY` from
your secret store into the environment before the run.

```sh
export FAFF_EVAL_LOCAL_BASE_URL=https://your-gateway.example
export FAFF_EVAL_LOCAL_MODEL=your-served-model
node eval/run-evals.mjs --driver local --only dupe-001 --reps 2
```

Check that the output parses and that the recorded model matches the
service. Use `--driver frontier --only dupe-001 --reps 2` for a paid
comparison on the same case. `--compare` runs both drivers and writes
`eval/report/compare.json`. A plain sweep writes `eval/report/latest.json`.

The CLI driver loads the plugin from `plugin/`. Use `--plugin-dir PATH`
to test another copy or `--no-plugin` for the prompt alone. The frontier
driver forwards the credentials file into an isolated directory. The local
driver uses the local provider's authentication and keeps frontier
credentials out of the request.

## Evaluate a model by skill and role

With the local driver settings above, run a small comparison first. This
makes live requests. Set the cost and data limits before starting.

```sh
node eval/run-model-eval.mjs --driver local --tier quick
```

Use `--lanes blackbox,live,format` to choose which measurements to run.
The first compares decisions to the cases, the second runs the live
adapters and the third checks output with faff's parsers. The frontier
driver needs `ANTHROPIC_API_KEY` for the format check. Without the key
it skips that check. See [the plan](model-eval-plan.json) for repetition
counts and use `--tier full` for a larger sample.

The report in `eval/results/<model>/<date>/` groups results by skill
and by producer, reviewer and judge roles. It compares only kinds with
a reference measurement and identifies unmeasured kinds. See
[the role assignments](skill-roles.json). These scores do not measure
complete automated delivery.

Repeat the command with `--resume` to continue from saved checkpoints.
To rebuild from raw captures, pass the capture directories after
`--from-captures` and identify the model with `--model-id`. Use
`--ignore-kinds` on the first capture to exclude kinds you measured
again and `--merge-result PATH` to include a saved result.

## Re-baseline runbook

The current suite has **105 cases** across **32 kinds**. The frontier
baseline covers **32 of 32 kinds**. At 20 repetitions per case the run starts
at 2,060. Unstable results can raise a case to 50 repetitions, for a
maximum of 5,150. Allow several hours and confirm the cost first.

1. Review the expected answers in [cases](cases/) and the changes in
   [calibration](calibration/). Use a new baseline only for an intended
   change in behaviour or evaluation conditions.
2. Check the model and effort. In this repository `faff config get eval.model`
   currently returns `claude-opus-5-5` and `eval.effort` is `medium`. A
   command-line `--model` or `--effort` takes precedence. With neither a
   configured value nor a flag, the model is `claude-sonnet-4-6` and
   effort is `inherit`.
3. If a previous sweep stopped, [resume it](#resume-a-sweep). A new run
   without `--resume` clears its checkpoint.
4. To start a fresh sweep, supply the output path. Omitting the path can
   leave you with a regular run and no updated baseline.

```sh
node eval/run-evals.mjs --driver frontier --update-baseline eval/baselines/frontier.json
```

Read the startup line and inspect the resulting `meta`, `per_kind` and
policy in [the frontier baseline](baselines/frontier.json). Check
unexpected changes against the [captured judgements](#raw-judgement-capture)
before accepting the file.

### Update selected kinds

Use `--kind` to update whole categories and preserve other baseline rows.
Check the warning about remaining kinds. Use `--only` for a probe. A
selection by case cannot checkpoint and is unsuitable for a baseline.

```sh
node eval/run-evals.mjs --driver frontier --update-baseline eval/baselines/frontier.json --kind refutation-spec,grouping
```

### Resume a sweep

Repeat the original command with `--resume`. Preserve driver, model,
effort, repetition count and any `--kind` selection. Completed kinds are
skipped. An interrupted kind starts again.

```sh
node eval/run-evals.mjs --driver frontier --update-baseline eval/baselines/frontier.json --resume
```

Check `eval/report/frontier-sweep-progress.json` for a full run and
`eval/report/frontier-scoped-progress.json` for a selection. Keep these
local files until you have verified the results.

## Raw judgement capture

Each completed repetition adds a line to
`.faff/eval-runs/<run-id>/judgements.jsonl`. This can include private model
output. Keep it local. The `raw_text` field is capped at 16 KB and
`raw_truncated` records truncation. Keep the file while investigating
unexpected results. Retention is manual.

```sh
run_id='replace-with-your-run-id'
jq -c 'select(.case_id=="confidence-001") | {rep, predicted: .envelope, graded, oracle}' \
  ".faff/eval-runs/$run_id/judgements.jsonl"
```

## Which code to inspect

| File | Responsibility |
|---|---|
| [run-evals.mjs](run-evals.mjs) | Chooses cases, repeats them and compares drivers. |
| [cli-driver.mjs](cli-driver.mjs) | Builds each CLI invocation and isolates its settings. |
| [envelope.mjs](envelope.mjs) | Parses the `faff-eval:judgement` block. |
| [grader.mjs](grader.mjs) | Compares answers with the expected sets, rankings and rubrics. Tracks accuracy and repeatability. |
| [live-driver.mjs](live-driver.mjs) | Records structured decisions from a skill running against a fixture. |
| [run-model-eval.mjs](run-model-eval.mjs) | Groups evaluations by skill and role. |
