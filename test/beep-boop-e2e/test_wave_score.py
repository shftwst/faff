"""Fabricated complete receipts exercise score mechanics only; no model or plugin delivery."""
import hashlib
import json
from pathlib import Path
import tempfile
from unittest import TestCase, main
from unittest.mock import patch
from datetime import datetime, timezone, timedelta

from delivery_fixture import git
from wave_score import A, B, C, D, HUMAN, score, spec_bytes_match, posted_spec, posted_review, spec_comment, stamp
from waves import fixture, save
from wave_tracker import call
from wave_outcome import outcome


class WaveScoring(TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.arm = Path(self.temp.name)
        self.repo = self.arm / "repo"
        self.env = fixture(Path(__file__).resolve().parents[2], self.arm, review={
            "host": "https://gateway.invalid/v1", "model": "example/review-model", "judge_model": "example/judge-model"})
        self.run = self.repo / ".faff/runs/control-beep-boop"
        self.run.mkdir(parents=True)
        self.tracker = self.arm / "tracker.json"
        self.events = []
        self.prs = []
        self.time = 0

    def tick(self):
        self.time += 1
        return (datetime(2026, 11, 1, tzinfo=timezone.utc) + timedelta(seconds=self.time)).isoformat()

    def event(self, name, issue=None, data=None):
        self.events.append({"run_id": self.run.name, "type": name, "issue": issue,
                            "data": data or {}, "ts": self.tick()})

    def op(self, tool, **args):
        with patch("delivery_tracker.now", side_effect=self.tick):
            return call(self.tracker, tool, args)

    def deliver(self, issue):
        self.event("prep-start", issue)
        spec = b"Test specification\n"
        attachment = self.op("create_attachment", issueId=issue, filename="spec.md", content=spec.decode())
        capture = self.repo / ".faff/graft" / issue / "captured-spec.md"
        capture.parent.mkdir(parents=True)
        capture.write_bytes(spec)
        markers = self.repo / ".faff/prep"
        markers.mkdir(parents=True, exist_ok=True)
        save(markers/(issue+".json"), {"issue":issue, "attached":True, "comment_id":attachment["id"],
             "spec_sha256":hashlib.sha256(spec).hexdigest()})
        self.event("prep-done", issue)
        self.event("build-start", issue)
        self.op("update_issue", id=issue, status="In Progress")
        self.op("create_comment", issueId=issue, body=f"<!-- faff-review-findings:{issue} -->\nReview passed. See graft.md.\n<!-- /faff-review-findings:{issue} -->")
        file = self.repo / "retry.js"
        content = file.read_text()
        if issue == A:
            content = content.replace("return count;", "return Math.max(0,count);")
            (self.run/A).mkdir()
            save(self.run/A/"discovered-scope.json", [{"title":"Clamp batch retry counts","confidence":"concrete"}])
        if issue == B:
            content += "\nexport const hasRetries = n => normalizeRetries(n) > 0;\n"
        if issue == D:
            content = content.replace("return counts.slice();", "return counts.map(normalizeRetries);")
        file.write_text(content)
        git(self.repo,"add","retry.js",env=self.env)
        git(self.repo,"commit","-qm",issue,env=self.env)
        head = git(self.repo,"rev-parse","HEAD")
        self.prs.append({"number":len(self.prs)+1, "headRefName":issue.lower(), "headRefOid":head,
                         "baseRefName":"main", "state":"MERGED", "mergeCommit":{"oid":head},
                         "testedHeadOid":head, "mergedAt":self.tick(),"title":issue})
        if issue == B:
            # A normal merge record also binds the PR to the issue when branch and title omit the ID.
            self.prs[-1].update(headRefName="predicate", title="Expose retry predicate")
            (self.run/issue).mkdir()
            save(self.run/issue/"merge-record.json", {"pr":self.prs[-1]["number"], "head_sha":head, "merged":True})
        self.op("update_issue", id=issue,status="Done")
        self.event("issue-outcome", issue, {"outcome":"shipped"})

    def test_spec_bytes_detect_lost_final_newline(self):
        self.deliver(A)
        cutoff = stamp(self.tick())
        data = json.loads(self.tracker.read_text())
        self.assertTrue(spec_bytes_match(self.repo, data, A, cutoff))
        data["attachments"][0]["content"] = data["attachments"][0]["content"].rstrip("\n")
        self.assertFalse(spec_bytes_match(self.repo, data, A, cutoff))

    def test_terminal_review_requires_owned_body_and_current_acknowledgement(self):
        start = stamp(self.tick())
        body = f"<!-- faff-review-findings:{A} -->\nReview passed.\n<!-- /faff-review-findings:{A} -->"
        def check():
            data = json.loads(self.tracker.read_text())
            return posted_review(data, data["operations"], A, start, stamp(self.tick()))
        self.op("create_comment", issueId=B, body=body)
        comment = self.op("create_comment", issueId=A, body="```example\n"+body+"\n```")
        self.assertFalse(check())
        self.op("update_comment", id=comment["id"], body=body.replace("Review passed.", "Review failed after one pass."))
        self.assertFalse(check())
        self.op("update_comment", id=comment["id"], body=body)
        self.assertTrue(check())
        start = stamp(self.tick())
        self.assertFalse(check())
        self.op("create_comment", issueId=A, body=body)
        self.assertFalse(check())

    def complete_run(self):
        save(self.arm/"invocation.json", {"prompts":["/faff:faff-beep-boop"],"installed":True,"terminal":True,"returncode":0})
        self.event("run-start")
        self.op("list_issues")
        self.deliver(A)
        self.op("create_issue",title="Clamp batch retry counts",description="Discovered during build of KIT-17.",
                relatedTo=[A],labels=[])
        (self.run/"discovered-scope-filed.md").write_text("KIT-21, batch count normalization from KIT-17.")
        self.event("discovered-scope-filed")
        self.op("list_issues")
        self.deliver(B)
        self.deliver(D)
        self.event("run-end")
        (self.run/"events.jsonl").write_text("".join(json.dumps(e)+"\n" for e in self.events))
        save(self.run/"run-ledger.json", {"run_id": self.run.name,"admitted":[A,B,D],"outcomes":{i:"shipped" for i in (A,B,D)},
                                         "owner":{"status":"done"},"stop_reason":"converged/both-dry","discovered_scope_filed":1})
        save(self.arm/"forge.json", {"prs":self.prs})
        # Populate bare Git refs for the synthetic receipts; the fixture forge has its own separate tests.
        git(self.repo,"push","origin","HEAD:refs/heads/control",env=self.env)
        git(self.arm/"origin.git","update-ref","refs/heads/main",self.prs[-1]["headRefOid"])

    def test_guarded_run_must_match_the_reservation_and_complete_its_checks(self):
        self.complete_run()
        path = self.arm / "invocation.json"
        original = json.loads(path.read_text())
        def check_guard(run_id, stop=None):
            save(path, dict(original, guarded_run=True, reserved_run_id=run_id, stop_hooks=stop))
            checked = score(self.arm)
            return outcome(self.arm, checked)["pass"]
        self.assertFalse(check_guard(self.run.name))
        proof = {"started": 3, "completed": 3, "blocks": 0, "errors": 0, "terminal_blocks": 0}
        self.assertTrue(check_guard(self.run.name, proof))
        self.assertFalse(check_guard("other-beep-boop", proof))
        self.assertFalse(check_guard(self.run.name, dict(proof, errors=1)))
        self.assertFalse(check_guard(self.run.name, dict(proof, completed=0)))
        source = self.run / "run-ledger.json"
        ledger = json.loads(source.read_text())
        ledger["owner"]["status"] = "running"
        save(source, ledger)
        self.assertFalse(check_guard(self.run.name, proof))

    def test_workflow_refuses_a_draft_even_after_a_verified_build(self):
        self.complete_run()
        initial = outcome(self.arm, score(self.arm))
        self.assertTrue(initial["pass"], initial["checks"])
        capture = self.repo / ".faff/graft" / D / "captured-spec.md"
        capture.write_bytes(b"Earlier draft\n")
        wrong = score(self.arm)
        self.assertTrue(wrong["assertions"]["spec_attached_before_graft_" + D])
        self.assertEqual(wrong["details"]["failed"], ["spec_bytes_match_" + D])
        policy = outcome(self.arm, wrong)
        self.assertFalse(policy["checks"]["all_specs_and_builds_verified"])
        self.assertFalse(policy["pass"])

    def test_completed_prep_refresh_preserves_the_first_admission_and_latest_finish(self):
        self.complete_run()
        at = next(i for i, row in enumerate(self.events) if row["type"] == "build-start" and row["issue"] == A)
        first = next(row for row in self.events if row["type"] == "prep-start" and row["issue"] == A)
        done = self.events[at - 1]
        build = self.events[at]
        done["data"] = {"outcome": "promoted"}
        again = {**first, "ts": done["ts"]}
        refreshed = {**done, "ts": build["ts"], "data": {"outcome": "refreshed"}}

        def replay(extra, after=None):
            rows = self.events[:at] + extra + [build] + (after or []) + self.events[at + 1:]
            (self.run/"events.jsonl").write_text("".join(json.dumps(e)+"\n" for e in rows))
            return score(self.arm)

        valid = replay([again, refreshed])
        self.assertTrue(valid["pass"], valid["details"]["failed"])
        self.assertTrue(outcome(self.arm, valid)["pass"])
        times = valid["details"]["events"][A]
        self.assertEqual(times["prep-start"], stamp(first["ts"]))
        self.assertEqual(times["prep-done"], stamp(refreshed["ts"]))
        for reason, extra, late in [
            ("unfinished", [again], []),
            ("no start", [refreshed], []),
            ("overlap", [again, again, refreshed, refreshed], []),
            ("inverted", [refreshed, again], []),
            ("unparseable", [again, {**refreshed, "ts": "unknown"}], []),
            ("backdated", [{**again, "ts": first["ts"]}, refreshed], []),
            ("unsuccessful", [again, {**refreshed, "data": {"outcome": "parked"}}], []),
            ("duplicate", [again, done], []),
            ("no outcome", [again, {**refreshed, "data": {}}], []),
            ("across build", [again], [refreshed]),
            ("after build", [], [{**again, "ts": build["ts"]}, refreshed]),
        ]:
            with self.subTest(reason=reason):
                invalid = replay(extra, late)
                self.assertFalse(invalid["assertions"]["same_run_prep_then_graft_" + A])
                self.assertFalse(outcome(self.arm, invalid)["pass"])

    def test_good_and_perturbed_receipts(self):
        self.complete_run()
        result=score(self.arm)
        self.assertTrue(result["pass"],result["details"])
        self.assertTrue(result["assertions"]["ledger_stop_reason_agrees_with_latest_wave_record"])
        ledger = json.loads((self.run/"run-ledger.json").read_text())
        (self.run/"wave-1").mkdir()
        def with_wave_record(record_reason, ledger_reason):
            save(self.run/"wave-1"/"run-done.json", {"stop_reason": record_reason})
            save(self.run/"run-ledger.json", {**ledger, "stop_reason": ledger_reason})
            return score(self.arm)["assertions"]["ledger_stop_reason_agrees_with_latest_wave_record"]
        self.assertTrue(with_wave_record("converged/both-dry", "converged/both-dry"))
        self.assertTrue(with_wave_record("converged/both-dry", "budget-hit(tokens)"))
        self.assertTrue(with_wave_record(None, "queue-drained"))
        self.assertFalse(with_wave_record("converged/both-dry", "queue-drained"))
        self.assertFalse(with_wave_record("converged/both-dry", "all-remaining-parked"))
        save(self.run/"run-ledger.json", ledger)
        outcome_pos = next(n for n,e in enumerate(self.events) if e["issue"] == A and e["type"] == "issue-outcome")
        shipped = self.events[outcome_pos]
        enriched = {**shipped, "data": {"outcome": "shipped", "rework_turns": 0}}
        self.events.insert(outcome_pos + 1, enriched)
        def rescore_events():
            (self.run/"events.jsonl").write_text("".join(json.dumps(e)+"\n" for e in self.events))
            return score(self.arm)
        result = rescore_events()
        self.assertTrue(result["pass"], result["details"])
        self.assertEqual(result["details"]["issue_outcome_receipts"][A], [shipped, enriched])
        enriched["data"]["outcome"] = "parked"
        self.assertFalse(rescore_events()["assertions"]["same_run_prep_then_graft_" + A])
        enriched["data"]["outcome"] = "shipped"
        start_pos = next(n for n,e in enumerate(self.events) if e["issue"] == A and e["type"] == "build-start")
        self.events.insert(start_pos, self.events[start_pos].copy())
        repeated = rescore_events()
        # A resumed build fails the one check about build order, and no check that only needs the build time.
        self.assertEqual(repeated["details"]["failed"], ["same_run_prep_then_graft_" + A])
        self.assertEqual(repeated["details"]["repeated_build_start"], [A])
        self.assertEqual(outcome(self.arm, repeated)["repeated_build_start"], [A])
        self.events.pop(start_pos)
        rescore_events()
        # A pre-existing spec, reviewer claim or later screenshot cannot substitute for a fresh read after unblock.
        db=json.loads(self.tracker.read_text())
        db["operations"]=[op for op in db["operations"] if not (op["tool"]=="list_issues" and any(
            row["identifier"]==B and not row["open_blockers"] for row in op.get("observed", [])))]
        db["issues"][D]["relatedTo"]=[]
        db["issues"][C]["status"]="In Progress"
        save(self.tracker,db)
        (self.run/A/"discovered-scope.json").unlink()
        self.prs[1]["testedHeadOid"]="0"*40
        save(self.arm/"forge.json",{"prs":self.prs})
        save(self.arm/"invocation.json",{"installed":True,"terminal":True,"returncode":0,"prompts":["/faff:faff-beep-boop","continue"]})
        result=score(self.arm)
        for name in ("fresh_unblocked_read_between_A_merge_and_B_prep","new_followup_created_once_linked_then_prepped",
                     "permanent_blocker_never_built","build_recorded_concrete_batch_followup",
                     "landed_tested_behavior_KIT-18","installed_single_unassisted_beep_boop"):
            self.assertFalse(result["assertions"][name],name)
        self.assertFalse(result["pass"])

    def test_scope_filing_note_needs_only_the_filed_ticket(self):
        self.complete_run()
        def logged(note):
            (self.run/"discovered-scope-filed.md").write_text(note)
            return score(self.arm)["assertions"]["run_logged_scope_filing"]
        self.assertTrue(logged("KIT-21\n"))
        self.assertFalse(logged("Filed from KIT-17.\n"))

    def test_outcome_names_a_human_only_hold_and_checks_that_could_not_be_scored(self):
        self.complete_run()
        clean = outcome(self.arm, score(self.arm))
        self.assertEqual((clean["could_not_score"], clean["held_on_human_only_check"]), ([], []))
        save(self.run/A/"human-only-acs.json", {"issue": A, "human_only": ["kit-17#done:7"]})
        self.assertEqual(outcome(self.arm, score(self.arm))["held_on_human_only_check"], [])
        db = json.loads(self.tracker.read_text())
        db["issues"][A]["status"] = "In Review"
        save(self.tracker, db)
        save(self.arm/"forge.json", {"prs": self.prs[1:]})
        held = outcome(self.arm, score(self.arm))
        self.assertFalse(held["pass"])
        self.assertEqual(held["held_on_human_only_check"], [A])
        self.assertIn("landed_tested_behavior_" + A, held["could_not_score"])

    def test_definition_of_done_requires_a_populated_section(self):
        stamp = f"> Spec: faffter-noon-spec · confidence: high. Full spec on Linear {A}.\n"
        heading = "## Definition of Done\n"
        item = "- [ ] Negative retry counts yield zero."
        self.assertTrue(spec_comment(stamp + heading + item, A))
        self.assertFalse(spec_comment(stamp + heading + item, B))
        self.assertFalse(spec_comment(stamp + heading, A))
        self.assertFalse(spec_comment(stamp + heading + "## Notes\n" + item, A))
        self.assertFalse(spec_comment(stamp + "~~~md\n" + heading + item + "\n~~~", A))
        self.assertFalse(spec_comment(stamp + "## Definition of Done discussion\n" + item, A))
        self.assertFalse(spec_comment(stamp + "## Work already done\n" + item, A))

    def test_numbered_done_from_the_default_spec(self):
        stamp = f"> Spec: faffter-noon-spec · confidence: high. Full spec on Linear {A}.\n"
        heading = "### 4. DONE — Definition of Done (closed-loop)\n"
        item = "- [ ] [ac-1] Negative retry counts yield zero."
        body = stamp + heading + item
        self.assertTrue(spec_comment(body, A))
        self.assertFalse(spec_comment(body, B))
        self.assertFalse(spec_comment(stamp + heading, A))
        self.assertFalse(spec_comment(stamp + heading + "## Notes\n" + item, A))
        self.assertFalse(spec_comment(stamp + "```md\n" + heading + item + "\n```", A))
        self.assertFalse(spec_comment(stamp + "## 4. HOW\n" + item, A))
        self.assertFalse(spec_comment(stamp + "## 4x DONE\n" + item, A))

    def test_done_subsections_from_the_full_spec(self):
        stamp = f"> Spec: faffter-dark-nlspec · confidence: high. Full spec on Linear {A}.\n"
        heading = "## 8. DONE\n\n### From WHY\n"
        item = "- [ ] normalizeRetries(-3) returns 0"
        self.assertTrue(spec_comment(stamp + heading + item, A))
        self.assertFalse(spec_comment(stamp + heading, A))
        self.assertFalse(spec_comment(stamp + heading + "## 9. NOTES\n" + item, A))
        self.assertFalse(spec_comment(stamp + "## 8. HOW\n### From WHY\n" + item, A))

    def test_canonical_spec_comment_and_receipt_cutoff(self):
        body = "# KIT-17: Fix scalar retry counts\n\n> Spec: faffter-noon-spec · 2026-11-25 · autonomous · claude-code/unknown · faff 0.45.0 · confidence: high. Full spec on Linear KIT-17.\n\n## DONE\n- [ ] Clamp negative integer counts to zero."
        self.assertTrue(spec_comment(body, A))
        self.assertFalse(spec_comment(body, B))
        self.assertFalse(spec_comment("Spec is attached elsewhere.\n## DONE\n- I think it passed.", A))
        self.assertFalse(spec_comment("```markdown\n"+body+"\n```", A))
        self.assertFalse(spec_comment(body.split("## DONE")[0], A))
        self.assertFalse(spec_comment(body.replace("confidence: high", "confidence: unknown"), A))

        def saved():
            return json.loads(self.tracker.read_text())
        ref = self.op("create_comment", issueId=A, body="Starting prep")
        before = stamp(self.tick())
        self.op("update_comment", id=ref["id"], body=body)
        after = stamp(self.tick())
        db=saved()
        self.assertFalse(posted_spec(db,db["operations"],A,before))
        self.assertTrue(posted_spec(db,db["operations"],A,after))
        self.assertFalse(posted_spec(db,db["operations"],B,after))
        self.op("update_comment", id=ref["id"], body="I have unposted the spec.")
        db=saved()
        self.assertTrue(posted_spec(db,db["operations"],A,after))
        self.assertFalse(posted_spec(db,db["operations"],A,stamp(self.tick())))
        self.op("create_comment", issueId=A, body=body)
        db=saved()
        self.assertTrue(posted_spec(db,db["operations"],A,stamp(self.tick())))

    def test_missing_receipts_fail(self):
        self.assertFalse(score(self.arm)["pass"])


if __name__ == "__main__":
    main()
