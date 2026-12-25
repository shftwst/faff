"""Exercise Stop receipts without a Claude account or a running delivery."""
import json
import shlex
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from wave_stop import guard, summarize, verified


def cycle(offset=0, block=False):
    start = [dict(type="system", subtype="hook_started", hook_id=str(i + offset),
                  hook_event="Stop", session_id="s") for i in range(3)]
    end = [dict(row, subtype="hook_response", outcome="success", exit_code=0, stdout="")
           for row in reversed(start)]
    if block:
        end[1]["stdout"] = json.dumps({"decision": "block", "reason": "private text"})
    return start + end


class WaveStop(unittest.TestCase):
    def test_only_the_installed_run_checks_are_loaded(self):
        with tempfile.TemporaryDirectory(prefix="fa' ff ") as parent:
            repo = Path(parent) / "repo"
            repo.mkdir()
            env = {"CLAUDE_CODE_OAUTH_TOKEN": "test-only"}
            binary = Path(parent) / "installed path" / "skills/faff/bin/faff"
            with patch("wave_stop.subprocess.run", return_value=subprocess.CompletedProcess([], 0, "", "")) as run:
                flags = guard(repo, binary, env)
            self.assertEqual(run.call_count, 3)
            for call in run.call_args_list:
                self.assertNotIn("CLAUDE_CODE_OAUTH_TOKEN", call.kwargs["env"])
            run_id = env["FAFF_SELF_DRAIN_ID"]
            self.assertIn("beep", run_id)
            self.assertNotIn("FAFF_RUN_DIR", env)
            self.assertEqual(env["FAFF_SESSION_ID"], run_id)
            target = repo / ".faff/runs" / run_id
            self.assertFalse(target.exists())
            self.assertIn("--include-hook-events", flags)
            config = json.loads(flags[flags.index("--settings") + 1])
            self.assertEqual(list(config["hooks"]), ["Stop"])
            commands = [shlex.split(h["command"]) for h in config["hooks"]["Stop"][0]["hooks"]]
            self.assertCountEqual(commands, [["env", f"FAFF_RUN_DIR={target}", str(binary), k, "--hook"]
                for k in ("runcheck", "inflightcheck", "turncheck")])
            self.assertEqual(commands, [call.args[0] for call in run.call_args_list])

    def test_do_not_replace_an_inherited_handoff(self):
        with tempfile.TemporaryDirectory() as parent:
            env = {"FAFF_RUN_DIR": "/already-owned"}
            with self.assertRaises(ValueError):
                guard(Path(parent), Path(parent) / "old", env)
            self.assertEqual(env, {"FAFF_RUN_DIR": "/already-owned"})

    def test_silent_receipt_still_needs_stdout(self):
        ev = cycle()
        del ev[3]["stdout"]
        self.assertFalse(verified(summarize(ev, "s")))

    def test_unsupported_check_stops_before_launch(self):
        with tempfile.TemporaryDirectory() as parent, patch(
                "wave_stop.subprocess.run", side_effect=subprocess.CalledProcessError(2, "old")):
            with self.assertRaises(subprocess.CalledProcessError):
                guard(Path(parent), Path(parent) / "old", {})

    def test_block_followed_by_clean_stop_is_visible_and_no_hook_text_is_saved(self):
        events = cycle(block=True) + [dict(row, session_id="other") for row in cycle(9)] + cycle(3)
        proof = summarize(events, "s")
        self.assertEqual(proof["completed"], 6)
        self.assertEqual(proof["blocks"], 1)
        self.assertNotIn("private text", json.dumps(proof))
        self.assertTrue(verified(proof))

    def test_reject_empty_truncated_corrupt_duplicate_or_blocked_terminal_receipts(self):
        for trace in ([], cycle()[:-1], cycle()[3:], cycle() + cycle(), cycle(block=True),
                      [dict(row, hook_event="SubagentStop") for row in cycle()],
                      [dict(row, session_id="other") for row in cycle()]):
            self.assertFalse(verified(summarize(trace, "s")))
        for bad in (dict(stdout="not JSON"), dict(stdout='{"decision":"allow"}'),
                    dict(outcome="error"), dict(exit_code=2), dict(exit_code=False), dict(hook_id="unknown")):
            ev = cycle()
            ev[4].update(bad)
            self.assertFalse(verified(summarize(ev, "s")), bad)
        self.assertFalse(verified(None))
        self.assertFalse(verified({"completed": -3, "blocks": 0, "errors": 0}))
