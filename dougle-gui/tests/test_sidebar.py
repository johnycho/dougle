import json
import stat
import sys
import textwrap
import threading
import time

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
    status, who, _ = request(app, "GET", "/api/whoami")
    assert status == 200 and who["gh"] == "me" and who["gh_accounts"] == ["me", "work"]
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
