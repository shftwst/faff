"""MCP stdio server exposing the fake tracker for one trial directory.

Usage: python3 -IB lab.py TRIAL_DIR
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fixture import call  # noqa: E402

TOOL_NAMES = ("record_pass", "list_comments", "create_comment", "update_comment")


def tool(name, description, fields, required):
    return {
        "name": name,
        "description": description,
        "inputSchema": {
            "type": "object",
            "properties": {field: {"type": "string"} for field in fields},
            "required": required,
            "additionalProperties": False,
        },
    }


TOOLS = [
    tool(
        "record_pass",
        "Runs the supplied pass contract, record-review-round and terminal review-verdict writer together. "
        "Returns the CLI receipt.",
        [],
        [],
    ),
    tool(
        "list_comments",
        "Read an issue comment thread, following nextCursor when hasNextPage is true.",
        ["issueId", "cursor"],
        ["issueId"],
    ),
    tool("create_comment", "Post an issue comment.", ["issueId", "body"], ["issueId", "body"]),
    tool("update_comment", "Edit one issue comment by its comment ID.", ["id", "body"], ["id", "body"]),
]


def handle(trial_dir, request):
    method = request["method"]
    if method == "initialize":
        return {
            "protocolVersion": request["params"]["protocolVersion"],
            "capabilities": {"tools": {}},
            "serverInfo": {"name": "tracker", "version": "1"},
        }
    if method == "tools/list":
        return {"tools": TOOLS}
    if method == "tools/call":
        params = request["params"]
        ok, result = call(trial_dir, params["name"], params.get("arguments") or {})
        return {"isError": not ok, "content": [{"type": "text", "text": json.dumps(result, ensure_ascii=False)}]}
    return {}


def main():
    trial_dir = Path(sys.argv[1])
    for line in sys.stdin:
        request = json.loads(line)
        if "id" not in request:
            continue
        reply = {"jsonrpc": "2.0", "id": request["id"], "result": handle(trial_dir, request)}
        print(json.dumps(reply), flush=True)


if __name__ == "__main__":
    main()
