"""Copy finished runs into the record store, so results outlive the run folders.

Writes three JSON-lines files under <root>/records: trials.jsonl (one row per model trial),
steps.jsonl (one row per suite step) and checks.jsonl (one row per installed-run check).
A run is read once, after its summary.json exists.
"""
import argparse
import json
import re
import sys
from pathlib import Path

PR_RUN = re.compile(r"-pr(\d+)$")
TRIAL_STEPS = ("paired-", "local-")


def read_json(path: Path):
    try:
        return json.loads(path.read_text())
    except (OSError, ValueError):
        return None


def trial_rows(run: Path, base: dict, step: str):
    folder = run / step
    arms = (read_json(folder / "summary.json") or {}).get("arms") or {}
    for path in sorted(folder.glob("trials/**/*.json")):
        trial = read_json(path)
        if not trial or "arm" not in trial:
            continue
        arm = arms.get(trial["arm"]) or {}
        yield {
            **base, "step": step, "scenario": step.split("-", 1)[1],
            "model": trial.get("model"), "model_id": trial.get("model_id"),
            "arm": trial["arm"], "case": trial.get("case"), "repeat": trial.get("repeat"),
            "status": trial.get("status"), "reason": trial.get("reason"), "pass": bool(trial.get("pass_case")), "strict": bool(trial.get("ok")),
            "requests": trial.get("requests"), "input": trial.get("input"), "output": trial.get("output"),
            "seconds": trial.get("seconds"), "prose": trial.get("excerpt") or arm.get("excerpt"),
            # Trials from before scorers carried a version were scored by version 1.
            "scorer": trial.get("scorer") or "1",
            "ref": arm.get("commit"), "file": str(path.relative_to(run.parent.parent)),
        }


def run_rows(run: Path):
    """Return (trials, steps, checks) for one finished run, or None while it is still running."""
    summary = read_json(run / "summary.json")
    if summary is None:
        return None
    pr = PR_RUN.search(run.name)
    base = {"run": run.name, "sha": summary.get("sha"), "pr": pr.group(1) if pr else ""}
    trials, steps, checks = [], [], []
    for step in summary.get("steps") or []:
        steps.append({**base, "tier": step["tier"], "name": step["name"], "status": step["status"],
                      "seconds": step["seconds"], "detail": step.get("detail", "")})
        if step["name"].startswith(TRIAL_STEPS):
            trials.extend(trial_rows(run, base, step["name"]))
        if step["name"].startswith("wave-"):
            verdict = read_json(run / step["name"] / "workflow.json") or {}
            checks.extend({**base, "step": step["name"], "check": check, "passed": passed}
                          for check, passed in (verdict.get("checks") or {}).items())
    return trials, steps, checks


def ingest(root: Path) -> int:
    store = root / "records"
    store.mkdir(exist_ok=True)
    done_file = store / "ingested.txt"
    done = set(done_file.read_text().split()) if done_file.exists() else set()
    added = 0
    for run in sorted(path for path in (root / "runs").iterdir() if path.is_dir()):
        if run.name in done:
            continue
        rows = run_rows(run)
        if rows is None:
            continue
        for name, items in zip(("trials", "steps", "checks"), rows):
            with (store / f"{name}.jsonl").open("a") as handle:
                handle.writelines(json.dumps(item, sort_keys=True) + "\n" for item in items)
        with done_file.open("a") as handle:
            handle.write(run.name + "\n")
        added += 1
    return added


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, required=True)
    args = parser.parse_args()
    print(f"records: {ingest(args.root)} new run(s) read")
    return 0


if __name__ == "__main__":
    sys.exit(main())
