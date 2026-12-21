"""Named Slack destinations for sending ask results, kept in the GUI's own home.

The list lives in `<gui home>/slack-destinations.json` (0600 in a 0700 folder), never
in ~/.dougle. A destination is a personal DM or channel.
"""

from __future__ import annotations

import json
import os
import re
import secrets
import stat
import tempfile
import threading
from pathlib import Path

USER_ID = re.compile(r"[UW][A-Z0-9]{2,30}")
CHANNEL_ID = re.compile(r"[CG][A-Z0-9]{2,30}")
CHANNEL_URL = re.compile(r"https://[a-zA-Z0-9.-]+\.slack\.com/archives/([CG][A-Z0-9]{2,30})/?")


FILE = "slack-destinations.json"
MAX_DESTINATIONS = 50
MAX_NAME = 40
TYPES = ("user", "channel")


class DestinationError(Exception):
    def __init__(self, code: str, status: int = 400):
        super().__init__(code)
        self.code = code
        self.status = status


def channel_id(value) -> str:
    if not isinstance(value, str):
        raise DestinationError("invalid_channel")
    value = value.strip()
    if CHANNEL_ID.fullmatch(value):
        return value
    if match := CHANNEL_URL.fullmatch(value):
        return match.group(1)
    raise DestinationError("invalid_channel")


def _name(value) -> str:
    name = " ".join(value.split()) if isinstance(value, str) else ""
    if not name or len(name) > MAX_NAME or not name.isprintable():
        raise DestinationError("invalid_destination_name")
    return name


def _target(kind, value) -> str:
    if kind == "channel":
        return channel_id(value)
    if kind == "user":
        value = value.strip() if isinstance(value, str) else ""
        if USER_ID.fullmatch(value):
            return value
        raise DestinationError("invalid_user")
    raise DestinationError("invalid_destination_type")


class Destinations:
    def __init__(self, home: Path | None):
        self.path = Path(home).expanduser() / FILE if home else None
        self.lock = threading.Lock()
        self._memory = {"default": None, "destinations": []}

    # ---- storage -----------------------------------------------------------
    def _read(self) -> dict:
        if self.path is None:
            return json.loads(json.dumps(self._memory))
        try:
            info = self.path.lstat()
        except FileNotFoundError:
            return {"default": None, "destinations": []}
        if stat.S_ISLNK(info.st_mode) or not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid():
            raise DestinationError("unsafe_settings_file", 500)
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            raise DestinationError("invalid_settings_file", 500) from None
        return self._clean(data)

    def _clean(self, data) -> dict:
        """Keep only well-formed entries, so a hand-edited file cannot smuggle an unchecked target."""
        result = {"default": None, "destinations": []}
        if not isinstance(data, dict):
            return result
        seen_ids, seen_names = set(), set()
        for item in data.get("destinations") or []:
            try:
                entry = {
                    "id": item["id"],
                    "name": _name(item["name"]),
                    "type": item["type"],
                    "target": _target(item["type"], item["target"]),
                    "self": item.get("self") is True and item["type"] == "user",
                }
            except (DestinationError, KeyError, TypeError):
                continue
            if not (isinstance(entry["id"], str) and len(entry["id"]) == 8 and entry["id"].isalnum()):
                continue
            if entry["id"] in seen_ids or entry["name"].lower() in seen_names:
                continue
            seen_ids.add(entry["id"])
            seen_names.add(entry["name"].lower())
            result["destinations"].append(entry)
        if data.get("default") in seen_ids:
            result["default"] = data["default"]
        return result

    def _write(self, data: dict) -> None:
        if self.path is None:
            self._memory = json.loads(json.dumps(data))
            return
        folder = self.path.parent
        folder.mkdir(mode=0o700, parents=True, exist_ok=True)
        info = folder.lstat()
        if stat.S_ISLNK(info.st_mode) or info.st_uid != os.getuid():
            raise DestinationError("unsafe_settings_file", 500)
        if stat.S_IMODE(info.st_mode) & 0o077:
            os.chmod(folder, 0o700)
        fd, name = tempfile.mkstemp(prefix=".slack-destinations-", dir=folder)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                json.dump({"version": 1, **data}, fh, ensure_ascii=False, indent=2)
                fh.flush()
                os.fsync(fh.fileno())
            os.replace(name, self.path)
        finally:
            Path(name).unlink(missing_ok=True)

    # ---- API ---------------------------------------------------------------
    def list(self) -> dict:
        with self.lock:
            return self._read()

    def get(self, dest_id) -> dict:
        for entry in self.list()["destinations"]:
            if entry["id"] == dest_id:
                return entry
        raise DestinationError("unknown_destination", 404)

    def change(self, action: str, data: dict) -> dict:
        with self.lock:
            state = self._read()
            items = state["destinations"]
            if action == "add":
                if len(items) >= MAX_DESTINATIONS:
                    raise DestinationError("too_many_destinations")
                kind = data.get("type")
                entry = {
                    "id": secrets.token_hex(4),
                    "name": _name(data.get("name")),
                    "type": kind,
                    "target": _target(kind, data.get("target")),
                    "self": data.get("self") is True and kind == "user",
                }
                if any(e["name"].lower() == entry["name"].lower() for e in items):
                    raise DestinationError("duplicate_destination_name", 409)
                if any(e["type"] == entry["type"] and e["target"] == entry["target"] for e in items):
                    raise DestinationError("duplicate_destination", 409)
                items.append(entry)
                if data.get("default") is True or state["default"] is None:
                    state["default"] = entry["id"]
            else:
                entry = next((e for e in items if e["id"] == data.get("id")), None)
                if entry is None:
                    raise DestinationError("unknown_destination", 404)
                if action == "remove":
                    items.remove(entry)
                    if state["default"] == entry["id"]:
                        state["default"] = items[0]["id"] if items else None
                elif action == "rename":
                    name = _name(data.get("name"))
                    if any(e is not entry and e["name"].lower() == name.lower() for e in items):
                        raise DestinationError("duplicate_destination_name", 409)
                    entry["name"] = name
                elif action == "default":
                    state["default"] = entry["id"]
                else:
                    raise DestinationError("invalid_action")
            self._write(state)
            return state
