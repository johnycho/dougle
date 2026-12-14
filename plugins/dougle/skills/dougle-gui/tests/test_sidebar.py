import json
import re
import stat
import subprocess
import sys
import textwrap
import threading
import time

import pytest

from dougle_gui import account
from dougle_gui.plugin import Plugin
from dougle_gui.runs import DEFAULT_ALLOWED_TOOLS, Runner

from .helpers import request


def _write_exe(path, body):
    path.write_text(textwrap.dedent(body).format(python=sys.executable), encoding="utf-8")
    path.chmod(path.stat().st_mode | stat.S_IXUSR)
    return path


def test_read_only_infra_is_allowed_but_secret_reads_are_not():
    assert "Bash(aws sts get-caller-identity:*)" in DEFAULT_ALLOWED_TOOLS
    assert "Bash(kubectl get pods:*)" in DEFAULT_ALLOWED_TOOLS
    assert not any("secret" in rule for rule in DEFAULT_ALLOWED_TOOLS)


def test_auto_approve_allows_without_a_card(fake_claude, tmp_path):
    binary, _ = fake_claude
    runner = Runner(claude_bin=str(binary), workdir=tmp_path, auto_approve=True)
    run = runner.start("connect", "SLOW")
    assert runner.request_approval(run.id, run.secret, "Bash", {"command": "aws rds describe-db-instances"}) == {
        "behavior": "allow"}
    assert not run.approvals
    assert any(e["kind"] == "approval_auto" and e["reason"] == "auto" for e in run.events)
    runner.cancel(run.id)


def test_turning_auto_approve_on_allows_waiting_cards(fake_claude, tmp_path):
    binary, _ = fake_claude
    runner = Runner(claude_bin=str(binary), workdir=tmp_path)
    run = runner.start("connect", "SLOW")
    box = {}
    thread = threading.Thread(target=lambda: box.update(
        r=runner.request_approval(run.id, run.secret, "Bash", {"command": "x"})), daemon=True)
    thread.start()
    deadline = time.time() + 10
    while not run.approvals and time.time() < deadline:
        time.sleep(0.05)
    assert runner.set_auto_approve(True) == {"auto_approve": True}
    thread.join(10)
    assert box["r"] == {"behavior": "allow"}
    runner.cancel(run.id)


def test_config_and_toggle_over_http(server):
    app, _ = server
    status, cfg, _ = request(app, "GET", "/api/config")
    assert status == 200 and cfg["auto_approve"] is False and cfg["approvals"] is True
    status, data, _ = request(app, "POST", "/api/approvals/auto", body={"on": True})
    assert status == 200 and data == {"auto_approve": True}
    assert app.runner.auto_approve is True


def test_whoami_and_gh_switch_routes(server, monkeypatch):
    app, _ = server
    switched = []
    monkeypatch.setattr(account, "gh_user", lambda: "me")
    monkeypatch.setattr(account, "gh_accounts", lambda: ["me", "work"])
    monkeypatch.setattr(account, "aws_identity", lambda: {"account": "123", "role": "Dev", "profile": "default",
                                                          "expires": None})
    monkeypatch.setattr(account, "switch_gh", lambda login: switched.append(login))
    from dougle_gui import bot
    monkeypatch.setattr(bot, "slack_connector", lambda claude: "not_logged_in")
    status, who, _ = request(app, "GET", "/api/whoami")
    assert status == 200 and who["gh"] == "me" and who["gh_accounts"] == ["me", "work"]
    assert who["slack"] == "not_logged_in"
    assert who["aws"]["role"] == "Dev" and "path" in who["claude"]
    status, _, _ = request(app, "POST", "/api/gh/switch", body={"login": "work"})
    assert status == 200 and switched == ["work"]
    run = app.runner.start("connect", "SLOW")
    status, data, _ = request(app, "POST", "/api/gh/switch", body={"login": "me"})
    assert status == 409 and data["error"] == "gh_switch_runs_active"
    app.runner.cancel(run.id)


def test_switch_rejects_unknown_account(monkeypatch):
    monkeypatch.setattr(account, "gh_accounts", lambda: ["me"])
    try:
        account.switch_gh("someone; rm -rf /")
    except account.AccountError as exc:
        assert exc.code == "gh_account_unknown"
    else:
        raise AssertionError("expected AccountError")


def test_aws_identity_reads_role_and_expiry(tmp_path, monkeypatch):
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    _write_exe(bin_dir / "aws", """\
        #!{python}
        import json
        print(json.dumps({{"Account": "123456789012", "Arn": "arn:aws:sts::123456789012:assumed-role/Dev/me@x"}}))
        """)
    creds = tmp_path / "credentials"
    creds.write_text("[default]\nx_security_token_expires = 2026-11-27T18:00:00+09:00\n", encoding="utf-8")
    monkeypatch.setenv("PATH", str(bin_dir))
    monkeypatch.setenv("AWS_SHARED_CREDENTIALS_FILE", str(creds))
    monkeypatch.delenv("AWS_PROFILE", raising=False)
    assert account.aws_identity() == {"account": "123456789012", "role": "Dev", "profile": "default",
                                      "expires": "2026-11-27T18:00:00+09:00"}


def test_aws_identity_reads_a_saml2aws_session_without_the_cli(tmp_path, monkeypatch):
    creds = tmp_path / "credentials"
    creds.write_text("[default]\nx_principal_arn = arn:aws:sts::123456789012:assumed-role/Dev/me@x\n"
                     "x_security_token_expires = 2999-01-01T09:00:00+09:00\n", encoding="utf-8")
    monkeypatch.setenv("PATH", str(tmp_path / "no-bin"))
    monkeypatch.setenv("AWS_SHARED_CREDENTIALS_FILE", str(creds))
    monkeypatch.delenv("AWS_PROFILE", raising=False)
    assert account.aws_identity() == {"account": "123456789012", "role": "Dev", "profile": "default",
                                      "expires": "2999-01-01T09:00:00+09:00"}
    creds.write_text("[default]\nx_principal_arn = arn:aws:sts::123456789012:assumed-role/Dev/me@x\n"
                     "x_security_token_expires = 2001-01-01T09:00:00+09:00\n", encoding="utf-8")
    assert account.aws_identity() is None


def test_plugin_state_reads_install_and_marketplace(tmp_path):
    plugins = tmp_path / ".claude" / "plugins"
    plugins.mkdir(parents=True)
    (plugins / "installed_plugins.json").write_text(json.dumps({"plugins": {"dougle@dougle-marketplace": [
        {"scope": "local", "version": "0.4.2"}, {"scope": "user", "version": "0.8.30"}]}}), encoding="utf-8")
    (plugins / "known_marketplaces.json").write_text(json.dumps(
        {"dougle-marketplace": {"source": {"source": "github", "repo": "example/dougle"}}}), encoding="utf-8")
    gh = _write_exe(tmp_path / "gh", """\
        #!{python}
        import json, sys
        path = sys.argv[2]
        if path.endswith("marketplace.json"):
            print(json.dumps({{"plugins": [{{"name": "dougle", "source": "./plugins/dougle"}}]}}))
        elif path == "repos/example/dougle/contents/plugins/dougle/.claude-plugin/plugin.json":
            print(json.dumps({{"version": "0.9.1"}}))
        else:
            sys.exit(1)
        """)
    state = Plugin(gh_bin=str(gh), home=tmp_path).state()
    assert state == {"installed": "0.8.30", "latest": "0.9.1", "update_available": True}


def test_slack_connector_reads_the_cli_status(tmp_path):
    from dougle_gui import bot

    claude = _write_exe(tmp_path / "claude", """\
        #!{python}
        import sys
        print("claude.ai Slack:\\n  Status: " + ("✔ Connected" if sys.argv[1:4] == ["mcp", "get", "claude.ai Slack"] else "x"))
        """)
    assert bot.slack_connector(str(claude)) == "ok"
    claude.write_text(claude.read_text().replace("✔ Connected", "! Needs authentication"))
    assert bot.slack_connector(str(claude)) == "not_logged_in"
    claude.write_text(f"#!{sys.executable}\nprint('No MCP server found')\n")
    assert bot.slack_connector(str(claude)) == "missing"
    assert bot.slack_connector(None) == "unknown"


def test_runs_ask_to_connect_a_connector_only_when_reached_for():
    from dougle_gui import runs

    init = json.dumps({"type": "system", "subtype": "init", "session_id": "s",
                       "mcp_servers": [{"name": "claude.ai Slack", "status": "needs-auth"},
                                       {"name": "claude.ai Gmail", "status": "connected"}]})
    events = runs.translate(init)
    down = next(e["down"] for e in events if e["kind"] == "connectors")
    assert down == {"claude.ai Slack": "needs-auth"}
    assert runs.connectors_for_input("https://kurly.slack.com/archives/C1/p1 이 스레드 요약", down) == ["claude.ai Slack"]
    assert runs.connectors_for_input("배송 정책 알려줘", down) == []
    assert runs.connectors_used({"kind": "tool", "name": "mcp__claude_ai_Slack__slack_read_thread"}, down) == ["claude.ai Slack"]
    assert runs.connectors_used({"kind": "tool", "name": "Read"}, down) == []
    assert runs.connectors_used({"kind": "tool_error", "text": "No such tool available: mcp__claude_ai_Slack__x"}, down) == ["claude.ai Slack"]
    assert runs.connectors_used({"kind": "tool_error", "text": "file not found"}, down) == []


def test_slack_connect_script_watches_only_a_new_connection():
    script = account._slack_script("/opt/homebrew/bin/claude", False)
    assert "mcp get" in script and "claude.ai Slack" in script and "set armed to true" in script
    assert "/mcp" in script and "pkill -TERM -t" in script
    # Already connected (switching accounts): it closes only after a sign-out and a new sign-in.
    again = account._slack_script("/opt/homebrew/bin/claude", True)
    assert "set armed to false" in again and again.count("set armed to true") == 1


class _FakeOsascript:
    """Stands in for osascript: records each script; a window script waits until released, as the window waits."""

    def __init__(self, outcome="ok"):
        self.outcome = outcome
        self.scripts = []
        self.release = threading.Event()
        self._lock = threading.Lock()

    def __call__(self, args, **kwargs):
        script = args[2]
        with self._lock:
            self.scripts.append(script)
        if "do script" in script:
            self.release.wait(10)
        return subprocess.CompletedProcess(args, 0, stdout=f"{self.outcome}\n", stderr="")

    def windows(self):
        return [s for s in self.scripts if "do script" in s]

    def shows(self):
        return [s for s in self.scripts if "do script" not in s]


def _wait_for(check, seconds=10):
    deadline = time.time() + seconds
    while not check() and time.time() < deadline:
        time.sleep(0.02)
    return check()


@pytest.fixture
def osascript(monkeypatch):
    fake = _FakeOsascript()
    monkeypatch.setattr(account.subprocess, "run", fake)
    monkeypatch.setattr(account.sys, "platform", "darwin")
    monkeypatch.setattr(account.shutil, "which", lambda name: f"/usr/bin/{name}")
    monkeypatch.setitem(account.login_state, "login", None)
    monkeypatch.setitem(account.slack_state, "connect", None)
    yield fake
    # Every window thread ends inside the fake before the real osascript comes back, even when the test failed
    # early: a thread reaching the real one would open Terminal.
    fake.release.set()
    for thread in threading.enumerate():
        if thread.name.startswith("dougle-"):
            thread.join(10)
    assert not [t.name for t in threading.enumerate() if t.name.startswith("dougle-")]


def test_a_second_press_while_a_login_runs_brings_the_window_forward_instead_of_opening_one(server, osascript):
    app, _ = server
    status, first, _ = request(app, "POST", "/api/aws/login", body={})
    assert status == 200 and first == {"command": "saml2aws login --force", "already": False, "login": "running"}
    status, second, _ = request(app, "POST", "/api/aws/login", body={})
    assert status == 200 and second["already"] is True and second["login"] == "running"
    assert _wait_for(lambda: len(osascript.shows()) == 1)
    assert len(osascript.windows()) == 1
    # The second press only looks for the login tab by its title and brings it to the front.
    assert f'custom title of t is "{account.LOGIN_TITLE}"' in osascript.shows()[0]
    assert "set index of" in osascript.shows()[0]
    osascript.release.set()
    assert _wait_for(lambda: account.login_state["login"] == "ok")
    # Once the window is done, a press opens one again.
    osascript.release = threading.Event()
    assert account.open_aws_login() == ("saml2aws login --force", False)
    assert len(osascript.windows()) == 2


def test_presses_from_two_screens_at_once_open_one_login_window(osascript):
    gate = threading.Barrier(8)
    answers = []

    def press():
        gate.wait()
        answers.append(account.open_aws_login()[1])

    threads = [threading.Thread(target=press) for _ in range(8)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(10)
    assert sorted(answers) == [False] + [True] * 7
    assert _wait_for(lambda: len(osascript.shows()) == 7)
    assert len(osascript.windows()) == 1


def test_a_retry_after_a_failure_runs_in_the_window_left_open(osascript):
    osascript.outcome = "kept"
    account.open_aws_login()
    osascript.release.set()
    assert _wait_for(lambda: account.login_state["login"] == "kept")
    osascript.release = threading.Event()
    assert account.open_aws_login()[1] is False
    first, retry = osascript.windows()
    # The retry looks for the idle tab the failure left (by its title) and types the login there; a new window
    # only when there is none or something runs in it.
    assert f'custom title of t is "{account.LOGIN_TITLE}" and not (busy of t)' in retry
    assert '" in loginTab' in retry and f'set custom title of loginTab to "{account.LOGIN_TITLE}"' in retry
    # Each attempt waits for its own marker, so the earlier failure's line above it does not end the retry.
    marks = [re.search(r"__dougle_gui_login_([0-9a-f]+)_", s).group(1) for s in (first, retry)]
    assert marks[0] != marks[1]


def test_a_second_slack_connect_press_brings_its_window_forward(server, osascript):
    app, _ = server
    status, first, _ = request(app, "POST", "/api/slack/connect", body={"connected": False})
    assert status == 200 and first == {"already": False, "connect": "running"}
    status, second, _ = request(app, "POST", "/api/slack/connect", body={"connected": False})
    assert status == 200 and second == {"already": True, "connect": "running"}
    assert _wait_for(lambda: len(osascript.shows()) == 1)
    assert len(osascript.windows()) == 1
    assert f'set custom title of connectTab to "{account.SLACK_TITLE}"' in osascript.windows()[0]
    assert f'custom title of t is "{account.SLACK_TITLE}"' in osascript.shows()[0]
    osascript.release.set()
    assert _wait_for(lambda: account.slack_state["connect"] == "ok")
