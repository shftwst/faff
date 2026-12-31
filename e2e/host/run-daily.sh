#!/usr/bin/env bash
# faff e2e suite, host launcher. It fetches main, asks the suite's TypeScript (run inside the suite
# image) which step comes next, runs that step in a container, and hands the result back, until the
# plan is done. Every decision is the TypeScript's: e2e/README.md, "Daily suite".
# Usage: run-daily.sh [all|offline|ledger|scenarios|waves|local]...   (local runs only when named)
#        CANDIDATE=<PR number> run-daily.sh [tiers]   checks that PR merged into its base
# Exit code: 0 the run passed, 1 it did not, 75 another run holds the lock.
set -uo pipefail

ROOT="${FAFF_E2E_ROOT:-$HOME/faff-e2e}"
HOST="$ROOT/host"

# Host settings are read first, so they win over the committed ones. Everything the files set is
# exported, which is how the settings reach the suite's container.
set -a
# shellcheck source=/dev/null
[[ -f "$ROOT/suite.local.conf" ]] && source "$ROOT/suite.local.conf"
# shellcheck source=/dev/null
source "$HOST/suite.conf"
# shellcheck source=/dev/null
[[ -f "$ROOT/local-models.env" ]] && source "$ROOT/local-models.env"
set +a

# The variables the suite reads its settings from: SETTING_NAMES in e2e/domain/daily-suite/settings.ts.
SETTINGS=(ADVISORY_STEPS LEDGER_GROWTH_LIMIT BASELINE_FILE PAIRED_MODELS PAIRED_REPEATS PAIRED_FANOUT PAIRED_ONLY_ON_CHANGE
  PAIRED_LOCAL_REPEATS PAIRED_LOCAL_MODELS LABEL_MODEL LABEL_THRESHOLD LABEL_BUDGET_SECONDS WAVE_MODEL WAVE_REVIEW_MODEL WAVE_JUDGE_MODEL
  WAVE_SEQUENTIAL WAVE_PARALLEL WEEKLY_DAY WEEKLY_TOKEN_CAP ONLY_ON_CHANGE KEEP_RUNS LOCAL_BASE_URL
  METRICS_DIR OFFHOST_REPO OFFHOST_PATH)
setting_env=()
for name in "${SETTINGS[@]}"; do setting_env+=(--env "$name"); done

# Tailnet names do not resolve inside a bridged container, so the host resolves the gateway
# and hands the address in. Traffic then leaves through the host's tailscale route.
gateway_host=()
if [[ -n "${LOCAL_BASE_URL:-}" ]]; then
  gateway_name="$(sed -E 's#^[a-z]+://([^/:]+).*#\1#' <<<"$LOCAL_BASE_URL")"
  gateway_ip="$(getent hosts "$gateway_name" | awk 'NR==1 {print $1}')"
  [[ -n "$gateway_ip" ]] && gateway_host=(--add-host "$gateway_name:$gateway_ip")
fi
EXTRA_CA_CERT="${EXTRA_CA_CERT:-$ROOT/worklab-ca.crt}"
[[ -f "$EXTRA_CA_CERT" ]] && export NODE_EXTRA_CA_CERTS="$EXTRA_CA_CERT"

exec 9>"$ROOT/.lock"
if ! flock -n 9; then
  echo "another run holds $ROOT/.lock" >&2
  exit 75
fi

candidate="${CANDIDATE:-}"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
run="$ROOT/runs/$stamp${candidate:+-pr$candidate}"
repo="$ROOT/repo"
suite="$ROOT/work/suite"
mkdir -p "$run/home"

# NOTIFY_CMD, when set, is run with a kind (red or findings) and the file to read.
notify() {
  [[ -n "${NOTIFY_CMD:-}" ]] && bash -c "$NOTIFY_CMD" notify "$1" "$2" >>"$run/notify.log" 2>&1
}

# A pull request's head must be had. GitHub's merge of it is taken when there is one, and a merge
# ref left from an earlier fetch is dropped when there is not.
fetched=yes
git -C "$repo" fetch --quiet --prune origin >"$run/fetch.log" 2>&1 || fetched=no
if [[ -n "$candidate" && "$fetched" == yes ]]; then
  git -C "$repo" fetch --quiet origin "+pull/$candidate/head:refs/remotes/origin/pr-$candidate-head" >>"$run/fetch.log" 2>&1 || fetched=no
  git -C "$repo" fetch --quiet origin "+pull/$candidate/merge:refs/remotes/origin/pr-$candidate-merge" >>"$run/fetch.log" 2>&1 ||
    git -C "$repo" update-ref -d "refs/remotes/origin/pr-$candidate-merge" >>"$run/fetch.log" 2>&1
fi

# The suite's own code is a second checkout, always at origin/main, so a PR cannot change the test that judges it.
if [[ -e "$suite/.git" ]]; then
  git -C "$suite" checkout --quiet --detach --force origin/main >>"$run/fetch.log" 2>&1 && git -C "$suite" clean -fdxq >>"$run/fetch.log" 2>&1
else
  git -C "$repo" worktree prune >>"$run/fetch.log" 2>&1
  git -C "$repo" worktree add --quiet --detach --force "$suite" origin/main >>"$run/fetch.log" 2>&1
fi
if [[ ! -f "$suite/e2e/run.ts" ]]; then
  echo "the suite's code is not at $suite; see $run/fetch.log" >&2
  notify red "$run/fetch.log"
  exit 1
fi

# The launcher and the other host files are taken from main before a run uses them.
if [[ "${SELF_UPDATE:-yes}" == yes && -z "${FAFF_E2E_UPDATED:-}" && -f "$suite/e2e/host/run-daily.sh" ]] &&
  ! diff -rq "$suite/e2e/host" "$HOST" >/dev/null 2>&1; then
  rm -rf "$HOST.new" && cp -a "$suite/e2e/host" "$HOST.new" && rm -rf "$HOST" && mv "$HOST.new" "$HOST"
  docker build --quiet --tag "$IMAGE" "$HOST/image" >/dev/null
  rm -rf "$run"
  FAFF_E2E_UPDATED=1 exec "$HOST/run-daily.sh" "$@"
fi

in_container=(--rm --init --user "$(id -u):$(id -g)" --volume "$ROOT:$ROOT" --env HOME="$run/home" --env LOCAL_BASE_URL --env LOCAL_API_KEY
  --env NODE_EXTRA_CA_CERTS --add-host host.docker.internal:host-gateway "${gateway_host[@]}")

# METRICS_DIR, when set, is where the suite leaves its gauges for the host's textfile collector. Only
# the suite's own calls get the folder: a step, which runs the code under test, does not.
metrics_mount=()
if [[ -n "${METRICS_DIR:-}" ]]; then
  if mkdir -p "$METRICS_DIR" 2>>"$run/control.log" && [[ -w "$METRICS_DIR" ]]; then
    metrics_mount=(--volume "$METRICS_DIR:$METRICS_DIR")
  else
    echo "METRICS_DIR ($METRICS_DIR) cannot be written, so this run leaves no gauges" | tee -a "$run/control.log" >&2
    METRICS_DIR=""
  fi
fi

# control <subcommand> <arguments...>: one call to the suite's TypeScript. It gets the settings and never the agent harness's sign-in.
control() {
  docker run "${in_container[@]}" "${metrics_mount[@]}" "${setting_env[@]}" --workdir "$suite" "$IMAGE" \
    node "$suite/e2e/run.ts" daily-suite "$@" --root "$ROOT" --run "$run"
}

# OFFHOST_REPO, when set, names a git repository the suite's records are copied to. The suite's
# finish call copies the files into a clone under the root and commits them there. Making the clone
# and pushing it need the host's git credential, which no container is given, so the launcher does
# both. Neither can change the run's result: what goes wrong is in the run's offhost.log.
offhost="$ROOT/offhost"
offhost_git() {
  GIT_TERMINAL_PROMPT=0 timeout 300 git -c user.name=faff-e2e -c user.email=faff-e2e@localhost -c commit.gpgsign=false "$@" >>"$run/offhost.log" 2>&1
}
offhost_prepare() {
  [[ -n "${OFFHOST_REPO:-}" ]] || return 0
  if [[ -e "$offhost/.git" ]]; then
    # Brings in what others pushed, and puts a commit an earlier run could not push on top of it.
    offhost_git -C "$offhost" pull --quiet --rebase || offhost_git -C "$offhost" rebase --abort
  else
    offhost_git clone --quiet "$OFFHOST_REPO" "$offhost"
  fi
  return 0
}
offhost_push() {
  [[ -n "${OFFHOST_REPO:-}" && -e "$offhost/.git" ]] || return 0
  git -C "$offhost" rev-parse --verify --quiet HEAD >/dev/null 2>&1 || return 0
  offhost_git -C "$offhost" push --quiet origin HEAD || echo "the off-host copy was not pushed; see $run/offhost.log" >&2
  return 0
}

# A call that fails leaves the run without a result the suite recorded, so the launcher records one itself.
control_failed() {
  printf 'setup\tcontrol-%s\tfail\t%s\t0\n' "$1" "$2" >>"$run/steps.tsv"
  echo "the suite's own $1 call failed (exit $2); see $run/control.log" >&2
}

begin=(begin --repo "$repo")
[[ -n "$candidate" ]] && begin+=(--candidate "$candidate")
[[ "$fetched" == no ]] && begin+=(--fetch-failed)
control "${begin[@]}" "$@" 2>>"$run/control.log"
rc=$?
if ((rc)); then
  control_failed begin "$rc"
else
  finished=()
  while :; do
    control advance "${finished[@]}" >"$run/.next" 2> >(tee -a "$run/control.log" >&2)
    rc=$?
    if ((rc)); then
      control_failed advance "$rc"
      break
    fi
    mapfile -d '' -t next <"$run/.next"
    [[ "${next[0]:-}" == run ]] || break
    id="${next[1]}" name="${next[2]}" limit="${next[3]}" workdir="${next[4]}"
    box="faff-e2e-$stamp-$name"
    started="$(date +%s)"
    # A step gets the sign-in and the read-only claude binary, and no way to reach the host's container runtime.
    timeout --kill-after=30 "$limit" docker run "${in_container[@]}" --name "$box" \
      --volume "$CLAUDE_BIN:/usr/local/bin/claude:ro" \
      --workdir "$workdir" \
      --env CLAUDE_CODE_OAUTH_TOKEN \
      --env DOCKER_HOST=unix:///nonexistent/faff-e2e.sock \
      "$IMAGE" "${next[@]:5}" >"$run/$name.log" 2>&1
    rc=$?
    docker kill "$box" >/dev/null 2>&1
    finished=(--finished "$id" --exit "$rc" --seconds "$(($(date +%s) - started))")
  done
fi
rm -f "$run/.next"

offhost_prepare
control finish 2>>"$run/control.log"
rc=$?
offhost_push
if [[ -f "$run/notifications.tsv" ]]; then
  while IFS=$'\t' read -r kind file; do
    notify "$kind" "$file"
  done <"$run/notifications.tsv"
fi
case "$rc" in
  0 | 1) exit "$rc" ;;
  *)
    echo "the suite's own finish call failed (exit $rc); see $run/control.log" >&2
    notify red "$run/control.log"
    exit 1
    ;;
esac
