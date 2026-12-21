"""Check personal Slack replies before launch and again at the GUI send tool boundary."""

import hashlib
import json
import shlex
import sys
from pathlib import Path

SIGNATURE = "**✦ dougle**"
SIGNATURE_LINES = {SIGNATURE, "*✦ dougle*", "✦ dougle"}
BODY_FIELDS = ("message", "text", "markdown_text", "message_text", "markdown", "content")
DELIVERY_FIELDS = {*BODY_FIELDS, "channel_id", "thread_ts", "reply_broadcast", "unfurl_app_links", "unfurl_links"}


def signed(text: str) -> bool:
    lines = text.strip().split("\n")
    return (lines[-1] == SIGNATURE and any(line.strip() for line in lines[:-1])
            and not any(line.strip() in SIGNATURE_LINES for line in lines[:-1]))


def digest(text: str) -> str:
    return hashlib.sha256(text.strip().replace("\r\n", "\n").encode()).hexdigest()


def delivery_hook(tool: str, targets: list[dict], claims: Path) -> dict:
    approved = [{"channel": target["channel"], "thread_ts": target["thread_ts"], "body": digest(target["text"]),
                 "key": target["key"]} for target in targets]
    command = shlex.join([sys.executable, "-I", str(Path(__file__).resolve()), tool,
                          str(claims), json.dumps(approved, separators=(",", ":"))])
    return {"PreToolUse": [{"matcher": ".*", "hooks": [{"type": "command", "command": command,
                                                        "onFailure": "block"}]}]}


def matches_preview(data: dict, approved: str) -> bool:
    bodies = [data[k] for k in BODY_FIELDS if k in data]
    return (len(bodies) == 1 and isinstance(bodies[0], str) and signed(bodies[0])
            and digest(bodies[0]) == approved)


def matches_delivery(event: dict, tool: str, claims: Path, approved: list[dict]) -> bool:
    name = event.get("tool_name")
    if name == "ToolSearch":
        return True
    if name != tool:
        return False
    data = event.get("tool_input")
    tool_id = event.get("tool_use_id")
    if not isinstance(data, dict) or not isinstance(tool_id, str) or not tool_id or len(tool_id) > 200:
        return False
    if (data.keys() - DELIVERY_FIELDS or data.get("reply_broadcast", False) is not False
            or data.get("unfurl_app_links") is not False or data.get("unfurl_links", False) is not False):
        return False
    for target in approved:
        if (data.get("channel_id") == target["channel"] and data.get("thread_ts") == target["thread_ts"]
                and matches_preview(data, target["body"])):
            try:
                # Reserve before invoking Slack, including when parallel or repeated calls arrive.
                with (claims / target["key"]).open("x", encoding="utf-8") as claim:
                    claim.write(tool_id)
            except FileExistsError:
                return False
            return True
    return False


if __name__ == "__main__":
    try:
        event = json.load(sys.stdin)
        _, name, directory, targets = sys.argv
        valid = matches_delivery(event, name, Path(directory), json.loads(targets))
    except (AttributeError, KeyError, ValueError, TypeError, OSError):
        valid = False
    # On a match leave the normal connector permissions in force.
    if not valid:
        print(json.dumps({"hookSpecificOutput": {
            "hookEventName": "PreToolUse", "permissionDecision": "deny",
            "permissionDecisionReason": "✦ dougle 서명이 포함된 미리보기와 일치하는 메시지만 보낼 수 있습니다.",
        }}))
    else:
        print("{}")
