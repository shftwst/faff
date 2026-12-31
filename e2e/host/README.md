# The daily suite's host

The files a host needs to run faff's scheduled end-to-end suite. The suite's rules and commands are TypeScript under `e2e/` and are described in [../README.md](../README.md), under "daily-suite". This folder holds what runs outside a container.

| File | What it is |
|---|---|
| `run-daily.sh` | the launcher: it fetches main, asks the suite for each step, runs the step in a container, and hands the result back |
| `check-prs.sh` | checks several pull requests one after another |
| `suite.conf` | the committed settings |
| `baselines/` | the baseline files a run is compared with |
| `image/Dockerfile` | the image every step runs in |
| `systemd/` | two user timers: the whole suite daily at 09:00 UTC, and the local tier every six hours |
| `grafana/` | a dashboard to import and suggested alert rules, for a host whose results go to Prometheus and Loki |
| `install.sh` | installs or updates a host over ssh |
| `local-models.env.example` | the local model gateway's address and key, to copy and fill in |

## What a host needs

docker, git, bash 4.4 or later, `flock` and `timeout`, the `claude` CLI, `CLAUDE_CODE_OAUTH_TOKEN` in `~/.zshenv`, and read access to the repository. It needs no Node and no Python: the suite's own code runs in the image.

## Layout on the host

```
~/faff-e2e/
  host/                      this folder, taken from origin/main before each run
  repo/                      the checkout a run tests
  work/suite/                a second checkout, always at origin/main: the suite's own code and scenarios
  suite.local.conf           this host's settings; read first and never replaced
  local-models.env           LOCAL_BASE_URL and LOCAL_API_KEY
  latest -> runs/<stamp>     the newest run against main
  runs/<stamp>[-pr<N>]/      summary.md, summary.json, one log for each step, trial records
  records/*.jsonl            every trial, step and installed-run check, kept after run folders are removed
  findings/latest.md         findings pooled over the last 14 days
  rollups/<year>-W<week>.md  one roll-up for each ISO week, with a .json beside it; latest.md is the newest
  offhost/                   the clone the off-host copy is committed in, when OFFHOST_REPO is set
  state/                     which commit each tier last ran at, and each scenario's fingerprint
  history.csv, ledger.csv, usage.csv, pr-checks.csv
```

The suite's code comes from `work/suite`, never from the commit under test, so a pull request cannot change the test that judges it.

## Running it

```sh
~/faff-e2e/host/run-daily.sh                        # every tier that is due
~/faff-e2e/host/run-daily.sh offline ledger         # named tiers: offline, ledger, scenarios, waves, local
CANDIDATE=1465 ~/faff-e2e/host/run-daily.sh offline ledger scenarios   # one pull request
~/faff-e2e/host/check-prs.sh "offline ledger scenarios" 1502 1504
```

The exit code is 0 when the run passed, 1 when it did not, and 75 when another run holds the lock.

A pull request is tested as GitHub's merge of it into its base. Its sizes are compared with that base, and everything else, its scenarios' pass rates among them, with the baseline file, exactly as main is. When that merge is against an older main the head is merged into today's main on the host; when there is no merge of the current head, or the merge conflicts, the head is tested as it is and the summary says to rebase. Nothing from a pull request's run enters the findings.

## When a scenario's pass rate drops

A run takes each scenario at the commit under test alone and compares each model's pass rate with the baseline file's. When a rate drops beyond chance the run is red, and `summary.md` names the command to run next, as `findings/latest.md` does for a drop pooled over several runs:

```
node e2e/run.ts scenario-trial <scenario> paired --repo <checkout of faff> --candidate-ref <the commit tested> --baseline-ref <the baseline's commit> --out <new folder>
```

That command is a separate tool and no part of the suite, which never starts it. It costs tokens, and whether to spend them is the operator's call. Run it in the suite image from `work/suite`, with `CLAUDE_CODE_OAUTH_TOKEN` set, or from any checkout with Node 22.18 and the `claude` CLI.

## What the operator is told

`NOTIFY_CMD` is run for a red run and for a new pooled finding. A run that is red only because a scenario's pass rate dropped in that one run is not announced: a pass rate varies by chance, so such a red is expected now and then. Every other cause is announced: a step that failed or timed out (an installed run that found a secret is one), a step log or a baseline file that cannot be read, and a step, unit test count or size worse than the baseline.

Each run's causes are kept in `red_causes`, in its `summary.json` and in its row of `records/runs.jsonl` (`run`, `sha`, `pr`, `result`, `red`, `red_causes`, `tiers`), which a job that watches the trend can count by cause. `tiers` holds the tiers the launcher asked for, and is empty for a run of every tier that was due. `history.csv` keeps its columns, and its `result` says what the steps alone said, as it always did.

## Results over time

Four things carry a run's results past the 14 days the findings pool. Each is worked out from the record files, which stay the source of truth: nothing in the suite reads from Prometheus or Loki. None of them can change a run's result. What goes wrong is written to the run's `records.log` and to the launcher's `control.log`.

| What | Off until | Written |
|---|---|---|
| gauges for Prometheus | `METRICS_DIR` is set | at the end of every run |
| the record files in Loki | the host's log agent tails them | by the agent, not by the suite |
| weekly roll-ups | always on | at the end of each run against main on `WEEKLY_DAY`, and on demand |
| a copy in a git repository | `OFFHOST_REPO` is set | at the end of every run |

### Gauges

With `METRICS_DIR` set, the suite writes `faff-e2e.prom` there in the Prometheus text format, for a textfile collector (node_exporter's, or Grafana Alloy's `prometheus.exporter.unix`). The file is written beside itself and renamed into place, and is readable by every user. The launcher makes the folder if it can and mounts it into the suite's own calls only, never into a step. A folder the suite's user cannot write to leaves the run without gauges and says so on the launcher's error output.

| Gauge | Labels | What it holds |
|---|---|---|
| `faff_e2e_written_timestamp_seconds` | none | when the file was written |
| `faff_e2e_last_run_timestamp_seconds`, `faff_e2e_last_green_run_timestamp_seconds` | `cadence` | when the newest run against main began, and the newest one that was not red |
| `faff_e2e_last_run_red`, `faff_e2e_last_run_red_cause` | `cadence`; `cadence`, `cause` | 1 or 0 for the newest run, and for each of the five causes |
| `faff_e2e_last_run_trials` | `cadence` | model trials in the newest run |
| `faff_e2e_scenario_last_pass_rate`, `_last_trials`, `_last_trial_errors`, `_last_run_timestamp_seconds` | `scenario`, `model` | the newest run that ran the scenario on the model: its pass rate, the trials that ran to a verdict, those that did not, and when it began |
| `faff_e2e_installed_last_run_timestamp_seconds`, `faff_e2e_installed_last_gates` | `mode`; `mode`, `outcome` | the newest installed run, and its gates that passed, failed and could not be scored |
| `faff_e2e_tokens_used_last_7_days`, `faff_e2e_tokens_weekly_cap` | none | the count the cap is held against, and the cap |
| `faff_e2e_open_findings` | `class` | findings in the newest pooled report |
| `faff_e2e_baseline_timestamp_seconds` | none | when the baseline was measured: its newest run, or the day in its file name |
| `faff_e2e_ledger` | `counter` | the size ledger at the newest commit measured |

`cadence` is `local` for a run of the local tier alone and `daily` for any other, a run started by hand with a few tiers among them. Only runs against main count. A gauge whose source is absent is left out, never written as zero, and a scenario's gauges are dropped once it has not run on a model for 14 days.

### Records in Loki

The suite does not send its records anywhere. A log agent on the host tails `records/*.jsonl` and sends each row as a log line with the labels `job="faff-e2e"`, `stream` (the file's name: `runs`, `steps`, `checks`, `trials`, `labels`) and `host`, and places a row at the start of its `run`. Every other field stays in the JSON line. On cilab that agent is Grafana Alloy, set up in the cilab repository (`alloy/faff-e2e.alloy`), which also reads the gauges from `~/faff-e2e/metrics`.

### Dashboard and alert rules

`grafana/faff-e2e.json` is a Grafana dashboard: import it and choose the Prometheus and Loki data sources when asked. It shows the newest run's state, pass rates by scenario and model, red runs by cause, the installed run's gates, trials and errors by model, the size of the skill prose, and a table of recent runs. `e2e/host-dashboard.test.ts` holds each query to the gauges the suite writes and the fields a record row holds. The dashboard has not been seen rendered: its queries were run against a local Loki and Prometheus, and its panels were not.

`grafana/alerts.md` suggests three alert rules. The operator adds them where the alerts are kept.

This file is the dashboard's source, and `e2e/host-dashboard.test.ts` holds every query to the suite's record types. A host that provisions Grafana from files keeps its own copy with its data sources named in place of the two variables, and its alert rules in its own format. Change the dashboard here first, then refresh that copy.

### Weekly roll-ups

At the end of each run against main on `WEEKLY_DAY`, and whenever it is asked for, the suite writes one roll-up for every ISO week the record store holds, and `rollups/latest.md`:

```sh
docker run --rm --user "$(id -u):$(id -g)" --volume ~/faff-e2e:$HOME/faff-e2e faff-e2e:node22 \
  node ~/faff-e2e/work/suite/e2e/run.ts daily-suite rollup --root ~/faff-e2e
```

A week holds its runs and its reds by cause, each model's pass rate on each scenario with its trial count, the installed runs and each gate's outcomes, the tokens used, and the size ledger's change. Its trend section compares the week with the four before it, and states a move only when each side holds at least 10 outcomes and a one-sided Fisher exact test puts the chance of the gap below 0.025 in that direction. Its noise section shows how far pass rates spread over the runs that tried one commit, and which installed-run gates both passed and failed on one commit. Every week is written again each time, from the rows alone, so a week that gained rows is brought up to date. The roll-ups are written while the run is finished and not as a step of the plan, because a step ends before the run's own rows are in the record store.

### Off-host copy

With `OFFHOST_REPO` set, each run ends by copying these files into a git repository, under `OFFHOST_PATH`, and nothing else:

| Copied | Never copied |
|---|---|
| `records/{runs,steps,checks,trials,labels}.jsonl` | run folders, and the `home/` inside each |
| `history.csv`, `ledger.csv`, `usage.csv`, `pr-checks.csv` | `suite.local.conf`, `local-models.env`, `state/` |
| `findings/*.md`, `findings/*.json` | the checkouts under `repo/` and `work/` |
| `rollups/*.md`, `rollups/*.json` | anything not named on the left |

The launcher clones the repository to `~/faff-e2e/offhost` and pushes it; the suite, in its container, copies the files in and commits them as `faff-e2e`, unsigned. The split is there because only the host has a git credential, and no container is given it. A file that holds text shaped like a key or a token stops the whole copy and is named in `records.log`. With `OFFHOST_REPO` empty the line there reads `off-host copy: skipped: not configured`.

The operator provides the credential. The launcher runs `git clone`, `git pull --rebase` and `git push` as the suite's user with no terminal, so that user's git must reach `OFFHOST_REPO` without a prompt and with write access: for example an SSH deploy key with write access to that one repository, named in the address through a host alias in `~/.ssh/config`. The key that fetches faff needs read access only and should not be given more. Do not put a password or a token in `OFFHOST_REPO`: the suite refuses such an address, because git would keep it in the clone's settings.

## What a step's container must keep true

The installed run's forge and scorer run code the run's agent wrote. They run it inside the step's container, with no flag, because `faff container-check --gate` admits that container (see "Code the harness did not write" in [../README.md](../README.md)). That holds only while all of these stay true:

- The step runs in a container Docker started, so `/.dockerenv` is there.
- No engine socket of the host is mounted into it. faff looks at `/var/run/docker.sock` and `/run/docker.sock`, and a socket at either path, or one it cannot read, makes the installed run exit 4.
- `DOCKER_HOST` in the step points at a socket that does not exist (`unix:///nonexistent/faff-e2e.sock`), and the image holds no container runtime, so nothing in the step reaches the host's engine by another path.

If a step is ever given a container runtime of its own (a rootless engine inside the container), the harness uses it for an inner container and the check is not asked.

## The network

A step's container has the default Docker network. The `e2e-check` step uses it to install the type checker from the npm registry (`npm ci` in `plugin/skills/faff`) before it runs `e2e/check.sh`; the npm cache goes to the run's own `home/` folder. The launcher cuts a step off only from the host's container runtime.

## Settings

`suite.conf` holds the launcher's own four settings and the baseline file. Every other setting has its default in `e2e/domain/daily-suite/settings.ts`; set one for a host in `suite.local.conf`, or in the environment for one run.

| Setting | Default | Meaning |
|---|---|---|
| `IMAGE`, `CLAUDE_BIN` | `faff-e2e:node22`, `/usr/bin/claude` | the image every step runs in, and the host's claude binary, mounted read-only |
| `SELF_UPDATE` | `yes` | take this folder from origin/main before each run |
| `NOTIFY_CMD` | none | run with a kind (`red` or `findings`) and the file to read |
| `BASELINE_FILE` | set in `suite.conf` | the baseline file, under `baselines/`, a run is compared with |
| `ADVISORY_STEPS` | `workflow-suite-quick wave-sequential wave-parallel` | steps that report `warn` on failure and do not fail the run |
| `LEDGER_GROWTH_LIMIT` | `2` | the ledger step fails when total SKILL.md bytes grow by more than this percentage |
| `PAIRED_MODELS` | `haiku,sonnet` | the hosted models a scenario runs on; empty turns them off |
| `PAIRED_REPEATS`, `PAIRED_LOCAL_REPEATS` | `3`, `10` | trials for each model and case, on hosted and on local models |
| `PAIRED_FANOUT` | `4` | trials run at once |
| `PAIRED_ONLY_ON_CHANGE` | `yes` | rerun a scenario on main only when its fingerprint changes |
| `PAIRED_LOCAL_MODELS` | none | local models as `name=served-id` pairs, comma separated |
| `LABEL_MODEL`, `LABEL_THRESHOLD`, `LABEL_BUDGET_SECONDS` | none, `0.8`, `3600` | the local decision model that marks trials where the agent said it worked around a rule |
| `WAVE_MODEL` | `claude-sonnet-5-5` | the installed run's model |
| `WAVE_REVIEW_MODEL`, `WAVE_JUDGE_MODEL` | none | two different models on the local gateway; until both are set the installed run is skipped |
| `WAVE_SEQUENTIAL`, `WAVE_PARALLEL` | `weekly`, `off` | `daily`, `weekly` or `off` |
| `WEEKLY_DAY` | `7` | the day weekly steps run: 1 is Monday, in UTC |
| `WEEKLY_TOKEN_CAP` | `80000000` | paid steps are skipped once this many tokens were used in seven days |
| `ONLY_ON_CHANGE` | `yes` | skip the offline tier, the ledger and the installed run when main has not moved |
| `KEEP_RUNS` | `120` | run folders kept |
| `METRICS_DIR` | none | the folder the gauges are written to, for a textfile collector; none writes no gauges |
| `OFFHOST_REPO` | none | the git repository the records are copied to and pushed; none makes no copy |
| `OFFHOST_PATH` | `daily-suite` | the folder inside that repository, such as `daily-suite/cilab` when several hosts share it |

The scenario settings keep the names the Python suite gave them, so a host's `suite.local.conf` needs no change.

## Setting a new baseline

Run the suite at the commit, then capture what it measured and commit the file:

```sh
docker run --rm --user "$(id -u):$(id -g)" --volume ~/faff-e2e:$HOME/faff-e2e faff-e2e:node22 \
  node ~/faff-e2e/work/suite/e2e/run.ts daily-suite baseline --root ~/faff-e2e --run ~/faff-e2e/runs/<stamp> --out ~/faff-e2e/host/baselines/<date>-<sha>.json
```

Copy the file to `e2e/host/baselines/` in a pull request that also sets `BASELINE_FILE` in `suite.conf`. A baseline holds each model's pass rate on each scenario, so capture it from runs with enough trials: the comparison needs 10 on each side.

## Install

```sh
e2e/host/install.sh <ssh-host>
```

After the first install the host updates this folder itself.
