import json
import sqlite3

import pytest

from dougle_gui import runs, self_receipt, slack_signature

from .helpers import request
from .test_agents import DM_LINK, QNA
from .test_agents import codex_app as codex_app
from .test_agents import qna_app as qna_app

USER = "UME00001"
BODY = "**안내**\n- 확인\n\n**✦ dougle**"
ROW = {"user": USER, "text": "*안내*\n• 확인\n*✦ dougle* *다음을 사용하여 보냄* <@UAPP0001>", "ts": "1700000001.000002"}
DATA = {"channel_id": "DTEST001", "has_more": False, "messages": [ROW]}


def verify(data):
    return self_receipt.verify(data, USER, BODY, 1700000000, 1700000002)


def test_receipt():
    assert verify(DATA) == DM_LINK
    for change in (
        {"channel_id": "COTHER01"},
        {"has_more": True},
        {"messages": []},
        {"messages": [ROW, ROW]},
        {"response_metadata": {"next_cursor": "a"}},
        {"truncated": True},
        {"ok": False},
    ):
        assert not verify(DATA | change)
    for change in (
        {"user": "UOTHER01"},
        {"ts": "1700000003.000001"},
        {"edited": {"ts": "1"}},
        {"thread_ts": "1"},
        {"text": BODY + "!"},
        {"bot_id": "BTEST001"},
        {"channel": "DOTHER01"},
        {"subtype": "bot_message"},
    ):
        assert not verify(DATA | {"messages": [ROW | change]})


@pytest.mark.parametrize("mode", ["post", "lookup", "recover", "legacy"])
def test_single_delivery(qna_app, monkeypatch, mode):
    app, _, log = qna_app
    monkeypatch.setenv("FAKE_CLAUDE_QNA", "1")
    monkeypatch.setenv("FAKE_NO_LINK", "1")
    if mode == "post":
        monkeypatch.setenv("FAKE_POST_RECEIPT", DM_LINK)
    if mode == "lookup":
        monkeypatch.setenv("FAKE_SELF_HISTORY", "1")
    body = dict(QNA, agent="claude")
    status, result, _ = request(app, "POST", "/api/qna", body=body)
    ask, send = sorted(app.runner.runs.values(), key=lambda r: r.created)
    if mode in ("recover", "legacy"):
        assert status == 502, result
        monkeypatch.setenv("FAKE_SELF_HISTORY", "1")
        if mode == "legacy":
            with sqlite3.connect(app.home / "qna" / "requests.sqlite3") as db:
                db.execute("UPDATE requests SET id=?", (body["request_id"],))
        for saved in app.runner.store.load():
            if mode == "legacy":
                saved.pop("qna_key", None)
            app.runner.runs[saved["id"]] = runs.restore(saved)
        ask, send = app.runner.runs[ask.id], app.runner.runs[send.id]
        ids = {"ask_run": ask.id, "send_run": send.id}
        path = "/api/qna/receipt"
        assert request(app, "POST", path, body=ids | {"link": DM_LINK})[0] == 400
        status, result, _ = request(app, "POST", path, body=ids)
        assert request(app, "POST", path, body=ids)[1] == result
    assert status == 200, result
    assert result["link"] == json.loads(send.result)["t1"] == ask.summary()["sends"][0]["permalink"]
    assert ask.automation_result == "sent"
    with sqlite3.connect(app.home / "qna" / "requests.sqlite3") as db:
        assert json.loads(db.execute("SELECT result FROM requests").fetchone()[0]) == result
    assert len(log.read_text().splitlines()) == 1 and len(app.runner.runs) == 2


def test_detailed():
    message = (
        "Channel: DM (DTEST001)\n\n=== Message from User <a@example.org> (UME00001) at 2026-12-24 17:29:20 KST === \n"
        "Message TS: 1700000001.000002\n> *안내*\n> • 확인\n> *✦ dougle*\n> *다음을 사용하여 보냄* <@UAPP0001|Claude>"
    )
    data = {"messages": message, "owner_id": USER, "pagination_info": "There are no more messages available.\n"}
    assert verify(data) == DM_LINK
    for change in (
        {"owner_id": "UOTHER01"},
        {"messages": message + "\n" + message},
        {"pagination_info": "next"},
        {"messages": message.replace("Claude", "Other")},
        {"messages": message.replace("UME00001", "UOTHER01")},
    ):
        assert not verify(data | change)


@pytest.mark.parametrize("agent", ["claude", "codex"])
def test_manual(qna_app, monkeypatch, agent):
    app, _, log = qna_app
    monkeypatch.setenv("FAKE_CLAUDE_QNA", "1")
    body = QNA | {"agent": agent}
    status, original, _ = request(app, "POST", "/api/qna", body=body)
    assert status == 200
    path = "/api/qna/resend"
    op = {
        "operation_id": "123456789abc4def8123456789abcdef",
        "ask_run": original["ask_run"],
        "request_id": QNA["request_id"],
    }
    for change in ({"text": "x"}, {"operation_id": "0" * 32}, {"request_id": "wrong"}, {"target": "UOTHER01"}):
        assert request(app, "POST", path, body=op | change)[0] in (400, 409)
    status, sent, _ = request(app, "POST", path, body=op)
    assert status == 200, sent
    assert sent["send_run"] != original["send_run"] and sent["text"] == original["text"]
    assert request(app, "POST", path, body=op)[1] == sent
    with sqlite3.connect(app.home / "qna" / "requests.sqlite3") as db:
        assert json.loads(db.execute("SELECT result FROM requests").fetchone()[0]) == original
    assert [json.loads(line) for line in log.read_text().splitlines()] == [
        {"target": USER, "text": original["text"]}
    ] * 2
    monkeypatch.setenv("FAKE_NO_LINK", "1")
    monkeypatch.setenv("FAKE_LINK", "bad")
    failed = op | {"operation_id": "223456789abc4def8123456789abcdef"}
    assert request(app, "POST", path, body=failed)[0] == 502
    assert request(app, "POST", path, body=failed)[0] == 409
    assert len(log.read_text().splitlines()) == 3
    monkeypatch.delenv("FAKE_LINK")
    monkeypatch.delenv("FAKE_NO_LINK")
    fresh = op | {"operation_id": "323456789abc4def8123456789abcdef"}
    assert request(app, "POST", path, body=fresh)[0] == 200
    assert request(app, "POST", path, body=failed)[0] == 409
    assert len(log.read_text().splitlines()) == 4


def test_hook_requires_claim_and_approved_response(tmp_path):
    target = {"channel": USER, "key": "t1", "thread_ts": None, "body": slack_signature.digest(BODY)}
    event = {
        "tool_input": {"channel_id": USER, "message": BODY, "unfurl_app_links": False},
        "tool_name": "send",
        "tool_use_id": "approved",
        "tool_response": {"content": [{"type": "text", "text": json.dumps({"permalink": DM_LINK})}]},
    }
    assert slack_signature.matches_delivery(event, "send", tmp_path, [target])
    file = tmp_path / "t1.receipt"
    for change in (
        {"tool_use_id": "other"},
        {"tool_name": "other"},
        {"tool_response": {"message": DM_LINK}},
        {"tool_response": {"isError": True, "permalink": DM_LINK}},
        {"tool_input": event["tool_input"] | {"message": "changed"}},
    ):
        slack_signature.capture_receipt(event | change, "send", tmp_path, [target])
        assert not file.exists()
    slack_signature.capture_receipt(event, "send", tmp_path, [target])
    assert file.read_text() == DM_LINK


@pytest.mark.parametrize("agent", ["claude", "codex"])
def test_uncertain_manual(qna_app, monkeypatch, agent):
    app, _, log = qna_app
    monkeypatch.setenv("FAKE_CLAUDE_QNA", "1")
    monkeypatch.setenv("FAKE_NO_LINK", "1")
    monkeypatch.setenv("FAKE_LINK", "bad")
    body = QNA | {"agent": agent}
    assert request(app, "POST", "/api/qna", body=body)[0] == 502
    ask, send = sorted(app.runner.runs.values(), key=lambda r: r.created)
    path = "/api/qna/resend"
    op = {"operation_id": "123456789abc4def8123456789abcdef", "ask_run": ask.id, "request_id": QNA["request_id"]}
    monkeypatch.delenv("FAKE_LINK")
    monkeypatch.delenv("FAKE_NO_LINK")
    send.closed = False
    assert request(app, "POST", path, body=op)[0] == 409
    send.closed = True
    with app.runner.qna_flow(agent):
        assert request(app, "POST", path, body=op)[0] == 409
    status, sent, _ = request(app, "POST", path, body=op)
    assert status == 200, sent
    assert request(app, "POST", path, body=op)[1] == sent
    assert ask.automation_result == "delivery_uncertain" and json.loads(send.result) == {"t1": None}
    assert len(log.read_text().splitlines()) == 2
