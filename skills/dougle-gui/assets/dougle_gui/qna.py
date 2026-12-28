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
import uuid
from collections.abc import Callable
from concurrent.futures import Future
from contextlib import closing, contextmanager

from . import reply, self_receipt, slack_signature
from .agents import slack
from .runs import MAX_INPUT, Run, RunError, Runner

QNA_RUN_SECONDS = 3500
OPERATION = re.compile("[0-9a-f]{12}4[0-9a-f]{3}[89ab][0-9a-f]{15}")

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


def _deliveries(ask):
    """GUI self-DM deliveries. Messages the unattended investigation wrote by itself are recorded but never count."""
    return [r for r in ask.summary()["sends"] if str(r.get("delivery_id", "")).startswith("mcp-")]


def _settle_gaps(run):
    """A refusal or a missed read never blocks the self DM; it turns the answer into a private review draft.

    The runtime normally builds that draft from the checked investigation. Anything else gets fixed wording only."""
    if run.denials or run.gaps or not run.thread_read:
        if not (run.review_required and run.confirmation and run.confirmation == run.result):
            draft = reply.confirmation_request(gaps=run.gap_keys() or ["tool"])
            run.result = run.confirmation = draft
            run.review_required, run.coverage_checked = True, False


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
            if run.cancel_requested:
                raise RunError(f"qna_{run.phase}_failed", 502)
            if run.status == "done" and run.result.strip():
                _settle_gaps(run)
            if run.status == "failed" and run.reply_error in reply.NOTICES:
                raise RunError(run.reply_error, 422)
            if run.status == "done" and run.result.strip():
                runner.store.save(run, required=True)
                return run
            if run.status == "failed" and run.engine == "codex" and run.result.endswith(slack.SETUP):
                raise RunError("slack_mcp_unavailable", 503)
            # A Slack write by the failed attempt is never repeated by another agent.
            if (not (run.status == "failed" and run.engine == "claude" and run.usage_limited)
                    or run.slack_write_attempted or run.summary()["sends"]):
                raise RunError(f"qna_{run.phase}_failed", 502)
        # The reserved flow can change agent once. Never retry the delivery stage.
        runner.fallback_qna()


def start_gui(runner: Runner, destinations, text: str) -> Run:
    """Each explicit GUI submission starts its own investigation and single delivery."""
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


def _ledger_key(ask, origin):
    # Older runs shared a channel:ts claim. Never infer their operation from a newer ask.
    if ask.qna_key is None:
        return origin
    if (not isinstance(ask.qna_key, str) or not ask.qna_key.startswith(("op:claude:", "op:codex:"))
            or not OPERATION.fullmatch(ask.qna_key.split(":", 2)[2])):
        raise RunError("qna_request_conflict", 409)
    return ask.qna_key


@contextmanager
def _claim(db, request_id, fingerprint, attempts):
    # Never reopen a delivery claim or borrow evidence from another operation.
    with db:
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


def _ledger(home):
    info = home.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o022:
        raise RunError("unsafe_qna_home", 503)
    directory = home / "qna"
    directory.mkdir(mode=0o700, exist_ok=True)
    info = directory.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise RunError("unsafe_qna_storage", 503)
    return directory / "requests.sqlite3"


def _result(ask, send, link):
    return {"status": "sent", "agent": ask.engine, "link": link, "text": ask.result,
            "ask_run": ask.id, "compose_run": ask.id, "send_run": send.id,
            **({"review_required": True} if ask.review_required else {})}


def _pending_send(ask, send, destination, *, resend=False, manual=False):
    records = _deliveries(ask)
    if (ask.kind != "ask" or ask.phase != "run" or (ask.root or ask.id) != ask.id or ask.parent
            or send.kind != "ask" or send.phase != "send" or send.parent != ask.id or send.root != ask.id
            or (not manual and ask.engine != "claude") or send.engine != ask.engine or send.source != ask.source
            or ask.status != "done" or not ask.closed or not send.closed
            or send.status not in (("done", "failed") if manual else ("done",))
            or ask.cancel_requested or send.cancel_requested or send.denials or send.summary()["sends"]
            or not ask.structured_reply or not (ask.coverage_checked ^ ask.review_required)
            or not reply.safe(ask.result) or not ask.finished or not send.finished
            or not ask.finished <= send.created or (not resend and send.created > ask.finished + 120) or not 0 < send.finished - send.created <= 120
            or not records or (not resend and any(not r.get("resend") for r in records[1:]))
            or json.loads(send.result) != {"t1": None}):
        raise RunError("delivery_uncertain", 409)
    record = records[-1 if resend else 0]
    if (record.get("delivery_id") != f"mcp-{send.id}-t1" or record["kind"] != "slack_send_uncertain"
            or record.get("destination") != destination or record.get("thread_ts") is not None
            or record.get("error") != "no_confirmed_receipt" or record.get("resend") is not resend
            or record.get("permalink") or abs(record["at"] - send.created) > 1):
        raise RunError("delivery_uncertain", 409)
    return record


def _readback(runner, destinations, ask, send, destination, timeout, *, resend=False):
    try:
        _pending_send(ask, send, destination, resend=resend)
    except RunError:
        raise RunError("delivery_uncertain", 502) from None
    if owner(destinations) != destination:
        raise RunError("delivery_uncertain", 502)
    try:
        binary = runner._codex_binary()
    except (OSError, RunError):
        raise RunError("delivery_uncertain", 502) from None
    link = self_receipt.lookup(binary, runner.workdirs["codex"], destination["target"], ask.result,
                               send.created, send.finished, timeout=timeout)
    if not link or owner(destinations) != destination or send.cancel_requested or ask.cancel_requested:
        raise RunError("delivery_uncertain", 502)
    return link


def _record_readback(runner, ask, send, destination, link, *, resend=False):
    with ask.cond, send.cond:
        record = _pending_send(ask, send, destination, resend=resend)
        record.update(kind="slack_send", channel=destination["target"], parts=1, permalink=link,
                      duplicate=False, confirmed_by="self_dm_history")
        record.pop("error")
        if not resend:
            ask.automation_result = "sent"
        ask.progress("내 DM", "본인 DM에서 같은 시각에 보낸 문안 한 건을 확인했습니다. 다시 보내지 않았습니다.")
        send.result = json.dumps({"t1": link})
        send.emit({"kind": "result", "ok": True, "text": send.result})
    runner.store.save(send)
    runner.store.save(ask)


def _commit_receipt(db, request_id, fingerprint, result):
    with db:
        changed = db.execute("UPDATE requests SET result=?,state='sent' "
                             "WHERE id=? AND fingerprint=? AND state='sending' AND result IS NULL",
                             (json.dumps(result), request_id, fingerprint))
        if not changed.rowcount:
            raise RunError("qna_pending_or_uncertain", 409)


def _fingerprint(ask, request_id):
    # A Claude quota fallback finishes in Codex but the original request still names Claude.
    requested = _ledger_key(ask, request_id).split(":")[1] if ask.qna_key is not None else ask.engine
    request = {"agent": requested, "source": "3qna 자동화", "request_id": request_id, "input": ask.title}
    return hashlib.sha256(json.dumps(request, sort_keys=True).encode()).hexdigest()


def recover(runner, destinations, data):
    """Read-only Slack reconciliation. No send/launch path and no caller-provided evidence."""
    if (not isinstance(data, dict) or data.keys() != {"ask_run", "send_run"} or
            not all(isinstance(v, str) and re.fullmatch("[0-9a-f]{12}", v) for v in data.values())):
        raise RunError("invalid_qna_request")
    if destinations.path is None or runner.store.root is None:
        raise RunError("qna_storage_required", 503)
    try:
        with runner.qna_flow("claude"):
            ask = runner.runs.get(data["ask_run"])
            send = runner.runs.get(data["send_run"])
            if not ask or not send or ask.source not in (None, "3qna 자동화") or not slack.qna_origin(ask.title):
                raise RunError("invalid_qna_request")
            request_id = ":".join(slack.qna_origin(ask.title))
            fingerprint = _fingerprint(ask, request_id)
            request_id = _ledger_key(ask, request_id)
            destination = owner(destinations)
            ledger = _ledger(destinations.path.parent)
            with closing(sqlite3.connect(ledger.as_uri() + "?mode=rw", uri=True)) as db:
                db.execute("PRAGMA synchronous=FULL")
                row = db.execute("SELECT state,result FROM requests WHERE id=? AND fingerprint=?",
                                 (request_id, fingerprint)).fetchone()
                if row and row[0] == "sent":
                    previous = json.loads(row[1])
                    if previous.get("ask_run") == ask.id and previous.get("send_run") == send.id:
                        return previous
                if row != ("sending", None) or ask.automation_result != "delivery_uncertain":
                    raise RunError("qna_pending_or_uncertain", 409)
                link = _readback(runner, destinations, ask, send, destination, 15)
                result = _result(ask, send, link)
                _commit_receipt(db, request_id, fingerprint, result)
                _record_readback(runner, ask, send, destination, link)
                return result
    except (sqlite3.Error, OSError, ValueError, TypeError, KeyError):
        raise RunError("qna_unavailable", 503) from None


def _deliver(runner, destinations, ask, destination, deadline, *, resend=False):
    target = {"key": "t1", "destination": destination, "channel": destination["target"],
              "thread_ts": None, "text": ask.result}
    ask.progress("내 DM", "전송을 시작했습니다.")
    try:
        send = runner.send_slack(ask.id, [target], self_only=True, resend=resend)
    except RunError:
        raise RunError("delivery_uncertain", 502) from None
    with send.cond:
        if not send.cond.wait_for(lambda: send.closed, max(0, deadline - time.monotonic())):
            runner.cancel(send.id)
            raise RunError("delivery_uncertain", 502)
    link = json.loads(send.result or "{}").get("t1")
    recovered = False
    if send.status == "done" and not link and send.engine == "claude":
        ask.progress("내 DM", "전송 링크가 없어 본인 DM 기록을 조회합니다. 다시 보내지 않습니다.")
        link = _readback(runner, destinations, ask, send, destination, min(15, deadline - time.monotonic()), resend=resend)
        recovered = True
    if send.status != "done" or not link:
        raise RunError("delivery_uncertain", 502)
    result = _result(ask, send, link)
    if recovered:
        _record_readback(runner, ask, send, destination, link, resend=resend)
    return result


def resend(runner, destinations, data):
    """Explicit manual operation on the immutable original receipt. Never retry an open claim."""
    if (data.keys() != {"ask_run", "request_id", "operation_id"}
            or not all(isinstance(v, str) for v in data.values())
            or not re.fullmatch("[0-9a-f]{12}", data["ask_run"])
            or not OPERATION.fullmatch(data["operation_id"])):
        raise RunError("invalid_qna_request")
    if destinations.path is None or runner.store.root is None:
        raise RunError("qna_storage_required", 503)
    ask = runner.runs.get(data["ask_run"])
    if not ask or ask.engine not in ("codex", "claude"):
        raise RunError("run_not_found", 404)
    origin, operation = data["request_id"], data["operation_id"]
    request_id = _ledger_key(ask, origin)
    try:
        with runner.qna_flow(ask.engine, wait=False), closing(sqlite3.connect(
                _ledger(destinations.path.parent).as_uri() + "?mode=rw", uri=True)) as db:
            db.execute("PRAGMA synchronous=FULL")
            destination = owner(destinations)
            with db:
                db.execute("BEGIN IMMEDIATE")
                row = db.execute("SELECT state,result,fingerprint FROM requests WHERE id=?", (request_id,)).fetchone()
                if not row or ":".join(slack.qna_origin(ask.title) or ()) != origin:
                    raise RunError("qna_pending_or_uncertain", 409)
                prior = _deliveries(ask)
                if (not ask.structured_reply or not ask.closed or ask.status != "done"
                        or not (ask.coverage_checked ^ ask.review_required) or not prior
                        or prior[0].get("destination") != destination or prior[0].get("thread_ts") is not None
                        or any(r.get("error") == "delivery_in_progress" for r in prior)):
                    raise RunError("qna_request_conflict", 409)
                if row[0] == "sent" and row[1] and ask.automation_result == "sent":
                    original = json.loads(row[1])
                    if (original.get("ask_run") != ask.id or original.get("text") != ask.result
                            or original.get("agent", ask.engine) != ask.engine
                            or prior[0].get("delivery_id") != f"mcp-{original['send_run']}-t1"
                            or prior[0].get("permalink") != original.get("link") or not original.get("link")
                            or prior[0]["kind"] != "slack_send"):
                        raise RunError("qna_request_conflict", 409)
                elif row[:2] == ("sending", None) and ask.automation_result == "delivery_uncertain":
                    match = re.fullmatch("mcp-([0-9a-f]{12})-t1", prior[0].get("delivery_id", ""))
                    send = runner.runs.get(match[1]) if match else None
                    if not send or row[2] != _fingerprint(ask, origin):
                        raise RunError("qna_request_conflict", 409)
                    _pending_send(ask, send, destination, manual=True)
                else:
                    raise RunError("qna_pending_or_uncertain", 409)
                db.execute("CREATE TABLE IF NOT EXISTS resends (operation TEXT PRIMARY KEY, id TEXT, ask TEXT, result TEXT)")
                old = db.execute("SELECT id,ask,result FROM resends WHERE operation=?", (operation,)).fetchone()
                if old:
                    if old[:2] != (request_id, ask.id):
                        raise RunError("qna_request_conflict", 409)
                    if old[2]:
                        return json.loads(old[2])
                    raise RunError("qna_pending_or_uncertain", 409)
                db.execute("INSERT INTO resends VALUES (?,?,?,NULL)", (operation, request_id, ask.id))
            result = _deliver(runner, destinations, ask, destination, time.monotonic() + QNA_RUN_SECONDS, resend=True)
            with db:
                db.execute("UPDATE resends SET result=? WHERE operation=?", (json.dumps(result), operation))
            return result
    except (sqlite3.Error, OSError, ValueError, KeyError, TypeError):
        raise RunError("qna_unavailable", 503) from None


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
    # The origin identifies what to investigate, never whether a new submission may run.
    request_id = f"op:{data['agent']}:{uuid.uuid4().hex}"
    origin = slack.qna_origin(data["input"])
    if origin:
        # Preserve the original two-line ledger fingerprint across GUI and relay requests.
        data = {**data, "input": data["input"].replace(slack.QNA_INSTRUCTION + " ", slack.QNA_INSTRUCTION + "\n", 1)}
    fingerprint = hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()
    attempts = []
    stage = "investigation"
    try:
        with closing(sqlite3.connect(_ledger(home))) as db:
            db.execute("PRAGMA synchronous=FULL")
            db.execute("CREATE TABLE IF NOT EXISTS requests (id TEXT PRIMARY KEY, fingerprint TEXT, result TEXT)")
            with db:
                db.execute("BEGIN IMMEDIATE")
                if "state" not in {row[1] for row in db.execute("PRAGMA table_info(requests)")}:
                    db.execute("ALTER TABLE requests ADD COLUMN state TEXT")
            if not origin or data["request_id"] != ":".join(origin):
                raise RunError("invalid_qna_request")
            destination = owner(destinations)
            with runner.qna_flow(data["agent"], key=request_id):
                def launch():
                    run = runner.start("ask", data["input"], source=data["source"] if started is None else None)
                    attempts.append(run)
                    if started is not None and not started.done():
                        started.set_result(run)
                    return run

                with _claim(db, request_id, fingerprint, attempts):
                    ask = completed(runner, launch, deadline)
                    with ask.cond:
                        _settle_gaps(ask)
                    if owner(destinations) != destination:
                        raise RunError("qna_settings_changed", 409)
                    text = ask.result
                    if not slack_signature.signed(text):
                        raise RunError("slack_signature_required")
                    if not ask.structured_reply or not reply.safe(text):
                        raise RunError("invalid_qna_body")
                    if ask.review_required:
                        if ask.coverage_checked or not reply.valid_review(text):
                            raise RunError("invalid_qna_body")
                    elif not ask.coverage_checked:
                        raise RunError("invalid_qna_body")
                    if time.monotonic() >= deadline:
                        raise RunError("qna_timeout", 504)
                with db:
                    changed = db.execute("UPDATE requests SET state='sending' "
                                         "WHERE id=? AND fingerprint=? AND result IS NULL AND state='active'",
                                         (request_id, fingerprint))
                    if not changed.rowcount:
                        raise RunError("qna_pending_or_uncertain", 409)
                stage = "delivery"
                result = _deliver(runner, destinations, ask, destination, deadline)
                stage = "receipt"
                _commit_receipt(db, request_id, fingerprint, result)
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
                              "누락된 조건과 서로 다른 안내를 확인한 뒤 문안을 검토해 주세요.")
                    run.progress("다음 조치", action)
                run.progress("자동화", message, failed=stage != "sent")
                run.automation_pending = False
                run.cond.notify_all()
            try:
                runner.store.save(run, required=True)
            except OSError:
                run.progress("자동화", "실행 기록을 저장하지 못했습니다.", failed=True)
