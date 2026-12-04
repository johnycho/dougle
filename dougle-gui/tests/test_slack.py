"""Slack screen endpoints: bot actions, destinations and sending ask results.

A fake `dougle-bot` script stands in for the real one; nothing reaches Slack or the Keychain.
"""

import json
import stat
import sys
import textwrap
import threading
import time

import pytest

from dougle_gui.destinations import Destinations
from dougle_gui.runs import Runner
from dougle_gui.server import App, serve
from dougle_gui.store import Store

from .helpers import request

FAKE_BOT = """\
#!{python}
import json, sys
state_path = {state!r}
args = sys.argv[1:]
stdin = sys.stdin.read() if args and args[0] == "send" else None
with open({log!r}, "a", encoding="utf-8") as fh:
    fh.write(json.dumps({{"args": args, "stdin": stdin}}, ensure_ascii=False) + "\\n")
state = json.load(open(state_path))
def done(obj, code=0):
    print(json.dumps(obj, ensure_ascii=False))
    json.dump(state, open(state_path, "w"))
    sys.exit(code)
fail = state.get("fail", {{}}).get(args[0])
if fail:
    print("secret-token xoxb-should-not-leak", file=sys.stderr)
    done(fail, 1)
cmd = args[0]
if cmd == "status":
    done({{"version": "0.1.28", "configured": True, "running": state["running"],
          "state": "running" if state["running"] else "stopped", "channels": state["channels"],
          "approver": "UAPPROVER", "reply_mode": state["mode"], "healthy": state["running"]}})
if cmd == "start":
    state["running"] = True
    done({{"running": True, "healthy": True, "state": "running", "unverified": "--allow-unverified-readers" in args}})
if cmd == "stop":
    state["running"] = False
    done({{"state": "stopped"}})
if cmd == "doctor":
    done({{"config": "ok", "bot_token": "present", "app_token": "missing", "raw": {{"x": 1}},
          "bad": "has spaces and xoxb-leak"}})
if cmd == "channel-add":
    if state["running"]:
        done({{"error": "stop_before_channel_change"}}, 1)
    state["channels"].append(args[1])
    done({{"channels": state["channels"]}})
if cmd == "reply-mode":
    if state["running"]:
        done({{"error": "stop_before_config_change"}}, 1)
    state["mode"] = args[1]
    done({{"reply_mode": args[1]}})
if cmd == "setup":
    done({{"configured": True}})
if cmd == "secrets":
    done({{"message": "x", "commands": [
        "security add-generic-password -U -a dougle-bot -s dougle-bot.slack-bot-token -w",
        "rm -rf /"]}})
if cmd == "send":
    did = args[args.index("--delivery-id") + 1]
    sent = state.setdefault("sent", {{}})
    if did in sent:
        done({{**sent[did], "duplicate": True}})
    target = args[2]
    result = {{"sent": True, "delivery_id": did, "channel": target if target[0] in "CG" else "DSELF",
              "ts": "1900000000.%06d" % (len(sent) + 1), "parts": 1,
              "permalink": "https://example.slack.com/archives/C/p1"}}
    sent[did] = result
    done({{**result, "duplicate": False}})
done({{"error": "unknown_command"}}, 1)
"""


@pytest.fixture
def fake_bot(tmp_path):
    state = tmp_path / "bot-state.json"
    state.write_text(json.dumps({"running": False, "channels": ["CTEST01"], "mode": "automatic"}))
    log = tmp_path / "bot-calls.jsonl"
    path = tmp_path / "fake-bot"
    path.write_text(textwrap.dedent(FAKE_BOT.format(python=sys.executable, state=str(state), log=str(log))))
    path.chmod(path.stat().st_mode | stat.S_IXUSR)

    def calls():
        return [json.loads(x) for x in log.read_text().splitlines()] if log.exists() else []

    def set_state(**kw):
        data = json.loads(state.read_text())
        data.update(kw)
        state.write_text(json.dumps(data))

    return path, calls, set_state


@pytest.fixture
def slack_app(store_root, fake_claude, fake_bot, tmp_path):
    claude, _ = fake_claude
    bot_path, calls, set_state = fake_bot
    app = App(Store(store_root), Runner(claude_bin=str(claude), workdir=tmp_path), bot_bin=str(bot_path),
              token="test-token-123", home=tmp_path / "gui-home")
    httpd = serve(app)
    threading.Thread(target=httpd.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True).start()
    yield app, calls, set_state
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


# ---- bot actions -------------------------------------------------------------

def test_status_is_read_through_the_cli(slack_app):
    app, calls, _ = slack_app
    data = request(app, "GET", "/api/bot")[1]
    assert data["bot"]["status"]["reply_mode"] == "automatic" and data["doctor"] is None
    assert calls()[-1]["args"] == ["status"]


def test_start_and_unverified_start_pass_the_flag_only_when_chosen(slack_app):
    app, calls, set_state = slack_app
    assert request(app, "POST", "/api/bot/start", body={})[1]["result"]["unverified"] is False
    set_state(running=False)
    assert request(app, "POST", "/api/bot/start", body={"allow_unverified": True})[1]["result"]["unverified"] is True
    assert calls()[-1]["args"] == ["start", "--allow-unverified-readers"]


def test_doctor_keeps_only_short_words_and_is_remembered(slack_app):
    app, _, _ = slack_app
    data = request(app, "POST", "/api/bot/doctor", body={"online": True})[1]
    assert data["checks"] == {"config": "ok", "bot_token": "present", "app_token": "missing"}
    assert data["online"] is True
    assert request(app, "GET", "/api/bot")[1]["doctor"]["checks"]["bot_token"] == "present"


def test_errors_are_codes_without_stderr(slack_app):
    app, _, set_state = slack_app
    set_state(fail={"doctor": {"error": "keychain_access_failed", "message": "x"}})
    status, data, _ = request(app, "POST", "/api/bot/doctor", body={})
    assert status == 502 and data == {"error": "keychain_access_failed"}
    set_state(fail={"doctor": {"error": "Not A Code with xoxb-123"}})
    assert request(app, "POST", "/api/bot/doctor", body={})[1] == {"error": "bot_failed"}


def test_channel_add_needs_a_stop_choice_while_running(slack_app):
    app, calls, set_state = slack_app
    set_state(running=True)
    status, data, _ = request(app, "POST", "/api/bot/channel", body={"channel": "COTHER1"})
    assert (status, data["error"]) == (409, "stop_before_channel_change")
    assert not any(c["args"][0] == "stop" for c in calls())
    data = request(app, "POST", "/api/bot/channel",
                   body={"channel": "https://example.slack.com/archives/COTHER1", "stop_first": True})[1]
    assert data["stopped"] is True and data["result"]["channels"] == ["CTEST01", "COTHER1"]
    assert [c["args"][0] for c in calls()][-3:] == ["status", "stop", "channel-add"]
    assert request(app, "POST", "/api/bot/channel", body={"channel": "not a channel"})[1]["error"] == "invalid_channel"


def test_reply_mode_goes_through_the_cli(slack_app):
    app, calls, _ = slack_app
    assert request(app, "POST", "/api/bot/reply-mode", body={"mode": "review"})[1]["result"]["reply_mode"] == "review"
    assert calls()[-1]["args"] == ["reply-mode", "review"]
    assert request(app, "POST", "/api/bot/reply-mode", body={"mode": "yolo"})[1]["error"] == "invalid_reply_mode"


def test_setup_validates_before_calling(slack_app):
    app, calls, _ = slack_app
    status, data, _ = request(app, "POST", "/api/bot/setup",
                              body={"approver": "UAPPROVER", "channels": ["CTEST01"], "claude": "claude-work"})
    assert status == 200 and data["result"]["configured"] is True
    assert calls()[-1]["args"] == ["setup", "--approver", "UAPPROVER", "--channel", "CTEST01", "--claude", "claude-work"]
    for body, code in [({"approver": "CNOT", "channels": ["CTEST01"]}, "invalid_approver"),
                       ({"approver": "UAPPROVER", "channels": []}, "invalid_channel"),
                       ({"approver": "UAPPROVER", "channels": ["CTEST01"], "claude": "claude; rm -rf ~"},
                        "invalid_claude_command")]:
        assert request(app, "POST", "/api/bot/setup", body=body)[1]["error"] == code


def test_secrets_guide_shows_only_keychain_commands_and_no_token_entry(slack_app):
    app, _, _ = slack_app
    guide = request(app, "GET", "/api/bot/secrets-guide")[1]
    assert guide == {"commands": ["security add-generic-password -U -a dougle-bot -s dougle-bot.slack-bot-token -w"]}
    assert request(app, "POST", "/api/bot/secrets", body={"value": "xoxb-1"})[0] == 404


def test_missing_bot_binary(store_root, fake_claude, tmp_path):
    app = App(Store(store_root), Runner(claude_bin=str(fake_claude[0]), workdir=tmp_path), bot_bin=str(tmp_path / "none"))
    httpd = serve(app)
    threading.Thread(target=httpd.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True).start()
    try:
        assert request(app, "POST", "/api/bot/stop", body={})[1]["error"] == "bot_not_installed"
    finally:
        httpd.shutdown()
        httpd.server_close()


# ---- destinations ------------------------------------------------------------

def test_destinations_validate_and_persist_in_gui_home(slack_app, tmp_path):
    app, _, _ = slack_app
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


def test_send_posts_text_through_the_bot_and_records_it_on_the_run(slack_app):
    app, calls, _ = slack_app
    dest = add_destinations(app)
    run_id = finished_ask(app)
    status, sent, _ = request(app, "POST", f"/api/runs/{run_id}/slack-send",
                              body={"destination": dest["#qna"], "text": "편집한 답변", "sources": False})
    assert status == 200 and sent["ts"] == "1900000000.000001" and sent["destination"]["target"] == "CQNA0001"
    call = calls()[-1]
    assert call["args"] == ["send", "--channel", "CQNA0001", "--delivery-id", f"gui-{run_id}-{dest['#qna']}"]
    assert call["stdin"] == "편집한 답변"
    summary = request(app, "GET", f"/api/runs/{run_id}")[1]
    assert [s["kind"] for s in summary["sends"]] == ["slack_send"] and summary["sends"][0]["sources"] is False
    # Kept in the run record on disk-less runners too: the event is part of the run's events.
    assert any(e["kind"] == "slack_send" for e in summary["log"])


def test_second_send_to_same_destination_needs_explicit_resend(slack_app):
    app, calls, _ = slack_app
    dest = add_destinations(app)
    run_id = finished_ask(app)
    body = {"destination": dest["#qna"], "text": "답변"}
    request(app, "POST", f"/api/runs/{run_id}/slack-send", body=body)
    status, data, _ = request(app, "POST", f"/api/runs/{run_id}/slack-send", body=body)
    assert (status, data["error"]) == (409, "already_sent")
    sends = [c for c in calls() if c["args"][0] == "send"]
    assert len(sends) == 1
    again = request(app, "POST", f"/api/runs/{run_id}/slack-send", body={**body, "resend": True})[1]
    assert again["resend"] is True and again["delivery_id"] != f"gui-{run_id}-{dest['#qna']}"
    # Another destination is a separate first send.
    assert request(app, "POST", f"/api/runs/{run_id}/slack-send",
                   body={"destination": dest["내 DM"], "text": "답변"})[1]["destination"]["type"] == "user"
    assert calls()[-1]["args"][1:3] == ["--user", "UME00001"]
    assert len(request(app, "GET", f"/api/runs/{run_id}")[1]["sends"]) == 3


def test_concurrent_double_click_sends_once(slack_app):
    app, calls, _ = slack_app
    dest = add_destinations(app)
    run_id = finished_ask(app)
    results = []

    def go():
        results.append(request(app, "POST", f"/api/runs/{run_id}/slack-send",
                               body={"destination": dest["#qna"], "text": "답변"})[0])

    threads = [threading.Thread(target=go) for _ in range(3)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert sorted(results) == [200, 409, 409]
    assert len([c for c in calls() if c["args"][0] == "send"]) == 1


def test_send_only_to_saved_destinations_and_finished_asks(slack_app):
    app, calls, _ = slack_app
    dest = add_destinations(app)
    run_id = finished_ask(app)
    assert request(app, "POST", f"/api/runs/{run_id}/slack-send",
                   body={"destination": "CQNA0001", "text": "x"})[1]["error"] == "unknown_destination"
    assert request(app, "POST", f"/api/runs/{run_id}/slack-send",
                   body={"destination": dest["#qna"], "text": "  "})[1]["error"] == "empty_message"
    assert request(app, "POST", "/api/runs/000000000000/slack-send",
                   body={"destination": dest["#qna"], "text": "x"})[1]["error"] == "run_not_found"
    status, run, _ = request(app, "POST", "/api/runs", body={"kind": "connect", "input": "/tmp/x"})
    while app.runner.runs[run["id"]].status == "running":
        time.sleep(0.05)
    assert request(app, "POST", f"/api/runs/{run['id']}/slack-send",
                   body={"destination": dest["#qna"], "text": "x"})[1]["error"] == "send_not_available"
    assert not any(c["args"][0] == "send" for c in calls())


def test_not_in_channel_and_missing_scope_reach_the_page_as_codes(slack_app):
    app, _, set_state = slack_app
    dest = add_destinations(app)
    run_id = finished_ask(app)
    set_state(fail={"send": {"error": "not_in_channel", "message": "x"}})
    status, data, _ = request(app, "POST", f"/api/runs/{run_id}/slack-send", body={"destination": dest["#qna"], "text": "x"})
    assert (status, data) == (502, {"error": "not_in_channel"})
    set_state(fail={"send": {"error": "missing_scope", "needed": "im:write"}})
    data = request(app, "POST", f"/api/runs/{run_id}/slack-send", body={"destination": dest["내 DM"], "text": "x"})[1]
    assert data == {"error": "missing_scope", "needed": "im:write"}
    # A certain failure leaves no send record, so the same send can be tried again.
    assert request(app, "GET", f"/api/runs/{run_id}")[1]["sends"] == []


def test_uncertain_delivery_is_recorded_and_blocks_a_plain_retry(slack_app):
    app, _, set_state = slack_app
    dest = add_destinations(app)
    run_id = finished_ask(app)
    set_state(fail={"send": {"error": "delivery_uncertain"}})
    body = {"destination": dest["#qna"], "text": "x"}
    assert request(app, "POST", f"/api/runs/{run_id}/slack-send", body=body)[1]["error"] == "delivery_uncertain"
    set_state(fail={})
    assert request(app, "POST", f"/api/runs/{run_id}/slack-send", body=body)[0] == 409
    assert request(app, "POST", f"/api/runs/{run_id}/slack-send", body={**body, "resend": True})[0] == 200
    kinds = [s["kind"] for s in request(app, "GET", f"/api/runs/{run_id}")[1]["sends"]]
    assert kinds == ["slack_send_uncertain", "slack_send"]


def test_send_record_survives_a_gui_restart(store_root, fake_claude, fake_bot, tmp_path):
    from dougle_gui.runstore import RunStore

    claude, _ = fake_claude
    bot_path, _, _ = fake_bot
    runner = Runner(claude_bin=str(claude), workdir=tmp_path, store=RunStore(tmp_path / "runs"))
    app = App(Store(store_root), runner, bot_bin=str(bot_path), home=tmp_path / "gui-home")
    httpd = serve(app)
    threading.Thread(target=httpd.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True).start()
    try:
        dest = add_destinations(app)
        status, run, _ = request(app, "POST", "/api/runs", body={"kind": "ask", "input": "질문"}, token=None)
        while runner.runs[run["id"]].status == "running":
            time.sleep(0.05)
        request(app, "POST", f"/api/runs/{run['id']}/slack-send", body={"destination": dest["#qna"], "text": "x"},
                token=None)
    finally:
        httpd.shutdown()
        httpd.server_close()
    again = Runner(claude_bin=str(claude), workdir=tmp_path, store=RunStore(tmp_path / "runs"))
    assert [s["kind"] for s in again.runs[run["id"]].summary()["sends"]] == ["slack_send"]


def test_thread_links_name_the_thread_they_point_into():
    from dougle_gui.bot import BotError
    from dougle_gui.server import thread_target
    assert thread_target("https://kurly.slack.com/archives/CNQ3E4T9S/p1796370824816579") == ("CNQ3E4T9S", "1796370824.816579")
    reply = "https://kurly.slack.com/archives/CNQ3E4T9S/p1796371055656869?thread_ts=1796370824.816579&cid=CNQ3E4T9S"
    assert thread_target(reply) == ("CNQ3E4T9S", "1796370824.816579")
    for bad in ("", "https://example.com/archives/C1/p1", "https://kurly.slack.com/archives/U123ABC/p1796370824816579",
                "https://kurly.slack.com/archives/CNQ3E4T9S/p1796370824816579?thread_ts=x"):
        try:
            thread_target(bad)
        except BotError as exc:
            assert exc.code == "invalid_thread_link"
        else:
            raise AssertionError(bad)


def test_a_thread_reply_is_recorded_on_the_ask_when_it_ends(slack_app):
    app, calls, _ = slack_app
    run_id = finished_ask(app)
    link = "https://kurly.slack.com/archives/CNQ3E4T9S/p1796370824816579"
    status, data, _ = request(app, "POST", f"/api/runs/{run_id}/slack-thread", body={"link": "not a link", "text": "x"})
    assert status == 400 and data["error"] == "invalid_thread_link"
    status, reply, _ = request(app, "POST", f"/api/runs/{run_id}/slack-thread", body={"link": link, "text": "답변"})
    assert status == 201 and reply["phase"] == "thread" and reply["parent"] == run_id
    deadline = time.time() + 10
    while not request(app, "GET", f"/api/runs/{run_id}")[1]["sends"] and time.time() < deadline:
        time.sleep(0.05)
    sends = request(app, "GET", f"/api/runs/{run_id}")[1]["sends"]
    # The fake CLI answers without a message link, so the reply cannot be confirmed and is kept as uncertain.
    assert [s["kind"] for s in sends] == ["slack_send_uncertain"]
    assert sends[0]["destination"]["type"] == "thread" and sends[0]["thread_ts"] == "1796370824.816579"
    status, data, _ = request(app, "POST", f"/api/runs/{run_id}/slack-thread", body={"link": link, "text": "답변"})
    assert status == 409 and data["error"] == "delivery_uncertain"
