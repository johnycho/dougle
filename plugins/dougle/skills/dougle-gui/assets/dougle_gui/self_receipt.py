"""Read-only confirmation of an already attempted self DM. Never expose history to a model."""

import os
import re
import threading

from .agents import slack
from .slack_signature import signed

DM = re.compile(r"D[A-Z0-9]{6,30}")
USER = re.compile(r"[UW][A-Z0-9]{6,30}")
TS = re.compile(r"[0-9]{10}\.[0-9]{6}")
FOOTER = re.compile(r"[ \n]\*(?:다음을 사용하여 보냄|Sent using)\* <@[UW][A-Z0-9]{6,30}(?:\|Claude)?>\Z")
PROFILE = "slack_read_user_profile"
HISTORY = "slack_read_channel"


def same_body(expected, actual):
    """Compare complete messages, allowing only Slack's renderer changes to our own Markdown."""
    if not isinstance(actual, str) or not signed(expected):
        return False
    if actual == expected:
        return True
    rendered = re.sub(r"\*\*([^*\n]+)\*\*", r"*\1*", expected)
    rendered = re.sub(r"(?m)^- ", "• ", rendered)
    rendered = re.sub(r"(?m)^(• [^\n]+)\n\n(?=\*)", r"\1\n", rendered)
    return FOOTER.sub("", actual) == rendered


def _formatted(data):
    """Read only unquoted headers, never infer message boundaries from quoted user content."""
    text = data["messages"]
    header = re.fullmatch(
        r"Channel: DM \((D[A-Z0-9]+)\)\n\n"
        r"=== Message from [^\n]+ \(([UW][A-Z0-9]+)\) at \d{4}-\d\d-\d\d \d\d:\d\d:\d\d [A-Z]+ === *\n"
        r"Message TS: ([0-9]{10}\.[0-9]{6})\n((?:>[^\n]*(?:\n|$))+)",
        text.rstrip("\n"),
    )
    if (
        not header
        or data.get("channel_id", header[1]) != header[1]
        or str(data.get("pagination_info", "")).strip() != "There are no more messages available."
        or re.search(r"(?i)\btruncated\b|\[잘림\]|\(edited\)", text)
    ):
        raise slack.Unavailable
    body = "\n".join(line[1:].removeprefix(" ") for line in header[4].split("\n"))
    return header[1], [{"user": header[2], "ts": header[3], "text": body}]


def verify(data, user, text, start, end):
    """Accept one complete, top-level, unedited message in the bounded self history."""
    if (
        not isinstance(data, dict)
        or not isinstance(user, str)
        or data.get("owner_id", user) != user
        or not isinstance(data.get("response_metadata", {}), dict)
        or not USER.fullmatch(user)
        or not 0 < end - start <= 120
        or data.get("ok", True) is not True
        or data.get("success", True) is not True
        or data.get("error")
        or data.get("isError")
        or data.get("has_more", False) is not False
        or data.get("next_cursor")
        or data.get("truncated")
        or (data.get("response_metadata") or {}).get("next_cursor")
    ):
        return None
    channel, rows = data.get("channel_id"), data.get("messages")
    if isinstance(rows, str):
        if data.get("owner_id") != user:
            return None
        try:
            channel, rows = _formatted(data)
        except slack.Unavailable:
            return None
    elif data.get("has_more") is not False or data.get("pagination_info"):
        return None
    if (
        not isinstance(channel, str)
        or not DM.fullmatch(channel)
        or data.get("channel", channel) != channel
        or not isinstance(rows, list)
        or len(rows) != 1
        or not isinstance(rows[0], dict)
    ):
        return None
    msg = rows[0]
    ts = msg.get("ts")
    if (
        msg.get("user") != user
        or msg.get("channel", channel) != channel
        or msg.get("channel_id", channel) != channel
        or msg.get("type", "message") != "message"
        or not isinstance(ts, str)
        or not TS.fullmatch(ts)
        or not start <= float(ts) <= end
        or any(
            msg.get(k)
            for k in (
                "subtype",
                "thread_ts",
                "edited",
                "bot_id",
                "app_id",
                "deleted",
                "hidden",
                "files",
                "attachments",
                "truncated",
                "reply_count",
                "replies",
            )
        )
        or not same_body(text, msg.get("text"))
    ):
        return None
    return f"https://marketkurly.slack.com/archives/{channel}/p{ts.replace('.', '')}"


def _lookup(reader, user, start, end):
    # Resolve both tools on one connector. No unbounded or cross-account fallback.
    options = [
        prefix for prefix in ("", "local_") if prefix + PROFILE in reader.entries and prefix + HISTORY in reader.entries
    ]
    if len(options) != 1:
        raise slack.Unavailable
    profile, history = (reader.entries[options[0] + name] for name in (PROFILE, HISTORY))
    if any(profile[1].get(k) != history[1].get(k) for k in ("server", "environmentId")):
        raise slack.Unavailable
    fields = history[0]["inputSchema"]["properties"]
    if not {"channel_id", "oldest", "latest"} <= fields.keys():
        raise slack.Unavailable
    account = slack.invoke(reader.process, profile[1], {})
    if not isinstance(account, dict) or account.get("owner_id", user) != user or account.get("is_bot"):
        raise slack.Unavailable
    if isinstance(account.get("result"), str):
        ids = re.findall(r"(?m)^User ID: ([UW][A-Z0-9]+)$", account["result"])
        if ids != [user] or not account["result"].startswith(f"User ID: {user}\n"):
            raise slack.Unavailable
        account = {"id": user}
    account = account.get("user", account)
    if not isinstance(account, dict) or account.get("id", account.get("user_id")) != user or account.get("is_bot"):
        raise slack.Unavailable
    args = {"channel_id": user, "oldest": f"{start:.6f}", "latest": f"{end:.6f}"}
    if "include_structured_content" in fields:
        args["include_structured_content"] = True
    if "response_format" in fields:
        args["response_format"] = "detailed"
    return slack.invoke(reader.process, history[1], args)


def lookup(binary, cwd, user, text, start, end, *, timeout=15):
    if not binary or not USER.fullmatch(user) or not 0 < end - start <= 120 or timeout <= 0:
        return None
    reader = slack.Reader()
    timer = threading.Timer(timeout, reader.stop)
    env = {
        k: v
        for k, v in os.environ.items()
        if not k.startswith("ORCA_") and k not in ("DOUGLE_MANUAL_SLACK_COMMAND", "DOUGLE_SELF_DM_COMMAND")
    }
    timer.start()
    try:
        reader.open([binary, "app-server", "--listen", "stdio://"], env, str(cwd), None)
        data = _lookup(reader, user, start, end)
        return None if reader.cancelled.is_set() else verify(data, user, text, start, end)
    except slack.READ_ERRORS:
        return None
    finally:
        timer.cancel()
        reader.close()
