"""Update installed copies and restart only the GUI that was replaced."""

from __future__ import annotations

import fcntl
import os
import re
import secrets
import shutil
import subprocess
import sys
import threading
from pathlib import Path

from .distribution import tree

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
    cache = home / ".claude/plugins/cache/dougle-marketplace/dougle"
    if not package.is_relative_to(cache):
        return False
    relative = package.relative_to(cache)
    return (len(relative.parts) == 5 and bool(VERSION_FOLDER.fullmatch(relative.parts[0]))
            and relative.parts[1:] == (*SKILL_ASSETS.parts, "dougle_gui"))


def install_folder(package: Path) -> Path:
    """The plugin version folder a GUI package inside a plugin install sits in (`<cache>/.../dougle/<version>`)."""
    return package.parent.parent.parent.parent


def restart_args(argv: list[str], port: int) -> list[str]:
    """Keep the current options and actual listening port."""
    args, skip = [], False
    for arg in argv:
        if skip:
            skip = False
        elif arg == "--new-token":
            args.append("--token")
        elif arg == "--port":
            skip = True
        elif not arg.startswith("--port="):
            args.append(arg)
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

    A folder that a running process names in its command line (another GUI started from it) is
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
            # Only prune a verified, backed-up install. Keep changes made since the update.
            backups = home / ".local/share/dougle-updates"
            if not any(tree(saved) == tree(folder) for saved in backups.glob(f"Claude-*/{folder.name}")):
                continue
            shutil.rmtree(folder)
        except (OSError, ValueError):
            continue
        removed.append(folder.name)
    return removed


def restart_from(assets: Path, port: int, file_token="") -> None:
    """Replace this process with a fresh GUI from `assets` on the same port and options; open tabs reload."""
    args = restart_args(sys.argv[1:], port)
    env = {**os.environ, "PYTHONPATH": str(assets)}
    if file_token:
        env["DOUGLE_SLACK_FILE_USER_TOKEN"] = file_token
    os.execve(sys.executable, [sys.executable, "-P", "-m", "dougle_gui.main", *args], env)


class GuiUpdates:
    """Remembers the install the running GUI started from and restarts it on the one installed now."""

    def __init__(self, plugin, home: Path | None = None, package: Path = PACKAGE, restart=restart_from):
        self.plugin = plugin
        self.home = home or plugin.home
        self.package = package
        self.restart = restart
        self.started = str(install_folder(package)) if running_from_plugin(self.home, package) else None
        self.instance = secrets.token_hex(16)

    def state(self) -> dict:
        """`restart_needed` once the plugin was installed into another folder after this GUI started."""
        if not running_from_plugin(self.home, self.package):
            return {"from_plugin": False, "restart_needed": False}
        now = self.plugin.install_path()
        return {"from_plugin": True, "restart_needed": now != self.started and plugin_assets(now) is not None}

    def status(self, fresh=False):
        state = self.plugin.state(fresh)
        if self.state()["restart_needed"] and "Claude" in state["targets"]:
            state["restart_needed"] = True
            state["plan"] = "restart-" + state["plan"]
        return state

    def apply(self, runner, port, data, file_token):
        if set(data) != {"plan"} or not isinstance(data["plan"], str):
            raise GuiUpdateError("plugin_update_changed")
        with runner.slot:
            if runner.updating or runner.active() or runner.qna_thread:
                raise GuiUpdateError("plugin_update_runs_active")
            runner.updating = True
        handle = None
        scheduled = False

        def release():
            if handle:
                handle.close()
            with runner.slot:
                runner.updating = False
                runner.slot.notify_all()

        try:
            root = self.plugin.home / ".local/share/dougle-updates"
            if root.resolve() != root:
                raise GuiUpdateError("plugin_update_failed")
            root.mkdir(mode=0o700, parents=True, exist_ok=True)
            handle = os.fdopen(os.open(root / "lock", os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600), "r+")
            try:
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                raise GuiUpdateError("plugin_update_runs_active") from None
            plan = data["plan"]
            external = self.state()["restart_needed"]
            if external != plan.startswith("restart-"):
                raise GuiUpdateError("plugin_update_changed")
            state, assets = self.plugin.update(plan.removeprefix("restart-"), root, self.package, external)
            if assets:
                def restart():
                    try:
                        self.restart(assets, port, file_token)
                    finally:
                        release()

                state.update(restarting=True, instance=self.instance)
                threading.Timer(0.5, restart).start()
                scheduled = True
            return state
        except OSError:
            raise GuiUpdateError("plugin_update_failed") from None
        finally:
            if not scheduled:
                release()
