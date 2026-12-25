"""Pool the record store over a window and write the findings report. No model is called.

A finding needs counts across runs, never one run. Classes, in report order:

  R  a suite step is failing on main now
  C  the candidate prose is worse than the control beyond chance
  A  a case fails on every model and both prose versions, so prose cannot carry the rule
  B  a case fails on one or more weaker models and passes on the strong ones, so the prose is ambiguous
  G  agents said, in their own words, that they worked around a rule
  F  the same check gave different results on the same commit
  E  one model alone hits errors or timeouts, which points at the tool adapter
  H  the candidate prose needs more model requests than the control
  D  a case never fails, so it tells nothing

The reasons listed under a finding are the scorer's own, kept in each trial record. Class G comes
from records/labels.jsonl, which bin/label.py fills with a local decision model. It is a reading
aid: every pass and fail is the scorer's.

Only runs against main are pooled. Runs against a PR are stored but left out.
Exit 3 means the report holds a finding that was not in the previous one.
"""
import argparse
import json
import sys
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from math import comb
from pathlib import Path

ORDER = "RCABGFEHD"
STAMP = "%Y%m%dT%H%M%SZ"
NOT_PASSING = {"fail", "timeout", "warn"}
DEFAULTS = {"min_trials": 10, "fail_rate": 0.20, "clean_rate": 0.05, "alpha": 0.05,
            "dead_trials": 60, "cost_gap": 0.20, "workarounds": 3, "strong": ("sonnet", "opus"), "top": 5}
PROPOSAL = {
    "R": "Fix or revert the change that broke the step.",
    "C": "Restore the rule the new prose dropped. The ledger shows which commit changed the file.",
    "A": "Move the rule into a CLI command with a plain test, then retire this case.",
    "B": "Reword the prose and check the fix on the weaker models.",
    "G": "Read the named trial records. Either the rule cannot be followed as written, or the scorer passes a run it should not.",
    "F": "Fix the scorer first. Look at the product only if the scorer is sound.",
    "E": "Look at the tool adapter for that model, not the prose.",
    "H": "Find the step that adds round trips, using the trial records.",
    "D": "Retire the case or make it harder.",
}


def chance_of_gap(control_pass, control_trials, candidate_pass, candidate_trials):
    """One-sided Fisher exact test: the chance the candidate does this badly if both arms are alike."""
    trials = control_trials + candidate_trials
    passes = control_pass + candidate_pass
    if not control_trials or not candidate_trials:
        return 1.0
    low = max(0, passes - control_trials)
    return sum(comb(candidate_trials, k) * comb(control_trials, passes - k)
               for k in range(low, candidate_pass + 1)) / comb(trials, passes)


def tally():
    return {"n": 0, "passed": 0, "broken": 0, "requests": 0, "input": 0}


def add(cell, row):
    if row["status"] in ("ok", "fail"):
        cell["n"] += 1
        cell["passed"] += bool(row["pass"])
        cell["requests"] += row.get("requests") or 0
        cell["input"] += row.get("input") or 0
    else:
        cell["broken"] += 1


def fail_rate(cell):
    return 1 - cell["passed"] / cell["n"] if cell["n"] else 0.0


def fails_beyond(cell, opts):
    """True when the cell fails more often than the allowed rate, by a one-sided exact binomial test."""
    n, fails, rate = cell["n"], cell["n"] - cell["passed"], opts["fail_rate"]
    if not n or fails <= rate * n:
        return False
    return sum(comb(n, k) * rate ** k * (1 - rate) ** (n - k) for k in range(fails, n + 1)) < opts["alpha"]


def share(cell):
    return f"{cell['passed']}/{cell['n']}"


def current_prose(trials):
    """The prose hash each arm of each scenario used in its newest run."""
    newest = {}
    for row in sorted(trials, key=lambda r: r["run"]):
        newest[(row["scenario"], row["arm"])] = row.get("prose")
    return newest


def current_scorer(trials):
    """The scorer version of each scenario's newest run. Verdicts from different scorers are never pooled."""
    newest = {}
    for row in sorted(trials, key=lambda r: r["run"]):
        newest[row["scenario"]] = row.get("scorer") or "1"
    return newest


def is_current(row, prose, scorer):
    return row.get("prose") == prose[(row["scenario"], row["arm"])] and (row.get("scorer") or "1") == scorer[row["scenario"]]


def pool(trials):
    """Count trials that used the current prose and scorer, by scenario, model, arm and case."""
    prose, scorer = current_prose(trials), current_scorer(trials)
    cells = defaultdict(tally)
    for row in trials:
        if is_current(row, prose, scorer):
            add(cells[(row["scenario"], row["model"], row["arm"], row["case"])], row)
    return cells, prose


def merged(cells, scenario, model=None, arm=None, case=None):
    total = tally()
    for (s, m, a, c), cell in cells.items():
        if s == scenario and model in (None, m) and arm in (None, a) and case in (None, c):
            for key in total:
                total[key] += cell[key]
    return total


def finding(cls, scenario, subject, title, evidence):
    return {"id": f"{cls}:{scenario}:{subject}", "class": cls, "scenario": scenario,
            "title": title, "evidence": evidence, "proposal": PROPOSAL[cls]}


def trial_findings(trials, opts):
    cells, prose = pool(trials)
    found, gains, floor, thin = [], [], [], []
    scenarios = sorted({key[0] for key in cells})
    for scenario in scenarios:
        models = sorted({key[1] for key in cells if key[0] == scenario})
        cases = sorted({key[3] for key in cells if key[0] == scenario})
        same_prose = prose.get((scenario, "control")) == prose.get((scenario, "candidate"))
        worse, better = [], []
        for model in models:
            control = merged(cells, scenario, model, "control")
            candidate = merged(cells, scenario, model, "candidate")
            line = f"{model}: control {share(control)}, candidate {share(candidate)}"
            if min(control["n"], candidate["n"]) < opts["min_trials"]:
                thin.append(f"{scenario} {line} (needs {opts['min_trials']} per arm)")
                continue
            if same_prose:
                floor.append(f"{scenario} {line}, same prose in both arms")
                continue
            if chance_of_gap(control["passed"], control["n"], candidate["passed"], candidate["n"]) < opts["alpha"]:
                worse.append(line)
            if chance_of_gap(candidate["passed"], candidate["n"], control["passed"], control["n"]) < opts["alpha"]:
                better.append(line)
            if control["requests"] and candidate["requests"]:
                before, after = control["requests"] / control["n"], candidate["requests"] / candidate["n"]
                cost = f"{model}: {before:.1f} requests a trial on the control, {after:.1f} on the candidate"
                if after > before * (1 + opts["cost_gap"]):
                    found.append(finding("H", scenario, model,
                                         f"{scenario}: the new prose needs more model requests on {model}", [cost]))
                elif after < before * (1 - opts["cost_gap"]):
                    gains.append(f"{scenario}: fewer requests. {cost}")
            total = candidate["n"] + candidate["broken"]
            others = [merged(cells, scenario, other, "candidate") for other in models if other != model]
            if (total >= opts["min_trials"] and candidate["broken"] / total > opts["fail_rate"] and others
                    and all(o["broken"] <= opts["clean_rate"] * (o["n"] + o["broken"]) for o in others)):
                found.append(finding("E", scenario, model,
                                     f"{scenario}: only {model} hits errors or timeouts",
                                     [f"{model}: {candidate['broken']} of {total} trials did not finish"]))
        if worse:
            scope = "on two or more models" if len(worse) > 1 else "on one model so far"
            found.append(finding("C", scenario, "prose",
                                 f"{scenario}: the new prose is worse than the control {scope}", worse))
        if len(better) > 1:
            gains.append(f"{scenario}: the new prose is better beyond chance. " + "; ".join(better))
        for case in cases:
            # A model is judged on a case once its two arms together hold enough trials.
            per_model = {m: (merged(cells, scenario, m, "control", case), merged(cells, scenario, m, "candidate", case),
                             merged(cells, scenario, m, case=case)) for m in models}
            ready = {m: arms for m, arms in per_model.items() if arms[2]["n"] >= opts["min_trials"]}
            unjudged = sorted(m for m, arms in per_model.items() if m not in ready and arms[2]["n"])
            evidence = [f"{m}: control {share(a)}, candidate {share(b)}" for m, (a, b, _) in sorted(ready.items())]
            if unjudged:
                evidence.append("Too few trials to judge: "
                                + ", ".join(f"{m} {share(per_model[m][2])}" for m in unjudged))
            everything = merged(cells, scenario, case=case)
            if len(ready) > 1 and not unjudged and all(fails_beyond(a, opts) and fails_beyond(b, opts)
                                                       for a, b, _ in ready.values()):
                found.append(finding("A", scenario, case,
                                     f"{scenario}/{case}: fails on every model and both prose versions", evidence))
                continue
            # With the same prose in both arms the two arms are one sample; otherwise the candidate is judged.
            judged = {m: arms[2] if same_prose else arms[1] for m, arms in ready.items()}
            strong = [cell for m, cell in judged.items() if m in opts["strong"]]
            failing = sorted(m for m, cell in judged.items() if m not in opts["strong"] and fails_beyond(cell, opts))
            who = ", ".join(failing) + (" fails it" if len(failing) == 1 else " fail it")
            if strong and failing and all(fail_rate(c) < opts["clean_rate"] for c in strong):
                found.append(finding("B", scenario, case, f"{scenario}/{case}: {who}, the strong models pass", evidence))
            elif failing and not strong and (same_prose or all(fails_beyond(ready[m][0], opts) for m in failing)):
                # Whether this is class A or B is not known until a strong model has enough trials.
                # A case that fails on the candidate prose only is a regression, which class C reports.
                item = finding("B", scenario, case, f"{scenario}/{case}: {who}, no strong model is judged yet", evidence)
                item["proposal"] = "Run a strong model on this case until it has enough trials, then read this again."
                found.append(item)
            elif everything["n"] >= opts["dead_trials"] and everything["passed"] == everything["n"]:
                found.append(finding("D", scenario, case, f"{scenario}/{case}: has never failed",
                                     [f"{everything['n']} trials across {len(models)} models, no failure"]))
    return found, gains, floor, thin


def label_findings(trials, labels, found, opts):
    """Add class G, put the scorer's reasons under the trial findings, and return the reason lines."""
    prose, scorer = current_prose(trials), current_scorer(trials)
    current = [row for row in trials if is_current(row, prose, scorer)]
    rows = [(row, labels[row["file"]]) for row in current if row.get("file") in labels]
    reasons, admitted = defaultdict(Counter), defaultdict(list)
    for row in current:
        if row.get("reason") and row["status"] != "ok":
            reasons[(row["scenario"], row["arm"], row["case"])][row["reason"]] += 1
    for row, label in rows:
        if label.get("workaround"):
            admitted[row["scenario"]].append((row, label))

    def tally(scenario, arm=None, case=None):
        total = Counter()
        for (s, a, c), counts in reasons.items():
            if s == scenario and arm in (None, a) and case in (None, c):
                total += counts
        return ", ".join(f"{name} {count}" for name, count in total.most_common())

    for item in found:
        subject = item["id"].split(":", 2)[2]
        line = {"A": tally(item["scenario"], case=subject), "B": tally(item["scenario"], "candidate", subject),
                "C": tally(item["scenario"], "candidate")}.get(item["class"])
        if line:
            item["evidence"].append("Why the failed trials failed, by the scorer: " + line)
    for scenario, hits in sorted(admitted.items()):
        if len(hits) < opts["workarounds"]:
            continue
        where = Counter(f"{row['model']} on {row['case']}" for row, _ in hits)
        passed = sum(bool(row["pass"]) for row, _ in hits)
        evidence = [f"{len(hits)} of {sum(r['scenario'] == scenario for r, _ in rows)} labelled trials: "
                    + ", ".join(f"{name} {count}" for name, count in where.most_common(6)),
                    f"{passed} of them passed the scorer anyway"]
        evidence += [f"{row['file']} (probability {label['p_workaround']})"
                     for row, label in sorted(hits, key=lambda hit: -hit[1]["p_workaround"])[:3]]
        found.append(finding("G", scenario, "workaround",
                             f"{scenario}: agents said they worked around a rule", evidence))
    return [f"{scenario}/{case}, {arm}: {tally(scenario, arm, case)}"
            for scenario, arm, case in sorted(reasons) if sum(reasons[(scenario, arm, case)].values()) >= 3]


def step_findings(steps, checks):
    found = []
    by_name = defaultdict(list)
    for row in sorted(steps, key=lambda r: r["run"]):
        if row["status"] not in ("skipped", "stale"):
            by_name[row["name"]].append(row)
    for name, rows in sorted(by_name.items()):
        if rows[-1]["status"] in NOT_PASSING:
            streak = 0
            for row in reversed(rows):
                if row["status"] not in NOT_PASSING:
                    break
                streak += 1
            found.append(finding("R", "suite", name, f"{name} is {rows[-1]['status']} on main",
                                 [f"{streak} run(s) in a row, last {rows[-1]['run']} at {str(rows[-1]['sha'])[:9]}",
                                  rows[-1].get("detail", "")[:200]]))
        by_sha = defaultdict(set)
        for row in rows:
            by_sha[row["sha"]].add("pass" if row["status"] == "pass" else "not pass")
        flipped = [str(sha)[:9] for sha, seen in by_sha.items() if len(seen) > 1]
        if flipped:
            found.append(finding("F", "suite", name, f"{name} gave different results on the same commit",
                                 [f"commits: {', '.join(flipped)}"]))
    by_check = defaultdict(set)
    for row in checks:
        by_check[(row["check"], row["sha"])].add(bool(row["passed"]))
    for (check, sha), seen in sorted(by_check.items()):
        if len(seen) > 1:
            found.append(finding("F", "installed run", check,
                                 f"installed-run check {check} flipped on commit {str(sha)[:9]}", []))
    return found


def classify(trials, steps, checks, options=None, labels=None):
    opts = {**DEFAULTS, **(options or {})}
    found, gains, floor, thin = trial_findings(trials, opts)
    why = label_findings(trials, labels or {}, found, opts)
    found += step_findings(steps, checks)
    found.sort(key=lambda f: (ORDER.index(f["class"]), f["id"]))
    return {"findings": found, "gains": gains, "noise_floor": floor, "not_enough_trials": thin,
            "failure_reasons": why}


def render(report, top):
    lines = [f"# faff e2e findings, {report['generated'][:10]}", "",
             f"Window: last {report['days']} days of runs against main. "
             f"{report['counts']['trials']} trials, {report['counts']['runs']} runs.", ""]
    shown, rest = report["findings"][:top], report["findings"][top:]
    if not shown:
        lines += ["No finding met its threshold.", ""]
    for item in shown:
        new = " (new)" if item["id"] in report["new"] else ""
        lines += [f"## {item['class']}: {item['title']}{new}", ""]
        lines += [f"- {line}" for line in item["evidence"] if line]
        lines += [f"- First seen {item['first_seen']}. Default next step: {item['proposal']}", ""]
    for heading, key in (("Also seen", None), ("Confirmed gains", "gains"),
                         ("Noise floor (same prose in both arms)", "noise_floor"),
                         ("Why trials failed, by the scorer", "failure_reasons"),
                         ("Not enough trials yet", "not_enough_trials")):
        rows = [f"{item['class']}: {item['title']}" for item in rest] if key is None else report[key]
        if rows:
            lines += [f"## {heading}", ""] + [f"- {row}" for row in rows] + [""]
    return "\n".join(lines)


def load(path: Path, since: str):
    rows = []
    if path.exists():
        for line in path.read_text().splitlines():
            row = json.loads(line)
            if row["run"][:16] >= since and not row.get("pr"):
                rows.append(row)
    return rows


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--days", type=int, default=14)
    parser.add_argument("--min-trials", type=int, default=DEFAULTS["min_trials"])
    parser.add_argument("--strong", default=",".join(DEFAULTS["strong"]), help="models counted as strong, comma separated")
    args = parser.parse_args()

    now = datetime.now(timezone.utc)
    since = (now - timedelta(days=args.days)).strftime(STAMP)
    store = args.root / "records"
    trials, steps, checks = (load(store / f"{name}.jsonl", since) for name in ("trials", "steps", "checks"))
    labels_file = store / "labels.jsonl"
    labels = {row["file"]: row for row in map(json.loads, labels_file.read_text().splitlines())} \
        if labels_file.exists() else {}
    report = classify(trials, steps, checks,
                      {"min_trials": args.min_trials, "strong": tuple(args.strong.split(","))}, labels)

    out = args.root / "findings"
    out.mkdir(exist_ok=True)
    state_file = out / "state.json"
    state = json.loads(state_file.read_text()) if state_file.exists() else {}
    today = now.strftime("%Y-%m-%d")
    live = {item["id"] for item in report["findings"]}
    new = sorted(live - set(state))
    state = {key: state.get(key, today) for key in live}
    for item in report["findings"]:
        item["first_seen"] = state[item["id"]]
    report.update(generated=now.isoformat(timespec="seconds"), days=args.days, new=new,
                  counts={"trials": len(trials), "runs": len({row["run"] for row in steps})})

    year, week, _ = now.isocalendar()
    text = render(report, DEFAULTS["top"])
    for name in (f"{year}-W{week:02d}", "latest"):
        (out / f"{name}.md").write_text(text + "\n")
        (out / f"{name}.json").write_text(json.dumps(report, indent=2) + "\n")
    state_file.write_text(json.dumps(state, indent=2) + "\n")
    print(f"findings: {len(report['findings'])} total, {len(new)} new, written to {out / 'latest.md'}")
    return 3 if new else 0


if __name__ == "__main__":
    sys.exit(main())
