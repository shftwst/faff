"""Exercise the installed run owner's Stop checks in an isolated Claude home."""
import json
import secrets
import shlex
import subprocess
from datetime import datetime, timezone

CHECKS = ("runcheck", "inflightcheck", "turncheck")


def guard(repo, binary, env):
    if env.get("FAFF_RUN_DIR"):
        raise ValueError("cannot reserve a new run over an inherited handoff")
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    run_id = f"run-{stamp}-beepboop-full-{secrets.token_hex(6)}"
    target = repo / ".faff/runs" / run_id
    if target.exists():
        raise FileExistsError(target)
    # An inherited directory tells run trigger to read an existing ledger. Only
    # the Stop handlers need that pointer before run open mints this reservation.
    env.update(FAFF_SELF_DRAIN_ID=run_id, FAFF_SESSION_ID=run_id)
    probe_env = {k: v for k, v in env.items() if k != "CLAUDE_CODE_OAUTH_TOKEN"}
    checks = []
    for name in CHECKS:
        command = ["env", f"FAFF_RUN_DIR={target}", str(binary), name, "--hook"]
        subprocess.run(command, cwd=repo, env=probe_env, stdin=subprocess.DEVNULL,
                       check=True, capture_output=True, timeout=20)
        checks.append({"type": "command", "command": shlex.join(command)})
    settings = {"hooks": {"Stop": [{"hooks": checks}]}}
    return ["--settings", json.dumps(settings), "--include-hook-events"]


def summarize(events, session_id):
    """Pair native Stop events and retain counts only. Hook output can contain issue data."""
    started, completed = set(), set()
    errors = 0
    blocked = []
    for event in events:
        if event.get("hook_event") != "Stop" or event.get("session_id") != session_id:
            continue
        phase = event.get("subtype")
        if phase not in ("hook_started", "hook_response"):
            continue
        ident = event.get("hook_id")
        if not isinstance(ident, str) or not ident:
            errors += 1
        elif phase == "hook_started":
            if ident in started:
                errors += 1
            started.add(ident)
        elif ident not in started or ident in completed:
            errors += 1
        else:
            completed.add(ident)
            code = event.get("exit_code")
            if type(code) is not int or code != 0 or event.get("outcome") != "success":
                errors += 1
            text = event.get("stdout")
            try:
                decision = json.loads(text) if text.strip() else None
            except (AttributeError, ValueError):
                errors += 1
                continue
            block = isinstance(decision, dict) and decision.get("decision") == "block"
            if text.strip() and not block:
                errors += 1
            blocked.append(block)
    return dict(started=len(started), completed=len(completed), errors=errors,
                blocks=sum(blocked), terminal_blocks=sum(blocked[-len(CHECKS):]))


def verified(proof):
    if not isinstance(proof, dict):
        return False
    for field in ("started", "completed", "errors", "blocks", "terminal_blocks"):
        if type(proof.get(field)) is not int or proof[field] < 0:
            return False
    count = proof["completed"]
    return (count == proof["started"] and count >= len(CHECKS) and count % len(CHECKS) == 0
            and proof["blocks"] <= count - len(CHECKS)
            and proof["errors"] == 0 and proof["terminal_blocks"] == 0)
