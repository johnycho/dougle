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
from contextlib import closing, contextmanager

from . import reply, slack_signature
from .agents import slack
from .runs import MAX_INPUT, SEND_EVENTS, Run, RunError, Runner

QNA_RUN_SECONDS = 3500

# Matches the relay's positive evidence list. Generic failures may include a write attempt.
PRE_SEND = {
    (502, "qna_read_failed"), (502, "qna_permission_denied"),
    (409, "another_run_active"), (409, "qna_settings_changed"),
    (400, "invalid_qna_body"), (400, "slack_signature_required"),
} | {(422, code) for code in reply.NOTICES}


def owner(destinations) -> dict:
    entries = [d for d in destinations.list()["destinations"] if d["type"] == "user" and d["self"] is True]
    if len(entries) != 1:
        raise RunError("unique_self_dm_required", 409)
    return entries[0]


def _blocked(run):
    return bool(run.denials) and not (
        run.partial_reason and not run.blocked_denial and run.thread_read and run.review_required
        and run.confirmation and run.confirmation == run.result
    )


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
            if _blocked(run):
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


def _legacy_failure(store, data):
    """Every historical attempt must independently prove it stopped before delivery."""
    records = store.load()
    origin = slack.qna_origin(data["input"])
    related = [row for row in records if isinstance(row.get("title"), str)
               and slack.qna_origin(row["title"]) == origin]
    # Before GUI automation, manual one-line asks were independent of the relay.
    matches = [row for row in related if row.get("source") or row.get("automation_result")
               or row["title"] == data["input"]]
    if not matches or any(type(row.get("created")) not in (int, float) for row in matches):
        return False
    matches.sort(key=lambda row: row["created"])
    if matches[-1].get("automation_result") != "not_sent":
        return False
    roots = {row["id"] for row in related}
    if any(e.get("kind") in SEND_EVENTS for row in related for e in row.get("events", []) if isinstance(e, dict)):
        return False
    if any(row.get("parent") in roots or (row.get("root") in roots and row["id"] not in roots)
           for row in records):
        return False
    for run in matches:
        events = run.get("events")
        if (run["title"] != data["input"] or run.get("source") != data["source"]
                or run.get("engine") != data["agent"] or run.get("kind") != "ask" or run.get("phase") != "run"
                or run.get("root") != run["id"] or run.get("parent") is not None
                or run.get("structured_reply") is not True or run.get("status") not in ("done", "failed")
                or run.get("automation_result") not in (None, "not_sent")
                or not isinstance(events, list) or len(events) < 2
                or any(not isinstance(e, dict) or e.get("kind") in SEND_EVENTS
                       or e.get("name") in ("내 DM", "slack_send_message") for e in events)):
            return False
        if run.get("automation_result") == "not_sent":
            if events[-1].get("kind") != "stderr" or events[-1].get("text") not in {
                "자동화 · 추가 권한이 거부되어 내 DM을 보내지 않았습니다.",
                "자동화 · 검증 또는 전송 준비에 실패해 내 DM을 보내지 않았습니다.",
            }:
                return False
            events = events[:-1]
        # Older records lack automation_result. A terminal denial in both the result
        # and the saved run stopped completed() even if the CLI itself exited 0.
        if (len(events) < 2 or events[-1].get("kind") != "exit" or events[-1].get("status") != run["status"]
                or events[-2].get("kind") != "result"):
            return False
        denied = run.get("denials")
        if not (isinstance(denied, list) and denied and events[-2].get("denials") == denied):
            return False
    return True


@contextmanager
def _claim(db, request_id, fingerprint, prior, attempts):
    # NULL state denotes legacy only. A crash with an active claim can never reuse older evidence.
    with db:
        if prior:
            changed = db.execute(
                "UPDATE requests SET state='active' WHERE id=? AND fingerprint=? AND result IS NULL AND state IS ?",
                (request_id, fingerprint, prior[2]))
        else:
            changed = db.execute("INSERT OR IGNORE INTO requests(id,fingerprint,state) VALUES (?,?,'active')",
                                 (request_id, fingerprint))
        if not changed.rowcount:
            raise RunError("qna_pending_or_uncertain", 409)
    try:
        yield
    except RunError as exc:
        if ((exc.status, exc.code) in PRE_SEND and all(
                run.closed and not run.cancel_requested and not run.slack_write_attempted
                and not run.summary()["sends"] for run in attempts)):
            with db:
                db.execute("UPDATE requests SET state='retryable' WHERE id=? AND state='active' AND result IS NULL",
                           (request_id,))
        raise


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
            with db:
                db.execute("BEGIN IMMEDIATE")
                if "state" not in {row[1] for row in db.execute("PRAGMA table_info(requests)")}:
                    db.execute("ALTER TABLE requests ADD COLUMN state TEXT")
                prior = db.execute("SELECT fingerprint, result, state FROM requests WHERE id=?", (request_id,)).fetchone()
            if prior:
                if prior[0] != fingerprint:
                    raise RunError("qna_request_conflict", 409)
                if prior[1] is not None:
                    if started is not None:
                        raise RunError("qna_already_sent", 409)
                    result = json.loads(prior[1])
                    result.setdefault("agent", data["agent"])
                    return result
                if prior[2] != "retryable" and not (prior[2] is None and _legacy_failure(runner.store, data)):
                    raise RunError("qna_pending_or_uncertain", 409)

            if not origin or request_id != ":".join(origin):
                raise RunError("invalid_qna_request")
            destination = owner(destinations)
            with runner.qna_flow(data["agent"], interactive=started is not None):
                def launch():
                    run = runner.start("ask", data["input"], source=data["source"] if started is None else None)
                    attempts.append(run)
                    if started is not None and not started.done():
                        started.set_result(run)
                    return run

                with _claim(db, request_id, fingerprint, prior, attempts):
                    ask = completed(runner, launch, deadline)
                    if _blocked(ask):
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
                with db:
                    changed = db.execute("UPDATE requests SET state='sending' "
                                         "WHERE id=? AND fingerprint=? AND result IS NULL AND state='active'",
                                         (request_id, fingerprint))
                    if not changed.rowcount:
                        raise RunError("qna_pending_or_uncertain", 409)
                stage = "delivery"
                ask.progress("내 DM", "전송을 시작했습니다.")
                try:
                    send = runner.send_slack(ask.id, [target], self_only=True)
                except RunError:
                    raise RunError("delivery_uncertain", 502) from None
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
                    db.execute("UPDATE requests SET result=?,state='sent' WHERE id=?", (json.dumps(result), request_id))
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
            elif attempts[-1].denials:
                message = "추가 권한이 거부되어 내 DM을 보내지 않았습니다."
            elif attempts[-1].status == "done" and not attempts[-1].thread_read:
                message = "Slack 원문 또는 답글을 확인하지 못해 내 DM을 보내지 않았습니다."
            else:
                message = "검증 또는 전송 준비에 실패해 내 DM을 보내지 않았습니다."
            with run.cond:
                run.automation_result = {"sent": "sent", "receipt": "receipt_failed",
                                         "delivery": "delivery_uncertain"}.get(stage, "not_sent")
                if stage == "investigation":
                    why = "thread" if not run.thread_read else "conflict" if "conflict" in run.reply_error else "general"
                    try:
                        preview = reply.confirmation_request(why)
                    except (ValueError, OSError):
                        preview = "확인이 필요한 부분 · 공통 문안 규칙을 불러오지 못했습니다."
                    run.progress("확인 요청 예시 · 미전송", preview)
                    action = ("Slack 연결과 원문 및 전체 답글 접근 권한을 확인해 주세요." if not run.thread_read else
                              "거부된 작업의 권한과 읽기 전용 연결을 확인해 주세요." if run.denials else
                              "자동 전송이 아닌 직접 검토가 필요합니다." if run.slack_write_attempted else
                              "누락된 조건과 서로 다른 안내를 확인한 뒤 문안을 검토해 주세요.")
                    run.progress("다음 조치", action)
                run.progress("자동화", message, failed=stage != "sent")
                run.automation_pending = False
                run.cond.notify_all()
            try:
                runner.store.save(run, required=True)
            except OSError:
                run.progress("자동화", "실행 기록을 저장하지 못했습니다.", failed=True)
