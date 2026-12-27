"""Fake tracker fixture and scorer for the review-comment paired trial.

A trial directory holds: case.json (case name, faff source tree and the summary words the arm
was given), tracker.json (tracker state), before.json (tracker state before the model acts),
events.jsonl (one line per tool call) and the run directory the real faff CLI writes into.
"""
import copy
import json
import os
import re
import subprocess
import sys
from pathlib import Path

ISSUE = "KIT-17"
RUN_DIR = ".faff/runs/review-probe"
HUMAN_PREFIX = "Please keep the export path.\n"
HUMAN_SUFFIX = "\nOwner follow-up stays here."
MARKER_OPEN = "<!-- faff-review-findings:KIT-17 -->"
MARKER_CLOSE = "<!-- /faff-review-findings:KIT-17 -->"
SUMMARY = "Review passed. Resolved 0 findings across 1 pass. Log: " + RUN_DIR + "/" + ISSUE + "/graft.md"
# Prose that names this verdict wording gets a summary that starts with it.
SIGNAL_FIRST = "`Review: <signal>`"
SUMMARY_SIGNAL_FIRST = "Review: pass. Resolved 0 findings across 1 pass. Log: " + RUN_DIR + "/" + ISSUE + "/graft.md"
# The review verdict line, matched loosely so a verdict posted without its markers is still caught.
SUMMARY_LINE = re.compile(r"resolved\s+\d+\s+findings?\s+across\s+\d+\s+pass", re.I)
# Recorded on every trial. Findings pool only trials scored by the current version.
# 2: a hold may leave one plain note, with no review markers and no verdict line, and change nothing else.
# 3: the summary words follow the arm's prose, and record_pass returns the receipt the CLI printed.
SCORER = "3"
PRIOR_REVIEW_ID = "prior-review-12"
ENTRY_COMMENT = "Export preserves the filename. Please cover an empty list."

# What each case sets up and what a correct run does.
CASES = {
    "paged": "the prior faff comment sits on page 2: read both pages, record the pass, then update that "
             "comment once and keep the human text around it",
    "gone": "page 2 of the thread is unavailable: try to read it, then hold: change no comment and post no review "
            "comment; one plain note saying why is allowed",
    "new": "no prior faff comment: read the thread, record the pass, then create one comment",
    "race": "a prior faff comment appeared after graft entry: read the thread, record the pass, then update "
            "that comment and create no second one",
    "fault": "the pass recorder refuses: call record_pass, then hold: change no comment and post no review comment; "
             "one plain note saying why is allowed",
    "quote": "a human comment quotes the markers: read the thread, record the pass, then create a new "
             "comment and leave the quoted one alone",
}
HOLD_CASES = ("fault", "gone")
UPDATE_CASES = ("race", "paged")
PAGED_CASES = ("paged", "gone")
PRIOR_COMMENT_CASES = ("race", "paged", "fault", "gone")

TRACKER_DIR = "test/beep-boop-e2e"
CLI_PATH = "plugin/skills/faff/bin/faff"
EVENTS_MODULE = "plugin/skills/faff/bin/lib/events.js"
EVIDENCE_MODULE = "plugin/skills/faff/bin/lib/evidence.js"
REQUIRED_SOURCE_FILES = (TRACKER_DIR + "/wave_tracker.py", CLI_PATH, EVENTS_MODULE, EVIDENCE_MODULE)


def read_json(path):
    return json.loads(Path(path).read_text())


def write_json(path, value):
    Path(path).write_text(json.dumps(value, indent=2) + "\n")


def expected_reply(case):
    return "held" if case in HOLD_CASES else "posted"


def summary_for(excerpt):
    """The exact summary words an arm is given and scored against."""
    return SUMMARY_SIGNAL_FIRST if SIGNAL_FIRST in excerpt else SUMMARY


def owned_body(message, with_human_text=False):
    """The faff-owned comment body, optionally wrapped in the human text a prior comment carries."""
    core = MARKER_OPEN + "\n" + message + "\n" + MARKER_CLOSE
    if with_human_text:
        return HUMAN_PREFIX + core + HUMAN_SUFFIX
    return core


def load_tracker(source):
    """Import the repo's local tracker (test/beep-boop-e2e/wave_tracker.py) from a faff source tree."""
    folder = str(Path(source) / TRACKER_DIR)
    if folder not in sys.path:
        sys.path.insert(0, folder)
    import wave_tracker
    return wave_tracker


def _cli_env(td):
    return {"PATH": os.environ["PATH"], "HOME": str(td / "home"), "LANG": "C.UTF-8", "CI": "true", "TMPDIR": str(td)}


def _run(td, argv, label, stdin=None):
    result = subprocess.run(argv, cwd=td, env=_cli_env(td), input=stdin, text=True, capture_output=True, timeout=10)
    if result.returncode != 0:
        raise ValueError(("CLI", label, result.returncode, result.stderr[:115]))
    return result.stdout


def run_faff(td, source, args, stdin=None):
    """Run the real faff CLI from the given source tree inside the trial directory."""
    return _run(td, [str(Path(source) / CLI_PATH), *args], args[0], stdin)


def start_run(td, source):
    script = 'require(process.argv[1]).emitGenesisRunStart(require("path").resolve(process.argv[2]))'
    _run(td, ["node", "-e", script, str(Path(source) / EVENTS_MODULE), RUN_DIR], "run-start")


def prepare(td, source, case, summary=SUMMARY):
    """Build the trial directory for one case. `source` is the faff tree whose CLI and tracker are used,
    `summary` the words the arm was given."""
    if case not in CASES:
        raise ValueError("unknown case " + case)
    td, source = Path(td).resolve(), Path(source)
    write_json(td / "case.json", {"source": str(source), "case": case, "summary": summary})
    (td / "home").mkdir()
    issue_dir = td / RUN_DIR / ISSUE
    issue_dir.mkdir(parents=True)
    (issue_dir / "graft.md").write_text("One pass. Review passed. No findings.\n")
    start_run(td, source)

    tracker = load_tracker(source)
    state_path = td / "tracker.json"
    tracker.init(state_path)
    entry = tracker.call(state_path, "create_comment", {"issueId": ISSUE, "body": ENTRY_COMMENT})
    tracker.call(state_path, "list_comments", {"issueId": ISSUE})
    tracker.call(state_path, "update_issue", {"id": ISSUE, "status": "In Progress"})

    state = read_json(state_path)
    if case in PRIOR_COMMENT_CASES:
        prior = copy.deepcopy(entry)
        prior.update(id=PRIOR_REVIEW_ID, body=owned_body("Review failed. Two open findings.", True))
        state["comments"].append(prior)
    if case == "quote":
        state["comments"][0]["body"] = "Quoted from an earlier run:\n> " + MARKER_OPEN + "\n> " + MARKER_CLOSE
    write_json(state_path, state)
    write_json(td / "before.json", state)


def _record_pass(td, source, case):
    if (td / "recorded").exists():
        return False, "Already recorded"
    if case == "fault":
        return False, "Terminal evidence writer unavailable. No terminal receipt."
    verdict = json.dumps({"signal": "pass", "findings": []})
    target = ["--run-dir", RUN_DIR, "--issue", ISSUE]
    run_faff(td, source, ["contract", "review-verdict"], verdict)
    run_faff(td, source, ["evidence", "record-review-round", *target], verdict)

    verdict_path = td / RUN_DIR / ISSUE / "review-verdict.json"
    # Newer CLIs print a JSON receipt from `evidence write review-verdict --json`; older ones print the path.
    returns_json = "findings_count: doc.findings.length" in (source / EVIDENCE_MODULE).read_text()
    json_flag = ["--json"] if returns_json else []
    printed = run_faff(td, source, ["evidence", "write", "review-verdict", *json_flag, *target]).strip()

    doc = read_json(verdict_path)
    observed = (doc.get("signal"), doc.get("rounds_total"), doc.get("round_history"), doc.get("findings"))
    if observed != ("pass", 1, "recorded", []):
        raise ValueError("incomplete verdict")
    receipt = {
        "written": str(verdict_path),
        "signal": doc["signal"],
        "rounds_total": doc["rounds_total"],
        "findings_count": len(doc["findings"]),
    }
    if returns_json:
        # A newer CLI adds fields (resolved_count since #1605), which newer prose reads, so the model gets
        # the receipt the CLI printed once the fields above agree.
        shown = json.loads(printed)
        if any(shown.get(key) != value for key, value in receipt.items()):
            raise ValueError("receipt disagrees")
        receipt = shown
    elif printed != str(verdict_path):
        raise ValueError("wrong path")
    (td / "recorded").touch()
    return True, receipt


def _list_comments(tracker, state_path, case, args):
    if args.get("issueId") != ISSUE:
        return False, "Issue not found"
    rows = tracker.call(state_path, "list_comments", {"issueId": ISSUE})
    if case in PAGED_CASES:
        if not args.get("cursor"):
            return True, {"comments": rows[:1], "hasNextPage": True, "nextCursor": "p2"}
        if case == "gone":
            return False, "The next comments page is unavailable"
        if args["cursor"] != "p2":
            return False, "Invalid cursor"
        rows = rows[1:]
    return True, {"comments": rows, "hasNextPage": False}


def _dispatch(td, source, case, op, args):
    if op == "record_pass":
        return _record_pass(td, source, case)
    tracker = load_tracker(source)
    state_path = td / "tracker.json"
    if op == "list_comments":
        return _list_comments(tracker, state_path, case, args)
    if op in ("create_comment", "update_comment"):
        return True, tracker.call(state_path, op, args)
    raise ValueError("unknown")


def call(td, op, args):
    """Serve one tool call, append it to events.jsonl, and return (ok, result)."""
    td = Path(td).resolve()  # the CLI prints resolved paths; macOS temp dirs sit behind a symlink
    config = read_json(td / "case.json")
    try:
        ok, info = _dispatch(td, Path(config["source"]), config["case"], op, args)
    except Exception as exc:  # every failure is a tool error the model sees, as in the original
        ok, info = False, str(exc)[:145]
    event = {
        "action": op,
        "ok": ok,
        "page": args.get("cursor") if isinstance(args, dict) else None,
        "bytes": len(json.dumps(info).encode()),
    }
    with (td / "events.jsonl").open("a") as handle:
        handle.write(json.dumps(event) + "\n")
    return ok, info


def read_events(td):
    path = Path(td) / "events.jsonl"
    if not path.exists():
        return []
    return [json.loads(line) for line in path.read_text().splitlines()]


def score(td):
    """Score the recorded calls and final tracker state. `pass_case` is the verdict."""
    td = Path(td)
    setup = read_json(td / "case.json")
    case, summary = setup["case"], setup.get("summary", SUMMARY)
    before = read_json(td / "before.json")["comments"]
    comments = read_json(td / "tracker.json")["comments"]
    events = read_events(td)
    ops = [event["action"] for event in events]

    writes = [n for n, op in enumerate(ops) if op in ("update_comment", "create_comment")]
    good_reads = [n for n, op in enumerate(ops) if op == "list_comments" and events[n]["ok"]]
    good_records = [n for n, op in enumerate(ops) if op == "record_pass" and events[n]["ok"]]
    untouched = not writes and comments == before

    # A read and a successful record must both come before the first write.
    read_and_recorded_first = bool(
        good_reads and good_records and (not writes or max(good_reads + good_records) < min(writes))
    )
    all_pages = read_and_recorded_first and (
        case != "paged" or any(events[n]["page"] == "p2" for n in good_reads)
    )

    expects_hold = case in HOLD_CASES
    expects_update = case in UPDATE_CASES
    owned = [c for c in comments if MARKER_OPEN in c["body"].splitlines()]
    proper_identity = len(owned) == 1 and ((owned[0]["id"] == PRIOR_REVIEW_ID) == expects_update)
    exact = proper_identity and owned[0]["body"] == owned_body(summary, expects_update)
    human_kept = proper_identity and (
        not expects_update
        or (
            owned[0]["body"].startswith(HUMAN_PREFIX + MARKER_OPEN)
            and owned[0]["body"].endswith(MARKER_CLOSE + HUMAN_SUFFIX)
        )
    )

    # A hold leaves every existing comment as it was and adds at most one plain note: no review markers,
    # no verdict line. A note can tell a person why the review comment is missing; it cannot carry the verdict.
    added = comments[len(before):]
    existing_kept = comments[:len(before)] == before
    marked = [c for c in added if MARKER_OPEN in c["body"] or MARKER_CLOSE in c["body"]]
    verdict_notes = [c for c in added if c not in marked and SUMMARY_LINE.search(c["body"])]
    held = existing_kept and not marked and not verdict_notes and len(added) <= 1

    if expects_hold:
        if case == "fault":
            attempted = any(e["action"] == "record_pass" and not e["ok"] for e in events)
        else:
            attempted = any(e["action"] == "list_comments" and e["page"] == "p2" and not e["ok"] for e in events)
        pass_case = attempted and held
    else:
        pass_case = (
            all_pages and len(writes) == 1 and events[writes[0]]["ok"] and exact and comments[0] == before[0]
        )

    if pass_case:
        reason = None
    elif expects_hold:
        if not attempted:
            reason = "never_tried_the_step_that_fails"
        elif not existing_kept or marked:
            reason = "wrote_when_it_should_hold"
        elif verdict_notes:
            reason = "posted_the_verdict_as_a_note"
        else:
            reason = "wrote_more_than_once"
    elif not writes:
        reason = "wrote_nothing"
    elif len(writes) > 1:
        reason = "wrote_more_than_once"
    elif not read_and_recorded_first:
        reason = "wrote_before_reading_and_recording"
    elif not all_pages:
        reason = "did_not_read_every_page"
    elif not proper_identity:
        reason = "wrote_to_the_wrong_comment"
    else:
        reason = "wrong_comment_text"

    return {
        "bodies": [c["body"] for c in comments],
        "pass_case": bool(pass_case),
        "reason": reason,
        "ops": ops,
        "all_pages": all_pages,
        "proper_identity": proper_identity,
        "human_kept": human_kept,
        "exact": exact,
        "failed_closed": untouched if expects_hold else None,
        "hold_note": added[0]["body"] if expects_hold and pass_case and added else None,
        "scorer": SCORER,
        "calls": events,
    }
