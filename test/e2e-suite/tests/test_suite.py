"""Tests for the suite's own scripts: record store, findings, baseline and PR triage."""
import json
import sys
import tempfile
import unittest
from pathlib import Path

SUITE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(SUITE / "bin"))

import baseline  # noqa: E402
import classify  # noqa: E402
import pr_triage  # noqa: E402
import records  # noqa: E402


def trials(model, arm, case, passed, failed, prose, scenario="s", run="20260101T000000Z", broken=0):
    rows = [{"run": run, "scenario": scenario, "model": model, "arm": arm, "case": case, "prose": prose,
             "status": "ok" if index < passed else "fail", "pass": index < passed, "requests": 4, "input": 100}
            for index in range(passed + failed)]
    return rows + [{**rows[0], "status": "timeout", "pass": False} for _ in range(broken)] if rows else []


class ChanceOfGap(unittest.TestCase):
    def test_equal_arms_are_not_a_gap(self):
        self.assertGreater(classify.chance_of_gap(16, 18, 16, 18), 0.5)

    def test_a_large_gap_is_beyond_chance(self):
        self.assertLess(classify.chance_of_gap(18, 18, 9, 18), 0.05)

    def test_one_trial_apart_is_within_chance(self):
        self.assertGreater(classify.chance_of_gap(3, 3, 2, 3), 0.05)


class Findings(unittest.TestCase):
    def classes(self, rows, steps=(), checks=()):
        return [item["class"] for item in classify.classify(rows, list(steps), list(checks))["findings"]]

    def test_regression_needs_enough_trials(self):
        few = trials("haiku", "control", "a", 5, 0, "old") + trials("haiku", "candidate", "a", 0, 5, "new")
        report = classify.classify(few, [], [])
        self.assertEqual(report["findings"], [])
        self.assertEqual(len(report["not_enough_trials"]), 1)

    def test_regression_is_found_from_pooled_runs(self):
        rows = []
        for run in ("20260101T000000Z", "20260102T000000Z"):
            rows += trials("haiku", "control", "a", 6, 0, "old", run=run)
            rows += trials("haiku", "candidate", "a", 1, 5, "new", run=run)
        self.assertEqual(self.classes(rows), ["C"])

    def test_trials_on_superseded_prose_are_left_out(self):
        rows = trials("haiku", "control", "a", 12, 0, "old", run="20260101T000000Z")
        rows += trials("haiku", "candidate", "a", 0, 12, "bad", run="20260101T000000Z")
        rows += trials("haiku", "control", "a", 12, 0, "old", run="20260102T000000Z")
        rows += trials("haiku", "candidate", "a", 12, 0, "fixed", run="20260102T000000Z")
        self.assertEqual(self.classes(rows), [])

    def test_same_prose_in_both_arms_reports_a_noise_floor(self):
        rows = trials("haiku", "control", "a", 9, 3, "same") + trials("haiku", "candidate", "a", 3, 9, "same")
        report = classify.classify(rows, [], [])
        self.assertEqual(report["findings"], [])
        self.assertEqual(len(report["noise_floor"]), 1)

    def test_case_failing_everywhere_is_class_a(self):
        rows = []
        for model in ("haiku", "sonnet"):
            for arm, prose in (("control", "old"), ("candidate", "new")):
                rows += trials(model, arm, "race", 6, 6, prose)
        self.assertEqual(self.classes(rows), ["A"])

    def test_case_failing_on_weak_models_only_is_class_b(self):
        rows = []
        for arm, prose in (("control", "old"), ("candidate", "new")):
            rows += trials("qwen", arm, "quote", 6, 6, prose) + trials("sonnet", arm, "quote", 12, 0, prose)
        self.assertEqual(self.classes(rows), ["B"])

    def test_case_that_never_fails_is_class_d(self):
        rows = []
        for model in ("haiku", "sonnet"):
            for arm, prose in (("control", "old"), ("candidate", "new")):
                rows += trials(model, arm, "new", 15, 0, prose)
        self.assertEqual(self.classes(rows), ["D"])

    def test_errors_on_one_model_only_is_class_e(self):
        rows = []
        for arm, prose in (("control", "old"), ("candidate", "new")):
            rows += trials("qwen", arm, "a", 10, 0, prose, broken=8) + trials("haiku", arm, "a", 10, 0, prose)
        self.assertEqual(self.classes(rows), ["E"])

    def test_more_requests_on_the_candidate_is_class_h(self):
        rows = trials("haiku", "control", "a", 10, 0, "old") + trials("haiku", "candidate", "a", 10, 0, "new")
        for row in rows:
            row["requests"] = 6 if row["arm"] == "candidate" else 4
        self.assertEqual(self.classes(rows), ["H"])

    def test_failing_step_and_flaky_step(self):
        steps = [{"run": "1", "sha": "abc", "name": "unit", "status": "pass"},
                 {"run": "2", "sha": "abc", "name": "unit", "status": "fail", "detail": "fail 2"},
                 {"run": "1", "sha": "abc", "name": "ledger", "status": "skipped"}]
        self.assertEqual(self.classes([], steps), ["R", "F"])

    def test_installed_check_flipping_on_one_commit_is_class_f(self):
        checks = [{"check": "queue", "sha": "abc", "passed": True}, {"check": "queue", "sha": "abc", "passed": False}]
        self.assertEqual(self.classes([], (), checks), ["F"])


class Records(unittest.TestCase):
    def test_a_finished_run_is_read_once(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            run = root / "runs" / "20260101T000000Z-pr12"
            trial = run / "paired-demo" / "trials" / "haiku" / "a"
            trial.mkdir(parents=True)
            (trial / "candidate-r1.json").write_text(json.dumps({
                "model": "haiku", "arm": "candidate", "case": "a", "repeat": 1, "status": "ok", "ok": True,
                "pass_case": True, "requests": 3, "input": 10, "output": 2, "seconds": 1.0, "excerpt": "h"}))
            (run / "paired-demo" / "summary.json").write_text(json.dumps({"arms": {"candidate": {"commit": "c1"}}}))
            unfinished = root / "runs" / "20260102T000000Z"
            unfinished.mkdir()
            (run / "summary.json").write_text(json.dumps({"sha": "c1", "steps": [
                {"tier": "paired", "name": "paired-demo", "status": "pass", "seconds": 5, "detail": "pass"}]}))
            self.assertEqual(records.ingest(root), 1)
            self.assertEqual(records.ingest(root), 0)
            row = json.loads((root / "records" / "trials.jsonl").read_text())
            self.assertEqual((row["pr"], row["scenario"], row["pass"], row["ref"]), ("12", "demo", True, "c1"))


class Baseline(unittest.TestCase):
    BASE = {"steps": {"unit": "pass"}, "unit": {"tests": 100, "fail": 0},
            "ledger": {"skill_md_bytes": 1000, "ts_untyped_local_requires": 5},
            "paired": {"s": {"haiku": {"candidate": {"trials": 18, "passed": 18, "mean_requests": 4}}}},
            "installed": {}}

    def now(self, **changes):
        return {**json.loads(json.dumps(self.BASE)), **changes}

    def verdicts(self, now):
        return {row[0]: row[3] for row in baseline.compare_runs(self.BASE, now)}

    def test_unchanged_run_has_nothing_worse(self):
        self.assertNotIn("worse", self.verdicts(self.now()).values())

    def test_growth_failures_and_lower_pass_rate_are_worse(self):
        now = self.now(steps={"unit": "fail"}, unit={"tests": 90, "fail": 2},
                       ledger={"skill_md_bytes": 1200, "ts_untyped_local_requires": 9},
                       paired={"s": {"haiku": {"candidate": {"trials": 18, "passed": 9, "mean_requests": 5}}}})
        verdicts = self.verdicts(now)
        for check in ("step unit", "unit tests failing", "skill_md_bytes", "s on haiku, trials passed"):
            self.assertEqual(verdicts[check], "worse", check)
        self.assertEqual(verdicts["unit tests run"], "note")
        self.assertEqual(verdicts["ts_untyped_local_requires"], "note")


class Triage(unittest.TestCase):
    REGIONS = '  "evidence": "governance",\n  "tracker": "factory",\n'
    SCENARIOS = {"review_comment": ["plugin/skills/faff-graft/SKILL.md"]}

    def pr(self, number, files, base="main", head=None, mergeable="MERGEABLE"):
        return {"number": number, "title": f"pr {number}", "baseRefName": base, "headRefName": head or f"b{number}",
                "mergeable": mergeable, "checks": "passing",
                "files": [{"path": p, "additions": a, "deletions": d} for p, a, d in files]}

    def test_risk_follows_what_the_pr_touches(self):
        lib = "plugin/skills/faff/bin/lib/"
        prs = [
            self.pr(1, [("docs/guide/cli.md", 5, 1)]),
            self.pr(2, [(lib + "evidence.ts", 40, 2), (lib + "evidence.js", 40, 2)]),
            self.pr(3, [("plugin/skills/faff-prep/SKILL.md", 2, 60)]),
            self.pr(4, [("plugin/skills/faff-graft/SKILL.md", 2, 60), (lib + "tracker.ts", 80, 0),
                        ("test/tracker.test.mjs", 50, 0)], base="b3"),
            self.pr(5, [("test/x.test.mjs", 5, 0)], mergeable="CONFLICTING"),
        ]
        rows = {row["number"]: row for row in pr_triage.triage(prs, self.REGIONS, self.SCENARIOS)}
        self.assertEqual(rows[1]["risk"], "low")
        self.assertEqual(rows[2]["risk"], "medium")
        self.assertIn("governance: evidence", rows[2]["reasons"])
        self.assertEqual(rows[3]["risk"], "high")
        self.assertIn("a paired scenario for this prose, which does not exist yet", rows[3]["needs"])
        self.assertIn("paired trial: review_comment", rows[4]["needs"])
        self.assertEqual(rows[4]["order"], "after #3 (stack depth 1)")
        self.assertEqual(rows[5]["order"], "rebase first")


class Scenarios(unittest.TestCase):
    def test_every_scenario_has_the_files_the_runner_needs(self):
        folders = [path for path in (SUITE / "scenarios").iterdir() if path.is_dir()]
        self.assertTrue(folders)
        for folder in folders:
            for name in ("run.py", "watch.txt", "README.md"):
                self.assertTrue((folder / name).is_file(), f"{folder.name} lacks {name}")
            self.assertIn("## Source", (folder / "README.md").read_text(), f"{folder.name} README names no source")


if __name__ == "__main__":
    unittest.main()
