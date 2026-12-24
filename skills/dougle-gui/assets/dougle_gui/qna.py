"""Local 3qna automation. A committed claim survives crashes and run history pruning."""

from __future__ import annotations

import hashlib
import json
import os
import re
import sqlite3
import stat
import threading
import time
from collections.abc import Callable
from concurrent.futures import Future
from contextlib import closing

from . import reply, slack_signature
from .agents import slack
from .runs import MAX_INPUT, Run, RunError, Runner

QNA_RUN_SECONDS = 3500

def owner(destinations) -> dict:
    entries = [d for d in destinations.list()["destinations"] if d["type"] == "user" and d["self"] is True]
    if len(entries) != 1:
        raise RunError("unique_self_dm_required", 409)
    return entries[0]


def completed(runner: Runner, launch: Callable[[], Run], deadline: float) -> Run:
    while True:
        if time.monotonic() >= deadline:
            raise RunError("qna_timeout", 504)
        run = launch()
        with run.cond:
            if not run.cond.wait_for(lambda: run.closed, max(0, deadline - time.monotonic())):
                runner.cancel(run.id)
                raise RunError("qna_timeout", 504)
            if time.monotonic() >= deadline:
                raise RunError("qna_timeout", 504)
            if run.cancel_requested or run.slack_write_attempted or run.summary()["sends"]:
                raise RunError(f"qna_{run.phase}_failed", 502)
            if run.denials:
                raise RunError("qna_permission_denied", 502)
            if run.status == "failed" and run.reply_error in reply.NOTICES:
                raise RunError(run.reply_error, 422)
            if run.status == "done" and run.result.strip():
                runner.store.save(run, required=True)
                return run
            if run.status == "failed" and run.engine == "codex" and run.result.endswith(slack.SETUP):
                raise RunError("slack_mcp_unavailable", 503)
            if not (run.status == "failed" and run.engine == "claude" and run.usage_limited):
                raise RunError(f"qna_{run.phase}_failed", 502)
        # The reserved flow can change agent once. Never retry the delivery stage.
        runner.fallback_qna()


def start_gui(runner: Runner, destinations, text: str) -> Run:
    """Share the relay claim and delivery flow while returning the live ask to the browser."""
    channel, ts = slack.qna_origin(text)
    data = {"request_id": f"{channel}:{ts}", "agent": runner.agent_selection()[0],
            "input": text, "source": "3qna 자동화"}
    started = Future()

    def worker():
        try:
            execute(runner, destinations, data, started=started)
        except Exception as exc:
            if not started.done():
                started.set_exception(exc)

    threading.Thread(target=worker, daemon=True).start()
    return started.result()


def execute(runner: Runner, destinations, data: dict, *, started=None) -> dict:
    if (set(data) != {"request_id", "agent", "input", "source"}
            or not all(isinstance(value, str) for value in data.values())
            or data["agent"] not in ("claude", "codex") or data["source"] != "3qna 자동화"
            or not re.fullmatch(r"[CGD][A-Z0-9]{2,30}:[0-9]{10}\.[0-9]{6}", data["request_id"])
            or any(0xD800 <= ord(c) <= 0xDFFF for c in data["input"])
            or not data["input"].strip() or "\0" in data["input"] or len(data["input"].strip()) > MAX_INPUT):
        raise RunError("invalid_qna_request")
    if destinations.path is None or runner.store.root is None:
        raise RunError("qna_storage_required", 503)
    # The local caller waits 3600 seconds for the single response. Leave time for the adapter and the final record.
    deadline = time.monotonic() + QNA_RUN_SECONDS
    home = destinations.path.parent
    request_id = data["request_id"]
    origin = slack.qna_origin(data["input"])
    if origin:
        # Preserve the original two-line ledger fingerprint across GUI and relay requests.
        data = {**data, "input": data["input"].replace(slack.QNA_INSTRUCTION + " ", slack.QNA_INSTRUCTION + "\n", 1)}
    fingerprint = hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()
    attempts = []
    stage = "investigation"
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
                if started is not None:
                    raise RunError("qna_already_sent", 409)
                result = json.loads(prior[1])
                result.setdefault("agent", data["agent"])  # Older records predate fallback.
                return result

            if not origin or request_id != ":".join(origin):
                raise RunError("invalid_qna_request")
            destination = owner(destinations)
            with runner.qna_flow(data["agent"], interactive=started is not None):
                # Commit before launching any process. Never clear a claim, even on cancellation or a lost receipt.
                with db:
                    inserted = db.execute("INSERT OR IGNORE INTO requests VALUES (?, ?, NULL)",
                                          (request_id, fingerprint))
                    if not inserted.rowcount:
                        raise RunError("qna_pending_or_uncertain", 409)

                def launch():
                    run = runner.start("ask", data["input"], source=data["source"] if started is None else None)
                    attempts.append(run)
                    if started is not None and not started.done():
                        started.set_result(run)
                    return run

                ask = completed(runner, launch, deadline)
                if ask.denials:
                    raise RunError("qna_permission_denied", 502)
                if not ask.thread_read:
                    raise RunError("qna_read_failed", 502)
                if owner(destinations) != destination:
                    raise RunError("qna_settings_changed", 409)
                text = ask.result
                if not slack_signature.signed(text):
                    raise RunError("slack_signature_required")
                if not ask.structured_reply or not reply.safe(text):
                    raise RunError("invalid_qna_body")
                if ask.review_required:
                    marker, _, draft = text.partition("\n")
                    if (ask.coverage_checked or marker != "[확인 필요]" or not slack_signature.signed(draft)
                            or reply.PRIVATE.search(draft)):
                        raise RunError("invalid_qna_body")
                elif not ask.coverage_checked:
                    raise RunError("invalid_qna_body")
                target = {"key": "t1", "destination": destination, "channel": destination["target"],
                          "thread_ts": None, "text": text}
                if time.monotonic() >= deadline:
                    raise RunError("qna_timeout", 504)
                stage = "delivery"
                ask.progress("내 DM", "전송을 시작했습니다.")
                try:
                    send = runner.send_slack(ask.id, [target], self_only=True)
                except RunError as exc:
                    if not ask.summary()["sends"] and exc.code != "delivery_uncertain":
                        stage = "blocked"
                    raise
                with send.cond:
                    if not send.cond.wait_for(lambda: send.closed, max(0, deadline - time.monotonic())):
                        runner.cancel(send.id)
                        raise RunError("delivery_uncertain", 502)
                link = json.loads(send.result or "{}").get("t1")
                if send.status != "done" or not link:
                    raise RunError("delivery_uncertain", 502)
                result = {"status": "sent", "agent": ask.engine, "link": link, "text": text,
                          "ask_run": ask.id, "compose_run": ask.id, "send_run": send.id}
                stage = "receipt"
                with db:
                    db.execute("UPDATE requests SET result=? WHERE id=?", (json.dumps(result), request_id))
                stage = "sent"
                return result
    except (sqlite3.Error, OSError, ValueError):
        raise RunError("qna_unavailable", 503) from None
    finally:
        for run in attempts:
            if stage == "sent":
                message = "확인 필요 문안을 내 DM으로 보냈습니다." if attempts[-1].review_required else "내 DM 전송을 확인했습니다."
            elif stage == "receipt":
                message = "내 DM 전송 후 결과를 저장하지 못했습니다. 다시 보내지 마세요."
            elif stage == "delivery":
                message = "내 DM 전송을 확인하지 못했습니다. 재전송 전에 Slack을 확인해 주세요."
            elif stage == "blocked":
                message = "전송을 시작하지 못해 내 DM을 보내지 않았습니다."
            elif attempts[-1].denials:
                message = "추가 권한이 거부되어 내 DM을 보내지 않았습니다."
            elif attempts[-1].status == "done" and not attempts[-1].thread_read:
                message = "Slack 원문 또는 답글을 확인하지 못해 내 DM을 보내지 않았습니다."
            else:
                message = "검증 또는 전송 준비에 실패해 내 DM을 보내지 않았습니다."
            with run.cond:
                run.automation_result = {"sent": "sent", "receipt": "receipt_failed",
                                         "delivery": "delivery_uncertain"}.get(stage, "not_sent")
                run.progress("자동화", message, failed=stage != "sent")
                run.automation_pending = False
                run.cond.notify_all()
            try:
                runner.store.save(run, required=True)
            except OSError:
                run.progress("자동화", "실행 기록을 저장하지 못했습니다.", failed=True)
