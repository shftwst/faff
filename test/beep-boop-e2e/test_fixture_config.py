import subprocess
import tempfile
import unittest
from pathlib import Path

import waves

CLI = Path(__file__).resolve().parents[2]/"plugin/skills/faff/bin/faff"


def resolved(mode):
    """Every pinned slot as the faff CLI resolves it from the fixture's config."""
    with tempfile.TemporaryDirectory() as d:
        root = Path(d)
        subprocess.run(["git", "init", "-q"], cwd=root, check=True)
        (root/".faff").mkdir()
        (root/".faff/config.yaml").write_text(waves.config_text(mode))
        return {slot: subprocess.run(["node", str(CLI), "config", "get", "slots."+slot], cwd=root,
                                     capture_output=True, text=True, check=True).stdout.strip()
                for slot in waves.SLOTS}


class FixtureConfig(unittest.TestCase):
    def test_sequential_runs_the_pinned_skills(self):
        self.assertEqual(resolved("sequential"), waves.SLOTS)
        self.assertNotIn("concurrency_max", waves.config_text("sequential"))

    def test_parallel_keeps_the_pins_and_runs_the_parallel_executor(self):
        self.assertEqual(resolved("parallel"), dict(waves.SLOTS, concurrency="faffter-dark-concurrency-parallel"))
        self.assertIn("\nconcurrency_max: 3\n", waves.config_text("parallel"))

    def test_config_has_one_slots_block(self):
        for mode in ("sequential", "parallel"):
            self.assertEqual(waves.config_text(mode).count("slots:"), 1)


if __name__ == "__main__":
    unittest.main()
