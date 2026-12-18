import threading

import pytest

from dougle_gui.selfupdate import (
    GuiUpdateError,
    GuiUpdates,
    install_folder,
    plugin_assets,
    prune_old_installs,
    restart_args,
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
    def __init__(self, path, version="0.8.30"):
        self.path = str(path)
        self.version = version
        self.updated = False

    def install_path(self):
        return self.path

    def installed(self):
        return self.version

    def state(self, fresh=False):
        return {"installed": self.version, "latest": "0.8.31", "update_available": self.version != "0.8.31"}

    def update(self):
        self.updated = True
        return "updated"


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
    restarted = []
    done = threading.Event()
    gui = GuiUpdates(plugin, home=tmp_path, package=package, restart=lambda a, port: (restarted.append((a, port)), done.set()))
    assert gui.state() == {"from_plugin": True, "restart_needed": False}
    new, new_package = install(tmp_path, "0.8.31")
    plugin.path, plugin.version = str(new), "0.8.31"
    assert gui.state() == {"from_plugin": True, "restart_needed": True}
    gui.schedule_restart(8766)
    assert done.wait(3) and restarted == [(new_package.parent, 8766)]


def test_a_source_checkout_never_restarts(tmp_path):
    folder, _ = install(tmp_path, "0.8.30")
    gui = GuiUpdates(FakePlugin(folder), home=tmp_path, package=tmp_path / "checkout" / "dougle_gui")
    assert gui.state() == {"from_plugin": False, "restart_needed": False}
    with pytest.raises(GuiUpdateError, match="gui_restart_unavailable"):
        gui.schedule_restart(8765)


def test_plugin_update_restarts_the_gui_on_the_new_install(server, tmp_path):
    app, _ = server
    old, package = install(tmp_path, "0.8.30")
    new, _ = install(tmp_path, "0.8.31")
    plugin = FakePlugin(old)
    restarted = threading.Event()
    app.plugin = plugin
    app.gui = GuiUpdates(plugin, home=tmp_path, package=package, restart=lambda a, port: restarted.set())
    status, body, _ = request(app, "GET", "/api/plugin")
    assert status == 200 and body["update_available"] and body["restart_needed"] is False

    original = plugin.update
    def update():
        plugin.path, plugin.version = str(new), "0.8.31"
        return original()
    plugin.update = update
    status, body, _ = request(app, "POST", "/api/plugin/update", body={})
    assert status == 200 and body["installed"] == "0.8.31" and body["restarting"] is True
    assert restarted.wait(3)


def test_gui_restart_endpoint(server):
    app, _ = server
    assert request(app, "POST", "/api/gui/restart", body={})[:2] == (
        409, {"error": "gui_restart_unavailable", "detail": ""})
    run = app.runner.start("connect", "SLOW")
    try:
        assert request(app, "POST", "/api/gui/restart", body={})[:2] == (
            409, {"error": "gui_update_runs_active", "detail": ""})
    finally:
        app.runner.cancel(run.id)


def test_prune_old_installs_removes_the_other_versions_but_one_a_process_runs_from(tmp_path):
    old, _ = install(tmp_path, "0.8.30")
    busy, _ = install(tmp_path, "0.8.31")
    current, package = install(tmp_path, "0.8.32")
    (current.parent / "notes").mkdir()
    def commands():
        return [f"bash {busy}/skills/dougle-bot/scripts/bot.sh run"]

    assert prune_old_installs(tmp_path, package, commands) == ["0.8.30"]
    assert not old.exists() and busy.exists() and current.exists() and (current.parent / "notes").exists()


def test_prune_old_installs_does_nothing_outside_a_plugin_install(tmp_path):
    old, _ = install(tmp_path, "0.8.30")
    checkout = tmp_path / "src" / "dougle_gui"
    checkout.mkdir(parents=True)
    assert prune_old_installs(tmp_path, checkout, lambda: []) == []
    assert old.exists()


def test_restart_moves_a_bot_bin_inside_any_old_install_to_the_new_one(tmp_path):
    oldest, _ = install(tmp_path, "0.8.29")
    old, old_package = install(tmp_path, "0.8.30")
    new, new_package = install(tmp_path, "0.8.31")
    for folder in (oldest, old, new):
        bot = folder / "skills" / "dougle-bot" / "scripts"
        bot.mkdir(parents=True)
        (bot / "bot.sh").write_text("", encoding="utf-8")
    assert install_folder(old_package) == old
    for given in (old, oldest):
        args = restart_args(["--bot-bin", str(given / "skills/dougle-bot/scripts/bot.sh"), "--port", "8765"], 8765,
                            install_folder(new_package))
        assert args[:2] == ["--bot-bin", str(new / "skills/dougle-bot/scripts/bot.sh")]
    # a bot outside the plugin cache stays as given
    assert restart_args(["--bot-bin", "/usr/local/bin/dougle-bot"], 1, new)[:2] == ["--bot-bin", "/usr/local/bin/dougle-bot"]
