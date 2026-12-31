# Paired scenarios

A paired scenario tests one piece of skill prose with a model: the same task at two commits, repeated for each model, with every trial scored by code. The daily suite runs every scenario in this folder.

## What a scenario is

A scenario is a folder here with three files:

| File | Purpose |
|---|---|
| `scenario.json` | `runner`: the command that runs the scenario, started in the suite's checkout. `code`: the paths in that checkout that hold the scenario's code |
| `watch.txt` | Paths in the repository under test that the scenario reads, one on each line |
| `README.md` | What it tests and does not test, with a `## Source` section naming the run record, ticket or pull request the cases came from |

The scenario's code is TypeScript in the layers of `e2e/` like every other harness (`e2e/README.md`), which is why the folder holds no code of its own. `e2e/scenarios.test.ts` checks every folder here against this table.

The suite reruns a scenario on main only when its fingerprint changes: the watched paths at the commit under test, the control commit, the scenario's code, its two files here, and the paired settings.

## What a runner takes and gives

A runner accepts `--repo --candidate-ref --baseline-ref --models --local-models --repeats --local-repeats --fanout --out` and `--skip-identical`.

It writes, under `--out`:

- `summary.json`, with `rows`, `arms`, `verdict` and `reasons`
- one JSON record for each trial under `trials/<model>/<case>/`

A trial record carries `reason` (why the scorer failed it, from a short fixed list), `expect` (what a correct run does), `ops` (the tool calls made), `said` and `thought` (the model's own words), and `scorer` (the scorer's version, which changes whenever a verdict could).

| Exit code | Meaning |
|---|---|
| 0 | no regression |
| 1 | the candidate is worse than the control beyond chance |
| 3 | nothing was run: no credentials, or both arms read the same prose |
| 4 | the prose the scenario reads is missing at a commit |

Any other code fails the step.

## Rules for a scenario

- Cases come from an observed failure, not from the change being tested.
- Both arms are scored by the same rules, and a failed or timed-out trial is recorded.
- The scorer has a check that it rejects no action, a wrong target and a duplicate write.

`review-comment` is the worked example. Once a folder is on main the host picks it up before its next run.
