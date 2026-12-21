"""Inspect both installations independently of the selected agent."""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
import tarfile
import tempfile
import threading
import time
from pathlib import Path

from .distribution import (
    BUNDLE,
    GUI,
    REPO,
    VERSION,
    Distribution,
    codex_paths,
    replace_codex,
    require,
    tree,
    version,
)

MARKETPLACE = "dougle-marketplace"
PLUGIN_KEY = f"dougle@{MARKETPLACE}"
FAILURES = (OSError, ValueError, AttributeError, TypeError, RuntimeError, KeyError, subprocess.SubprocessError, tarfile.TarError)


class PluginError(Exception):
    def __init__(self, code: str, status: int = 409, detail: str = ""):
        super().__init__(code)
        self.code = code
        self.status = status
        self.detail = detail


class Plugin:
    def __init__(self, claude_bin: str = "claude", gh_bin: str = "gh", home: Path | None = None):
        self.claude_bin = claude_bin
        self.gh_bin = gh_bin
        self.home = (home or Path.home()).resolve()
        self.plugins = self.home / ".claude/plugins"
        self.remote = (0.0, None)
        self.lock = threading.Lock()
        self.direct = {}

    def claude(self):
        file = self.plugins / "installed_plugins.json"
        if not file.exists():
            return None
        entries = json.loads(file.read_bytes())["plugins"].get(PLUGIN_KEY, [])
        users = [entry for entry in entries if entry.get("scope") == "user"]
        if not users:
            return None
        require(len(users) == 1)
        record = users[0]
        label = record.get("version")
        require(isinstance(label, str) and VERSION.fullmatch(label))
        folder = self.plugins / "cache" / MARKETPLACE / "dougle" / label
        require(folder.resolve() == folder and record.get("installPath") == str(folder))
        require(version(json.loads((folder / ".claude-plugin/plugin.json").read_bytes())) == label)
        marketplace = json.loads((self.plugins / "known_marketplaces.json").read_bytes())[MARKETPLACE]
        source = marketplace["source"]
        location = self.plugins / "marketplaces" / MARKETPLACE
        require(marketplace.get("installLocation", str(location)) == str(location) and location.resolve() == location)
        require(source.get("source") == "github" and source.get("repo") == REPO and source.get("ref") in (None, "main"))
        require(Path(os.getenv("CLAUDE_CONFIG_DIR") or self.home / ".claude").resolve() == self.plugins.parent)
        return label, folder

    def install_path(self):
        try:
            install = self.claude()
            return str(install[1]) if install else None
        except FAILURES:
            return None

    def latest(self, fresh):
        with self.lock:
            at, value = self.remote
            if not fresh and time.monotonic() - at < 60 and at:
                return value
            try:
                done = subprocess.run([self.gh_bin, "api", "--hostname", "github.com",
                                       f"repos/{REPO}/contents/{BUNDLE}/.codex-plugin/plugin.json?ref=main",
                                       "-H", "Accept: application/vnd.github.raw+json"],
                                      cwd=self.home, stdin=subprocess.DEVNULL, capture_output=True, check=True, timeout=20)
                value = version(json.loads(done.stdout))
            except FAILURES:
                value = None
            self.remote = time.monotonic(), value
            return value

    def state(self, fresh=False):
        targets = {}
        for host in ("Claude", "Codex"):
            try:
                if host == "Claude":
                    install = self.claude()
                    if not install:
                        continue
                    label, _ = install
                else:
                    entry = self.home / ".agents/skills" / GUI
                    if not entry.exists() and not entry.is_symlink():
                        continue
                    paths, label = codex_paths(self.home)
                    if not label:
                        key = tuple((name, tree(path)) for name, path in paths.items())
                        label = self.direct.get(key)
                        if not label and (latest := self.latest(fresh)):
                            fresh = False
                            with tempfile.TemporaryDirectory() as tmp:
                                label = Distribution(Path(tmp), latest).identify(paths)
                            self.direct[key] = label
                targets[host] = {"installed": label}
            except FAILURES:
                targets[host] = {"installed": None, "result": "보호됨 · 설치 출처나 파일을 확인해 주세요."}
        latest = self.latest(fresh) if targets else None
        for row in targets.values():
            installed = row["installed"]
            row["update_available"] = bool(installed and latest and
                                           tuple(map(int, installed.split("."))) < tuple(map(int, latest.split("."))))
        plan = hashlib.sha256(json.dumps([targets, latest], sort_keys=True).encode()).hexdigest()
        return {"targets": targets, "latest": latest, "plan": plan,
                "installed": next((t["installed"] for t in targets.values() if t["installed"]), None),
                "update_available": any(t["update_available"] for t in targets.values())}

    def update_claude(self, release, installed, latest, backup):
        label, folder = self.claude()
        require(label == installed)
        destination = folder.parent / latest
        require(not destination.is_symlink())
        if destination.exists():
            require(tree(destination, allow_cache=False) == tree(release.bundle))
        paths = {p.name: p for p in (folder / "skills").iterdir()}
        require(GUI in paths and (folder / "skills").resolve() == folder / "skills")
        release.identify(paths, label)
        shutil.copytree(folder, backup / label, symlinks=True)
        for args in (["plugin", "marketplace", "update", MARKETPLACE], ["plugin", "update", PLUGIN_KEY]):
            require(self.claude() == (label, folder))
            subprocess.run([self.claude_bin, *args], cwd=self.home, stdin=subprocess.DEVNULL,
                           capture_output=True, check=True, timeout=300)
        current, new = self.claude()
        require(current == latest and tree(new / "skills", allow_cache=False) == tree(release.bundle / "skills"))
        return new / "skills" / GUI / "assets"

    def update(self, plan, root, package, external=False):
        state = self.state(fresh=True)
        if plan != state["plan"] or not (state["update_available"] or external) or not state["latest"]:
            raise PluginError("plugin_update_changed")
        restart = None
        latest = state["latest"]
        with tempfile.TemporaryDirectory() as tmp:
            try:
                release = Distribution(Path(tmp), latest)
            except FAILURES:
                raise PluginError("plugin_update_failed", 502) from None
            for host, row in state["targets"].items():
                if not row["update_available"]:
                    continue
                try:
                    backup = Path(tempfile.mkdtemp(dir=root, prefix=host + "-"))
                    if host == "Claude":
                        old = Path(self.install_path()) / "skills" / GUI / "assets"
                        assets = self.update_claude(release, row["installed"], latest, backup)
                    else:
                        paths, label = codex_paths(self.home)
                        require(not label or label == row["installed"])
                        release.identify(paths, row["installed"])
                        old = paths[GUI] / "assets"
                        assets = replace_codex(self.home, paths, release, latest, backup)
                        if not label:
                            self.direct[tuple((name, tree(path)) for name, path in codex_paths(self.home)[0].items())] = latest
                    if package == old / "dougle_gui":
                        restart = assets
                    row.update(installed=latest, result="업데이트 완료", update_available=False)
                except FAILURES as exc:
                    if isinstance(exc, subprocess.TimeoutExpired):
                        row["reason"] = "timeout"
                    elif isinstance(exc, subprocess.CalledProcessError):
                        row["reason"] = "command"
                    elif isinstance(exc, PermissionError):
                        row["reason"] = "permission"
                    elif isinstance(exc, ValueError):
                        row["reason"] = "verification"
                    row["result"] = "실패 · 설치 파일과 백업을 확인해 주세요."
            if external and "Claude" in state["targets"]:
                row = state["targets"]["Claude"]
                try:
                    current, folder = self.claude()
                    require(current == latest and tree(folder / "skills", allow_cache=False) == tree(release.bundle / "skills"))
                    restart = folder / "skills" / GUI / "assets"
                except FAILURES:
                    row["result"] = "GUI 재시작 보류 · 배포본을 확인해 주세요."
        state["update_available"] = any(t["update_available"] for t in state["targets"].values())
        state["installed"] = next((t["installed"] for t in state["targets"].values() if t["installed"]), None)
        return state, restart
