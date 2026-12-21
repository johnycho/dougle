import json
import shutil
import sys
import threading
from pathlib import Path

import pytest

from dougle_gui import distribution as dist
from dougle_gui.plugin import Plugin
from dougle_gui.runs import RunError
from dougle_gui.selfupdate import (
    GuiUpdates,
    plugin_assets,
    prune_old_installs,
    restart_args,
    restart_from,
    running_from_plugin,
)

from .helpers import request


def install(home, version):
    """A plugin install folder holding the GUI package, as the dougle-gui skill ships it."""
    folder = home / ".claude" / "plugins" / "cache" / "dougle-marketplace" / "dougle" / version
    package = folder / "skills" / "dougle-gui" / "assets" / "dougle_gui"
    package.mkdir(parents=True)
    (package / "__init__.py").write_text("", encoding="utf-8")
    return folder, package


class FakePlugin:
    def __init__(self, path):
        self.path = str(path)

    def install_path(self):
        return self.path


def test_restart_environment(tmp_path, monkeypatch):
    captured = []
    monkeypatch.setattr(sys, "argv", ["gui", "--new-token", "--port=0", "--agent", "codex", "--tailscale"])
    monkeypatch.setattr("os.execve", lambda *args: captured.append(args))
    restart_from(tmp_path, 4567, "fake")
    _, args, env = captured[0]
    assert args[4:] == ["--token", "--agent", "codex", "--tailscale", "--port", "4567", "--no-browser"]
    assert env["PYTHONPATH"] == str(tmp_path) and env["DOUGLE_SLACK_FILE_USER_TOKEN"] == "fake"


def test_running_from_plugin_needs_the_skill_assets_inside_the_plugin_cache(tmp_path):
    _, package = install(tmp_path, "0.8.30")
    assert running_from_plugin(tmp_path, package)
    assert not running_from_plugin(tmp_path, tmp_path / "checkout" / "skills" / "dougle-gui" / "assets" / "dougle_gui")
    stray = tmp_path / ".claude" / "plugins" / "cache" / "other" / "dougle_gui"
    assert not running_from_plugin(tmp_path, stray)


def test_restart_keeps_the_options_on_the_port_in_use():
    assert restart_args(["--port", "0", "--token", "--allow-tool", "X"], 63368) == [
        "--token", "--allow-tool", "X", "--port", "63368", "--no-browser"]
    assert restart_args(["--port=8765", "--no-browser"], 51000) == ["--no-browser", "--port", "51000"]


def test_plugin_assets_only_for_an_install_with_the_gui(tmp_path):
    folder, package = install(tmp_path, "0.8.30")
    assert plugin_assets(str(folder)) == package.parent
    assert plugin_assets(str(tmp_path / "old")) is None
    assert plugin_assets(None) is None


def test_restart_needed_once_the_install_moved_then_restarts_there(tmp_path):
    old, package = install(tmp_path, "0.8.30")
    plugin = FakePlugin(old)
    gui = GuiUpdates(plugin, home=tmp_path, package=package)
    assert not gui.state()["restart_needed"]
    new, _ = install(tmp_path, "0.8.31")
    plugin.path = str(new)
    assert gui.state()["restart_needed"]


def test_prune_old_installs_removes_the_other_versions_but_one_a_process_runs_from(tmp_path):
    old, _ = install(tmp_path, "0.8.30")
    busy, _ = install(tmp_path, "0.8.31")
    current, package = install(tmp_path, "0.8.32")
    saved = tmp_path / ".local/share/dougle-updates/Claude-save"
    for path in (old, busy):
        shutil.copytree(path, saved / path.name)
    (current.parent / "notes").mkdir()
    def commands():
        return [f"bash {busy}/skills/dougle-gui/scripts/gui.sh run"]

    assert prune_old_installs(tmp_path, package, commands) == ["0.8.30"]
    assert not old.exists() and busy.exists() and current.exists() and (current.parent / "notes").exists()


def test_prune_old_installs_does_nothing_outside_a_plugin_install(tmp_path):
    old, _ = install(tmp_path, "0.8.30")
    checkout = tmp_path / "src" / "dougle_gui"
    checkout.mkdir(parents=True)
    assert prune_old_installs(tmp_path, checkout, lambda: []) == []
    assert old.exists()


def executable(path, text):
    path.write_text(f"#!{sys.executable}\n" + text)
    path.chmod(0o700)
    return str(path)


@pytest.fixture
def copies(tmp_path, monkeypatch, server):
    """Use an isolated Git history and fake CLI programs only."""
    app, _ = server
    monkeypatch.delenv("CLAUDE_CONFIG_DIR", raising=False)
    source = tmp_path / "official"
    bundle = source / dist.BUNDLE
    source.mkdir()
    git = dist.git
    git(source, "init", "--template=", "-b", "main")
    for name in dist.SKILLS:
        folder = bundle / "skills" / name
        folder.mkdir(parents=True)
        (folder / "SKILL.md").write_text(f"---\nname: {name}\n---\n")
    package = bundle / "skills/dougle-gui/assets/dougle_gui"
    (package / "static").mkdir(parents=True)
    for label in ("1.0.0", "1.0.1"):
        for file in ("main.py", "__init__.py", "static/app.js", "static/app.css"):
            (package / file).write_text(label)
        for host in ("claude", "codex"):
            info = bundle / f".{host}-plugin/plugin.json"
            info.parent.mkdir(exist_ok=True)
            info.write_text(json.dumps({"name": "dougle", "version": label}))
        git(source, "add", ".")
        git(source, "-c", "user.email=test@example.invalid", "-c", "user.name=Test", "commit", "-m", label)
        shutil.copytree(bundle, tmp_path / label)

    def local(cwd, *args, **kwargs):
        if args[0] == "clone":
            assert args[-2] == "https://github.com/thisisnew/dougle.git"
            args = (*args[:-2], str(source), "repo")
        return git(cwd, *args, **kwargs)

    monkeypatch.setattr(dist, "git", local)
    gh = executable(tmp_path / "gh", """import sys
assert sys.argv[1:5] == ['api','--hostname','github.com','repos/thisisnew/dougle/contents/plugins/dougle/.codex-plugin/plugin.json?ref=main']
print('{"name":"dougle","version":"1.0.1"}')
""")
    claude = executable(tmp_path / "claude", """import sys, shutil
from pathlib import Path
with open('called','a') as log:
    print(' '.join(sys.argv[1:]), file=log)
if sys.argv[1:3] == ['plugin','update']:
    file = Path('.claude/plugins/installed_plugins.json')
    shutil.copytree('1.0.1', '.claude/plugins/cache/dougle-marketplace/dougle/1.0.1')
    file.write_text(file.read_text().replace('1.0.0','1.0.1'))
""")
    app.plugin = Plugin(claude, gh, tmp_path)
    app.gui = GuiUpdates(app.plugin, package=tmp_path / "checkout")
    return app


def add_claude(home):
    plugins = home / ".claude/plugins"
    path = plugins / "cache/dougle-marketplace/dougle/1.0.0"
    shutil.copytree(home / "1.0.0", path)
    (plugins / "installed_plugins.json").write_text(json.dumps({"plugins": {"dougle@dougle-marketplace": [
        {"scope": "user", "version": "1.0.0", "installPath": str(path)}]}}))
    (plugins / "known_marketplaces.json").write_text(json.dumps(
        {"dougle-marketplace": {"source": {"source": "github", "repo": "thisisnew/dougle"}}}))
    return path / "skills/dougle-gui/assets/dougle_gui"


def add_codex(home, linked=True):
    base = home / ".agents/skills"
    base.mkdir(parents=True)
    for name in dist.SKILLS:
        if linked and name == dist.GUI:
            target = home / ".local/share/dougle/1.0.0/skills" / name
            shutil.copytree(home / "1.0.0/skills" / name, target)
            (base / name).symlink_to(target)
        else:
            shutil.copytree(home / "1.0.0/skills" / name, base / name)
    return (base / dist.GUI).resolve() / "assets/dougle_gui"


def update(app):
    state = request(app, "GET", "/api/plugin?fresh=1")[1]
    assert state["update_available"], state
    status, result, _ = request(app, "POST", "/api/plugin/update", body={"plan": state["plan"]})
    assert status == 200, result
    return result


@pytest.mark.parametrize("host", ["Claude", "Codex", "both", "direct"])
def test_installed_targets(copies, tmp_path, host):
    app = copies
    if host in ("Claude", "both"):
        package = add_claude(tmp_path)
    if host != "Claude":
        package = add_codex(tmp_path, host != "direct")
    restarted = []
    done = threading.Event()
    app.gui = GuiUpdates(app.plugin, package=package, restart=lambda *args: (restarted.append(args), done.set()))
    result = update(app)
    assert len(result["targets"]) == (2 if host == "both" else 1)
    assert all(row["installed"] == "1.0.1" for row in result["targets"].values()), result
    assert result["restarting"] and done.wait(3)
    assert len(restarted) == 1 and restarted[0][1] == app.port
    assert (restarted[0][0] / "dougle_gui/main.py").read_text() == "1.0.1"
    if host in ("Claude", "both"):
        assert (tmp_path / "called").read_text().splitlines() == [
            "plugin marketplace update dougle-marketplace", "plugin update dougle@dougle-marketplace"]
    else:
        assert not (tmp_path / "called").exists()
    if host in ("Codex", "both"):
        assert (package / "main.py").read_text() == "1.0.0"
    assert not app.plugin.state()["update_available"]


def test_personal_changes_preserved_and_other_host_updated(copies, tmp_path):
    add_claude(tmp_path)
    add_codex(tmp_path)
    private = tmp_path / ".agents/skills/plain-language/notes"
    private.write_text("personal")
    result = update(copies)
    assert "실패" in result["targets"]["Codex"]["result"]
    assert result["targets"]["Claude"]["installed"] == "1.0.1"
    assert result["targets"]["Codex"]["reason"] == "verification"
    assert private.read_text() == "personal" and not result.get("restarting")


def test_rollback_and_retry(copies, tmp_path, monkeypatch):
    old = add_codex(tmp_path)
    shutil.rmtree(tmp_path / ".agents/skills/dougle-ask")
    rename = Path.rename
    base = tmp_path / ".agents/skills"
    def fail(path, dest):
        if path.parent.name == "stage" and dest == base / "dougle-fetch":
            raise OSError()
        return rename(path, dest)
    with monkeypatch.context() as patch:
        patch.setattr(Path, "rename", fail)
        assert "실패" in update(copies)["targets"]["Codex"]["result"]
    assert (base / "dougle-gui/assets/dougle_gui").resolve() == old
    assert not (base / "dougle-ask").exists()
    assert update(copies)["installed"] == "1.0.1"
    assert (base / "dougle-ask/SKILL.md").is_file()


def test_update_lock_and_rejected_inputs(copies, tmp_path, monkeypatch):
    app = copies
    add_codex(tmp_path)
    body = {"plan": app.plugin.state()["plan"]}
    def post(**extra):
        return request(app, "POST", "/api/plugin/update", body=body | extra)[1]["error"]
    assert post(path="/tmp") == post(plan="stale") == "plugin_update_changed"
    with app.runner.qna_flow("codex"):
        assert post() == "plugin_update_runs_active"
    run = app.runner.start("connect", "SLOW")
    try:
        assert post() == "plugin_update_runs_active"
    finally:
        app.runner.cancel(run.id)
    with run.cond:
        assert run.cond.wait_for(lambda: run.closed, 5)
    def nested(*args):
        assert post() == "plugin_update_runs_active"
        with pytest.raises(RunError):
            app.runner.start("connect", "SLOW")
        return {}, None
    monkeypatch.setattr(app.plugin, "update", nested)
    assert request(app, "POST", "/api/plugin/update", body=body)[0] == 200


def test_external_update_restarts_without_reinstall(copies, tmp_path):
    package = add_claude(tmp_path)
    done = threading.Event()
    copies.gui = GuiUpdates(copies.plugin, package=package, restart=lambda *args: done.set())
    old = copies.plugin.claude()[1]
    shutil.copytree(tmp_path / "1.0.1", old.parent / "1.0.1")
    record = copies.plugin.plugins / "installed_plugins.json"
    record.write_text(record.read_text().replace("1.0.0", "1.0.1"))
    status = copies.gui.status()
    assert status["restart_needed"] and not status["update_available"]
    assert request(copies, "POST", "/api/plugin/update", body={"plan": status["plan"]})[1]["restarting"]
    assert done.wait(3) and not (tmp_path / "called").exists()


def test_refuse_unknown_link_and_destination(copies, tmp_path):
    add_codex(tmp_path)
    personal = tmp_path / ".local/share/dougle/1.0.1"
    personal.mkdir()
    (personal / "info").write_text("personal")
    assert "실패" in update(copies)["targets"]["Codex"]["result"]
    assert (personal / "info").read_text() == "personal"
    entry = tmp_path / ".agents/skills/dougle-gui"
    entry.unlink()
    entry.symlink_to(tmp_path / "1.0.0/skills/dougle-gui")
    assert not copies.gui.status()["update_available"]


def test_failed_claude_command_does_not_block_codex(copies, tmp_path):
    add_claude(tmp_path)
    add_codex(tmp_path)
    copies.plugin.claude_bin = executable(tmp_path / "failing", "raise SystemExit(1)")
    rows = update(copies)["targets"]
    assert "실패" in rows["Claude"]["result"]
    assert rows["Claude"]["reason"] == "command"
    assert rows["Codex"]["installed"] == "1.0.1"
    assert copies.plugin.claude()[0] == "1.0.0"


def test_untrusted_marketplace_does_not_launch_claude(copies, tmp_path):
    add_claude(tmp_path)
    add_codex(tmp_path)
    source = copies.plugin.plugins / "known_marketplaces.json"
    source.write_text(source.read_text().replace("thisisnew", "unknown"))
    rows = update(copies)["targets"]
    assert "보호됨" in rows["Claude"]["result"] and not (tmp_path / "called").exists()
    assert rows["Codex"]["installed"] == "1.0.1"
