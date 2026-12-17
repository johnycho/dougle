"""Check personal Slack replies before launch and again at the GUI send tool boundary."""

import hashlib
import json
import shlex
import sys
from pathlib import Path

SIGNATURE = "**✦ dougle**"
SIGNATURE_LINES = {SIGNATURE, "*✦ dougle*", "✦ dougle"}


def signed(text: str) -> bool:
    lines = text.strip().split("\n")
    return (lines[-1] == SIGNATURE and any(line.strip() for line in lines[:-1])
            and not any(line.strip() in SIGNATURE_LINES for line in lines[:-1]))


def digest(text: str) -> str:
    return hashlib.sha256(text.strip().replace("\r\n", "\n").encode()).hexdigest()


def send_hook(tool: str, texts: list[str]) -> dict:
    # Only fingerprints go into the command, never user text. The hook runs only for this send invocation.
    command = shlex.join([sys.executable, "-I", str(Path(__file__).resolve()), *sorted(set(map(digest, texts)))])
    return {"PreToolUse": [{"matcher": f"^{tool}$", "hooks": [{"type": "command", "command": command}]}]}


def matches_preview(data: dict, approved: list[str]) -> bool:
    bodies = [data[k] for k in ("message", "text", "markdown_text", "message_text", "markdown", "content") if k in data]
    return (len(bodies) == 1 and isinstance(bodies[0], str) and signed(bodies[0])
            and digest(bodies[0]) in approved)


if __name__ == "__main__":
    try:
        event = json.load(sys.stdin)
        valid = matches_preview(event["tool_input"], sys.argv[1:])
    except (KeyError, ValueError, TypeError, OSError):
        valid = False
    # On a match leave the normal connector permissions in force.
    if not valid:
        print(json.dumps({"hookSpecificOutput": {
            "hookEventName": "PreToolUse", "permissionDecision": "deny",
            "permissionDecisionReason": "✦ dougle 서명이 포함된 미리보기와 일치하는 메시지만 보낼 수 있습니다.",
        }}))
