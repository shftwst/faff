"""Observe complete stream-json records without retaining prompt or tool contents."""
import json
import re
import threading
from datetime import datetime, timezone


MODEL_COUNTERS = {
    "inputTokens": "input_tokens",
    "cacheCreationInputTokens": "cache_creation_input_tokens",
    "cacheReadInputTokens": "cache_read_input_tokens",
    "outputTokens": "output_tokens",
}


def complete_counts(data, keys):
    return isinstance(data, dict) and all(type(data.get(k)) is int and data[k] >= 0 for k in keys)


def model_receipt(usage):
    """Keep only numeric counters. A partial model set cannot establish the total."""
    if not isinstance(usage, dict) or not usage:
        return None
    if not all(complete_counts(row, MODEL_COUNTERS) for row in usage.values()):
        return None
    return {model: {k: row[k] for k in MODEL_COUNTERS} for model, row in usage.items()}


# Recognize direct fixture CLI invocations. A mention in a log or a help lookup
# does not start a measurement window.
CLI = r'(?:^|[;&|(]\s*|\n\s*)(?:timeout\s+\d+[smh]?\s+)?(?:"?\$(?:faff|F|FAFF)"?|faff)\s+'

def markers(name, command):
    result = {}
    if name == "Bash":
        verify = re.search(CLI + r'graft\s+verify-build\s+(--[^;&|\n]+)', command)
        if verify:
            issue = re.search(r"""--issue\s+["']?(KIT-\d+)\b""", verify[1])
            result.update(verify_build=True, verify_issue=issue[1] if issue else None)
        if re.search(CLI + r'run\s+checkpoint\s+[^;&|\n]*?--phase\s+wave\b', command):
            result["wave_checkpoint"] = True
    return result


def record(event, at):
    if event.get("type") != "assistant":
        return None
    message = event.get("message", {})
    if not message.get("id"):
        return None
    calls = []
    for block in message.get("content", []):
        if block.get("type") != "tool_use":
            continue
        name = block.get("name")
        args = block.get("input", {})
        # Record issue keys and known command categories only.
        keys = sorted(set(re.findall(r"\bKIT-\d+\b", str(args.get("description", "")) +
                                    " " + str(args.get("id", "")) + " " + str(args.get("command", "")))))
        cmd = str(args.get("command", ""))
        categories = [tag for tag in ("heartbeat", "sentry", "checkpoint", "run-ledger",
                      "evidence", "decision-capture", "git ", "gh pr", "npm test")
                      if tag in cmd]
        calls.append({"id": block.get("id"), "name": name, "issues": keys, "categories": categories, **markers(name, cmd)})
    usage = {k: v for k, v in (message.get("usage") or {}).items() if isinstance(v, int)}
    return {"at": at, "response": message["id"], "parent": event.get("parent_tool_use_id"),
            "model": message.get("model"), "tools": calls, "usage": usage}


class Timeline:
    def __init__(self, raw, target):
        self.raw = raw
        self.target = target
        self.stop = threading.Event()
        self.thread = threading.Thread(target=self.observe)

    def __enter__(self):
        self.thread.start()
        return self

    def __exit__(self, *exc):
        self.stop.set()
        self.thread.join()

    def observe(self):
        with self.raw.open("rb") as source, self.target.open("x") as out:
            while True:
                # Stop only at an EOF observed after the writer finished.
                finished = self.stop.is_set()
                start = source.tell()
                line = source.readline()
                if line.endswith(b"\n"):
                    try:
                        row = record(json.loads(line), datetime.now(timezone.utc).isoformat())
                    except ValueError:
                        continue
                    if row:
                        print(json.dumps(row), file=out, flush=True)
                elif finished:
                    break
                else:
                    source.seek(start)
                    self.stop.wait(0.2)
