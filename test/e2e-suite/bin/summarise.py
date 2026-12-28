"""Turn one run's step records into summary.json, summary.md and a history row."""
import argparse
import csv
import json
import re
import sys
from pathlib import Path

FAILING = {"fail", "timeout"}
NODE_TOTALS = re.compile(r"^(?:#|ℹ) (tests|pass|fail|skipped|cancelled) (\d+)\s*$", re.M)
HISTORY_FIELDS = ["run", "sha", "result", "passed", "failed", "skipped", "seconds", "failing_steps"]


def read_json(path: Path):
    try:
        return json.loads(path.read_text())
    except (OSError, ValueError):
        return None


def step_detail(run: Path, name: str) -> str:
    log = run / f"{name}.log"
    text = log.read_text(errors="replace") if log.exists() else ""
    if text.startswith("skipped:"):
        return text.strip()[:200]
    if name == "unit":
        totals = dict(NODE_TOTALS.findall(text))
        return ", ".join(f"{k} {totals[k]}" for k in ("tests", "pass", "fail", "skipped") if k in totals)
    if name == "size-ledger":
        ledger = read_json(run / "ledger.json") or {}
        now = ledger.get("now", {})
        return (f"SKILL.md {now.get('skill_md_bytes', '?')} bytes "
                f"({ledger.get('skill_md_growth_percent', 0):+.2f}% vs previous commit)")
    if name.startswith(("paired-", "local-")):
        summary = read_json(run / name / "summary.json")
        if summary is None:
            return text.strip().splitlines()[-1][:200] if text.strip() else ""
        reasons = "; ".join(summary.get("reasons") or [])
        return f"{summary.get('verdict', 'no summary')} {reasons}".strip()[:300]
    if name.startswith("wave-"):
        verdict = read_json(run / name / "workflow.json") or {}
        checks = verdict.get("checks") or {}
        failed = [check for check, passed in checks.items() if passed is False]
        # The scorer's own notes on why a run failed, present once the wave scorer writes them.
        notes = [f"{label}: {', '.join(verdict[key])}" for key, label in (
            ("held_on_human_only_check", "held on a human-only check"),
            ("repeated_build_start", "build resumed"), ("could_not_score", "could not score")) if verdict.get(key)]
        detail = f"{len(checks) - len(failed)}/{len(checks)} checks pass; failed: {', '.join(failed)}" if checks else ""
        return "; ".join([detail] + notes) if detail else ""
    if name == "workflow-suite-quick":
        results = (read_json(run / "workflow-suite" / "report.json") or {}).get("results") or []
        if results:
            failed = list(dict.fromkeys(row.get("scenario", "?") for row in results if row.get("status") != "pass"))
            passed = sum(row.get("status") == "pass" for row in results)
            return f"{passed}/{len(results)} cases pass" + (f"; failed: {', '.join(failed)}" if failed else "")
    lines = [line for line in text.strip().splitlines() if line.strip()]
    return lines[-1][:200] if lines else ""


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--run", type=Path, required=True)
    parser.add_argument("--sha", required=True)
    parser.add_argument("--candidate", default="", help="what was checked when the run was for a PR, not main")
    args = parser.parse_args()

    steps = []
    for line in (args.run / "steps.tsv").read_text().splitlines():
        tier, name, status, code, seconds = line.split("\t")
        steps.append({"tier": tier, "name": name, "status": status, "exit": int(code),
                      "seconds": int(seconds), "detail": step_detail(args.run, name)})

    failing = [s["name"] for s in steps if s["status"] in FAILING]
    result = "fail" if failing else "pass"
    summary = {"run": args.run.name, "sha": args.sha, "result": result, "steps": steps}
    (args.run / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")

    source = args.candidate or "origin/main"
    rows = "\n".join(
        f"| {s['tier']} | {s['name']} | {s['status']} | {s['seconds']}s | {s['detail'].replace('|', '/')} |"
        for s in steps)
    (args.run / "summary.md").write_text(
        f"# faff e2e run {args.run.name}\n\n"
        f"Commit under test: `{args.sha}` ({source}). Result: **{result}**.\n\n"
        "| Tier | Step | Status | Time | Detail |\n|---|---|---|---|---|\n"
        f"{rows}\n\nLogs for each step are beside this file as `<step>.log`.\n")

    print((args.run / "summary.md").read_text())
    if args.candidate:
        return 1 if failing else 0

    history = args.root / "history.csv"
    new_file = not history.exists()
    with history.open("a", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=HISTORY_FIELDS)
        if new_file:
            writer.writeheader()
        writer.writerow({
            "run": args.run.name, "sha": args.sha, "result": result,
            "passed": sum(s["status"] == "pass" for s in steps),
            "failed": len(failing),
            "skipped": sum(s["status"] in ("skipped", "stale") for s in steps),
            "seconds": sum(s["seconds"] for s in steps),
            "failing_steps": " ".join(failing),
        })

    latest = args.root / "latest"
    if latest.is_symlink() or latest.exists():
        latest.unlink()
    latest.symlink_to(args.run)
    return 1 if failing else 0


if __name__ == "__main__":
    sys.exit(main())
