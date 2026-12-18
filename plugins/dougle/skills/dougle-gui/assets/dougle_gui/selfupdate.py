"""Restart the GUI on the dougle plugin's installed copy.

The dougle-gui skill runs the GUI straight from the plugin's install folder
(`~/.claude/plugins/cache/<marketplace>/dougle/<version>/skills/dougle-gui/assets`). A plugin update installs a
new folder, so the running GUI keeps the old code until it starts again from the folder the install record names.
A GUI run from anywhere else, such as a source checkout, has no install to move to and never restarts itself.
Once the GUI runs from an install, the other version folders of the plugin are old installs and are removed
(`prune_old_installs`), except one a running process still uses, such as a Slack bot started from it.
"""

from __future__ import annotations

import os
import re
import shutil
import subprocess
import sys
import threading
from pathlib import Path

PACKAGE = Path(__file__).resolve().parent
SKILL_ASSETS = Path("skills", "dougle-gui", "assets")
VERSION_FOLDER = re.compile(r"\d+(?:\.\d+)+(?:[-+][\w.]+)?")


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


def install_folder(package: Path) -> Path:
    """The plugin version folder a GUI package inside a plugin install sits in (`<cache>/.../dougle/<version>`)."""
    return package.parent.parent.parent.parent


def moved_path(value: str, new: Path) -> str:
    """`value` pointed into the `new` install when it pointed into any version folder of the same plugin and the
    file is in the new install too; otherwise `value` unchanged."""
    try:
        relative = Path(value).resolve().relative_to(new.parent.resolve())
    except ValueError:
        return value
    if len(relative.parts) < 2 or not VERSION_FOLDER.fullmatch(relative.parts[0]):
        return value
    target = new.joinpath(*relative.parts[1:])
    return str(target) if target.exists() else value


def restart_args(argv: list[str], port: int, new: Path | None = None) -> list[str]:
    """The same options on the port in use, which differs from `--port` when that one was taken or was 0.

    With the `new` install folder, a `--bot-bin` inside another version folder of the plugin points into the new
    one, so the old install can be removed after the restart.
    """
    args, skip = [], False
    for arg in argv:
        if skip:
            skip = False
        elif arg == "--port":
            skip = True
        elif not arg.startswith("--port="):
            args.append(arg)
    if new is not None:
        for i, arg in enumerate(args):
            if arg == "--bot-bin" and i + 1 < len(args):
                args[i + 1] = moved_path(args[i + 1], new)
            elif arg.startswith("--bot-bin="):
                args[i] = "--bot-bin=" + moved_path(arg.removeprefix("--bot-bin="), new)
    return [*args, "--port", str(port)] + ([] if "--no-browser" in args else ["--no-browser"])


def running_commands() -> list[str]:
    """Command lines of the other running processes, to keep an install a process still runs from.

    This process is left out: a GUI restarted by an older version may still name the old install in its own
    options, and it no longer uses that folder.
    """
    try:
        done = subprocess.run(["ps", "-axo", "pid=,command="], stdin=subprocess.DEVNULL, capture_output=True,
                              text=True, timeout=10)
    except (OSError, subprocess.TimeoutExpired):
        return []
    if done.returncode != 0:
        return []
    own = str(os.getpid())
    lines = []
    for line in done.stdout.splitlines():
        pid, _, command = line.strip().partition(" ")
        if pid != own:
            lines.append(command)
    return lines


def prune_old_installs(home: Path, package: Path = PACKAGE, commands=running_commands) -> list[str]:
    """Remove the plugin's other version folders once the GUI runs from an install; the names removed.

    A folder that a running process names in its command line (a Slack bot or another GUI started from it) is
    kept. A run that is not from a plugin install removes nothing.
    """
    if not running_from_plugin(home, package):
        return []
    own = install_folder(package).resolve()
    lines = None
    removed = []
    for folder in sorted(own.parent.iterdir()):
        if folder.resolve() == own or not folder.is_dir() or not VERSION_FOLDER.fullmatch(folder.name):
            continue
        if lines is None:
            lines = commands()
        if any(str(folder) in line or str(folder.resolve()) in line for line in lines):
            continue
        try:
            shutil.rmtree(folder)
        except OSError:
            continue
        removed.append(folder.name)
    return removed


def restart_from(assets: Path, port: int) -> None:
    """Replace this process with a fresh GUI from `assets` on the same port and options; open tabs reload."""
    args = restart_args(sys.argv[1:], port, install_folder(assets / "dougle_gui"))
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
