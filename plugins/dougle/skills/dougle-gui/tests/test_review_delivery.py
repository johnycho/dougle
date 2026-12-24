import json

import pytest

from dougle_gui import qna
from dougle_gui.runs import restore

from .helpers import request
from .test_agents import QNA, qna_app
from .test_agents import codex_app as codex_app

review_app = qna_app


def test_review_delivery_once_to_owner_and_restore(review_app, monkeypatch):
    app, _, log = review_app
    monkeypatch.setenv("FAKE_QNA_BODY", json.dumps({"conclusion": "오후 3시부터 접수합니다."}))
    status, response, _ = request(app, "POST", "/api/qna", body=QNA)
    assert status == 200
    text = response["text"]
    assert text.startswith("[확인 필요]\n") and "오후 3시" in text
    assert len(app.runner.runs[response["ask_run"]].summary()["sends"]) == 1
    assert json.loads(log.read_text()) == {"target": "UME00001", "text": text}
    record = next(row for row in app.runner.store.load() if row["id"] == response["ask_run"])
    restored = restore(record)
    assert restored.status == "done" and restored.result == text
    assert restored.review_required and not restored.coverage_checked
    record.pop("review_required")
    assert not restore(record).review_required


@pytest.mark.parametrize(("case", "status"), [
    ("unmarked", 400), ("unchecked", 400), ("empty", 400), ("private", 400),
    ("denied", 502), ("changed_owner", 409),
])
def test_review_delivery_rechecks_before_send(review_app, monkeypatch, case, status):
    app, _, log = review_app
    complete = qna.completed

    def draft(*args):
        run = complete(*args)
        run.coverage_checked = False
        run.review_required = case != "unchecked"
        if case != "unmarked":
            run.result = "[확인 필요]\n" + run.result
        if case == "empty":
            run.result = "[확인 필요]\n\n**✦ dougle**"
        if case == "private":
            run.result = run.result.replace("격리", "private@example.com")
        if case == "denied":
            run.denials.append({"name": "read"})
        if case == "changed_owner":
            app.destinations.change("add", {"type": "user", "name": "다른 DM", "target": "UOTHER", "self": True})
        return run

    monkeypatch.setattr(qna, "completed", draft)
    assert request(app, "POST", "/api/qna", body=QNA)[0] == status
    assert not log.exists()
