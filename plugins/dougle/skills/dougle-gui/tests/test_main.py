from dougle_gui import main
from dougle_gui.tailnet import TailnetError


def _start(monkeypatch, tmp_path, capsys, **tailscale):
    for name, behaviour in tailscale.items():
        monkeypatch.setattr(main.tailscale, name, behaviour)
    monkeypatch.setattr(main, "wait_forever", lambda httpd: httpd.server_close())
    code = main.cli(["--port", "0", "--tailscale", "--no-browser", "--home", str(tmp_path / "home"),
                     "--store", str(tmp_path / "store"), "--claude-bin", str(tmp_path / "no-claude")])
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
