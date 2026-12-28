#!/usr/bin/env bash
# faff e2e suite. Runs every enabled step against origin/main inside one container image,
# records each result, and exits 1 when a step failed or timed out.
# Usage: run-daily.sh [all|offline|ledger|paired|waves|local]...   (local runs only when named)
#        CANDIDATE=<PR number> run-daily.sh [tiers]   checks that PR merged into its base, against the base
set -uo pipefail

ROOT="${FAFF_E2E_ROOT:-$HOME/faff-e2e}"
# Host settings are read first, so they win over the defaults in suite.conf.
# shellcheck source=/dev/null
[[ -f "$ROOT/suite.local.conf" ]] && source "$ROOT/suite.local.conf"
# shellcheck source=/dev/null
source "$ROOT/suite.conf"
if [[ -f "$ROOT/local-models.env" ]]; then
  set -a
  # shellcheck source=/dev/null
  source "$ROOT/local-models.env"
  set +a
fi
# Tailnet names do not resolve inside a bridged container, so the host resolves the gateway
# and hands the address in. Traffic then leaves through the host's tailscale route.
gateway_host=()
if [[ -n "${LOCAL_BASE_URL:-}" ]]; then
  gateway_name="$(sed -E 's#^[a-z]+://([^/:]+).*#\1#' <<<"$LOCAL_BASE_URL")"
  gateway_ip="$(getent hosts "$gateway_name" | awk 'NR==1 {print $1}')"
  [[ -n "$gateway_ip" ]] && gateway_host=(--add-host "$gateway_name:$gateway_ip")
fi
if [[ -f "${EXTRA_CA_CERT:-}" ]]; then
  export NODE_EXTRA_CA_CERTS="$EXTRA_CA_CERT"
fi

wanted=" ${*:-all} "
enabled() { [[ "$wanted" == *" all "* || "$wanted" == *" $1 "* ]]; }

exec 9>"$ROOT/.lock"
if ! flock -n 9; then
  echo "another run holds $ROOT/.lock" >&2
  exit 75
fi

candidate="${CANDIDATE:-}"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
run="$ROOT/runs/$stamp${candidate:+-pr$candidate}"
repo="$ROOT/repo"
steps="$run/steps.tsv"
mkdir -p "$run/home"
: > "$steps"

record() { printf '%s\t%s\t%s\t%s\t%s\n' "$1" "$2" "$3" "$4" "$5" >> "$steps"; }

# NOTIFY_CMD, when set, is run with a kind (red or findings) and the file to read.
notify() {
  [[ -n "${NOTIFY_CMD:-}" ]] && bash -c "$NOTIFY_CMD" notify "$1" "$2" >>"$run/notify.log" 2>&1
}

finish() {
  python3 -B "$ROOT/bin/summarise.py" --root "$ROOT" --run "$run" --sha "${sha:-unknown}" --candidate "${pr_note:-}"
  local rc=$?
  baseline="$ROOT/baselines/${BASELINE_FILE:-none}"
  if [[ -f "$baseline" ]]; then
    # A PR is sized against its own base, measured in this run, not against the baseline commit.
    python3 -B "$ROOT/bin/baseline.py" compare --baseline "$baseline" --run "$run" \
      ${candidate:+--ledger-base "$run/ledger-base.json"} >>"$run/summary.md" || rc=1
  fi
  ((rc)) && notify red "$run/summary.md"
  # The record store outlives the run folders. Findings are pooled from it on every run.
  python3 -B "$ROOT/bin/records.py" --root "$ROOT" >"$run/records.log" 2>&1
  # A local decision model marks trials where the agent said it worked around a rule. It cannot fail the run.
  if [[ -n "${LABEL_MODEL:-}" && -n "${LOCAL_BASE_URL:-}" ]]; then
    timeout 3600 python3 -B "$ROOT/bin/label.py" --root "$ROOT" --model "$LABEL_MODEL" \
      --ca "${EXTRA_CA_CERT:-}" --threshold "${LABEL_THRESHOLD:-0.8}" >>"$run/records.log" 2>&1
  fi
  python3 -B "$ROOT/bin/classify.py" --root "$ROOT" >>"$run/records.log" 2>&1
  [[ $? == 3 ]] && notify findings "$ROOT/findings/latest.md"
  ls -1d "$ROOT"/runs/*/ 2>/dev/null | head -n "-${KEEP_RUNS:-30}" | xargs -r rm -rf
  exit "$rc"
}

if ! git -C "$repo" fetch --quiet --prune origin >"$run/fetch.log" 2>&1; then
  record setup fetch fail 1 0
  finish
fi

# The suite is read from origin/main, never from a candidate, so a PR cannot change its own scorer.
if [[ "${SELF_UPDATE:-yes}" == yes && -z "${FAFF_E2E_UPDATED:-}" ]] &&
  git -C "$repo" cat-file -e origin/main:test/e2e-suite/bin/run-daily.sh 2>/dev/null; then
  fresh="$ROOT/work/suite-src"
  rm -rf "$fresh" && mkdir -p "$fresh"
  git -C "$repo" archive origin/main test/e2e-suite | tar -x -C "$fresh" --strip-components=2
  changed=no
  for part in bin scenarios baselines image; do
    diff -rq -x __pycache__ "$fresh/$part" "$ROOT/$part" >/dev/null 2>&1 || changed=yes
  done
  cmp -s "$fresh/suite.conf" "$ROOT/suite.conf" || changed=yes
  if [[ "$changed" == yes ]]; then
    for part in bin scenarios baselines image; do
      rsync -a --delete --exclude __pycache__ "$fresh/$part/" "$ROOT/$part/"
    done
    cp "$fresh/suite.conf" "$ROOT/suite.conf"
    docker build --quiet --tag "$IMAGE" "$ROOT/image" >/dev/null
    rm -rf "$run"
    FAFF_E2E_UPDATED=1 exec "$ROOT/bin/run-daily.sh" "$@"
  fi
fi

target=origin/main
control_ref="$BASELINE_REF"
pr_note=""
if [[ -n "$candidate" ]]; then
  # GitHub keeps a merge of the PR into its base while the two do not conflict. That merge is what
  # would reach the base, so it is the candidate and its first parent is the control.
  if git -C "$repo" fetch --quiet origin "+pull/$candidate/merge:refs/remotes/origin/pr-$candidate" >>"$run/fetch.log" 2>&1; then
    target="origin/pr-$candidate"
    control_ref="$(git -C "$repo" rev-parse "$target^1")"
    pr_note="PR #$candidate merged into its base at ${control_ref:0:9}"
    main_tip="$(git -C "$repo" rev-parse origin/main)"
    if [[ "$control_ref" != "$main_tip" ]] && git -C "$repo" merge-base --is-ancestor "$control_ref" origin/main; then
      # GitHub's merge is against an older main. Merge the PR head into today's main here.
      git -C "$repo" checkout --quiet --detach origin/main
      if git -C "$repo" -c user.name=faff-e2e -c user.email=faff-e2e@localhost merge --quiet --no-edit "$target^2" >>"$run/fetch.log" 2>&1; then
        target="$(git -C "$repo" rev-parse HEAD)"
        control_ref="$main_tip"
        pr_note="PR #$candidate merged into main at ${control_ref:0:9}"
      else
        git -C "$repo" merge --abort
        target="$(git -C "$repo" rev-parse "$target^2")"
        control_ref="$(git -C "$repo" merge-base origin/main "$target")"
        pr_note="PR #$candidate conflicts with main today, so its head was checked as it is, against ${control_ref:0:9}. Rebase it and check again"
      fi
    elif [[ "$control_ref" != "$main_tip" ]]; then
      pr_note+=", a branch other than main"
    fi
  elif git -C "$repo" fetch --quiet origin "+pull/$candidate/head:refs/remotes/origin/pr-$candidate" >>"$run/fetch.log" 2>&1; then
    target="origin/pr-$candidate"
    control_ref="$(git -C "$repo" merge-base origin/main "$target")"
    pr_note="PR #$candidate conflicts with its base, so its head was checked as it is, against ${control_ref:0:9}. Rebase it and check again"
  else
    record setup fetch fail 1 0
    finish
  fi
  ONLY_ON_CHANGE=no
  PAIRED_ONLY_ON_CHANGE=no
fi
git -C "$repo" checkout --quiet --detach "$target"
git -C "$repo" clean -fdxq
sha="$(git -C "$repo" rev-parse HEAD)"
record setup fetch pass 0 0

# step <tier> <name> <timeout-seconds> <workdir> <command...>
# Exit 3 (no credentials) and 4 (scenario markers missing at a ref) are reserved by the paired runner.
step() {
  local tier="$1" name="$2" limit="$3" workdir="$4"
  shift 4
  local box="faff-e2e-$stamp-$name" started rc status
  started="$(date +%s)"
  timeout --kill-after=30 "$limit" docker run --rm --init --name "$box" \
    --user "$(id -u):$(id -g)" \
    --volume "$ROOT:$ROOT" \
    --volume "$CLAUDE_BIN:/usr/local/bin/claude:ro" \
    --workdir "$workdir" \
    --env HOME="$run/home" \
    --env CLAUDE_CODE_OAUTH_TOKEN \
    --env LOCAL_BASE_URL \
    --env LOCAL_MODEL \
    --env LOCAL_JUDGE_MODEL \
    --env LOCAL_API_KEY \
    --env NODE_EXTRA_CA_CERTS \
    --add-host host.docker.internal:host-gateway \
    "${gateway_host[@]}" \
    --env DOCKER_HOST=unix:///nonexistent/faff-e2e.sock \
    "$IMAGE" "$@" >"$run/$name.log" 2>&1
  rc=$?
  docker kill "$box" >/dev/null 2>&1
  case "$rc" in
    0) status=pass ;;
    124 | 137) status=timeout ;;
    3) [[ "$tier" == paired ]] && status=skipped || status=fail ;;
    4) [[ "$tier" == paired ]] && status=stale || status=fail ;;
    *) status=fail ;;
  esac
  [[ "$status" == fail && " ${ADVISORY_STEPS:-} " == *" $name "* ]] && status=warn
  record "$tier" "$name" "$status" "$rc" "$(($(date +%s) - started))"
  echo "$(date -u +%H:%M:%S) $tier/$name $status (exit $rc)"
}

# A paid step is skipped once the seven-day token total reaches the cap.
within_cap() {
  local tier="$1" name="$2"
  python3 -B "$ROOT/bin/usage.py" check --root "$ROOT" --cap "${WEEKLY_TOKEN_CAP:-80000000}" >"$run/$name.log" 2>&1 && return 0
  record "$tier" "$name" skipped 0 0
  echo "$(date -u +%H:%M:%S) $tier/$name skipped (weekly token cap)"
  return 1
}

# The installed run's reviewers and judges need their models on the local gateway, or waves.py stops at
# once. The step is then skipped and left unmarked, so it runs once both are set.
wave_models_set() {
  [[ -n "${WAVE_REVIEW_MODEL:-}" && -n "${WAVE_JUDGE_MODEL:-}" ]] && return 0
  echo "skipped: set WAVE_REVIEW_MODEL and WAVE_JUDGE_MODEL in suite.local.conf" >"$run/$1.log"
  record waves "$1" skipped 0 0
  echo "$(date -u +%H:%M:%S) waves/$1 skipped (review models not set)"
  return 1
}

log_usage() { python3 -B "$ROOT/bin/usage.py" record --root "$ROOT" --run "$run" --step "$1" >>"$run/usage.log" 2>&1; }

# Changes when the files a scenario reads, its own code or its settings change.
scenario_fingerprint() {
  local dir="$1" path
  {
    if [[ -f "$dir/watch.txt" ]]; then
      while read -r path; do
        [[ -n "$path" ]] && git -C "$repo" rev-parse "HEAD:$path" 2>&1
      done <"$dir/watch.txt"
    else
      echo "$sha"
    fi
    git -C "$repo" rev-parse "$control_ref^{commit}" 2>&1
    cat "$dir"/*.py | sha256sum
    echo "$PAIRED_MODELS|${PAIRED_LOCAL_MODELS:-}|$PAIRED_REPEATS|${PAIRED_LOCAL_REPEATS:-0}|${LOCAL_BASE_URL:+gateway}"
  } | sha256sum | cut -d" " -f1
}

# True when a candidate PR leaves every file the scenario reads as it is at the base.
untouched() {
  [[ -n "$candidate" && -f "$1/watch.txt" ]] || return 1
  mapfile -t watched < <(grep -v '^$' "$1/watch.txt")
  git -C "$repo" diff --quiet "$control_ref" HEAD -- "${watched[@]}"
}

# seen <key>: true when this commit already ran under that key. mark <key> records it.
seen() { [[ "${ONLY_ON_CHANGE:-yes}" == yes && "$(cat "$ROOT/state/$1.sha" 2>/dev/null)" == "$sha" ]]; }
mark() { [[ -n "$candidate" ]] || { mkdir -p "$ROOT/state" && echo "$sha" >"$ROOT/state/$1.sha"; }; }
skip_unchanged() {
  echo "skipped: origin/main is unchanged since this last ran" >"$run/$2.log"
  record "$1" "$2" skipped 0 0
}

due() {
  case "$1" in
    daily) return 0 ;;
    weekly) [[ "$(date -u +%u)" == "${WEEKLY_DAY:-7}" ]] ;;
    *) return 1 ;;
  esac
}

if enabled offline && seen offline; then
  skip_unchanged offline offline-tier
elif enabled offline; then
  step offline unit 2400 "$repo" node --import ./test/hermetic-env.mjs --test
  step offline wave-fixture-tests 600 "$repo" python3 -B -m unittest discover -s test/beep-boop-e2e
  step offline validate-adapters 300 "$repo" node plugin/skills/faff/bin/faff validate-adapters
  step offline lint-cli-coverage 300 "$repo" node plugin/skills/faff/bin/faff lint-cli-coverage
  step offline regions-check 300 "$repo" node plugin/skills/faff/bin/faff regions check
  step offline prompt-size-gate 300 "$repo" node eval/size-census.mjs --gate --against eval/baselines/prompt-size.json
  if [[ -d "$repo/test/e2e-suite/tests" ]]; then
    step offline suite-tests 300 "$repo" python3 -B -m unittest discover -s test/e2e-suite/tests
  fi

  suite_tree="$repo"
  if [[ ! -f "$repo/test/workflow-suite/run.py" && -n "${WORKFLOW_SUITE_PR:-}" ]]; then
    # Only the runner comes from the PR. It asserts with its own tree's committed tests, so that tree is
    # origin/main: the tests move with main, and a candidate PR cannot change its own.
    suite_tree="$ROOT/work/workflow-suite"
    git -C "$repo" worktree remove --force "$suite_tree" >/dev/null 2>&1
    git -C "$repo" fetch --quiet origin "+pull/$WORKFLOW_SUITE_PR/head:refs/remotes/origin/pr-$WORKFLOW_SUITE_PR" >>"$run/fetch.log" 2>&1 &&
      git -C "$repo" worktree add --quiet --detach "$suite_tree" origin/main >>"$run/fetch.log" 2>&1 &&
      git -C "$suite_tree" checkout "origin/pr-$WORKFLOW_SUITE_PR" -- test/workflow-suite >>"$run/fetch.log" 2>&1
  fi
  if [[ -f "$suite_tree/test/workflow-suite/run.py" ]]; then
    step offline workflow-suite-quick 2400 "$suite_tree" \
      python3 -B test/workflow-suite/run.py --profile quick --ref "$sha" --output "$run/workflow-suite"
    rm -rf "$run/workflow-suite/candidate" "$run/workflow-suite/harness"
  else
    record offline workflow-suite-quick skipped 0 0
  fi
  mark offline
fi

if enabled ledger && seen ledger; then
  skip_unchanged ledger size-ledger
elif enabled ledger && [[ -n "$candidate" ]]; then
  # Measure the base first, so the growth limit applies to what this PR adds.
  git -C "$repo" checkout --quiet --detach "$control_ref"
  step ledger size-ledger-base 120 "$repo" \
    python3 -B "$ROOT/bin/ledger.py" --repo "$repo" --history "$run/ledger.csv" --out "$run/ledger-base.json"
  git -C "$repo" checkout --quiet --detach "$target"
  step ledger size-ledger 120 "$repo" \
    python3 -B "$ROOT/bin/ledger.py" --repo "$repo" --history "$run/ledger.csv" --out "$run/ledger.json" \
    --growth-limit "${LEDGER_GROWTH_LIMIT:-2}"
elif enabled ledger; then
  step ledger size-ledger 120 "$repo" \
    python3 -B "$ROOT/bin/ledger.py" --repo "$repo" --history "$ROOT/ledger.csv" --out "$run/ledger.json" \
    --growth-limit "${LEDGER_GROWTH_LIMIT:-2}"
  mark ledger
fi

if enabled paired; then
  for scenario in "$ROOT"/scenarios/*/run.py; do
    [[ -f "$scenario" ]] || continue
    name="paired-$(basename "$(dirname "$scenario")")"
    fingerprint="$(scenario_fingerprint "$(dirname "$scenario")")"
    state="$ROOT/state/$name.fingerprint"
    if untouched "$(dirname "$scenario")"; then
      echo "skipped: this PR does not change the files the scenario reads" >"$run/$name.log"
      record paired "$name" skipped 0 0
      continue
    fi
    if [[ "$PAIRED_ONLY_ON_CHANGE" == yes && -f "$state" && "$(cat "$state")" == "$fingerprint" ]]; then
      echo "skipped: prose, CLI and settings unchanged since the last run" >"$run/$name.log"
      record paired "$name" skipped 0 0
      continue
    fi
    within_cap paired "$name" || continue
    step paired "$name" 28800 "$repo" \
      python3 -B "$scenario" --repo "$repo" --candidate-ref "$sha" --baseline-ref "$control_ref" \
      --models "$PAIRED_MODELS" --local-models "${PAIRED_LOCAL_MODELS:-}" \
      --repeats "$PAIRED_REPEATS" --local-repeats "${PAIRED_LOCAL_REPEATS:-0}" --fanout "${PAIRED_FANOUT:-4}" --out "$run/$name" ${candidate:+--skip-identical}
    log_usage "$name"
    case "$(tail -n 1 "$steps" | cut -f3)" in
      pass | fail) [[ -n "$candidate" ]] || { mkdir -p "$ROOT/state" && echo "$fingerprint" >"$state"; } ;;
    esac
  done
fi

# Local-only pass: free, so it runs often and regardless of change. A result worse than chance
# on the local models escalates that scenario to the hosted models, within the weekly cap.
if [[ "$wanted" == *" local "* && -n "${PAIRED_LOCAL_MODELS:-}" ]]; then
  for scenario in "$ROOT"/scenarios/*/run.py; do
    [[ -f "$scenario" ]] || continue
    base="$(basename "$(dirname "$scenario")")"
    if untouched "$(dirname "$scenario")"; then
      echo "skipped: this PR does not change the files the scenario reads" >"$run/local-$base.log"
      record paired "local-$base" skipped 0 0
      continue
    fi
    step paired "local-$base" 28800 "$repo" \
      python3 -B "$scenario" --repo "$repo" --candidate-ref "$sha" --baseline-ref "$control_ref" \
      --models "" --local-models "$PAIRED_LOCAL_MODELS" --repeats "${PAIRED_LOCAL_REPEATS:-10}" \
      --fanout "${PAIRED_FANOUT:-4}" --out "$run/local-$base" ${candidate:+--skip-identical}
    if [[ "$(tail -n 1 "$steps" | cut -f3)" == fail ]] && within_cap paired "paired-$base"; then
      step paired "paired-$base" 5400 "$repo" \
        python3 -B "$scenario" --repo "$repo" --candidate-ref "$sha" --baseline-ref "$control_ref" \
        --models "$PAIRED_MODELS" --repeats "$PAIRED_REPEATS" --fanout "${PAIRED_FANOUT:-4}" --out "$run/paired-$base"
      log_usage "paired-$base"
    fi
  done
fi

if enabled waves; then
  if due "${WAVE_SEQUENTIAL:-off}" || [[ "$wanted" == *" waves "* ]]; then
    if seen wave-sequential; then
      skip_unchanged waves wave-sequential
    else
      within_cap waves wave-sequential && wave_models_set wave-sequential && {
      LOCAL_MODEL="$WAVE_REVIEW_MODEL" LOCAL_JUDGE_MODEL="$WAVE_JUDGE_MODEL" step waves wave-sequential 9000 "$repo" \
        python3 -B test/beep-boop-e2e/waves.py sequential --model "$WAVE_MODEL" --output "$run/wave-sequential"
      log_usage wave-sequential
      mark wave-sequential
      }
    fi
  fi
  if due "${WAVE_PARALLEL:-off}"; then
    if seen wave-parallel; then
      skip_unchanged waves wave-parallel
    else
      within_cap waves wave-parallel && wave_models_set wave-parallel && {
      LOCAL_MODEL="$WAVE_REVIEW_MODEL" LOCAL_JUDGE_MODEL="$WAVE_JUDGE_MODEL" step waves wave-parallel 9000 "$repo" \
        python3 -B test/beep-boop-e2e/waves.py parallel --model "$WAVE_MODEL" --output "$run/wave-parallel"
      log_usage wave-parallel
      mark wave-parallel
      }
    fi
  fi
fi

finish
