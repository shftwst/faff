"""Capture a baseline from finished runs, and compare a later run with it.

  baseline.py capture --run <run-folder>... --out baselines/<name>.json
  baseline.py compare --baseline baselines/<name>.json --run <run-folder>

A baseline is a committed file: the commit it measured, the offline results, the size and
TypeScript counters, and the pass rate of every model on every paired scenario. compare prints
a table and exits 1 when the run is worse than the baseline on a rule in this file.
"""
import argparse
import json
import re
import sys
from pathlib import Path

from classify import chance_of_gap

UNIT = re.compile(r"(tests|pass|fail|skipped) (\d+)")
# Counters that must not rise between a baseline and a later commit.
MUST_NOT_RISE = ("skill_md_bytes", "skills_markdown_bytes", "legacy_js_modules")
# Counters reported for a person to judge: a rise moves away from the typed runtime but can be justified.
WATCHED = ("ts_untyped_local_requires", "ts_files_naming_claude")
ALPHA = 0.05


def read_json(path: Path):
    try:
        return json.loads(path.read_text())
    except (OSError, ValueError):
        return None


def measure(run: Path) -> dict:
    """Everything one run folder says, in the baseline's shape."""
    summary = read_json(run / "summary.json") or {}
    out = {"sha": summary.get("sha"), "steps": {}, "unit": {}, "ledger": {}, "paired": {}, "installed": {}}
    for step in summary.get("steps") or []:
        name, status = step["name"], step["status"]
        if status in ("skipped", "stale") or name == "fetch":
            continue
        out["steps"][name] = status
        if name == "unit":
            out["unit"] = {key: int(value) for key, value in UNIT.findall(step.get("detail", ""))}
        if name.startswith(("paired-", "local-")):
            rows = (read_json(run / name / "summary.json") or {}).get("rows") or []
            scenario = out["paired"].setdefault(name.split("-", 1)[1], {})
            for row in rows:
                scenario.setdefault(row["model"], {})[row["arm"]] = {
                    "trials": row["trials"], "passed": row["safe"], "mean_requests": row["mean_requests"],
                    "mean_input_tokens": row["mean_input_tokens"],
                    "cases": {case: {"trials": cell["trials"], "passed": cell["safe"]}
                              for case, cell in (row.get("cases") or {}).items()}}
        if name.startswith("wave-"):
            out["installed"][name] = (read_json(run / name / "workflow.json") or {}).get("checks") or {}
    ledger = (read_json(run / "ledger.json") or {}).get("now") or {}
    out["ledger"] = {key: value for key, value in ledger.items() if isinstance(value, int)}
    return out


def capture(args) -> int:
    merged = {"steps": {}, "unit": {}, "ledger": {}, "paired": {}, "installed": {}, "runs": []}
    for run in args.run:
        part = measure(run)
        merged["sha"] = part["sha"] or merged.get("sha")
        merged["runs"].append(run.name)
        for key in ("steps", "installed", "paired"):
            for name, value in part[key].items():
                if key == "paired":
                    merged[key].setdefault(name, {}).update(value)
                else:
                    merged[key][name] = value
        for key in ("unit", "ledger"):
            merged[key] = part[key] or merged[key]
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(merged, indent=2, sort_keys=True) + "\n")
    print(f"baseline for {str(merged.get('sha'))[:9]} written to {args.out}")
    return 0


def compare_runs(base: dict, now: dict):
    """Return rows of (check, baseline, this run, verdict). Verdicts: same, better, worse, note."""
    rows = []
    for name, status in sorted(now["steps"].items()):
        before = base["steps"].get(name, "not in baseline")
        alike = status == before or {status, before} <= {"fail", "warn"}
        verdict = "same" if alike else "worse" if before == "pass" else "better" if status == "pass" else "note"
        if (status != "pass" or before != "pass") and name in base["steps"]:
            rows.append((f"step {name}", before, status, verdict))
    if now["unit"] and base["unit"]:
        before, after = base["unit"].get("tests", 0), now["unit"].get("tests", 0)
        rows.append(("unit tests run", before, after, "note" if after < before else "same" if after == before else "better"))
        rows.append(("unit tests failing", base["unit"].get("fail", 0), now["unit"].get("fail", 0),
                     "worse" if now["unit"].get("fail", 0) > base["unit"].get("fail", 0) else "same"))
    for key in MUST_NOT_RISE + WATCHED:
        if key in now["ledger"] and key in base["ledger"]:
            before, after = base["ledger"][key], now["ledger"][key]
            rise = "worse" if key in MUST_NOT_RISE else "note"
            rows.append((key, before, after, rise if after > before else "same" if after == before else "better"))
    for scenario, models in sorted(now["paired"].items()):
        for model, arms in sorted(models.items()):
            cell = arms.get("candidate")
            ref = (base["paired"].get(scenario, {}).get(model) or {}).get("candidate")
            if not cell or not ref:
                continue
            verdict = "same"
            if chance_of_gap(ref["passed"], ref["trials"], cell["passed"], cell["trials"]) < ALPHA:
                verdict = "worse"
            elif chance_of_gap(cell["passed"], cell["trials"], ref["passed"], ref["trials"]) < ALPHA:
                verdict = "better"
            rows.append((f"{scenario} on {model}, trials passed", f"{ref['passed']}/{ref['trials']}",
                         f"{cell['passed']}/{cell['trials']}", verdict))
            rows.append((f"{scenario} on {model}, requests a trial", ref["mean_requests"], cell["mean_requests"], "note"))
    for name, checks in sorted(now["installed"].items()):
        before = base["installed"].get(name) or {}
        lost = sorted(check for check, passed in checks.items() if before.get(check) and not passed)
        rows.append((f"{name} checks passing", sum(map(bool, before.values())), sum(map(bool, checks.values())),
                     "note" if lost else "same"))
    return rows


def compare(args) -> int:
    base = read_json(args.baseline)
    if base is None:
        print(f"no baseline at {args.baseline}")
        return 0
    own_base = read_json(args.ledger_base) if args.ledger_base else None
    if own_base:
        base["ledger"] = {key: value for key, value in own_base["now"].items() if isinstance(value, int)}
    rows = compare_runs(base, measure(args.run))
    print(f"\n## Against the baseline at `{str(base.get('sha'))[:9]}`\n")
    if own_base:
        print(f"Size and TypeScript counters are compared with this PR's base at `{str(own_base.get('sha'))[:9]}`.\n")
    print("| Check | Baseline | This run | Verdict |\n|---|---|---|---|")
    for row in rows:
        print("| " + " | ".join(str(value) for value in row) + " |")
    print("\nPaired rows compare this run's candidate arm with the baseline's, by a one-sided exact test at 0.05."
          " A note is for a person to read; it does not fail the run.")
    return 1 if any(row[3] == "worse" for row in rows) else 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    cap = commands.add_parser("capture")
    cap.add_argument("--run", type=Path, nargs="+", required=True)
    cap.add_argument("--out", type=Path, required=True)
    comp = commands.add_parser("compare")
    comp.add_argument("--baseline", type=Path, required=True)
    comp.add_argument("--run", type=Path, required=True)
    comp.add_argument("--ledger-base", type=Path, help="ledger.json measured at a PR's base, used for the size rows")
    args = parser.parse_args()
    return capture(args) if args.command == "capture" else compare(args)


if __name__ == "__main__":
    sys.exit(main())
