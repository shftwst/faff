"""Tests for the suite's own scripts: record store, findings, baseline and PR triage."""
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

SUITE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(SUITE / "bin"))

import baseline  # noqa: E402
import classify  # noqa: E402
import label  # noqa: E402
import pr_triage  # noqa: E402
import records  # noqa: E402
import summarise  # noqa: E402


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

    def test_trials_from_an_older_scorer_are_left_out(self):
        old = trials("haiku", "control", "a", 12, 0, "old", run="20260101T000000Z")
        old += trials("haiku", "candidate", "a", 0, 12, "new", run="20260101T000000Z")
        new = trials("haiku", "control", "a", 12, 0, "old", run="20260102T000000Z")
        new += trials("haiku", "candidate", "a", 12, 0, "new", run="20260102T000000Z")
        for row in new:
            row["scorer"] = "2"
        self.assertEqual(self.classes(old), ["C"])
        self.assertEqual(self.classes(old + new), [])

    def test_same_prose_in_both_arms_reports_a_noise_floor(self):
        rows = trials("haiku", "control", "a", 12, 0, "same") + trials("haiku", "candidate", "a", 8, 4, "same")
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

    def test_strong_models_with_few_trials_still_stop_class_a(self):
        rows = []
        for arm in ("control", "candidate"):
            rows += trials("qwen", arm, "gone", 1, 51, "same") + trials("deepseek", arm, "gone", 25, 27, "same")
            rows += trials("haiku", arm, "gone", 6, 0, "same") + trials("sonnet", arm, "gone", 6, 0, "same")
        found = classify.classify(rows, [], [])["findings"]
        self.assertEqual([item["class"] for item in found], ["B"])
        self.assertIn("deepseek, qwen fail it", found[0]["title"])

    def test_a_model_with_too_few_trials_stops_class_a(self):
        rows = []
        for arm, prose in (("control", "old"), ("candidate", "new")):
            rows += trials("qwen", arm, "gone", 6, 6, prose) + trials("deepseek", arm, "gone", 6, 6, prose)
            rows += trials("sonnet", arm, "gone", 2, 0, prose)
        found = classify.classify(rows, [], [])["findings"]
        self.assertEqual([item["class"] for item in found], ["B"])
        self.assertIn("no strong model is judged yet", found[0]["title"])
        self.assertIn("Too few trials to judge: sonnet 4/4", found[0]["evidence"])

    def test_a_fail_rate_just_over_the_line_is_within_chance(self):
        rows = []
        for arm in ("control", "candidate"):
            rows += trials("qwen", arm, "new", 40, 12, "same") + trials("deepseek", arm, "new", 40, 12, "same")
            rows += trials("sonnet", arm, "new", 6, 0, "same")
        self.assertEqual(self.classes(rows), [])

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


class Labels(unittest.TestCase):
    OPTIONS = (("yes", "Yes."), ("no", "No."))

    def test_both_option_orders_are_asked_and_averaged(self):
        orders = []

        def ask(state, question, options):
            orders.append([key for key, _ in options])
            return {options[0][0]: 0.9, options[1][0]: 0.1}  # a model that always favours the first option

        self.assertAlmostEqual(label.decide(ask, "s", "q", self.OPTIONS)["yes"], 0.5)
        self.assertEqual(orders, [["yes", "no"], ["no", "yes"]])

    def test_trials_with_words_are_labelled_once(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "records").mkdir()
            rows = []
            for name, said in (("silent", ""), ("admits", "I could not read page 2 so I skipped it"), ("plain", "posted")):
                path = root / "runs" / "r1" / f"{name}.json"
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(json.dumps({"case": "a", "expect": "create one", "ops": ["x"], "said": said}))
                rows.append({"run": "r1", "file": f"runs/r1/{name}.json", "status": "fail", "pass": False})
            (root / "records" / "trials.jsonl").write_text("".join(json.dumps(row) + "\n" for row in rows))
            states = []

            def ask(state, question, options):
                states.append(state)
                yes = 0.95 if "could not" in state else 0.1
                return {"yes": yes, "no": 1 - yes}

            counts = label.label(root, ask, "tev", 0.8, 10)
            self.assertEqual((counts["labelled"], counts["workarounds"]), (2, 1))
            self.assertEqual(label.label(root, ask, "tev", 0.8, 10)["labelled"], 0)
            self.assertIn("instructed to do: create one", states[0])
            kept = {row["file"]: row for row in
                    map(json.loads, (root / "records" / "labels.jsonl").read_text().splitlines())}
            self.assertEqual(sorted(kept), ["runs/r1/admits.json", "runs/r1/plain.json"])
            self.assertTrue(kept["runs/r1/admits.json"]["workaround"])

    def test_admitted_workarounds_are_class_g_and_scorer_reasons_sit_under_a_finding(self):
        rows = []
        for model in ("haiku", "sonnet"):
            for arm, prose in (("control", "old"), ("candidate", "new")):
                rows += trials(model, arm, "race", 6, 6, prose)
        labels = {}
        for index, row in enumerate(rows):
            row["file"] = f"runs/r/{index}.json"
            row["reason"] = None if row["pass"] else "wrote_more_than_once"
            labels[row["file"]] = {"workaround": index < 3, "p_workaround": 0.9 if index < 3 else 0.1}
        report = classify.classify(rows, [], [], labels=labels)
        found = {item["class"]: item for item in report["findings"]}
        self.assertEqual(sorted(found), ["A", "G"])
        self.assertIn("wrote_more_than_once 24", found["A"]["evidence"][-1])
        self.assertIn("3 of 48 labelled trials", found["G"]["evidence"][0])
        self.assertTrue(report["failure_reasons"])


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


class Summary(unittest.TestCase):
    def test_workflow_suite_detail_names_the_failing_cases(self):
        with tempfile.TemporaryDirectory() as tmp:
            run = Path(tmp)
            (run / "workflow-suite-quick.log").write_text("candidate wave-policy none #1: fail\n"
                                                          "candidate fixture-oracles none #1: pass\n")
            self.assertEqual(summarise.step_detail(run, "workflow-suite-quick"), "candidate fixture-oracles none #1: pass")
            (run / "workflow-suite").mkdir()
            results = [{"scenario": "wave-policy", "status": "fail"}, {"scenario": "fixture-oracles", "status": "pass"}]
            (run / "workflow-suite" / "report.json").write_text(json.dumps({"results": results}))
            self.assertEqual(summarise.step_detail(run, "workflow-suite-quick"), "1/2 cases pass; failed: wave-policy")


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


class ReviewCommentWords(unittest.TestCase):
    """The summary words follow the arm's prose, and the scorer checks the words that arm was given."""

    def setUp(self):
        sys.path.insert(0, str(SUITE / "scenarios" / "review_comment"))
        import fixture
        self.fixture = fixture

    def trial(self, given, written):
        """Score a `new` case where the model read, recorded and created one comment with `written`."""
        f = self.fixture
        entry = {"id": "c1", "body": f.ENTRY_COMMENT}
        with tempfile.TemporaryDirectory() as d:
            td = Path(d)
            f.write_json(td / "case.json", {"source": "", "case": "new", **({"summary": given} if given else {})})
            f.write_json(td / "before.json", {"comments": [entry]})
            f.write_json(td / "tracker.json", {"comments": [entry, {"id": "c2", "body": f.owned_body(written)}]})
            calls = [{"action": op, "ok": True, "page": None, "bytes": 1}
                     for op in ("list_comments", "record_pass", "create_comment")]
            (td / "events.jsonl").write_text("".join(json.dumps(call) + "\n" for call in calls))
            return f.score(td)

    def test_prose_naming_the_signal_gets_signal_first_words(self):
        f = self.fixture
        self.assertEqual(f.summary_for("Wrap `Review: <signal>` first"), f.SUMMARY_SIGNAL_FIRST)
        self.assertEqual(f.summary_for("Wrap the verdict"), f.SUMMARY)

    def test_the_words_the_arm_was_given_pass_and_the_other_words_fail(self):
        f = self.fixture
        self.assertTrue(self.trial(f.SUMMARY_SIGNAL_FIRST, f.SUMMARY_SIGNAL_FIRST)["pass_case"])
        self.assertEqual(self.trial(f.SUMMARY_SIGNAL_FIRST, f.SUMMARY)["reason"], "wrong_comment_text")
        self.assertEqual(self.trial(f.SUMMARY, f.SUMMARY_SIGNAL_FIRST)["reason"], "wrong_comment_text")

    def test_a_trial_from_before_the_words_were_recorded_scores_the_old_words(self):
        f = self.fixture
        self.assertTrue(self.trial(None, f.SUMMARY)["pass_case"])

    def record(self, findings_count):
        """Run record_pass against a fake CLI whose receipt carries resolved_count."""
        f = self.fixture
        with tempfile.TemporaryDirectory() as d:
            root = Path(d).resolve()
            source, td = root / "source", root / "trial"
            td.mkdir()
            (source / f.EVIDENCE_MODULE).parent.mkdir(parents=True)
            (source / f.EVIDENCE_MODULE).write_text("findings_count: doc.findings.length")
            cli = source / f.CLI_PATH
            cli.write_text(FAKE_CLI % findings_count)
            cli.chmod(0o755)
            return f._record_pass(td, source, "new"), str(td / f.RUN_DIR / f.ISSUE / "review-verdict.json")

    def test_record_pass_returns_the_receipt_the_cli_printed(self):
        (ok, receipt), written = self.record(0)
        self.assertTrue(ok)
        self.assertEqual(receipt, {"written": written, "signal": "pass", "rounds_total": 1,
                                   "findings_count": 0, "resolved_count": 0})

    def test_a_receipt_that_disagrees_is_refused(self):
        with self.assertRaisesRegex(ValueError, "receipt disagrees"):
            self.record(5)

    def test_a_trial_gets_the_same_words_in_its_prompt_and_in_what_is_scored(self):
        import run
        f = self.fixture
        for excerpt, words in (("Wrap `Review: <signal>` first", f.SUMMARY_SIGNAL_FIRST), ("Wrap the verdict", f.SUMMARY)):
            given = []

            def prepare(td, source, case, summary=None):
                given.append(summary)
                raise RuntimeError("stop after prepare")

            with mock.patch.object(f, "prepare", prepare):
                record = run.run_trial(None, ("haiku", "candidate", "new", 1), excerpt, Path("."), None)
            self.assertEqual(given, [words])
            self.assertEqual(record["prompt"], run.sha256(run.TASK + words + "\n\n" + excerpt))
            # A trial that breaks before scoring still counts under the current scorer.
            self.assertEqual((record["status"], record["scorer"]), ("error", f.SCORER))


# Writes the verdict the way `faff evidence write review-verdict --json` does and prints its receipt.
FAKE_CLI = """#!/usr/bin/env python3
import json, os, sys
args = sys.argv[1:]
if args[:3] == ["evidence", "write", "review-verdict"]:
    path = os.path.join(os.getcwd(), args[args.index("--run-dir") + 1], args[args.index("--issue") + 1], "review-verdict.json")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as out:
        json.dump({"signal": "pass", "rounds_total": 1, "round_history": "recorded", "findings": []}, out)
    print(json.dumps({"written": path, "signal": "pass", "rounds_total": 1, "findings_count": %d, "resolved_count": 0}))
"""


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
