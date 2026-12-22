#!/usr/bin/env bash
# Check several PRs one after another and keep one line per PR in pr-checks.csv.
# Usage: check-prs.sh "<tiers>" <PR number>...     for example: check-prs.sh "offline ledger paired" 1502 1504
set -uo pipefail

ROOT="${FAFF_E2E_ROOT:-$HOME/faff-e2e}"
tiers="${1:?usage: check-prs.sh \"<tiers>\" <PR number>...}"
shift
log="$ROOT/pr-checks.csv"
[[ -f "$log" ]] || echo "pr,run,checked,result,not_passing" >"$log"

for pr in "$@"; do
  # Another run holds the lock: wait for it, since a PR check is never urgent.
  # shellcheck disable=SC2086
  until CANDIDATE="$pr" "$ROOT/bin/run-daily.sh" $tiers >/dev/null 2>&1 || [[ $? != 75 ]]; do
    sleep 60
  done
  run="$(ls -1d "$ROOT"/runs/*-pr"$pr" 2>/dev/null | tail -n 1)"
  python3 -B - "$run" "$pr" >>"$log" <<'PY'
import json, re, sys
from pathlib import Path
run, pr = Path(sys.argv[1]), sys.argv[2]
summary = json.loads((run / "summary.json").read_text())
text = (run / "summary.md").read_text()
checked = re.search(r"\((PR [^)]*)\)", text)
bad = [f"{s['name']}={s['status']}" for s in summary["steps"] if s["status"] not in ("pass", "skipped")]
worse = "worse-than-baseline" if "| worse |" in text else ""
result = "fail" if summary["result"] == "fail" or worse else "pass"
print(",".join([pr, run.name, (checked.group(1) if checked else "").replace(",", ";"), result, " ".join(bad + [worse]).strip()]))
PY
  tail -n 1 "$log"
done
