import json

import pytest

from dougle_gui import qna, reply
from dougle_gui.runs import restore

from .helpers import request
from .test_agents import QNA, qna_app
from .test_agents import codex_app as codex_app

review_app = qna_app


def test_review_delivery_once_to_owner_and_restore(review_app, monkeypatch):
    app, _, log = review_app
    monkeypatch.setenv("FAKE_QNA_BODY", json.dumps({"conclusion": "오후 3시부터 접수합니다."}))
    status, response, _ = request(app, "POST", "/api/qna", body=QNA)
    assert status == 200 and response["review_required"] is True
    text = response["text"]
    assert text.startswith("안녕하세요, 확인한 내용 안내드립니다.\n") and "오후 3시" in text
    assert len(app.runner.runs[response["ask_run"]].summary()["sends"]) == 1
    assert json.loads(log.read_text()) == {"target": "UME00001", "text": text}
    record = next(row for row in app.runner.store.load() if row["id"] == response["ask_run"])
    restored = restore(record)
    assert restored.status == "done" and restored.result == text
    assert restored.review_required and not restored.coverage_checked
    record.pop("review_required")
    assert not restore(record).review_required


@pytest.mark.parametrize(("case", "status"), [
    ("legacy", 400), ("unchecked", 400), ("empty", 400), ("private", 400),
    ("changed_owner", 409),
])
def test_review_delivery_rechecks_before_send(review_app, monkeypatch, case, status):
    app, _, log = review_app
    complete = qna.completed

    def draft(*args):
        run = complete(*args)
        run.coverage_checked = False
        run.review_required = case != "unchecked"
        if case == "legacy":
            run.result = "[확인 필요]\n" + run.result
        if case == "empty":
            run.result = "[확인 필요]\n\n**✦ dougle**"
        if case == "private":
            run.result = run.result.replace("격리", "private@example.com")
        if case == "changed_owner":
            app.destinations.change("add", {"type": "user", "name": "다른 DM", "target": "UOTHER", "self": True})
        return run

    monkeypatch.setattr(qna, "completed", draft)
    assert request(app, "POST", "/api/qna", body=QNA)[0] == status
    assert not log.exists()


def test_review_delivery_late_denial_sends_fixed_review(review_app, monkeypatch):
    app, _, log = review_app
    complete = qna.completed

    def denied(*args):
        run = complete(*args)
        run.denials.append({"name": "read"})
        return run

    monkeypatch.setattr(qna, "completed", denied)
    status, sent, _ = request(app, "POST", "/api/qna", body=QNA)
    # A refusal never blocks the self DM: without a checked review draft only the fixed wording is sent.
    assert status == 200 and sent["review_required"] and sent["text"] == reply.confirmation_request(gaps=["tool"])
    assert json.loads(log.read_text())["text"] == sent["text"]


def test_old_review_is_immutable_and_edits_are_still_private(review_app):
    from dougle_gui.runs import RunError

    runner = review_app[0].runner
    body = "안녕하세요, 확인한 내용 안내드립니다.\n확인해 주세요.\n\n**✦ dougle**"
    legacy = "[확인 필요]\n" + body
    record = dict(id="a"*12, kind="ask", created=1, status="done", result=legacy, structured_reply=True)
    ask = restore(record)
    runner.runs[ask.id] = ask
    assert ask.review_required and ask.result == record["result"] == legacy
    other = {"destination": {"type": "channel"}, "text": body.replace("확인해", "확인 부탁해")}
    for raw in (True, False):
        with pytest.raises(RunError, match="invalid_self_dm"):
            runner.send_slack(ask.id, [other], raw=raw, resend=True)
    with pytest.raises(RunError, match="invalid_self_dm"):
        runner.send_summary_image(ask, other, "", b"", False, raw=True)


def test_previous_compose_review_does_not_block_new_checked_copy_or_original(review_app):
    runner = review_app[0].runner
    parent = restore(dict(id="a"*12, kind="ask", status="done", result="일반 원문입니다."))
    preview = dict(kind="ask", phase="compose", parent=parent.id, structured_reply=True, status="done")
    old = restore(dict(preview, id="b"*12, review_required=True, created=1, result="처음 초안입니다."))
    runner.runs[old.id] = old
    assert runner._review_only(parent, ["편집한 초안입니다."])
    assert not runner._review_only(parent, [parent.result], raw=True)
    new = restore(dict(preview, id="c"*12, coverage_checked=True, created=2, result="다시 검증했습니다."))
    runner.runs[new.id] = new
    assert not runner._review_only(parent, [new.result])
    assert runner._review_only(parent, [old.result])
