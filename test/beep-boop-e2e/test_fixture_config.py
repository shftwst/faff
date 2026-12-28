import io
import json
import subprocess
import tempfile
import unittest
from contextlib import redirect_stderr
from pathlib import Path
from unittest.mock import patch

import waves

ROOT = Path(__file__).resolve().parents[2]
CLI = ROOT/"plugin/skills/faff/bin/faff"
# faff's defaults for unset slots since #1585, written out so a pin or a changed default fails here.
DEFAULTS = {
    "methodology": "faffter-dark-methodology-agile-delivery",
    "spec": "faffter-dark-nlspec",
    "spec_review": "faffter-dark-spec-review",
    "review": "faffter-dark-adversarial-review",
}
REVIEW = {"host": "https://gateway.invalid/v1", "model": "example/review-model", "judge_model": "example/judge-model"}
SETTINGS = {"prep.spec_review_turn_budget_secs": "540", "adversarial.timeout": "900", "adversarial.deadline": "3600",
            **{f"adversarial.{c}.max_tokens": "6000" for c in ("spec_review", "code_review", "spec_judge", "build_judge")}}
KEY = "key-that-must-stay-out"


def chain(model, **extra):
    return [{"provider": "openai", "model": model, "host": "https://gateway.invalid/v1",
             "api_key_env": "LOCAL_API_KEY", "first_byte_timeout": 300, **extra}]


# The reviewer answers with reasoning off; the judge keeps the model's default.
CHAINS = {"spec_review": chain("example/review-model", reasoning_off=True), "code_review": chain("example/review-model", reasoning_off=True),
          "spec_judge": chain("example/judge-model"), "build_judge": chain("example/judge-model")}


def faff(root, *args):
    return subprocess.run(["node", str(CLI), *args], cwd=root, capture_output=True, text=True, check=True).stdout


def git(root, *args):
    return subprocess.run(["git", "-C", str(root), *args], capture_output=True, text=True, check=True).stdout


class FixtureConfig(unittest.TestCase):
    def check_fixture(self, mode, executor):
        """Build the real fixture with the key in the environment, then read back what it committed."""
        with tempfile.TemporaryDirectory() as d, patch.dict(waves.os.environ, {"LOCAL_API_KEY": KEY}):
            dest = Path(d)
            waves.fixture(ROOT, dest, mode, review=REVIEW)
            repo = dest/"repo"
            committed = git(repo, "show", "HEAD:.faff/config.yaml")
            self.assertEqual(committed, waves.config_text(mode, REVIEW))
            self.assertEqual({slot: faff(repo, "config", "get", "slots."+slot).strip() for slot in [*DEFAULTS, "concurrency"]},
                             dict(DEFAULTS, concurrency=executor))
            self.assertEqual({key: faff(repo, "config", "get", key).strip() for key in SETTINGS}, SETTINGS)
            chains = {c: json.loads(faff(repo, "adversarial-backends", "--consumer", c, "--json")) for c in CHAINS}
            self.assertEqual(chains, CHAINS)
            self.assertNotEqual(chains["spec_judge"], chains["spec_review"])
            self.assertNotIn(KEY, committed)
            self.assertEqual(subprocess.run(["git", "-C", str(repo), "grep", "-q", "-F", KEY, "HEAD"]).returncode, 1)
            return committed

    def test_sequential_fixture_commits_the_default_skills_on_the_sequential_executor(self):
        committed = self.check_fixture("sequential", "faffter-noon-concurrency-sequential")
        self.assertNotIn("concurrency_max", committed)

    def test_parallel_fixture_commits_the_default_skills_on_the_parallel_executor(self):
        committed = self.check_fixture("parallel", "faffter-dark-concurrency-parallel")
        self.assertIn("\nconcurrency_max: 3\n", committed)

    def test_review_backends_take_the_gateway_from_the_environment(self):
        environ = {"LOCAL_BASE_URL": "https://gateway.invalid/", "LOCAL_API_KEY": KEY}
        self.assertEqual(waves.review_backends("example/review-model", "example/judge-model", environ), REVIEW)

    def test_review_backends_name_each_missing_setting_and_refuse_one_model_for_both(self):
        full = {"LOCAL_BASE_URL": "https://gateway.invalid", "LOCAL_API_KEY": "k"}
        for model, judge, environ, named in [
            ("m", "j", {"LOCAL_API_KEY": "k"}, "LOCAL_BASE_URL"),
            ("m", "j", {"LOCAL_BASE_URL": "https://gateway.invalid"}, "LOCAL_API_KEY"),
            (None, "j", full, "--review-model"),
            ("", "j", full, "--review-model"),
            ("m", None, full, "--judge-model"),
            ("m", "m", full, "different model"),
        ]:
            with self.subTest(named=named, model=model, judge=judge), self.assertRaisesRegex(ValueError, named):
                waves.review_backends(model, judge, environ)

    def test_main_stops_before_cloning_without_the_backends(self):
        with tempfile.TemporaryDirectory() as d, patch.dict(waves.os.environ, {}, clear=True), \
                patch("waves.subprocess.run") as run, patch("waves.git") as clone_git, redirect_stderr(io.StringIO()) as err:
            output = Path(d)/"run"
            self.assertEqual(waves.main(["sequential", "--output", str(output)]), 2)
            run.assert_not_called()
            clone_git.assert_not_called()
            self.assertFalse(output.exists())
            self.assertIn("LOCAL_BASE_URL", err.getvalue())

    def test_main_hands_arm_the_backends_with_models_from_the_environment(self):
        environ = {"LOCAL_BASE_URL": "https://gateway.invalid", "LOCAL_API_KEY": KEY,
                   "LOCAL_MODEL": "env/review-model", "LOCAL_JUDGE_MODEL": "env/judge-model"}
        with tempfile.TemporaryDirectory() as d, patch.dict(waves.os.environ, environ, clear=True), \
                patch("waves.subprocess.run"), patch("waves.git", return_value="abc"), \
                patch("waves.arm", return_value=0) as arm, redirect_stderr(io.StringIO()):
            self.assertEqual(waves.main(["sequential", "--output", str(Path(d)/"run")]), 0)
            self.assertEqual(arm.call_args.kwargs["review"],
                             {"host": "https://gateway.invalid/v1", "model": "env/review-model", "judge_model": "env/judge-model"})


class Scrub(unittest.TestCase):
    def test_removes_the_key_from_files_and_leaves_git_objects(self):
        with tempfile.TemporaryDirectory() as d:
            dest = Path(d)
            for rel in ("tracker.json", "repo/.faff/runs/r/note.md", "repo/.git/config", "origin.git/objects/ab"):
                (dest/rel).parent.mkdir(parents=True, exist_ok=True)
                (dest/rel).write_text("before " + KEY + " after")
            self.assertEqual(waves.scrub(dest, [None, KEY]), (["repo/.faff/runs/r/note.md", "tracker.json"], False))
            self.assertEqual((dest/"tracker.json").read_text(), "before [redacted] after")
            self.assertIn(KEY, (dest/"repo/.git/config").read_text())
            self.assertIn(KEY, (dest/"origin.git/objects/ab").read_text())

    def test_reports_a_key_in_git_history(self):
        with tempfile.TemporaryDirectory() as d:
            repo = Path(d)/"repo"
            repo.mkdir()
            git(repo, "init", "-q")
            (repo/"leak.txt").write_text(KEY)
            git(repo, "add", "leak.txt")
            git(repo, "-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "commit", "-qm", "leak")
            (repo/"leak.txt").unlink()
            self.assertEqual(waves.scrub(Path(d), [KEY]), ([], True))


if __name__ == "__main__":
    unittest.main()
