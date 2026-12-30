# Mirror the routed docs check in validate.yml while the pilot is isolated.
set -euo pipefail
missing=0
while IFS="$(printf '\t')" read -r file lineno url; do
  path=${url#https://github.com/shftwst/faff/blob/main/}
  path=${path%%#*}
  if [ ! -e "$path" ]; then
    echo "BROKEN out-of-tree docs link: $file:$lineno -> $url (path '$path' not found)"
    missing=1
  fi
done < <(awk '
  FNR==1 { infence=0 }
  {
    t=$0; sub(/^[ \t]*/,"",t)
    if (t ~ /^(```|~~~)/) { infence = !infence; next }
    if (infence) next
    s=$0
    while (match(s, /https:\/\/github\.com\/shftwst\/faff\/blob\/main\/[^] )>"`]+/)) {
      print FILENAME "\t" FNR "\t" substr(s, RSTART, RLENGTH)
      s=substr(s, RSTART+RLENGTH)
    }
  }
' $(find docs/guide docs/concept -name '*.md' | sort))
if [ "$missing" -ne 0 ]; then
  echo "One or more out-of-tree docs links point at a path that does not exist."
  exit 1
fi
echo "All out-of-tree docs links in docs/guide and docs/concept resolve."
