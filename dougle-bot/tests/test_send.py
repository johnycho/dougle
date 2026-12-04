"""`dougle-bot send` and `reply-mode`: fake Slack client and temporary homes only."""

import io
import json
import threading
import tomllib

import pytest
from slack_sdk.errors import SlackApiError

from dougle_bot import sender
from dougle_bot.config import save, set_require_approval
from dougle_bot.main import cli, execute, parser
from dougle_bot.safety import BotError
from dougle_bot.secrets import FakeSecretStore
from dougle_bot.slack_gateway import BoltSlackGateway


class FakeClient:
    """Stands in for slack_sdk.WebClient: records calls, never touches the network."""

    def __init__(self):
        self.posts = []
        self.opened = []
        self.fail = {}
        self.count = 0
        self.lock = threading.Lock()

    def _maybe_fail(self, method):
        failure = self.fail.get(method)
        if failure is None:
            return
        if isinstance(failure, list):
            if not failure:
                return
            failure = failure.pop(0)
            if failure is None:
                return
        if isinstance(failure, Exception):
            raise failure
        raise SlackApiError("synthetic", failure)

    def chat_postMessage(self, **kwargs):
        self._maybe_fail("chat_postMessage")
        with self.lock:
            self.count += 1
            ts = f"1900000000.{self.count:06d}"
            self.posts.append({**kwargs, "ts": ts})
        return {"ok": True, "ts": ts, "channel": kwargs["channel"]}

    def conversations_open(self, users):
        self._maybe_fail("conversations_open")
        self.opened.append(users)
        return {"ok": True, "channel": {"id": "DSELF0001"}}

    def chat_getPermalink(self, channel, message_ts):
        self._maybe_fail("chat_getPermalink")
        return {"ok": True, "permalink": f"https://example.slack.com/archives/{channel}/p{message_ts.replace('.', '')}"}


@pytest.fixture
def slack():
    return FakeClient()


def run(home, slack, *argv, text="안녕하세요", secrets=None):
    args = parser().parse_args(["--home", str(home), *argv])
    return execute(
        args,
        secrets or FakeSecretStore({"bot": "xoxb-synthetic"}),
        stdin=io.BytesIO(text.encode()),
        slack_factory=lambda token: BoltSlackGateway(token, slack),
    )


def test_send_to_channel_posts_once_with_safe_options_and_records_no_text(tmp_path, slack):
    result = run(tmp_path, slack, "send", "--channel", "CTEST01", "--delivery-id", "gui-abc12345", text="답변 <!channel> & 끝")
    assert result == {
        "sent": True, "duplicate": False, "delivery_id": "gui-abc12345", "channel": "CTEST01",
        "ts": "1900000000.000001", "parts": 1,
        "permalink": "https://example.slack.com/archives/CTEST01/p1900000000000001",
    }
    post = slack.posts[0]
    assert post["text"] == "답변 &lt;!channel&gt; &amp; 끝"
    assert post["parse"] == "none" and post["unfurl_links"] is False and post["unfurl_media"] is False
    assert post["metadata"]["event_payload"] == {"delivery_id": "gui-abc12345"}
    assert post["client_msg_id"] == "gui-abc12345-0"
    ledger = (tmp_path / "sends.json").read_text()
    assert "답변" not in ledger and json.loads(ledger)["gui-abc12345"]["state"] == "sent"
    assert (tmp_path / "sends.json").stat().st_mode & 0o077 == 0


def test_same_delivery_id_never_posts_twice(tmp_path, slack):
    first = run(tmp_path, slack, "send", "--channel", "CTEST01", "--delivery-id", "gui-abc12345")
    again = run(tmp_path, slack, "send", "--channel", "CTEST01", "--delivery-id", "gui-abc12345")
    assert again["duplicate"] is True and again["ts"] == first["ts"]
    assert len(slack.posts) == 1
    # An explicit resend is a new delivery ID.
    other = run(tmp_path, slack, "send", "--channel", "CTEST01", "--delivery-id", "gui-abc12346")
    assert other["duplicate"] is False and len(slack.posts) == 2


def test_parallel_double_click_posts_once(tmp_path, slack):
    results = []

    def go():
        results.append(run(tmp_path, slack, "send", "--channel", "CTEST01", "--delivery-id", "gui-double01"))

    threads = [threading.Thread(target=go) for _ in range(4)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert len(slack.posts) == 1
    assert sorted(r["duplicate"] for r in results) == [False, True, True, True]


def test_delivery_id_reused_for_other_text_is_refused(tmp_path, slack):
    run(tmp_path, slack, "send", "--channel", "CTEST01", "--delivery-id", "gui-abc12345")
    with pytest.raises(BotError, match="delivery_id_conflict"):
        run(tmp_path, slack, "send", "--channel", "CTEST01", "--delivery-id", "gui-abc12345", text="다른 글")


def test_default_delivery_id_comes_from_target_and_text(tmp_path, slack):
    a = run(tmp_path, slack, "send", "--channel", "CTEST01")
    b = run(tmp_path, slack, "send", "--channel", "CTEST01")
    assert a["delivery_id"] == b["delivery_id"] and b["duplicate"] and len(slack.posts) == 1


def test_dm_opens_conversation_with_user(tmp_path, slack):
    result = run(tmp_path, slack, "send", "--user", "UME00001", "--delivery-id", "gui-dm000001")
    assert slack.opened == ["UME00001"] and result["channel"] == "DSELF0001"
    assert slack.posts[0]["channel"] == "DSELF0001"


def test_channel_url_is_accepted(tmp_path, slack):
    run(tmp_path, slack, "send", "--channel", "https://example.slack.com/archives/CTEST01", "--delivery-id", "gui-url00001")
    assert slack.posts[0]["channel"] == "CTEST01"


@pytest.mark.parametrize("argv,code", [
    (["--channel", "not-a-channel"], "invalid_channel"),
    (["--user", "CNOTUSER"], "invalid_user"),
    (["--channel", "CTEST01", "--delivery-id", "bad id"], "invalid_delivery_id"),
])
def test_invalid_targets_are_refused_before_slack(tmp_path, slack, argv, code):
    with pytest.raises(BotError, match=code):
        run(tmp_path, slack, "send", *argv)
    assert slack.posts == []


def test_both_targets_are_rejected_by_parser(tmp_path, slack):
    with pytest.raises(SystemExit):
        parser().parse_args(["send", "--channel", "C1", "--user", "U1"])


@pytest.mark.parametrize("text,code", [("   \n", "empty_message"), ("a\x00b", "invalid_text"),
                                       ("x" * (sender.MAX_INPUT_BYTES + 1), "message_too_long")])
def test_text_is_validated(tmp_path, slack, text, code):
    with pytest.raises(BotError, match=code):
        run(tmp_path, slack, "send", "--channel", "CTEST01", text=text)
    assert slack.posts == []


def test_missing_token_is_reported_without_posting(tmp_path, slack):
    with pytest.raises(BotError, match="slack_tokens_required"):
        run(tmp_path, slack, "send", "--channel", "CTEST01", secrets=FakeSecretStore())


def test_not_in_channel_is_a_clear_failure_and_can_be_retried(tmp_path, slack):
    slack.fail["chat_postMessage"] = [{"ok": False, "error": "not_in_channel"}]
    with pytest.raises(BotError, match="not_in_channel"):
        run(tmp_path, slack, "send", "--channel", "CTEST01", "--delivery-id", "gui-abc12345")
    assert json.loads((tmp_path / "sends.json").read_text()) == {}
    # After /invite the same delivery ID may post: nothing reached Slack before.
    assert run(tmp_path, slack, "send", "--channel", "CTEST01", "--delivery-id", "gui-abc12345")["duplicate"] is False


def test_missing_scope_names_the_needed_scope(tmp_path, slack, capsys, monkeypatch):
    slack.fail["conversations_open"] = {"ok": False, "error": "missing_scope", "needed": "im:write"}
    monkeypatch.setattr("sys.argv", ["dougle-bot", "--home", str(tmp_path), "send", "--user", "UME00001"])
    monkeypatch.setattr("sys.stdin", io.TextIOWrapper(io.BytesIO("안녕하세요".encode())))
    monkeypatch.setattr("dougle_bot.main.KeychainSecretStore", lambda: FakeSecretStore({"bot": "xoxb-synthetic"}))
    monkeypatch.setattr("dougle_bot.main.BoltSlackGateway", lambda token: BoltSlackGateway(token, slack))
    with pytest.raises(SystemExit):
        cli()
    out = json.loads(capsys.readouterr().out)
    assert out["error"] == "missing_scope" and out["needed"] == "im:write"
    assert slack.posts == []


def test_unknown_scope_text_is_not_echoed(tmp_path, slack):
    slack.fail["chat_postMessage"] = [{"ok": False, "error": "missing_scope", "needed": "<script>"}]
    with pytest.raises(BotError) as info:
        run(tmp_path, slack, "send", "--channel", "CTEST01")
    assert info.value.code == "missing_scope" and info.value.needed is None


def test_uncertain_delivery_is_locked_until_explicit_resend(tmp_path, slack):
    slack.fail["chat_postMessage"] = [TimeoutError("synthetic")]
    with pytest.raises(BotError, match="delivery_uncertain"):
        run(tmp_path, slack, "send", "--channel", "CTEST01", "--delivery-id", "gui-abc12345")
    with pytest.raises(BotError, match="delivery_uncertain"):
        run(tmp_path, slack, "send", "--channel", "CTEST01", "--delivery-id", "gui-abc12345")
    assert slack.posts == []
    assert run(tmp_path, slack, "send", "--channel", "CTEST01", "--delivery-id", "gui-abc12399")["duplicate"] is False


def test_long_text_is_split_into_thread_parts_and_resumes_after_failure(tmp_path, slack):
    text = "\n\n".join(f"{i}번 문단 " + "가" * 1500 for i in range(5))
    slack.fail["chat_postMessage"] = [None, {"ok": False, "error": "ratelimited"}]
    with pytest.raises(BotError, match="ratelimited"):
        run(tmp_path, slack, "send", "--channel", "CTEST01", "--delivery-id", "gui-long0001", text=text)
    assert len(slack.posts) == 1
    result = run(tmp_path, slack, "send", "--channel", "CTEST01", "--delivery-id", "gui-long0001", text=text)
    assert result["parts"] == len(slack.posts) >= 3
    first = slack.posts[0]["ts"]
    assert "thread_ts" not in slack.posts[0] and all(p["thread_ts"] == first for p in slack.posts[1:])
    assert all(len(p["text"]) <= sender.PART_CHARS for p in slack.posts)
    assert "".join(p["text"] for p in slack.posts).count("번 문단") == 5


def test_too_long_text_is_refused(tmp_path, slack):
    with pytest.raises(BotError, match="message_too_long"):
        run(tmp_path, slack, "send", "--channel", "CTEST01", text="가 " * (sender.PART_CHARS * sender.MAX_PARTS))
    assert slack.posts == []


def test_split_never_cuts_an_entity():
    text = "x" * 3497 + "&amp;" + "y" * 10
    parts = sender.split_parts(text, limit=3500)
    assert all("&am" not in p or "&amp;" in p for p in parts) and "".join(parts) == text


def test_send_does_not_need_config_or_running_bot(tmp_path, slack):
    assert not (tmp_path / "config.toml").exists()
    assert run(tmp_path, slack, "send", "--channel", "CTEST01")["sent"] is True


# ---- reply-mode ----------------------------------------------------------------

def test_reply_mode_changes_only_require_approval(app, monkeypatch):
    path = app.cfg.home / "config.toml"
    save(app.cfg, path)
    original = path.read_text().replace("[engine]", "# 사용자 메모\n[engine]")
    path.write_text(original)
    monkeypatch.setattr("dougle_bot.main.running", lambda home: False)
    result = execute(parser().parse_args(["--home", str(app.cfg.home), "reply-mode", "automatic"]), FakeSecretStore())
    assert result["reply_mode"] == "automatic"
    edited = path.read_text()
    assert "# 사용자 메모" in edited
    before, after = tomllib.loads(original), tomllib.loads(edited)
    assert before["slack"]["require_approval"] is True and after["slack"]["require_approval"] is False
    before["slack"]["require_approval"] = False
    assert before == after
    assert [line for line in original.splitlines() if "require_approval" not in line] == \
        [line for line in edited.splitlines() if "require_approval" not in line]


def test_reply_mode_inserts_missing_key_and_refuses_while_running(app, monkeypatch):
    path = app.cfg.home / "config.toml"
    save(app.cfg, path)
    path.write_text("\n".join(line for line in path.read_text().splitlines() if "require_approval" not in line) + "\n")
    set_require_approval(path, True)
    assert tomllib.loads(path.read_text())["slack"]["require_approval"] is True
    monkeypatch.setattr("dougle_bot.main.running", lambda home: True)
    with pytest.raises(BotError, match="stop_before_config_change"):
        execute(parser().parse_args(["--home", str(app.cfg.home), "reply-mode", "automatic"]), FakeSecretStore())
    assert tomllib.loads(path.read_text())["slack"]["require_approval"] is True


def test_reply_mode_refuses_ambiguous_config(app):
    path = app.cfg.home / "config.toml"
    save(app.cfg, path)
    text = path.read_text()
    path.write_text(text.replace("[slack]\n", "[slack]\n# require_approval = true\n"))
    set_require_approval(path, False)  # a comment line is not a setting
    assert "# require_approval = true" in path.read_text()
    path.write_text(text.replace("[slack]\n", "[slack]\nrequire_approval = false\n", 1))
    with pytest.raises(BotError):
        set_require_approval(path, True)
