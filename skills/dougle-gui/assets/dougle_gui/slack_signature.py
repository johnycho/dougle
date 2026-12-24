"""Check personal Slack replies before launch and again at the GUI send tool boundary."""

import hashlib
import json
import re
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


def read_hook(tool: str, requested: dict) -> dict:
    threads = [[channel, ts, url] for (channel, ts), url in requested.items()]
    command = shlex.join([sys.executable, "-I", str(Path(__file__).resolve()), tool, json.dumps(threads)])
    return {"PreToolUse": [{"matcher": f"^{tool}$", "hooks": [{"type": "command", "command": command,
                                                               "onFailure": "block"}]}]}


def matches_read(event, tool, threads):
    data = event.get("tool_input")
    if event.get("tool_name") != tool or not isinstance(data, dict):
        return False
    ids = [data[k] for k in ("channel", "channel_id") if k in data]
    times = [data[k] for k in ("thread_ts", "message_ts", "ts") if k in data]
    urls = [data[k] for k in ("thread_url", "message_url", "permalink", "url") if k in data]
    return any((ids == [channel] and times == [ts] and not urls)
               or (urls == [url] and not ids and not times) for channel, ts, url in threads)


def delivery_hook(tool: str, targets: list[dict], claims: Path, *, capture=False) -> dict:
    approved = [{"channel": target["channel"], "thread_ts": target["thread_ts"], "body": digest(target["text"]),
                 "key": target["key"]} for target in targets]
    command = shlex.join([sys.executable, "-I", str(Path(__file__).resolve()), tool,
                          str(claims), json.dumps(approved, separators=(",", ":"))])
    hooks = {"PreToolUse": [{"matcher": ".*", "hooks": [{"type": "command", "command": command,
                                                        "onFailure": "block"}]}]}
    if capture:
        hooks["PostToolUse"] = [{"matcher": f"^{tool}$", "hooks": [{"type": "command", "command": command + " post"}]}]
    return hooks


def capture_receipt(event, name, directory, targets):
    """Only a completed invocation matching the single-use pre-hook claim may leave a link."""
    if event.get("tool_name") != name or len(targets) != 1:
        return
    target = targets[0]
    args = event["tool_input"]
    if (target["thread_ts"] is not None or args.get("thread_ts") is not None
            or args.get("channel_id") != target["channel"] or args.keys() - DELIVERY_FIELDS
            or not matches_preview(args, target["body"])
            or (directory / target["key"]).read_text() != event["tool_use_id"]):
        return
    result = event["tool_response"]
    # Claude and MCP may wrap the structured result, or deliver a single JSON text block.
    # Do not scan arbitrary tool prose, the sent message or assistant text for a link.
    for _ in range(6):
        if isinstance(result, str):
            if re.fullmatch(r"https://marketkurly\.slack\.com/archives/D[A-Z0-9]{6,30}/p[0-9]{16}", result):
                with (directory / (target["key"] + ".receipt")).open("x") as file:
                    file.write(result)
                return
            if not result.lstrip().startswith("{"):
                return
            result = json.loads(result)
        elif isinstance(result, list) and len(result) == 1:
            result = result[0]
        elif isinstance(result, dict):
            if (result.get("isError") or result.get("is_error") or result.get("error")
                    or result.get("ok", True) is not True or result.get("success", True) is not True):
                return
            keys = result.keys() & {"structuredContent", "slack_data", "permalink"}
            if len(keys) > 1:
                return
            if keys:
                result = result[keys.pop()]
            else:
                result = result.get("text" if result.get("type") == "text" else "content")
        else:
            return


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
    reading = len(sys.argv) == 3
    try:
        event = json.load(sys.stdin)
        if reading:
            valid = matches_read(event, sys.argv[1], json.loads(sys.argv[2]))
        else:
            _, name, directory, targets, *mode = sys.argv
            if mode == ["post"] and event.get("hook_event_name") == "PostToolUse":
                capture_receipt(event, name, Path(directory), json.loads(targets))
                valid = True
            else:
                valid = not mode and matches_delivery(event, name, Path(directory), json.loads(targets))
    except (AttributeError, KeyError, ValueError, TypeError, OSError):
        valid = False
    # On a match leave the normal connector permissions in force.
    if not valid:
        print(json.dumps({"hookSpecificOutput": {
            "hookEventName": "PreToolUse", "permissionDecision": "deny",
            "permissionDecisionReason": "질문에 지정된 스레드만 읽을 수 있습니다." if reading else "✦ dougle 서명이 포함된 미리보기와 일치하는 메시지만 보낼 수 있습니다.",
        }}))
    else:
        print("{}")
