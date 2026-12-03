"""Restart the GUI on the dougle plugin's installed copy.

The dougle-gui skill runs the GUI straight from the plugin's install folder
(`~/.claude/plugins/cache/<marketplace>/dougle/<version>/skills/dougle-gui/assets`). A plugin update installs a
new folder, so the running GUI keeps the old code until it starts again from the folder the install record names.
A GUI run from anywhere else, such as a source checkout, has no install to move to and never restarts itself.
"""

from __future__ import annotations

import os
import sys
import threading
from pathlib import Path

PACKAGE = Path(__file__).resolve().parent
SKILL_ASSETS = Path("skills", "dougle-gui", "assets")


class GuiUpdateError(Exception):
    def __init__(self, code: str, status: int = 409, detail: str = ""):
        super().__init__(code)
        self.code = code
        self.status = status
        self.detail = detail


def plugin_assets(install_path: str | None) -> Path | None:
    """The folder holding the GUI package inside a plugin install, or None when the install has no GUI."""
    if not install_path:
        return None
    assets = Path(install_path) / SKILL_ASSETS
    return assets if (assets / "dougle_gui" / "__init__.py").is_file() else None


def running_from_plugin(home: Path, package: Path = PACKAGE) -> bool:
    cache = (home / ".claude" / "plugins" / "cache").resolve()
    return package.is_relative_to(cache) and package.parent.parts[-3:] == SKILL_ASSETS.parts


def restart_args(argv: list[str], port: int) -> list[str]:
    """The same options on the port in use, which differs from `--port` when that one was taken or was 0."""
    args, skip = [], False
    for arg in argv:
        if skip:
            skip = False
        elif arg == "--port":
            skip = True
        elif not arg.startswith("--port="):
            args.append(arg)
    return [*args, "--port", str(port)] + ([] if "--no-browser" in args else ["--no-browser"])


def restart_from(assets: Path, port: int) -> None:
    """Replace this process with a fresh GUI from `assets` on the same port and options; open tabs reload."""
    args = restart_args(sys.argv[1:], port)
    env = {**os.environ, "PYTHONPATH": str(assets)}
    os.execve(sys.executable, [sys.executable, "-m", "dougle_gui.main", *args], env)


class GuiUpdates:
    """Remembers the install the running GUI started from and restarts it on the one installed now."""

    def __init__(self, plugin, home: Path | None = None, package: Path = PACKAGE, restart=restart_from):
        self.plugin = plugin
        self.home = home or Path.home()
        self.package = package
        self.restart = restart
        self.started = plugin.install_path()

    def state(self) -> dict:
        """`restart_needed` once the plugin was installed into another folder after this GUI started."""
        if not running_from_plugin(self.home, self.package):
            return {"from_plugin": False, "restart_needed": False}
        now = self.plugin.install_path()
        return {"from_plugin": True, "restart_needed": now != self.started and plugin_assets(now) is not None}

    def schedule_restart(self, port: int) -> None:
        """Restart on the current install and `port` once the answer has gone out."""
        assets = plugin_assets(self.plugin.install_path()) if running_from_plugin(self.home, self.package) else None
        if assets is None:
            raise GuiUpdateError("gui_restart_unavailable")
        threading.Timer(0.5, self.restart, args=(assets, port)).start()
