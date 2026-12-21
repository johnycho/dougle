from dougle_gui import main
from dougle_gui.tailnet import TailnetError


def _start(monkeypatch, tmp_path, capsys, **tailscale):
    for name, behaviour in tailscale.items():
        monkeypatch.setattr(main.tailscale, name, behaviour)
    monkeypatch.setattr(main, "wait_forever", lambda httpd: httpd.server_close())
    code = main.cli(["--port", "0", "--tailscale", "--no-browser", "--home", str(tmp_path / "home"),
                     "--store", str(tmp_path / "store"), "--agent", "claude", "--claude-bin", str(tmp_path / "no-claude")])
    return code, capsys.readouterr().out


def _raise(code):
    def fail(*_):
        raise TailnetError(code)
    return fail


def test_without_tailscale_the_gui_still_opens_on_this_pc(monkeypatch, tmp_path, capsys):
    code, out = _start(monkeypatch, tmp_path, capsys, discover=_raise("tailscale_missing"))
    assert code == 0
    assert "✦ dougle GUI: http://127.0.0.1:" in out
    assert out.strip().splitlines()[1] == "✦ dougle GUI (Tailscale 없음): tailscale_missing"


def test_a_refused_serve_falls_back_to_this_pc(monkeypatch, tmp_path, capsys):
    from dougle_gui.tailnet import Tailnet

    turned_off = []
    code, out = _start(monkeypatch, tmp_path, capsys, discover=lambda: Tailnet("100.101.1.2", "pc.tail1.ts.net"),
                       serve=_raise("tailscale_serve_failed"), unserve=lambda: turned_off.append(True))
    assert code == 0 and turned_off
    assert "(Tailscale 없음): tailscale_serve_failed" in out and "pc.tail1.ts.net" not in out


def test_the_gui_forgets_the_orca_terminal_it_was_started_from(monkeypatch, tmp_path, capsys):
    import os

    # Started from an Orca terminal, the claude runs the GUI starts must not report to that terminal's session.
    for key in [key for key in os.environ if key.startswith("ORCA_")]:
        monkeypatch.setenv(key, os.environ[key])  # restored after the test
    monkeypatch.setenv("ORCA_PANE_KEY", "tab-1:pane-2")
    monkeypatch.setenv("ORCA_AGENT_HOOK_PORT", "4567")
    monkeypatch.setenv("DOUGLE_KEEP_ME", "1")
    code, _ = _start(monkeypatch, tmp_path, capsys, discover=_raise("tailscale_missing"))
    assert code == 0
    assert not [key for key in os.environ if key.startswith("ORCA_")]
    assert os.environ["DOUGLE_KEEP_ME"] == "1"


def test_gui_check_discovers_only_available_cli(tmp_path):
    import os
    import subprocess
    import sys
    from pathlib import Path

    script = Path(__file__).resolve().parents[1] / "scripts" / "gui.sh"
    env = {"HOME": str(tmp_path), "PATH": f"{tmp_path}:/usr/bin:/bin", "DOUGLE_GUI_PYTHON": sys.executable}
    for agent, other in (("codex", "claude"), ("claude", "codex")):
        path = tmp_path / agent
        path.write_text('#!/bin/sh\necho "$*" >> "$HOME/calls"\necho "Status: Connected"\n')
        path.chmod(0o700)
        result = subprocess.run(["bash", str(script), "check", "--" + other + "-bin", str(tmp_path / "missing")],
                                env=env, capture_output=True, text=True, check=True)
        assert f"ok={agent} {path}" in result.stdout
        assert f"ok={other}" not in result.stdout
        if agent == "codex":
            assert "missing=slack_sender" in result.stdout and not (tmp_path / "calls").exists()
        else:
            assert "ok=slack_mcp" in result.stdout
            assert (tmp_path / "calls").read_text().strip() == "mcp get claude.ai Slack"
        path.unlink()
    assert os.access(script, os.X_OK)


def test_gui_check_routes_slack_by_agent(tmp_path):
    import subprocess
    import sys
    from pathlib import Path

    script = Path(__file__).resolve().parents[1] / "scripts" / "gui.sh"
    env = {"HOME": str(tmp_path), "PATH": f"{tmp_path}:/usr/bin:/bin", "DOUGLE_GUI_PYTHON": sys.executable}
    for binary in ("claude", "codex", "sender"):
        path = tmp_path / binary
        path.write_text('#!/bin/sh\necho "$*" >> "$HOME/calls"\necho "Status: Connected"\n')
        path.chmod(0o700)
    calls = tmp_path / "calls"
    for sender in ("sender", "missing"):
        env["DOUGLE_MANUAL_SLACK_COMMAND"] = str(tmp_path / sender)
        for agent in ("codex", "claude"):
            result = subprocess.run(["bash", str(script), "check", "--agent", agent],
                                    env=env, capture_output=True, text=True, check=True)
            if agent == "codex":
                assert ("configured=slack_sender" if sender == "sender" else "missing=slack_sender") in result.stdout
                assert not calls.exists()
            else:
                assert "ok=slack_mcp" in result.stdout
                assert calls.read_text().strip() == "mcp get claude.ai Slack"
                calls.unlink()
