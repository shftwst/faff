import json
import tempfile
import unittest
from pathlib import Path
from response_timeline import Timeline


class Capture(unittest.TestCase):
    def test_split_records_share_identity_and_exclude_text(self):
        with tempfile.TemporaryDirectory() as tmp:
            raw, target = (Path(tmp)/f for f in ("stream", "timeline"))
            raw.touch()
            with Timeline(raw, target):
                with raw.open("w") as out:
                    for block in [{"type":"text","text":"private"},
                                  {"type":"tool_use","name":"Bash","id":"t","input":{"command":"private KIT-17 heartbeat"}}]:
                        print(json.dumps({"type":"assistant","parent_tool_use_id":"agent1",
                                          "message":{"id":"response1","content":[block],"usage":{"output_tokens":12}}}),file=out)
            rows = list(map(json.loads,target.read_text().splitlines()))
            self.assertEqual([r["response"] for r in rows], ["response1"]*2)
            self.assertEqual(rows[1]["tools"][0]["issues"], ["KIT-17"])
            self.assertNotIn("private",target.read_text())

    def test_complete_records_appended_between_last_read_and_stop_are_consumed(self):
        with tempfile.TemporaryDirectory() as tmp:
            raw, target = (Path(tmp)/f for f in ("stream", "timeline"))
            raw.write_bytes(b"")
            timeline = Timeline(raw, target)
            stopped = timeline.stop.is_set

            def finish():
                if not stopped():
                    with raw.open("a") as out:
                        for response in ("last", "final"):
                            print(json.dumps({"type": "assistant", "message": {"id": response, "content": []}}), file=out)
                        out.write('{"incomplete":')
                    timeline.stop.set()
                return True

            timeline.stop.is_set = finish
            timeline.observe()
            rows = [json.loads(s) for s in target.read_text().splitlines()]
            self.assertEqual([r["response"] for r in rows], ["last", "final"])
