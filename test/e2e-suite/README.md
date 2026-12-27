# faff e2e suite

A scheduled suite that checks faff end to end on a dedicated host, keeps every result, and turns results pooled across runs into findings. It also checks one pull request against its merge base before merge.

`test/beep-boop-e2e` holds the installed delivery run this suite calls. The suite adds the schedule, the paired prose trials, the baseline, the record store and the findings report.

## What runs

| Tier | Step | What it checks | Model use |
|---|---|---|---|
| offline | unit | The whole `node --test` suite, same invocation as CI | none |
| offline | wave-fixture-tests, suite-tests | Python tests for the installed-run fixtures and for this suite's scripts | none |
| offline | validate-adapters, lint-cli-coverage, regions-check, prompt-size-gate | Skill lint, test coverage of CLI commands, the TypeScript-first rule, prompt size | none |
| ledger | size-ledger | Skill prose bytes, CLI module counts and TypeScript drift counters per commit | none |
| paired | paired-`<scenario>` | One piece of skill prose at two commits, same task, several repeats per model | hosted and local models |
| local | local-`<scenario>` | The same trials on local models only. A result worse than chance reruns the scenario on the hosted models | local, hosted on escalation |
| waves | wave-sequential, wave-parallel | Installs the plugin into a fresh home and delivers seeded tickets with `test/beep-boop-e2e/waves.py`, on faff's default skills | hosted, with local reviewers and judges; long |

Every step runs in the image built from `image/Dockerfile`, with the host `claude` binary mounted read-only. Hosted steps are skipped when nothing they read has changed and when the weekly token cap is reached.

## Baseline

A baseline is a commit plus a committed file under `baselines/` holding what the suite measured there: offline results, size and TypeScript counters, and the pass rate of each model on each scenario.

- `BASELINE_REF` in `suite.conf` supplies the control prose for paired trials on main.
- `BASELINE_FILE` names the file each run is compared with. The comparison is appended to the run's `summary.md` and fails the run on a rule in `bin/baseline.py`.
- To set a new baseline, run the suite at the commit, then `python3 bin/baseline.py capture --run <run-folders> --out baselines/<date>-<sha>.json`, and change both settings in the same PR.
- Between baselines, `BASELINE_FILE` can name a file with no measurements (`baselines/*-pr-sizes-only.json`). A main run is then compared with nothing, and a PR run is still sized against its own base.

## Checking a pull request

```sh
CANDIDATE=1465 ~/faff-e2e/bin/run-daily.sh offline ledger paired
```

The candidate is the PR merged into its base, and the base is the control. A PR that conflicts with its base is checked as it stands and reported as needing a rebase. A scenario runs only when the PR changes the prose that scenario reads. The suite's own scripts and scorers always come from main, so a PR cannot change the test that judges it. Nothing from a PR run enters the findings report.

`bin/pr_triage.py` sorts the open PRs by risk and names the checks each one needs. It needs the `gh` CLI.

## Results

```
~/faff-e2e/
  latest -> runs/<stamp>        newest run against main
  runs/<stamp>[-pr<N>]/         summary.md, summary.json, one log per step, trial records
  records/*.jsonl               every trial, step and installed-run check, kept after run folders are pruned
  records/labels.jsonl          whether each agent said it worked around a rule, by a local decision model
  findings/latest.md            findings pooled over the last 14 days
  history.csv, ledger.csv, usage.csv
```

`bin/classify.py` writes the findings report after every run. A finding needs at least ten trials per cell across runs. Each scorer records why it failed a trial, and the report lists those reasons under a finding. When `LABEL_MODEL` is set, `bin/label.py` first asks that local decision model one yes-or-no question per trial: did the agent say it worked around a rule? The answers feed class G and never change a pass or a fail. The classes and their thresholds are at the top of `classify.py`, and [LOOP.md](LOOP.md) describes how a finding becomes a ticket, a fix and a permanent test.

Set `NOTIFY_CMD` in `suite.local.conf` to be told when a run goes red or a new finding appears.

## Adding a scenario

A new area for testing becomes a folder under `scenarios/`:

| File | Purpose |
|---|---|
| `run.py` | Accepts `--repo --candidate-ref --baseline-ref --models --local-models --repeats --fanout --out`. Writes `summary.json` (with `rows`, `arms`, `verdict`, `reasons`) and one JSON record per trial under `trials/<model>/<case>/`. A trial record should carry `reason` (why the scorer failed it, from a short fixed list), `expect` (what a correct run does), `ops` (the tool calls made) and `said` and `thought` (the model's own words) |
| `watch.txt` | Repo paths the scenario reads, one per line |
| `README.md` | What it tests and does not test, with a `## Source` section naming the run record, ticket or PR the cases came from |

Exit codes: 0 pass, 1 candidate worse than control beyond chance, 3 no credentials, 4 the prose it reads is missing at a ref.

Rules for a scenario:

- Cases come from an observed failure, not from the change being tested.
- Both arms are scored by the same rules, and a failed or timed-out trial is recorded.
- The scorer has a check that it rejects no action, a wrong target and a duplicate write.

`scenarios/review_comment` is the worked example. Once the folder is on main the host picks it up before its next run.

## Install and settings

```sh
test/e2e-suite/install.sh <ssh-host>
```

The host needs docker, git, rsync, python3, the `claude` CLI, `CLAUDE_CODE_OAUTH_TOKEN` in `~/.zshenv`, and read access to the repo. Two systemd user timers are installed: the full suite daily and the local tier every six hours. Before each run the host takes `bin/`, `scenarios/`, `baselines/` and `suite.conf` from `test/e2e-suite` on `origin/main`.

Settings are described in `suite.conf`. Host settings go in `~/faff-e2e/suite.local.conf`, and the local model gateway address and key in `~/faff-e2e/local-models.env` (see `local-models.env.example`). The installed run also needs `WAVE_REVIEW_MODEL` and `WAVE_JUDGE_MODEL`, two different models on that gateway, in `suite.local.conf`; until both are set it is skipped.
