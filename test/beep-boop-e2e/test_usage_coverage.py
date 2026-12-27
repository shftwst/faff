import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import analyze_responses as report
import waves

PARENT = dict(input_tokens=4, cache_creation_input_tokens=447, cache_read_input_tokens=12104, output_tokens=285)
MODEL = dict(inputTokens=6, cacheCreationInputTokens=859, cacheReadInputTokens=12661, outputTokens=320)


class UsageCoverage(unittest.TestCase):
    def test_parent_receipt_excludes_observed_worker_and_stream_lacks_final_output(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            worker = dict(input_tokens=2, cache_creation_input_tokens=412, cache_read_input_tokens=557, output_tokens=7)
            parent = dict(PARENT, output_tokens=24)
            data = [
                dict(response=key, at="2026-01-02T00:00:00Z", parent=via, usage=usage, tools=[])
                for key, via, usage in [("a", None, parent), ("a", None, parent), ("b", "delegation", worker)]
            ]
            (root/"responses.jsonl").write_text("".join(json.dumps(row)+"\n" for row in data))
            waves.save(root/"forge.json", {"prs": []})
            waves.save(root/"session.json", {"usage": PARENT, "model_usage": {"first": MODEL}})
            result = report.analyze(root)
            self.assertEqual(result["total"]["responses"], 2)
            self.assertEqual(result["total"]["output_tokens"], 31)
            coverage = result["usage_coverage"]
            self.assertEqual(coverage["session_input_matches"], "parent")
            self.assertEqual(coverage["model_total"]["cache_read_input_tokens"], 12661)
            self.assertEqual(coverage["model_total"]["output_tokens"], 320)
            self.assertEqual(coverage["model_minus_timeline"]["output_tokens"], 289)
            self.assertEqual(coverage["model_minus_timeline"]["cache_read_input_tokens"], 0)

    def test_missing_or_invalid_usage_cannot_become_a_total(self):
        for usage in (None, {}, "bad", {"a": {}}, {"a": MODEL, "b": {}},
                      {"a": dict(MODEL, inputTokens=False)}, {"a": dict(MODEL, outputTokens=-1)}):
            with self.subTest(usage=usage):
                result = report.usage_coverage([], {"model_usage": usage})
                self.assertIsNone(result["model_total"])
                self.assertIsNone(result["model_minus_timeline"])
                self.assertIsNone(result["session_input_matches"])

    def test_receipts_are_independent_of_response_coverage(self):
        parent = dict(parent=None, usage=PARENT)
        other = dict(parent="subagent", usage=dict(PARENT, input_tokens=0))
        before = report.usage_coverage([parent], {"usage": PARENT})
        self.assertEqual(before["session_input_matches"], "both")
        self.assertIsNone(before["model_total"])
        usage = {k: v+other["usage"][k] for k, v in PARENT.items()}
        after = report.usage_coverage([parent, other], {"usage": usage, "model_usage": {"a": MODEL, "b": MODEL}})
        self.assertEqual(after["session_input_matches"], "timeline")
        self.assertEqual(after["model_total"]["output_tokens"], 640)
        self.assertEqual(report.usage_coverage([parent], {"usage": usage})["session_input_matches"], "neither")
        self.assertIsNone(report.usage_coverage([dict(parent=None, usage={})], {"usage": PARENT})["session_input_matches"])

    def test_transcripts_stay_in_a_disposable_home_and_only_token_counters_survive(self):
        key = "gateway-key-that-must-not-be-kept"
        for enabled in [False, True]:
            homes = []
            keys = []
            def run(args, *, env, stdout, **kwargs):
                homes.append(Path(env["CLAUDE_CONFIG_DIR"]))
                keys.append(env.get("LOCAL_API_KEY"))
                (out/"tracker.json").write_text("comment quoting " + key)
                self.assertEqual("--no-session-persistence" in args, not enabled)
                if enabled:
                    homes[0].mkdir()
                    (homes[0]/"private.jsonl").write_text("private transcript")
                # The key straddles the cut to the last 4000 characters, so it must be removed before the cut.
                terminal = dict(type="result", subtype="success", usage=PARENT, result=key + "b"*3990,
                                modelUsage={"a": dict(MODEL, extra="private metadata")})
                print(json.dumps(terminal), file=stdout, flush=True)
                return waves.subprocess.CompletedProcess(args, 0)

            with self.subTest(enabled=enabled), tempfile.TemporaryDirectory() as temp, \
                    patch.dict(waves.os.environ, {"LOCAL_BASE_URL": "https://gateway.invalid", "LOCAL_API_KEY": key}), \
                    patch("waves.fixture", return_value={"PATH":"/bin"}) as fixture, patch("waves.git", return_value="abc"), \
                    patch("waves.command", side_effect=[[], [{"id":"faff@faff","enabled":True,"installPath":temp}]]), \
                    patch("waves.digest", return_value="verified"), patch("waves.subprocess.run", side_effect=run), \
                    patch("wave_score.score", return_value={}), patch("wave_outcome.outcome", return_value={"pass":True}):
                out = Path(temp)/"out"
                review = {"host": "https://gateway.invalid/v1", "model": "example/review-model", "judge_model": "example/judge-model"}
                self.assertEqual(waves.arm(Path(temp), out, "model", "sequential", review=review, run_metrics=enabled), 0)
                fixture.assert_called_once_with(Path(temp), out, "sequential", review=review)
                self.assertTrue(homes)
                self.assertFalse(homes[0].exists())
                self.assertEqual(keys, [key])
                session = json.loads((out/"session.json").read_text())
                self.assertEqual(session["model_usage"], {"a":MODEL})
                self.assertEqual(session["result"], "[redacted]" + "b"*3990)
                invocation = json.loads((out/"invocation.json").read_text())
                self.assertTrue(invocation["terminal"])
                self.assertEqual(invocation["run_metrics"], enabled)
                self.assertEqual((invocation["review_model"], invocation["judge_model"]), ("example/review-model", "example/judge-model"))
                self.assertEqual((invocation["secret_scrubbed"], invocation["secret_in_git"]), (["tracker.json"], False))
                self.assertEqual((out/"tracker.json").read_text(), "comment quoting [redacted]")
                kept = (out/"session.json").read_text() + (out/"invocation.json").read_text()
                self.assertNotIn(key[-10:], kept)
