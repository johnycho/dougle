"""Local 3qna automation: investigate the Slack inquiry and send the answer to the owner's own DM once."""

from __future__ import annotations

import re
import threading
import time
from collections.abc import Callable
from concurrent.futures import Future

from .agents import slack
from .runs import MAX_INPUT, Run, RunError, Runner

QNA_RUN_SECONDS = 3500


def owner(destinations) -> dict:
    """The registered self DM. It is where the automation sends; it is not a check on the answer."""
    entries = [d for d in destinations.list()["destinations"] if d["type"] == "user" and d["self"] is True]
    if len(entries) != 1:
        raise RunError("unique_self_dm_required", 409)
    return entries[0]


def completed(runner: Runner, launch: Callable[[], Run], deadline: float) -> Run:
    """Wait for the investigation. A Claude usage limit starts the same question once in Codex."""
    while True:
        if time.monotonic() >= deadline:
            raise RunError("qna_timeout", 504)
        run = launch()
        with run.cond:
            if not run.cond.wait_for(lambda: run.closed, max(0, deadline - time.monotonic())):
                runner.cancel(run.id)
                raise RunError("qna_timeout", 504)
            if run.cancel_requested:
                raise RunError(f"qna_{run.phase}_failed", 502)
            if run.status == "done" and run.result.strip():
                runner.store.save(run, required=True)
                return run
            if run.status == "failed" and run.engine == "codex" and run.result.endswith(slack.SETUP):
                raise RunError("slack_mcp_unavailable", 503)
            if not (run.status == "failed" and run.engine == "claude" and run.usage_limited):
                raise RunError(f"qna_{run.phase}_failed", 502)
        runner.fallback_qna()


def start_gui(runner: Runner, destinations, text: str) -> Run:
    """Each explicit GUI submission starts its own investigation and delivery."""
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


def _deliver(runner, destinations, ask, deadline, *, resend=False):
    destination = owner(destinations)
    target = {"key": "t1", "destination": destination, "channel": destination["target"],
              "thread_ts": None, "text": ask.result}
    ask.progress("내 DM", "전송을 시작했습니다.")
    send = runner.send_slack(ask.id, [target], self_only=True, resend=resend)
    with send.cond:
        if not send.cond.wait_for(lambda: send.closed, max(0, deadline - time.monotonic())):
            runner.cancel(send.id)
            raise RunError("delivery_failed", 502)
    if send.status != "done":
        raise RunError("delivery_failed", 502)
    link = runner.links(send).get("t1")
    return {"status": "sent", "agent": ask.engine, "link": link, "text": ask.result,
            "ask_run": ask.id, "compose_run": ask.id, "send_run": send.id, **({"review_required": True} if ask.review_required else {})}


def resend(runner, destinations, data):
    """Send a finished automation answer to the self DM again, on explicit request."""
    if not isinstance(data, dict) or not isinstance(data.get("ask_run"), str):
        raise RunError("invalid_qna_request")
    ask = runner.runs.get(data["ask_run"])
    if not ask or ask.kind != "ask" or ask.status != "done" or not ask.result.strip():
        raise RunError("run_not_found", 404)
    with runner.qna_flow(ask.engine or runner.agent_selection()[0], wait=False):
        return _deliver(runner, destinations, ask, time.monotonic() + QNA_RUN_SECONDS, resend=True)


def execute(runner: Runner, destinations, data: dict, *, started=None) -> dict:
    if (not isinstance(data, dict) or set(data) != {"request_id", "agent", "input", "source"}
            or not all(isinstance(value, str) for value in data.values())
            or data["agent"] not in ("claude", "codex") or data["source"] != "3qna 자동화"
            or not re.fullmatch(r"[CGD][A-Z0-9]{2,30}:[0-9]{10}\.[0-9]{6}", data["request_id"])
            or not data["input"].strip() or "\0" in data["input"] or len(data["input"].strip()) > MAX_INPUT):
        raise RunError("invalid_qna_request")
    origin = slack.qna_origin(data["input"])
    if not origin or data["request_id"] != ":".join(origin):
        raise RunError("invalid_qna_request")
    text = data["input"].replace(slack.QNA_INSTRUCTION + " ", slack.QNA_INSTRUCTION + "\n", 1)
    deadline = time.monotonic() + QNA_RUN_SECONDS
    owner(destinations)
    attempts = []
    stage = "investigation"
    try:
        with runner.qna_flow(data["agent"]):
            def launch():
                run = runner.start("ask", text, source=data["source"] if started is None else None)
                attempts.append(run)
                if started is not None and not started.done():
                    started.set_result(run)
                return run

            ask = completed(runner, launch, deadline)
            stage = "delivery"
            result = _deliver(runner, destinations, ask, deadline)
            stage = "sent"
            return result
    finally:
        for run in attempts:
            message = {"sent": "내 DM으로 보냈습니다.",
                       "delivery": "내 DM 전송에 실패했습니다."}.get(stage, "조사를 마치지 못해 내 DM을 보내지 않았습니다.")
            with run.cond:
                run.automation_result = {"sent": "sent", "delivery": "delivery_failed"}.get(stage, "not_sent")
                run.progress("자동화", message, failed=stage != "sent")
                run.automation_pending = False
                run.cond.notify_all()
            try:
                runner.store.save(run, required=True)
            except OSError:
                run.progress("자동화", "실행 기록을 저장하지 못했습니다.", failed=True)
