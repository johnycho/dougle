"""Explicit one-off posts through the bot's Slack identity (`dougle-bot send`).

The text comes from a person who reviewed it (the GUI's send dialog or a terminal).
Nothing here answers inquiries or needs the Socket Mode runtime. A local ledger keyed
by delivery ID keeps a double click or a retry from posting twice. It stores only a
digest of the target and text, never the text. A post whose outcome is unknown is
never retried automatically; a new delivery ID is an explicit resend.
"""

import contextlib
import fcntl
import hashlib
import json
import os
import re
import tempfile
import time
from pathlib import Path

from .config import channel_id, identifier, private_dir
from .safety import BotError
from .slack_gateway import SlackFailure

MAX_INPUT_BYTES = 100_000
# Slack recommends staying near 4,000 characters per message; parts go into the first
# message's thread so a channel shows one message.
PART_CHARS = 3_500
MAX_PARTS = 8
LEDGER_KEEP = 500
DELIVERY_ID = re.compile(r"[A-Za-z0-9_-]{8,64}")


def escape(text):
    """Slack control sequences (<!channel>, <@U…>, <url|…>) stay literal text."""
    return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def _cut(text, limit):
    """A cut point at or before limit: paragraph, then line, then space, never inside an entity."""
    for sep in ("\n\n", "\n", " "):
        at = text.rfind(sep, 0, limit + 1)
        if at > limit // 3:
            return at, len(sep)
    at = limit
    amp = text.rfind("&", max(0, at - 6), at)
    if amp != -1 and ";" not in text[amp:at]:
        at = amp
    return at, 0


def split_parts(text, limit=PART_CHARS, max_parts=MAX_PARTS):
    parts = []
    rest = text
    while len(rest) > limit:
        at, skip = _cut(rest, limit)
        parts.append(rest[:at].rstrip())
        rest = rest[at + skip:].lstrip("\n")
        if len(parts) >= max_parts:
            raise BotError("message_too_long")
    if rest.strip():
        parts.append(rest.rstrip())
    parts = [p for p in parts if p.strip()]
    if not parts:
        raise BotError("empty_message")
    if len(parts) > max_parts:
        raise BotError("message_too_long")
    return parts


def read_text(stream):
    data = stream.read(MAX_INPUT_BYTES + 1)
    if isinstance(data, str):
        data = data.encode("utf-8")
    if len(data) > MAX_INPUT_BYTES:
        raise BotError("message_too_long")
    try:
        text = data.decode("utf-8")
    except UnicodeError:
        raise BotError("invalid_text") from None
    text = text.replace("\r\n", "\n")
    if "\x00" in text or any(ord(c) < 32 and c not in "\n\t" for c in text):
        raise BotError("invalid_text")
    if not text.strip():
        raise BotError("empty_message")
    return text.strip("\n")


def target(channel=None, user=None):
    if bool(channel) == bool(user):
        raise BotError("send_target_required")
    if channel:
        return "channel", channel_id(channel)
    if not identifier(user, "UW"):
        raise BotError("invalid_user")
    return "user", user


class Ledger:
    def __init__(self, home):
        self.home = private_dir(home)
        self.path = self.home / "sends.json"
        self.lock_path = self.home / "sends.lock"

    @contextlib.contextmanager
    def locked(self):
        if self.lock_path.is_symlink() or self.path.is_symlink():
            raise BotError("unsafe_storage_path")
        fd = os.open(self.lock_path, os.O_RDWR | os.O_CREAT | getattr(os, "O_NOFOLLOW", 0), 0o600)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX)
            yield self
        finally:
            fcntl.flock(fd, fcntl.LOCK_UN)
            os.close(fd)

    def read(self):
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return {}
        except (OSError, ValueError):
            raise BotError("send_ledger_invalid") from None
        return data if isinstance(data, dict) else {}

    def write(self, data):
        if len(data) > LEDGER_KEEP:
            keep = sorted(data.items(), key=lambda kv: kv[1].get("at", 0))[-LEDGER_KEEP:]
            data = dict(keep)
        fd, name = tempfile.mkstemp(prefix=".sends-", dir=self.home)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                json.dump(data, f, ensure_ascii=False)
                f.flush()
                os.fsync(f.fileno())
            os.replace(name, self.path)
        finally:
            Path(name).unlink(missing_ok=True)


def _result(entry, delivery_id, duplicate):
    return {
        "sent": True,
        "duplicate": duplicate,
        "delivery_id": delivery_id,
        "channel": entry["channel"],
        "ts": entry["parts"][0],
        "parts": len(entry["parts"]),
        "permalink": entry.get("permalink"),
    }


def send(home, secrets, kind, value, text, delivery_id=None, *, gateway_factory, clock=time.time):
    """Post `text` (already reviewed by a person) to a channel or a user's DM, once per delivery ID."""
    body = escape(text)
    parts = split_parts(body)
    digest = hashlib.sha256(f"{kind}:{value}\n{text}".encode()).hexdigest()
    if delivery_id is None:
        delivery_id = "d" + digest[:32]
    if not DELIVERY_ID.fullmatch(delivery_id):
        raise BotError("invalid_delivery_id")
    ledger = Ledger(home)
    with ledger.locked():
        data = ledger.read()
        entry = data.get(delivery_id)
        if entry is not None:
            if entry.get("digest") != digest:
                raise BotError("delivery_id_conflict")
            if entry.get("state") == "sent":
                return _result(entry, delivery_id, True)
            if entry.get("state") in ("pending", "uncertain"):
                # A post may have reached Slack; only the person can decide to resend.
                raise BotError("delivery_uncertain")
        token = secrets.get("bot")
        if not token:
            raise BotError("slack_tokens_required")
        gateway = gateway_factory(token)
        if entry is None:
            channel = value if kind == "channel" else gateway.open_dm(value)
            entry = {"digest": digest, "channel": channel, "parts": [], "state": "partial", "at": clock()}
        for index, part in enumerate(parts):
            if index < len(entry["parts"]):
                continue
            entry.update(state="pending", at=clock())
            data[delivery_id] = entry
            ledger.write(data)
            args = dict(
                channel=entry["channel"],
                text=part,
                metadata={"event_type": "dougle_send", "event_payload": {"delivery_id": delivery_id}},
                client_msg_id=f"{delivery_id}-{index}",
                unfurl_links=False,
                unfurl_media=False,
                parse="none",
            )
            if entry["parts"]:
                args["thread_ts"] = entry["parts"][0]
            try:
                ts = gateway.call("chat_postMessage", **args)["ts"]
            except SlackFailure as exc:
                if exc.uncertain:
                    entry["state"] = "uncertain"
                    ledger.write(data)
                    raise BotError("delivery_uncertain") from None
                if entry["parts"]:
                    entry["state"] = "partial"
                    ledger.write(data)
                else:
                    data.pop(delivery_id, None)
                    ledger.write(data)
                raise
            if not isinstance(ts, str) or not re.fullmatch(r"[0-9]{6,12}\.[0-9]{1,8}", ts):
                entry["state"] = "uncertain"
                ledger.write(data)
                raise BotError("delivery_uncertain")
            entry["parts"].append(ts)
            entry["state"] = "partial"
            ledger.write(data)
        try:
            link = gateway.permalink(entry["channel"], entry["parts"][0])
            entry["permalink"] = link if isinstance(link, str) and link.startswith("https://") else None
        except SlackFailure:
            entry["permalink"] = None
        entry["state"] = "sent"
        entry["at"] = clock()
        ledger.write(data)
        return _result(entry, delivery_id, False)
