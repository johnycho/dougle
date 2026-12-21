"""Personal Slack destinations and delivery with synthetic accounts."""

import json
import threading
import time

import pytest

from dougle_gui.destinations import Destinations
from dougle_gui.runs import Runner
from dougle_gui.server import App, serve
from dougle_gui.store import Store

from .helpers import request


@pytest.fixture
def slack_app(store_root, fake_claude, tmp_path):
    app = App(Store(store_root), Runner(claude_bin=str(fake_claude[0]), workdir=tmp_path),
              token="test-token-123", home=tmp_path / "gui-home")
    httpd = serve(app)
    threading.Thread(target=httpd.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True).start()
    yield app
    app.runner.shutdown()
    httpd.shutdown()
    httpd.server_close()


def finished_ask(app):
    status, run, _ = request(app, "POST", "/api/runs", body={"kind": "ask", "input": "회송 흐름"})
    assert status == 201
    deadline = time.time() + 10
    while app.runner.runs[run["id"]].status == "running" and time.time() < deadline:
        time.sleep(0.05)
    return run["id"]


# ---- destinations ------------------------------------------------------------

def test_destinations_validate_and_persist_in_gui_home(slack_app, tmp_path):
    app = slack_app
    add = lambda **b: request(app, "POST", "/api/slack/destinations", body={"action": "add", **b})  # noqa: E731
    me = add(name="내 DM", type="user", target="UME00001", self=True)[1]
    assert me["default"] == me["destinations"][0]["id"] and me["destinations"][0]["self"] is True
    ch = add(name="#qna", type="channel", target="https://example.slack.com/archives/CQNA0001/", default=True)[1]
    qna = ch["destinations"][1]
    assert qna["target"] == "CQNA0001" and ch["default"] == qna["id"] and qna["self"] is False
    for body, code in [(dict(name="x", type="user", target="CQNA0001"), "invalid_user"),
                       (dict(name="y", type="channel", target="UME00001"), "invalid_channel"),
                       (dict(name="", type="channel", target="CQNA0002"), "invalid_destination_name"),
                       (dict(name="z", type="team", target="T1"), "invalid_destination_type"),
                       (dict(name="#QNA", type="channel", target="CQNA0002"), "duplicate_destination_name"),
                       (dict(name="again", type="channel", target="CQNA0001"), "duplicate_destination")]:
        assert add(**body)[1]["error"] == code
    renamed = request(app, "POST", "/api/slack/destinations", body={"action": "rename", "id": qna["id"], "name": "문의 채널"})[1]
    assert renamed["destinations"][1]["name"] == "문의 채널"
    path = tmp_path / "gui-home" / "slack-destinations.json"
    assert path.stat().st_mode & 0o077 == 0 and json.loads(path.read_text())["default"] == qna["id"]
    left = request(app, "POST", "/api/slack/destinations", body={"action": "remove", "id": qna["id"]})[1]
    assert left["default"] == me["destinations"][0]["id"] and len(left["destinations"]) == 1
    assert Destinations(tmp_path / "gui-home").list() == left


def test_hand_edited_destination_file_cannot_add_unchecked_targets(tmp_path):
    home = tmp_path / "h"
    home.mkdir()
    (home / "slack-destinations.json").write_text(json.dumps({"default": "zz", "destinations": [
        {"id": "aaaa1111", "name": "ok", "type": "channel", "target": "CQNA0001"},
        {"id": "bbbb2222", "name": "bad", "type": "channel", "target": "C1; rm"},
        {"id": "../x", "name": "bad id", "type": "user", "target": "UME00001"}]}))
    data = Destinations(home).list()
    assert [d["id"] for d in data["destinations"]] == ["aaaa1111"] and data["default"] is None


# ---- send ----------------------------------------------------------------------

def add_destinations(app):
    add = lambda **b: request(app, "POST", "/api/slack/destinations", body={"action": "add", **b})[1]  # noqa: E731
    add(name="내 DM", type="user", target="UME00001", self=True)
    data = add(name="#qna", type="channel", target="CQNA0001")
    return {d["name"]: d["id"] for d in data["destinations"]}


def wait_sends(app, run_id, n):
    deadline = time.time() + 10
    while len(request(app, "GET", f"/api/runs/{run_id}")[1]["sends"]) < n and time.time() < deadline:
        time.sleep(0.05)
    return request(app, "GET", f"/api/runs/{run_id}")[1]["sends"]


def test_send_goes_through_the_slack_connector_in_one_run_and_records_each_target(slack_app):
    app = slack_app
    dest = add_destinations(app)
    run_id = finished_ask(app)
    link = "https://kurly.slack.com/archives/D0123ABCD/p1796370824816579"
    status, sending, _ = request(app, "POST", f"/api/runs/{run_id}/slack-send", body={
        "destinations": [dest["내 DM"], dest["#qna"]], "text": "답변\n\n**✦ dougle**",
        "thread_link": link, "thread_text": "스레드용\n\n**✦ dougle**"})
    assert status == 201 and sending["phase"] == "send" and sending["parent"] == run_id
    run = app.runner.runs[sending["id"]]
    prompt = run.argv[run.argv.index("-p") + 1]
    assert "channel_id: UME00001" in prompt and "channel_id: CQNA0001" in prompt and "channel_id: D0123ABCD" in prompt
    assert "thread_ts: 1796370824.816579" in prompt and "스레드용" in prompt
    # A link in the model's final answer without a connector receipt is uncertain.
    with run.cond:
        assert run.cond.wait_for(lambda: run.closed, timeout=5)
    sends = wait_sends(app, run_id, 3)
    assert [s["kind"] for s in sends] == ["slack_send_uncertain"] * 3
    assert [s["destination"]["type"] for s in sends] == ["user", "channel", "thread"]
    assert all(s["error"] == "no_confirmed_receipt" for s in sends) and json.loads(run.result)["t1"] is None
    status, data, _ = request(app, "POST", f"/api/runs/{run_id}/slack-send",
                              body={"destinations": [dest["#qna"]], "text": "답변\n\n**✦ dougle**"})
    assert status == 409 and data["error"] == "delivery_uncertain"


def test_send_reservation_survives_restart_and_blocks_parallel_send(slack_app, tmp_path):
    from dougle_gui.runstore import RunStore

    app = slack_app
    app.runner.store = RunStore(tmp_path / "history")
    dest = add_destinations(app)["내 DM"]
    run_id = finished_ask(app)
    endpoint = f"/api/runs/{run_id}/slack-send"
    payload = {"destinations": [dest], "text": "SLOW\n\n**✦ dougle**"}
    status, sending, _ = request(app, "POST", endpoint, body=payload)
    assert status == 201
    assert request(app, "POST", endpoint, body={**payload, "resend": True})[:2] == (
        409, {"error": "another_run_active"},
    )
    restored = Runner(workdir=tmp_path, store=app.runner.store)
    [record] = restored.runs[run_id].summary()["sends"]
    assert record["kind"] == "slack_send_uncertain" and record["error"] == "delivery_in_progress"
    child = app.runner.cancel(sending["id"])
    with child.cond:
        assert child.cond.wait_for(lambda: child.closed, timeout=5)
    assert child.status == "cancelled"
    assert request(app, "POST", endpoint, body=payload)[:2] == (409, {"error": "delivery_uncertain"})


def test_send_fails_before_launch_if_reservation_cannot_be_saved(slack_app, monkeypatch):
    app = slack_app
    dest = add_destinations(app)["내 DM"]
    run_id = finished_ask(app)
    save = app.runner.store.save

    def fail_reservation(run, *, required=False):
        if required:
            raise OSError()
        save(run)

    monkeypatch.setattr(app.runner.store, "save", fail_reservation)
    response = request(app, "POST", f"/api/runs/{run_id}/slack-send",
                       body={"destinations": [dest], "text": "답변\n\n**✦ dougle**"})
    assert response[:2] == (503, {"error": "delivery_record_unavailable"})
    assert not app.runner.runs[run_id].summary()["sends"] and len(app.runner.runs) == 1


def test_unsigned_target_blocks_the_whole_send_even_on_retry(slack_app):
    app = slack_app
    dest = add_destinations(app)
    run_id = finished_ask(app)
    before = set(app.runner.runs)
    signed = "답변\n\n**✦ dougle**"
    body = {"destinations": [dest["#qna"]], "thread_link": "https://x.slack.com/archives/C0123ABCD/p1796370824816579",
            "text": signed, "thread_text": signed, "resend": True}
    for key in ("text", "thread_text"):
        for bad in ("답변", "**✦ dougle**", "답변 **✦ dougle**", signed + "\n추신", signed + "\n✦ dougle",
                    "답변\n✦ dougle\n**✦ dougle**", "답변\n**✦ 다른 이름**"):
            status, data, _ = request(app, "POST", f"/api/runs/{run_id}/slack-send", body={**body, key: bad})
            assert status == 400 and data["error"] == "slack_signature_required"
    assert set(app.runner.runs) == before


def test_send_needs_a_target_saved_destinations_and_a_finished_ask(slack_app):
    app = slack_app
    dest = add_destinations(app)
    run_id = finished_ask(app)
    assert request(app, "POST", f"/api/runs/{run_id}/slack-send", body={"text": "x"})[1]["error"] == "send_target_required"
    assert request(app, "POST", f"/api/runs/{run_id}/slack-send", body={"destinations": ["nope"], "text": "x"})[0] == 404
    assert request(app, "POST", f"/api/runs/{run_id}/slack-send",
                   body={"destinations": [dest["#qna"]], "text": " "})[1]["error"] == "empty_message"
    assert request(app, "POST", f"/api/runs/{run_id}/slack-send",
                   body={"thread_link": "not a link", "text": "x"})[1]["error"] == "invalid_thread_link"
    assert request(app, "POST", "/api/runs/000000000000/slack-send", body={"destinations": [dest["#qna"]], "text": "x"})[0] == 404


def test_an_ask_started_over_the_api_may_send_and_its_sends_show_on_the_run(slack_app):
    from dougle_gui.runs import SLACK_WRITE_TOOLS
    app = slack_app
    status, run, _ = request(app, "POST", "/api/runs", body={"kind": "ask", "input": "SENDS_TOO 회송 흐름",
                                                             "source": "3qna"})
    assert status == 201
    argv = app.runner.runs[run["id"]].argv
    assert set(SLACK_WRITE_TOOLS) <= set(argv[argv.index("--allowedTools") + 1].split(","))
    sends = wait_sends(app, run["id"], 2)
    assert sends[0]["kind"] == "slack_send" and sends[0]["permalink"].startswith("https://kurly.slack.com/")
    assert sends[1]["kind"] == "slack_send_uncertain"


def test_thread_links_name_the_thread_they_point_into():
    from dougle_gui.destinations import DestinationError
    from dougle_gui.server import thread_target
    assert thread_target("https://kurly.slack.com/archives/CNQ3E4T9S/p1796370824816579") == ("CNQ3E4T9S", "1796370824.816579")
    reply = "https://kurly.slack.com/archives/CNQ3E4T9S/p1796371055656869?thread_ts=1796370824.816579&cid=CNQ3E4T9S"
    assert thread_target(reply) == ("CNQ3E4T9S", "1796370824.816579")
    # A thread inside a DM has a D channel.
    assert thread_target("https://kurly.slack.com/archives/D0123ABCD/p1796370824816579") == ("D0123ABCD", "1796370824.816579")
    for bad in ("", "https://example.com/archives/C1/p1", "https://kurly.slack.com/archives/U123ABC/p1796370824816579",
                "https://kurly.slack.com/archives/CNQ3E4T9S/p1796370824816579?thread_ts=x"):
        try:
            thread_target(bad)
        except DestinationError as exc:
            assert exc.code == "invalid_thread_link"
        else:
            raise AssertionError(bad)


def test_image_delivery_uses_only_the_reviewed_thread_and_signature(slack_app, monkeypatch):
    import base64
    from urllib.parse import parse_qs

    from dougle_gui import slack_image

    app, _, _ = slack_app
    run_id = finished_ask(app)
    run = app.runner.runs[run_id]
    run.emit({"kind": "view"})
    url = f"/api/runs/{run_id}/slack-send"
    calls = []

    def post(host, path, body, headers):
        calls.append((host, path, body, headers))
        if path.endswith("getUploadURLExternal"):
            return b'{"ok":true,"file_id":"FTEST","upload_url":"https://files.slack.com/upload/test"}'
        if path.endswith("completeUploadExternal"):
            return b'{"ok":true,"files":[{"id":"FTEST"}]}'
        return b""

    monkeypatch.setattr(slack_image, "_post", post)
    raw = (b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0\x03\x84\0\0\x01\xd0"
           b"\0\0\0\0IEND\xaeB\x60\x82")
    body = {"thread_link": "https://example.slack.com/archives/C0123ABCD/p1796370824816579",
            "text": "요약입니다.\n\n**✦ dougle**", "approved_image": True, "approved_channel": "C0123ABCD",
            "image": "data:image/png;base64," + base64.b64encode(raw).decode()}
    assert request(app, "POST", url, body=body)[0] == 409
    app.file_token = "xoxp-fake"
    for bad in ({"approved_channel": "COTHER"}, {"approved_image": False}, {"text": "서명 없음"}, {"image": "bad"}):
        assert request(app, "POST", url, body=body | bad)[0] in (400, 409)
    assert not calls
    status, reply, _ = request(app, "POST", url, body=body)
    assert status == 201 and reply["status"] == "done"
    assert len(calls) == 3 and calls[1][2] == raw
    assert "Authorization" not in calls[1][3]
    final = parse_qs(calls[2][2].decode())
    assert final["initial_comment"] == [body["text"]]
    assert final["thread_ts"] == ["1796370824.816579"]
    assert final["channel_id"] == ["C0123ABCD"]
    assert request(app, "POST", url, body=body)[0] == 409
    assert len(calls) == 3 and "base64" not in json.dumps(run.events)


def test_image_upload_does_not_forward_to_another_host(monkeypatch):
    from dougle_gui import slack_image

    calls = []

    def reject(host, path, body, headers):
        calls.append(host)
        return b'{"ok":true,"file_id":"FTEST","upload_url":"https://example.org/upload/test"}'

    monkeypatch.setattr(slack_image, "_post", reject)
    with pytest.raises(ValueError):
        slack_image.upload("xoxp-fake", {}, b"test")
    assert calls == ["slack.com"]
