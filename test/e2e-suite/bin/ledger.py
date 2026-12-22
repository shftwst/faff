"""Record prompt and CLI size for one commit and compare it with the previous recorded commit."""
import argparse
import csv
import json
import re
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

FIELDS = [
    "date", "sha", "skill_md_bytes", "skill_md_lines", "skills_markdown_bytes",
    "cli_lib_ts_files", "cli_lib_js_files", "cli_lib_bytes", "test_files",
    "legacy_js_modules", "ts_untyped_local_requires", "ts_files_naming_claude",
]
LOCAL_REQUIRE = re.compile(r"""require\(\s*["']\.{1,2}/""")


def measure(repo: Path) -> dict:
    skills = repo / "plugin" / "skills"
    skill_files = sorted(skills.glob("*/SKILL.md"))
    per_skill = {p.parent.name: p.stat().st_size for p in skill_files}
    lib = skills / "faff" / "bin" / "lib"
    lib_files = [p for p in lib.rglob("*") if p.is_file() and p.suffix in (".ts", ".js")]
    ts_sources = [p.read_text(errors="replace") for p in lib_files if p.suffix == ".ts"]
    legacy_list = skills / "faff" / "legacy-js-modules.json"
    return {
        "legacy_js_modules": len(json.loads(legacy_list.read_text())) if legacy_list.exists() else 0,
        "ts_untyped_local_requires": sum(len(LOCAL_REQUIRE.findall(text)) for text in ts_sources),
        "ts_files_naming_claude": sum("CLAUDE_" in text or "claude -p" in text for text in ts_sources),
        "skill_md_bytes": sum(per_skill.values()),
        "skill_md_lines": sum(len(p.read_text(errors="replace").splitlines()) for p in skill_files),
        "skills_markdown_bytes": sum(p.stat().st_size for p in skills.rglob("*.md")),
        "cli_lib_ts_files": sum(p.suffix == ".ts" for p in lib_files),
        "cli_lib_js_files": sum(p.suffix == ".js" for p in lib_files),
        "cli_lib_bytes": sum(p.stat().st_size for p in lib_files),
        "test_files": len(list((repo / "test").glob("*.test.mjs"))),
        "per_skill_bytes": dict(sorted(per_skill.items(), key=lambda kv: -kv[1])),
    }


def previous_row(history: Path, sha: str):
    if not history.exists():
        return None
    if history.read_text().splitlines()[:1] != [",".join(FIELDS)]:
        history.rename(history.with_suffix(".csv.old"))
        return None
    with history.open() as handle:
        rows = [row for row in csv.DictReader(handle) if row["sha"] != sha]
    return rows[-1] if rows else None


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, required=True)
    parser.add_argument("--history", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--growth-limit", type=float, default=2.0,
                        help="fail when total SKILL.md bytes grow by more than this percentage")
    args = parser.parse_args()

    sha = subprocess.check_output(["git", "-C", str(args.repo), "rev-parse", "HEAD"], text=True).strip()
    now = measure(args.repo)
    before = previous_row(args.history, sha)

    deltas = {}
    if before:
        deltas = {k: now[k] - int(before[k]) for k in FIELDS[2:]}
    growth = 100 * deltas.get("skill_md_bytes", 0) / int(before["skill_md_bytes"]) if before else 0.0
    grew_too_much = growth > args.growth_limit

    row = {"date": datetime.now(timezone.utc).strftime("%Y-%m-%d"), "sha": sha, **{k: now[k] for k in FIELDS[2:]}}
    new_file = not args.history.exists()
    with args.history.open("a", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=FIELDS)
        if new_file:
            writer.writeheader()
        writer.writerow(row)

    args.out.write_text(json.dumps({
        "sha": sha,
        "now": now,
        "previous_sha": before["sha"] if before else None,
        "deltas": deltas,
        "skill_md_growth_percent": round(growth, 3),
        "growth_limit_percent": args.growth_limit,
        "over_limit": grew_too_much,
    }, indent=2) + "\n")
    print(f"SKILL.md total {now['skill_md_bytes']} bytes, change {deltas.get('skill_md_bytes', 0):+d} ({growth:+.2f}%)")
    return 1 if grew_too_much else 0


if __name__ == "__main__":
    sys.exit(main())
