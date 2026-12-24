#!/bin/bash
set -uo pipefail
umask 077

script_dir="$(cd -- "$(dirname -- "$0")" && pwd)" || exit 1
repo_dir="$(git rev-parse --show-toplevel)" || exit 1
cd "$repo_dir" || exit 1
repo="$(gh repo view --json nameWithOwner --jq .nameWithOwner)" || exit 1
[[ "$repo" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || exit 1
owner="${repo%/*}"
name="${repo#*/}"
base_branch="$(gh repo view "$repo" --json defaultBranchRef --jq .defaultBranchRef.name)" || exit 1
[[ -n "$base_branch" ]] || exit 1

merge_signal() {
  timeout 8s gh api graphql -f owner="$owner" -f name="$name" -f query='
    query($owner: String!, $name: String!) {
      repository(owner: $owner, name: $name) {
        defaultBranchRef { target { oid } }
        pullRequests(states: MERGED, first: 20, orderBy: {field: UPDATED_AT, direction: DESC}) {
          nodes { number mergedAt }
        }
      }
    }
  ' --jq '.data.repository | [.defaultBranchRef.target.oid, (.pullRequests.nodes | sort_by(.number))] | @json'
}

case "${1:-}" in
  --probe) merge_signal; exit $? ;;
  "") ;;
  *) printf '%s\n' 'Usage: watch.sh [--probe]' >&2; exit 2 ;;
esac

state_dir="${XDG_STATE_HOME:-$HOME/.local/state}/pr-merge-watch/$repo"
# Share the lock with the existing faff watcher.
if [[ "$repo" == shftwst/faff ]]; then
  state_dir="$HOME/.local/state/faff-pr-watch"
fi
mkdir -p "$state_dir" || exit 1
exec 9>"$state_dir/watch.lock"
if ! flock -n 9; then
  printf '%s\n' 'A watcher for this repository is already running.' >&2
  exit 1
fi

printf 'Writing recommendations to %s/latest.md\n' "$state_dir"

while :; do
  signal="$(merge_signal)" || signal=""
  printf '\n[%s] Checking %s pull requests\n' "$(date -u +%FT%TZ)" "$repo"
  if queue="$(gh pr list -R "$repo" --base "$base_branch" --limit 100 --json number,headRefOid,mergeStateStatus,isDraft,reviewDecision --jq 'sort_by(.number)')"; then
    digest="$(printf '%s\n%s\n' "$queue" "$signal" | sha256sum | cut -d' ' -f1)"
    previous="$(cat "$state_dir/last-reviewed" 2>/dev/null || true)"
    if [[ "$digest" != "$previous" ]]; then
      if timeout --kill-after=20s 25m codex -a never exec --ephemeral \
        --sandbox workspace-write --add-dir /tmp \
        -c sandbox_workspace_write.network_access=true \
        --output-last-message "$state_dir/latest.md" \
        "Repository: $repo. Target branch: $base_branch. $(cat "$script_dir/review-prompt.txt")" </dev/null; then
        printf '%s\n' "$digest" > "$state_dir/last-reviewed"
      fi
    else
      printf '%s\n' 'Queue unchanged.'
    fi
  fi
  next_full_check=$((SECONDS + 3600))
  while (( SECONDS < next_full_check )); do
    sleep 5 9>&-
    if current_signal="$(merge_signal)" && [[ -n "$current_signal" && "$current_signal" != "$signal" ]]; then
      printf '[%s] Merge signal changed. Checking the queue.\n' "$(date -u +%FT%TZ)"
      break
    fi
  done
done
