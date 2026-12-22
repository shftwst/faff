"""Record model tokens per paid step and enforce a rolling seven-day cap."""
import argparse
import csv
import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

TOKEN_FIELDS = ("input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens", "output_tokens")
STAMP = "%Y%m%dT%H%M%SZ"


def total(usage):
    return sum(usage.get(field) or 0 for field in TOKEN_FIELDS)


def paired_tokens(folder: Path) -> int:
    return sum(total(json.loads(path.read_text()).get("usage") or {}) for path in folder.glob("trials/**/*.json"))


def wave_tokens(folder: Path) -> int:
    """The session total covers the parent; workers are read from the response timeline."""
    session = json.loads((folder / "session.json").read_text()) if (folder / "session.json").exists() else {}
    workers = {}
    timeline = folder / "responses.jsonl"
    for line in timeline.read_text().splitlines() if timeline.exists() else []:
        row = json.loads(line)
        if row.get("parent"):
            workers[row["response"]] = max(workers.get(row["response"], 0), total(row.get("usage") or {}))
    return total(session.get("usage") or {}) + sum(workers.values())


def record(args) -> int:
    folder = args.run / args.step
    if not folder.is_dir():
        return 0
    tokens = paired_tokens(folder) if args.step.startswith("paired-") else wave_tokens(folder)
    ledger = args.root / "usage.csv"
    new_file = not ledger.exists()
    with ledger.open("a", newline="") as handle:
        writer = csv.writer(handle)
        if new_file:
            writer.writerow(["run", "step", "tokens"])
        writer.writerow([args.run.name, args.step, tokens])
    print(f"{args.step}: {tokens} tokens")
    return 0


def check(args) -> int:
    ledger = args.root / "usage.csv"
    since = datetime.now(timezone.utc) - timedelta(days=7)
    used = 0
    if ledger.exists():
        with ledger.open() as handle:
            for row in csv.DictReader(handle):
                when = datetime.strptime(row["run"][:16], STAMP).replace(tzinfo=timezone.utc)
                used += int(row["tokens"]) if when >= since else 0
    over = used >= args.cap
    print(f"{'skipped: ' if over else ''}{used} tokens used in the last 7 days, cap {args.cap}")
    return 1 if over else 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    for name in ("record", "check"):
        sub = commands.add_parser(name)
        sub.add_argument("--root", type=Path, required=True)
    commands.choices["record"].add_argument("--run", type=Path, required=True)
    commands.choices["record"].add_argument("--step", required=True)
    commands.choices["check"].add_argument("--cap", type=int, required=True)
    args = parser.parse_args()
    return record(args) if args.command == "record" else check(args)


if __name__ == "__main__":
    sys.exit(main())
