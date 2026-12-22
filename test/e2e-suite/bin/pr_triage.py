"""Sort the open pull requests by how much could go wrong if each merged unchecked.

Run on a machine with the gh CLI, from a checkout of the repo:

  python3 test/e2e-suite/bin/pr_triage.py --out triage.md

Risk comes from what a PR touches, not from its title:

  governance   a CLI module in the governance region, an evidence schema, or a hook
  prose        skill prose an agent reads at run time (SKILL.md or a skill reference)
  untested     CLI code changed with no test file in the PR
  defaults     the shipped config example or the config reader

Each PR also gets the checks it needs before merge and the order it can merge in.
"""
import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

LIB = "plugin/skills/faff/bin/lib/"
# Files most PRs regenerate. They cause conflicts and carry no behaviour of their own.
GENERATED = ("plugin/skills/faff/prose-baseline.json", "plugin/skills/faff/build-manifest.json",
             "eval/baselines/prompt-size.json")
# Prose PRs change one number in this file, the recorded prose size. That is not a code change.
RATCHET = LIB + "validate-adapters.js"
PROSE = re.compile(r"^plugin/skills/[^/]+/(SKILL\.md|references/[^/]+\.md)$")
GOVERNANCE_PATHS = ("verification/evidence/", "plugin/skills/faff/contracts/evidence", "plugin/hooks/")
DEFAULTS = (".faff/config.example.yaml", LIB + "config-core.")
REGION = re.compile(r'^\s*"([\w-]+)":\s*"governance"', re.M)
SUITE = Path(__file__).resolve().parent.parent


def gh(*args):
    return subprocess.run(("gh",) + args, check=True, capture_output=True, text=True).stdout


def fetch():
    prs = json.loads(gh("pr", "list", "--state", "open", "--limit", "500", "--json",
                        "number,title,headRefName,baseRefName,mergeable,isDraft,updatedAt"))
    for pr in prs:
        rows = gh("api", f"repos/{{owner}}/{{repo}}/pulls/{pr['number']}/files?per_page=100", "--paginate",
                  "--jq", ".[]|[.filename,.additions,.deletions]|@tsv")
        pr["files"] = [{"path": p, "additions": int(a), "deletions": int(d)}
                       for p, a, d in (line.split("\t") for line in rows.splitlines())]
        pr["checks"] = gh("pr", "view", str(pr["number"]), "--json", "statusCheckRollup", "--jq",
                          '[.statusCheckRollup[]|(.conclusion // .state)]|if any(.=="FAILURE") then "failing"'
                          ' elif length==0 then "none" else "passing" end').strip()
    return prs


def governance_modules(regions_text):
    return set(REGION.findall(regions_text))


def watched_paths():
    """Prose files each paired scenario reads, so a PR can be matched to the scenario that tests it."""
    return {watch.parent.name: [line.strip() for line in watch.read_text().splitlines() if PROSE.match(line.strip())]
            for watch in sorted(SUITE.glob("scenarios/*/watch.txt"))}


def stack_depth(pr, by_head):
    depth, seen = 0, set()
    while pr["baseRefName"] in by_head and pr["number"] not in seen:
        seen.add(pr["number"])
        pr = by_head[pr["baseRefName"]]
        depth += 1
    return depth


def assess(pr, governance, scenarios, by_head):
    files = [f for f in pr["files"] if f["path"] not in GENERATED
             and not (f["path"] == RATCHET and f["additions"] + f["deletions"] <= 4)]
    paths = [f["path"] for f in files]
    lib = [p for p in paths if p.startswith(LIB)]
    modules = {Path(p).name.split(".")[0] for p in lib}
    prose = [f for f in files if PROSE.match(f["path"])]
    cut = sum(f["deletions"] - f["additions"] for f in prose)
    tests = [p for p in paths if p.startswith("test/")]
    covered = sorted(name for name, watched in scenarios.items()
                     if any(p in watched for p in paths))
    depth = stack_depth(pr, by_head)
    size = sum(f["additions"] + f["deletions"] for f in files if not (f["path"].endswith(".js") and
               f["path"][:-3] + ".ts" in paths))

    reasons, needs, score = [], ["offline tier"], 0
    touched = sorted(modules & governance)
    if touched or any(p.startswith(GOVERNANCE_PATHS) for p in paths):
        score += 3
        reasons.append("governance: " + (", ".join(touched[:4]) or "evidence schema or hook"))
        needs.append("line-by-line review by the operator")
    if prose:
        score += 2
        reasons.append(f"prose in {len(prose)} skill file(s)")
        if cut >= 20 and not lib:
            score += 3
            reasons.append(f"{cut} lines of prose removed with no CLI code in the same PR")
        elif cut >= 20:
            score += 1
            reasons.append(f"{cut} lines of prose moved to the CLI")
        if covered:
            needs.append("paired trial: " + ", ".join(covered))
        else:
            score += 1
            needs.append("a paired scenario for this prose, which does not exist yet")
    if lib and not tests:
        score += 2
        reasons.append("CLI code with no test in the PR")
    if any(p.startswith(DEFAULTS) for p in paths):
        score += 2
        reasons.append("shipped defaults")
    if size > 800:
        score += 1
        reasons.append(f"{size} changed lines")
    if pr["checks"] == "failing":
        score += 1
        reasons.append("CI failing")

    if pr["mergeable"] == "CONFLICTING":
        order = "rebase first"
    elif depth:
        order = f"after #{by_head[pr['baseRefName']]['number']} (stack depth {depth})"
    else:
        order = "ready to check"
    level = "high" if score >= 6 else "medium" if score >= 3 else "low"
    return {"number": pr["number"], "title": pr["title"], "risk": level, "score": score,
            "reasons": reasons, "needs": needs, "order": order, "depth": depth,
            "conflicting": pr["mergeable"] == "CONFLICTING", "scenarios": covered}


def triage(prs, regions_text, scenarios):
    by_head = {pr["headRefName"]: pr for pr in prs}
    governance = governance_modules(regions_text)
    rows = [assess(pr, governance, scenarios, by_head) for pr in prs]
    return sorted(rows, key=lambda r: (-r["score"], r["depth"], r["number"]))


def render(rows):
    counts = {level: sum(r["risk"] == level for r in rows) for level in ("high", "medium", "low")}
    lines = ["# Open pull requests by risk", "",
             f"{len(rows)} open: {counts['high']} high, {counts['medium']} medium, {counts['low']} low. "
             f"{sum(r['conflicting'] for r in rows)} conflict with their base, {sum(r['depth'] > 0 for r in rows)} sit on another PR.", "",
             "| PR | Risk | Why | Needs before merge | Order |", "|---|---|---|---|---|"]
    for r in rows:
        lines.append(f"| #{r['number']} {r['title'][:70].replace('|', '/')} | {r['risk']} ({r['score']}) | "
                     f"{'; '.join(r['reasons']) or 'tests, docs or tooling only'} | {'; '.join(r['needs'])} | {r['order']} |")
    return "\n".join(lines) + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--input", type=Path, help="read PR data from this JSON file and do not call gh")
    parser.add_argument("--save", type=Path, help="write the fetched PR data here")
    parser.add_argument("--regions", type=Path, default=SUITE.parent.parent / LIB / "regions.js")
    parser.add_argument("--out", type=Path)
    parser.add_argument("--json", type=Path)
    args = parser.parse_args()

    prs = json.loads(args.input.read_text()) if args.input else fetch()
    if args.save:
        args.save.write_text(json.dumps(prs))
    rows = triage(prs, args.regions.read_text(), watched_paths())
    text = render(rows)
    if args.out:
        args.out.write_text(text)
    else:
        print(text)
    if args.json:
        args.json.write_text(json.dumps(rows, indent=2) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
