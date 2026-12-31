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

Each run's causes are kept in `red_causes`, in its `summary.json` and in its row of `records/runs.jsonl` (`run`, `sha`, `pr`, `result`, `red`, `red_causes`), which a job that watches the trend can count by cause. `history.csv` keeps its columns, and its `result` says what the steps alone said, as it always did.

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
