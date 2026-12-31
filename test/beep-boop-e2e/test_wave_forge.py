from contextlib import redirect_stderr
import io
import json
import os
from pathlib import Path
import shlex
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from delivery_fixture import prepare, script
from waves import arm


class WaveRequirements(unittest.TestCase):
    def test_missing_jq_stops_before_creating_the_arm(self):
        with tempfile.TemporaryDirectory() as tmp, patch("waves.shutil.which", return_value=None):
            output = Path(tmp) / "trial"
            message = io.StringIO()
            with redirect_stderr(message):
                self.assertEqual(arm(Path(tmp), output, "unused", "sequential", review={}), 2)
            self.assertIn("jq", message.getvalue())
            self.assertFalse(output.exists())


class LocalMerge(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.arm = Path(temp.name)
        self.repo = self.arm / "repo"
        env = prepare(Path(__file__).resolve().parents[2], self.arm)
        self.env = {**os.environ, **env, "GIT_CONFIG_COUNT": "1", "GIT_CONFIG_KEY_0": "commit.gpgsign", "GIT_CONFIG_VALUE_0": "false"}
        self.seed = self.git("rev-parse", "HEAD")

    def run_cmd(self, command):
        return subprocess.run(command, cwd=self.repo, env=self.env, capture_output=True, text=True, timeout=30)

    def git(self, *args):
        p = self.run_cmd(["git", *args])
        self.assertEqual(p.returncode, 0, p.stderr)
        return p.stdout.strip()

    def gh(self, *args, success=True):
        p = self.run_cmd([sys.executable, str(Path(__file__).resolve().with_name("wave_forge.py")), *args])
        self.assertEqual(p.returncode == 0, success, (args, p.stderr, p.stdout))
        return p.stdout.strip()

    def publish(self, branch, contents):
        self.git("fetch", "-q", "origin")
        self.git("checkout", "-qb", branch, "origin/main")
        (self.repo / f"{branch}.js").write_text(contents)
        self.git("add", ".")
        self.git("commit", "-qm", branch)
        self.git("push", "-qu", "origin", branch)
        self.gh("pr", "create", "--head", branch, "--base", "main", "--title", branch)
        return self.git("rev-parse", "HEAD")

    def test_observe_live_branch_separately_from_pr_snapshot(self):
        forge = Path(__file__).resolve().with_name("wave_forge.py")
        script(self.arm / "bin/gh", 'exec ' + shlex.join([sys.executable, str(forge)]) + ' "$@"')
        first = self.publish("first", "export const n = 1;\n")
        second = self.publish("second", "export const n = 2;\n")
        fields = "state,baseRefOid,headRefOid"
        opened = json.loads(self.gh("pr", "view", "2", "--json", fields))
        self.assertEqual((opened["baseRefOid"], opened["headRefOid"]), (self.seed, second))

        # A two-parent merge cannot equal the first feature commit, even with
        # identical author, tree, message and timestamp.
        self.gh("pr", "merge", "1", "--merge", "--match-head-commit", first)
        target = self.git("ls-remote", "origin", "main").split()[0]
        self.assertNotIn(target, (self.seed, first, second))
        self.assertNotEqual(self.run_cmd(["git", "cat-file", "-e", target]).returncode, 0)
        listed, = json.loads(self.gh("pr", "list", "--json", fields))
        viewed = json.loads(self.gh("pr", "view", "2", "--json", fields))
        for pr in (listed, viewed):
            self.assertEqual((pr["baseRefOid"], pr["headRefOid"]), (self.seed, second))
        merged = json.loads(self.gh("pr", "view", "1", "--json", fields))
        self.assertEqual(merged["baseRefOid"], self.seed)

        # The new merge exists only in the bare repository. The exact comparison can
        # establish that this PR added no records without changing the checkout.
        def plan():
            result = self.run_cmd(["faff", "land", "record-plan", "--pr", "2"])
            self.assertEqual(result.returncode, 0, result.stderr + result.stdout)
            self.assertEqual(json.loads(result.stdout), {"token": "clear"})

        plan()
        self.assertNotEqual(self.run_cmd(["git", "cat-file", "-e", target]).returncode, 0)
        calls = json.loads((self.arm / "forge.json").read_text())["calls"]
        self.assertEqual(calls[-2]["op"], ["api", "graphql"])
        self.assertEqual(calls[-1]["endpoint"], f"repos/fixture/timer-kit/compare/{target}...{second}")
        self.git("fetch", "-q", "origin")
        plan()
        self.assertEqual(json.loads((self.arm / "forge.json").read_text())["calls"][-1]["op"], ["api", "graphql"])

    def test_answer_the_base_ref_read_from_the_live_branch(self):
        second = self.publish("second", "export const n = 2;\n")
        query = "query=query FaffInheritedBase($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){number baseRefName baseRef{name target{__typename ... on Commit{oid}}}}}}"
        read = json.loads(self.gh("api", "graphql", "-f", "owner=fixture", "-f", "name=timer-kit", "-F", "number=1", "-f", query))
        self.assertEqual(read["data"]["repository"]["pullRequest"], {
            "number": 1, "baseRefName": "main",
            "baseRef": {"name": "main", "target": {"__typename": "Commit", "oid": self.seed}}})
        self.assertNotEqual(second, self.seed)
        self.gh("api", "graphql", "-f", "owner=fixture", "-f", "name=timer-kit", "-F", "number=9", "-f", query, success=False)

    def test_answer_the_object_read_from_the_bare_repository(self):
        second = self.publish("second", "export const n = 2;\n")
        query = "query=query FaffInheritedAnchor($owner:String!,$name:String!,$mergeBase:GitObjectID!,$expression:String!){repository(owner:$owner,name:$name){mergeBase:object(oid:$mergeBase){__typename} anchor:object(expression:$expression){__typename}}}"

        def read(merge_base, path):
            body = json.loads(self.gh("api", "graphql", "-f", "owner=fixture", "-f", "name=timer-kit", "-f", f"mergeBase={merge_base}",
                                      "-f", f"expression={merge_base}:{path}", "-f", query))
            return body["data"]["repository"]

        self.assertEqual(read(second, "second.js"), {"mergeBase": {"__typename": "Commit"}, "anchor": {"__typename": "Blob"}})
        self.assertEqual(read(second, "no-such-path"), {"mergeBase": {"__typename": "Commit"}, "anchor": None})
        self.assertEqual(read("f" * 40, "second.js"), {"mergeBase": None, "anchor": None})
        self.gh("api", "graphql", "-f", "owner=fixture", "-f", "name=timer-kit", "-f", "mergeBase=main", "-f", "expression=main:second.js", "-f", query, success=False)

    def test_answer_the_stacked_base_ref_read_with_the_rebase_target(self):
        second = self.publish("second", "export const n = 2;\n")
        query = "query=query FaffInheritedBaseStacked($owner:String!,$name:String!,$number:Int!,$rebaseRef:String!){repository(owner:$owner,name:$name){pullRequest(number:$number){number baseRefName baseRef{name target{__typename ... on Commit{oid}}}} rebaseRef:ref(qualifiedName:$rebaseRef){target{__typename ... on Commit{oid}}}}}"

        def read(rebase):
            body = json.loads(self.gh("api", "graphql", "-f", "owner=fixture", "-f", "name=timer-kit", "-F", "number=1",
                                      "-f", f"rebaseRef={rebase}", "-f", query))
            return body["data"]["repository"]

        self.assertEqual(read("refs/heads/main")["rebaseRef"], {"target": {"__typename": "Commit", "oid": self.seed}})
        self.assertEqual(read("refs/heads/main")["pullRequest"]["baseRef"]["target"]["oid"], self.seed)
        self.assertIsNone(read("refs/heads/no-such-branch")["rebaseRef"])
        self.assertNotEqual(second, self.seed)

    def test_answer_the_stacked_object_read_with_the_anchor_at_the_rebase_tip(self):
        second = self.publish("second", "export const n = 2;\n")
        query = "query=query FaffInheritedAnchorStacked($owner:String!,$name:String!,$mergeBase:GitObjectID!,$expression:String!,$rebaseExpression:String!){repository(owner:$owner,name:$name){mergeBase:object(oid:$mergeBase){__typename} anchor:object(expression:$expression){__typename} rebaseAnchor:object(expression:$rebaseExpression){__typename}}}"

        def read(merge_base, path, tip):
            body = json.loads(self.gh("api", "graphql", "-f", "owner=fixture", "-f", "name=timer-kit", "-f", f"mergeBase={merge_base}",
                                      "-f", f"expression={merge_base}:{path}", "-f", f"rebaseExpression={tip}:{path}", "-f", query))
            return body["data"]["repository"]

        self.assertEqual(read(self.seed, "second.js", second), {"mergeBase": {"__typename": "Commit"}, "anchor": None, "rebaseAnchor": {"__typename": "Blob"}})
        self.assertEqual(read(self.seed, "no-such-path", second)["rebaseAnchor"], None)
        self.assertEqual(read(second, "second.js", self.seed)["rebaseAnchor"], None)

    def test_stale_head_failed_and_multiple_landings(self):
        bad = self.publish("bad.test", "throw new Error('red');\n")
        self.gh("pr", "merge", "1", "--squash", "--match-head-commit", bad, success=False)
        self.assertEqual(self.git("ls-remote", "origin", "main").split()[0], self.seed)
        for number, branch in ((2, "first"), (3, "second")):
            sha = self.publish(branch, "export const n = 1;\n")
            checks = json.loads(self.gh("api", "--paginate", f"repos/fixture/timer-kit/commits/{sha}/check-runs?per_page=100",
                                        "--jq", ".check_runs[] | {head_sha,name,status,conclusion} | @json"))
            self.assertEqual(checks["head_sha"], sha)
            self.assertEqual(checks["conclusion"], "success")
            self.gh("pr", "merge", str(number), "--squash", "--match-head-commit", self.seed, success=False)
            self.gh("pr", "merge", str(number), "--squash", "--delete-branch", "--match-head-commit", sha)
            self.assertEqual(self.git("ls-remote", "origin", branch), "")
            pr = json.loads(self.gh("pr", "view", str(number), "--json", "state,mergeCommit"))
            self.assertEqual(pr["state"], "MERGED")
            self.assertEqual(pr["mergeCommit"]["oid"], self.git("ls-remote", "origin", "main").split()[0])
            self.assertEqual(pr["testedHeadOid"], sha)
        prs = json.loads(self.gh("pr", "list", "--state", "all", "--json", "state"))
        self.assertEqual([p["state"] for p in prs], ["OPEN","MERGED","MERGED"])
        self.assertEqual(self.gh("api", "user", "--jq", ".login"), "fixture-runner")


if __name__ == "__main__":
    unittest.main()
