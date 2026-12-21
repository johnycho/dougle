"""Personal Slack transport. Only the GUI selects the executable and validates its receipt."""

import json
import os
import re
import signal
import stat
import subprocess
from pathlib import Path
from urllib.parse import parse_qs

from .slack_signature import signed


class ConfigError(Exception):
    pass


def command(home: Path, *, self_only=False) -> str:
    key = "self_dm" if self_only else "manual_slack"
    value = os.environ.get(f"DOUGLE_{key.upper()}_COMMAND")
    if value is None:
        config = home / (key.replace("_", "-") + "-command")
        try:
            info = config.lstat()
            if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o022:
                raise ConfigError(f"unsafe_{key}_config")
            value = config.read_text(encoding="utf-8").removesuffix("\n")
        except (OSError, UnicodeError):
            raise ConfigError(f"{key}_not_configured") from None
    path = Path(value)
    if (not path.is_absolute() or len(value.splitlines()) != 1 or value != value.strip()
            or "\0" in value or not path.is_file() or not os.access(path, os.X_OK)):
        raise ConfigError(f"invalid_{key}_command")
    try:
        info = path.stat()
    except OSError:
        raise ConfigError(f"invalid_{key}_command") from None
    if info.st_uid not in (0, os.getuid()) or info.st_mode & 0o022:
        raise ConfigError(f"unsafe_{key}_command")
    return value


def configured(home: Path, *, self_only=False) -> bool:
    key = "self_dm" if self_only else "manual_slack"
    return (f"DOUGLE_{key.upper()}_COMMAND" in os.environ
            or os.path.lexists(home / (key.replace("_", "-") + "-command")))


def receipt(link, target, self_only):
    if not isinstance(link, str) or link in target["text"]:
        return None
    if self_only:
        return link if re.fullmatch(r"https://marketkurly\.slack\.com/archives/D[A-Z0-9]{2,30}/p[0-9]{16}", link) else None
    match = re.fullmatch(r"https://[a-z0-9-]+\.slack\.com/archives/([CGD][A-Z0-9]{2,30})/p([0-9]{16})(?:\?([a-zA-Z0-9_.=&%-]+))?", link)
    if not match:
        return None
    channel, timestamp, query = match.groups()
    expected, thread = target["channel"], target["thread_ts"]
    if expected.startswith(("U", "W")):
        if not channel.startswith("D"):
            return None
    elif channel != expected:
        return None
    values = parse_qs(query or "", keep_blank_values=True)
    if ("thread_ts" in values and values["thread_ts"] != [thread]
            or "cid" in values and values["cid"] != [channel]
            or thread and timestamp == thread.replace(".", "")):
        return None
    return link


def deliver(run, target, *, self_only=False):
    if run.cancel_requested or not signed(target["text"]) or target["channel"] != target["destination"]["target"]:
        return None
    payload = {"text": target["text"], "target": target["channel"]}
    if self_only:
        if target["destination"].get("self") is not True or target["thread_ts"] or target["destination"]["type"] != "user":
            return None
    else:
        payload["thread_ts"] = target["thread_ts"]
    try:
        with subprocess.Popen(run.argv, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                              start_new_session=True) as process:
            run.process = process
            try:
                if run.cancel_requested:
                    process.kill()
                    return None
                output, _ = process.communicate(json.dumps(payload, ensure_ascii=False).encode(), timeout=60)
            except subprocess.TimeoutExpired:
                os.killpg(process.pid, signal.SIGKILL)
                return None
            result = json.loads(output) if process.returncode == 0 else None
            if isinstance(result, dict) and not run.cancel_requested:
                return receipt(result.get("link"), target, self_only)
    except (OSError, ValueError, RecursionError):
        pass
    return None
