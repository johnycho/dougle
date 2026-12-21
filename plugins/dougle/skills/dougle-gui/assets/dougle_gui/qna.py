"""Local 3qna automation. A committed claim survives crashes and run history pruning."""

from __future__ import annotations

import hashlib
import json
import os
import re
import sqlite3
import stat
import time
from contextlib import closing
from pathlib import Path

from .runs import MAX_INPUT, Run, RunError, Runner


def command(home: Path) -> str:
    value = os.environ.get("DOUGLE_SELF_DM_COMMAND")
    if value is None:
        config = home / "self-dm-command"
        try:
            info = config.lstat()
            if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o022:
                raise RunError("unsafe_self_dm_config", 503)
            value = config.read_text(encoding="utf-8").removesuffix("\n")
        except (OSError, UnicodeError):
            raise RunError("self_dm_not_configured", 503) from None
    path = Path(value)
    if (not path.is_absolute() or len(value.splitlines()) != 1 or value != value.strip()
            or "\0" in value or not path.is_file() or not os.access(path, os.X_OK)):
        raise RunError("invalid_self_dm_command", 503)
    info = path.stat()
    if info.st_uid not in (0, os.getuid()) or info.st_mode & 0o022:
        raise RunError("unsafe_self_dm_command", 503)
    return value


def owner(destinations) -> dict:
    entries = [d for d in destinations.list()["destinations"] if d["type"] == "user" and d["self"]]
    if len(entries) != 1:
        raise RunError("unique_self_dm_required", 409)
    return entries[0]


def completed(runner: Runner, run: Run, deadline: float) -> Run:
    with run.cond:
        if not run.cond.wait_for(lambda: run.closed, max(0, deadline - time.monotonic())):
            runner.cancel(run.id)
            raise RunError("qna_timeout", 504)
        if run.status != "done" or not run.result.strip() or run.summary()["sends"]:
            raise RunError(f"qna_{run.phase}_failed", 502)
        runner.store.save(run, required=True)
    return run


def execute(runner: Runner, destinations, data: dict) -> dict:
    if (set(data) != {"request_id", "agent", "input", "source"}
            or not all(isinstance(value, str) for value in data.values())
            or data["agent"] not in ("claude", "codex") or data["source"] != "3qna 자동화"
            or not re.fullmatch(r"[CG][A-Z0-9]{2,30}:[0-9]{10}\.[0-9]{6}", data["request_id"])
            or any(0xD800 <= ord(c) <= 0xDFFF for c in data["input"])
            or not data["input"].strip() or "\0" in data["input"] or len(data["input"].strip()) > MAX_INPUT):
        raise RunError("invalid_qna_request")
    if destinations.path is None or runner.store.root is None:
        raise RunError("qna_storage_required", 503)
    # The bot waits 3600 seconds for the single response. Leave time for the adapter and the final record.
    deadline = time.monotonic() + 3500
    home = destinations.path.parent
    request_id = data["request_id"]
    fingerprint = hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()
    try:
        info = home.lstat()
        if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o022:
            raise RunError("unsafe_qna_home", 503)
        directory = home / "qna"
        directory.mkdir(mode=0o700, exist_ok=True)
        info = directory.lstat()
        if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
            raise RunError("unsafe_qna_storage", 503)
        with closing(sqlite3.connect(directory / "requests.sqlite3")) as db:
            db.execute("PRAGMA synchronous=FULL")
            db.execute("CREATE TABLE IF NOT EXISTS requests (id TEXT PRIMARY KEY, fingerprint TEXT, result TEXT)")
            prior = db.execute("SELECT fingerprint, result FROM requests WHERE id=?", (request_id,)).fetchone()
            if prior:
                if prior[0] != fingerprint:
                    raise RunError("qna_request_conflict", 409)
                if prior[1] is None:
                    raise RunError("qna_pending_or_uncertain", 409)
                return json.loads(prior[1])

            binary = command(home)
            destination = owner(destinations)
            with runner.qna_flow(data["agent"]):
                # Commit before launching any process. Never clear a claim, even on cancellation or a lost receipt.
                with db:
                    inserted = db.execute("INSERT OR IGNORE INTO requests VALUES (?, ?, NULL)",
                                          (request_id, fingerprint))
                    if not inserted.rowcount:
                        raise RunError("qna_pending_or_uncertain", 409)
                ask = completed(runner, runner.start("ask", data["input"], source=data["source"]), deadline)
                compose = completed(runner, runner.compose_slack(ask.id), deadline)
                if owner(destinations) != destination or command(home) != binary:
                    raise RunError("qna_settings_changed", 409)
                text = compose.result.strip()
                target = {"key": "t1", "destination": destination, "channel": destination["target"],
                          "thread_ts": None, "text": text}
                send = runner.send_slack(ask.id, [target], self_dm_command=binary)
                if send.status != "done":
                    raise RunError("delivery_uncertain", 502)
                result = {"status": "sent", "link": json.loads(send.result)["t1"], "text": text,
                          "ask_run": ask.id, "compose_run": compose.id, "send_run": send.id}
                with db:
                    db.execute("UPDATE requests SET result=? WHERE id=?", (json.dumps(result), request_id))
                return result
    except (sqlite3.Error, OSError, ValueError):
        raise RunError("qna_unavailable", 503) from None
