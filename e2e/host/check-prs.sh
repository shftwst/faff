#!/usr/bin/env bash
# Check several PRs one after another. Each run adds one line to pr-checks.csv, which is printed.
# Usage: check-prs.sh "<tiers>" <PR number>...     for example: check-prs.sh "offline ledger scenarios" 1502 1504
set -uo pipefail

ROOT="${FAFF_E2E_ROOT:-$HOME/faff-e2e}"
tiers="${1:?usage: check-prs.sh \"<tiers>\" <PR number>...}"
shift

for pr in "$@"; do
  # Another run holds the lock: wait for it, since a PR check is never urgent.
  # shellcheck disable=SC2086
  until CANDIDATE="$pr" "$ROOT/host/run-daily.sh" $tiers >/dev/null 2>&1 || [[ $? != 75 ]]; do
    sleep 60
  done
  tail -n 1 "$ROOT/pr-checks.csv"
done
