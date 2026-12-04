"""The optional Slack bot, driven only through its own `dougle-bot` command line.

The GUI never edits the bot's config, database or Keychain entries. Every action runs
one `dougle-bot` subcommand with a timeout and only the JSON it prints comes back:
an error is reduced to its short code (and a Slack scope name when one is missing),
never stderr, logs or tokens. Token entry is not offered at all; the page only shows
the terminal commands the bot itself prints.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
from pathlib import Path

STATUS_TIMEOUT = 15
TIMEOUTS = {
    "start": 150,
    "stop": 30,
    "doctor": 30,
    "doctor_online": 60,
    "channel-add": 20,
    "setup": 20,
    "reply-mode": 20,
    "secrets": 15,
    "send": 90,
}
_CODE = re.compile(r"[a-z_]{1,80}")
_SCOPE = re.compile(r"[a-z.:_,]{1,120}")
_CHECK = re.compile(r"[A-Za-z0-9_.:-]{1,60}")
USER_ID = re.compile(r"[UW][A-Z0-9]{2,30}")
APPROVER_ID = re.compile(r"U[A-Z0-9]{2,30}")
CHANNEL_ID = re.compile(r"[CG][A-Z0-9]{2,30}")
CHANNEL_URL = re.compile(r"https://[a-zA-Z0-9.-]+\.slack\.com/archives/([CG][A-Z0-9]{2,30})/?")
CLAUDE_NAME = re.compile(r"[A-Za-z][A-Za-z0-9_-]{0,80}")


class BotError(Exception):
    def __init__(self, code: str, status: int = 400, **extra):
        super().__init__(code)
        self.code = code if _CODE.fullmatch(code) else "bot_failed"
        self.status = status
        self.extra = extra


def channel_id(value) -> str:
    """A channel ID from an ID or a channel URL, the same forms `dougle-bot` accepts."""
    if not isinstance(value, str):
        raise BotError("invalid_channel")
    value = value.strip()
    if CHANNEL_ID.fullmatch(value):
        return value
    if match := CHANNEL_URL.fullmatch(value):
        return match.group(1)
    raise BotError("invalid_channel")


def resolve(bot_bin: str = "dougle-bot") -> str | None:
    if "/" in bot_bin:
        path = Path(bot_bin).expanduser()
        return str(path) if path.is_file() and os.access(path, os.X_OK) else None
    return shutil.which(bot_bin)


def run(bot_bin: str, args: list[str], *, timeout: float, stdin: str | None = None) -> dict:
    """One `dougle-bot` call. Returns its JSON object or raises BotError with a safe code."""
    binary = resolve(bot_bin)
    if binary is None:
        raise BotError("bot_not_installed", 503)
    try:
        done = subprocess.run(
            [binary, *args],
            input=stdin.encode("utf-8") if stdin is not None else None,
            stdin=None if stdin is not None else subprocess.DEVNULL,
            capture_output=True,
            timeout=timeout,
        )
    except subprocess.TimeoutExpired:
        raise BotError("bot_timeout", 504) from None
    except OSError:
        raise BotError("bot_failed", 502) from None
    try:
        data = json.loads(done.stdout.decode("utf-8"))
    except (UnicodeError, ValueError):
        data = None
    if done.returncode != 0:
        if isinstance(data, dict) and isinstance(data.get("error"), str):
            needed = data.get("needed")
            extra = {"needed": needed} if isinstance(needed, str) and _SCOPE.fullmatch(needed) else {}
            raise BotError(data["error"], 502, **extra)
        raise BotError("bot_failed", 502)
    if not isinstance(data, dict):
        raise BotError("invalid_bot_output", 502)
    return data


def bot_status(bot_bin: str = "dougle-bot") -> dict:
    """Run `dougle-bot status`, which only reads the bot home and its database."""
    if resolve(bot_bin) is None:
        return {"installed": False}
    try:
        return {"installed": True, "status": run(bot_bin, ["status"], timeout=STATUS_TIMEOUT)}
    except BotError as exc:
        return {"installed": True, "error": "status_timeout" if exc.code == "bot_timeout" else exc.code}


SLACK_CONNECTOR = "claude.ai Slack"


def slack_connector(claude: str | None) -> str:
    """Whether the Claude CLI's Slack connector is connected: ok, not_logged_in, missing or unknown.

    Inquiry-channel monitoring and the bot's Slack thread reads go through it; only its status line is read.
    """
    if not claude:
        return "unknown"
    try:
        done = subprocess.run([claude, "mcp", "get", SLACK_CONNECTOR], stdin=subprocess.DEVNULL, capture_output=True,
                              text=True, timeout=STATUS_TIMEOUT)
    except (OSError, subprocess.TimeoutExpired):
        return "unknown"
    if "Connected" in done.stdout:
        return "ok"
    if "Status:" in done.stdout:
        return "not_logged_in"
    return "missing"


def doctor_checks(data: dict) -> dict:
    """Doctor results as short words only (present/missing/ok/…); anything else is dropped."""
    return {k: v for k, v in data.items()
            if isinstance(k, str) and _CODE.fullmatch(k) and isinstance(v, str) and _CHECK.fullmatch(v)}


def secrets_guide(bot_bin: str) -> dict:
    """The terminal commands the bot prints for Keychain entry; the GUI never takes a token."""
    data = run(bot_bin, ["secrets", "guide"], timeout=TIMEOUTS["secrets"])
    commands = [c for c in data.get("commands") or [] if isinstance(c, str)
                and re.fullmatch(r"security add-generic-password -U -a dougle-bot -s [a-z.-]{1,80} -w", c)]
    return {"commands": commands}


def validate_claude(value) -> str:
    value = (value or "claude").strip() if isinstance(value, str) else ""
    if CLAUDE_NAME.fullmatch(value) or (value.startswith("/") and len(value) <= 300 and value.isprintable()):
        return value
    raise BotError("invalid_claude_command")


def setup_args(approver, channels, claude) -> list[str]:
    if not isinstance(approver, str) or not APPROVER_ID.fullmatch(approver.strip()):
        raise BotError("invalid_approver")
    if not isinstance(channels, list) or not channels or len(channels) > 50:
        raise BotError("invalid_channel")
    ids = list(dict.fromkeys(channel_id(c) for c in channels))
    args = ["setup", "--approver", approver.strip()]
    for value in ids:
        args += ["--channel", value]
    return [*args, "--claude", validate_claude(claude)]
