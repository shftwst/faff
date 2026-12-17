#!/usr/bin/env bash
# Capture the finalised review diff once. No later shell needs the earlier shell's variables.
set -euo pipefail
if [[ $# != 5 || ! $2 =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ || $2 = *..* || -z $5 ||
      ( $3 != true && $3 != false ) || ( $3 = true && -z $4 ) ]]; then
  echo 'usage: review-input.sh FAFF ISSUE true|false RUN_DIR NEW_DIFF_FILE' >&2
  exit 2
fi
faff=$1 issue=$2 autonomous=$3 run_dir=$4 out=$5
if [[ -e $out || -L $out ]]; then echo 'Review output already exists' >&2; exit 1; fi
if [[ $autonomous = true ]]; then "$faff" heartbeat "$run_dir" --unit "$issue"; fi
base=$(bash "$(dirname "$0")/remote-diff-base.sh")
commit() { git rev-parse --verify --end-of-options "$1^{commit}"; }
target=$(commit "$base")
umask 077
scratch=$(mktemp -d "$(dirname -- "$out")/.review.XXXXXXXX")
trap 'rm -rf -- "$scratch"' EXIT
"$faff" adr finalize --base "$target" --issue "$issue" >"$scratch/receipt"
head=$(node -e '
  const r = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
  if (r.code !== 0 || r.error !== null || !Array.isArray(r.pending) || r.pending.length ||
      !Array.isArray(r.accepted) || !r.accepted.every(p => typeof p === "string" && p) ||
      typeof r.head !== "string" || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(r.head))
    throw Error("Expected a successful ADR finalisation");
  console.log(r.head);
' <"$scratch/receipt")
check_refs() {
  if [[ $(commit HEAD) != "$head" || $(commit "$base") != "$target" ]]; then
    echo 'HEAD or base changed since ADR finalisation' >&2
    exit 1
  fi
}
check_refs
git diff "$target...$head" -- >"$scratch/diff"
hash=$(node -e 'process.stdin.pipe(require("node:crypto").createHash("sha256").setEncoding("hex")).pipe(process.stdout)' <"$scratch/diff")
if [[ $autonomous = true ]]; then
  "$faff" review-progress resume "$run_dir" "$issue" --diff-hash "$hash" >"$scratch/action"
else
  echo '{}' >"$scratch/action"
fi
check_refs
# Publish only complete bytes. A new file or symlink at the destination wins the race.
node - "$scratch" "$out" "$hash" "$base" "$target" "$autonomous" <<'JS'
const fs = require("node:fs");
const [dir, out, diff_hash, remote_base, base_sha, autonomous] = process.argv.slice(2);
const { head, accepted } = JSON.parse(fs.readFileSync(dir + "/receipt", "utf8"));
const action = JSON.parse(fs.readFileSync(dir + "/action", "utf8"));
if (autonomous === "true" && (typeof action?.action !== "string" || !action.action.trim()))
  throw Error("Expected a review resume action");
const diff_file = require("node:path").resolve(out);
fs.linkSync(dir + "/diff", diff_file);
console.log(JSON.stringify({ ...action, diff_file, diff_hash, remote_base, base_sha, head, accepted }));
JS
