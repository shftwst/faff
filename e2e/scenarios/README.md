# Scenarios

A scenario tests one piece of skill prose with a model: a fixed task, repeated for each model, with every trial scored by code. The daily suite runs every scenario in this folder.

A scenario runs in one of two modes, which share one scorer and one trial record:

| Mode | What it runs | Who starts it |
|---|---|---|
| `single` | the prose at one commit, and records each model's pass rate | the daily suite, for main and for a pull request |
| `paired` | the prose at a candidate commit and at a control commit, and says whether the candidate is worse | a person, once the standard tests or real use have found a defect |

The suite's job is to notice a drop, which a pass rate against the baseline does at half the trials. A paired run is a second-level tool and no part of the suite: no plan holds one, and the suite's only mention of it is the command it names after a drop.

## What a scenario is

A scenario is a folder here with three files:

| File | Purpose |
|---|---|
| `scenario.json` | `runner`: the command that runs the scenario, started in the suite's checkout. `code`: the paths in that checkout that hold the scenario's code |
| `watch.txt` | Paths in the repository under test that the scenario reads, one on each line |
| `README.md` | What it tests and does not test, with a `## Source` section naming the run record, ticket or pull request the cases came from |

The scenario's code is TypeScript in the layers of `e2e/` like every other harness (`e2e/README.md`), which is why the folder holds no code of its own. `e2e/scenarios.test.ts` checks every folder here against this table.

The suite reruns a scenario on main's hosted models only when its fingerprint changes: the watched paths at the commit under test, the scenario's code, its two files here, and the scenario settings.

## What a runner takes and gives

The suite adds the mode and its flags to the runner's command, and the mode is always `single`:

```
<runner> single --repo <checkout> --ref <commit> --models <list> --local-models <pairs> --repeats <n> --local-repeats <n> --fanout <n> --out <folder>
```

A runner also takes `paired --candidate-ref <commit> --baseline-ref <commit>`, for a person to run.

A runner writes, under `--out`:

- `summary.json`, with `mode`, `rows`, `arms`, `verdict` and `reasons`. A row holds one model's counts on one arm; a single run has the `candidate` arm alone
- one JSON record for each trial under `trials/<model>/<case>/`

A trial record carries `mode`, `arm`, `reason` (why the scorer failed it, from a short fixed list), `expect` (what a correct run does), `ops` (the tool calls made), `said` and `thought` (the model's own words), and `scorer` (the scorer's version, which changes whenever a verdict could). A record with no `mode` was written before runs had modes, and is one arm of a paired run.

| Exit code | Meaning |
|---|---|
| 0 | single: the trials were run. paired: no regression |
| 1 | paired: the candidate is worse than the control beyond chance. Either mode: no trial completed |
| 3 | nothing was run: no credentials, or both arms of a paired run read the same prose |
| 4 | the prose the scenario reads is missing at a commit |

Any other code fails the step.

## Rules for a scenario

- Cases come from an observed failure, not from the change being tested.
- Both arms are scored by the same rules, and a failed or timed-out trial is recorded.
- The scorer has a check that it rejects no action, a wrong target and a duplicate write.

`review-comment` is the worked example. Once a folder is on main the host picks it up before its next run.
