"""The installed Dougle plugin version and whether its marketplace has a newer one.

Every run starts a new agent process, so skills pick up an update on the next run; the GUI itself runs from the
install folder and restarts onto the new one (see `selfupdate`). The installed version and folder come from
Claude's `installed_plugins.json`. The latest version is read with `gh` from the marketplace's GitHub repository
(marketplace.json -> plugin.json) at most once a minute, so a released version shows up within a minute.
"""

from __future__ import annotations

import json
import re
import subprocess
import threading
import time
from pathlib import Path

PLUGIN = "dougle"
MARKETPLACE = "dougle-marketplace"
PLUGIN_KEY = f"{PLUGIN}@{MARKETPLACE}"
REMOTE_SECONDS = 60
GH_TIMEOUT = 20
UPDATE_TIMEOUT = 300


class PluginError(Exception):
    def __init__(self, code: str, status: int = 409, detail: str = ""):
        super().__init__(code)
        self.code = code
        self.status = status
        self.detail = detail


def _version_key(text: str) -> tuple:
    return tuple(int(part) if part.isdigit() else 0 for part in re.split(r"[.-]", text or "0"))


class Plugin:
    def __init__(self, claude_bin: str = "claude", gh_bin: str = "gh", home: Path | None = None):
        self.claude_bin = claude_bin
        self.gh_bin = gh_bin
        self.home = home or Path.home()
        self.remote: tuple[float, str | None] = (0.0, None)
        self.lock = threading.Lock()

    def _plugins_dir(self) -> Path:
        return self.home / ".claude" / "plugins"

    def _install(self) -> dict:
        """The user-scope install record, which is what runs started from the home directory load."""
        try:
            data = json.loads((self._plugins_dir() / "installed_plugins.json").read_text(encoding="utf-8"))
            entries = (data.get("plugins") or {}).get(PLUGIN_KEY) or []
        except (OSError, ValueError, AttributeError):
            return {}
        entries = [e for e in entries if isinstance(e, dict) and e.get("version")]
        user = [e for e in entries if e.get("scope") == "user"]
        return max(user or entries, key=lambda e: _version_key(str(e["version"])), default={})

    def installed(self) -> str | None:
        version = self._install().get("version")
        return str(version) if version else None

    def install_path(self) -> str | None:
        path = self._install().get("installPath")
        return str(path) if path else None

    def _repo(self) -> str | None:
        try:
            data = json.loads((self._plugins_dir() / "known_marketplaces.json").read_text(encoding="utf-8"))
            source = (data.get(MARKETPLACE) or {}).get("source") or {}
        except (OSError, ValueError, AttributeError):
            return None
        repo = source.get("repo") if source.get("source") == "github" else None
        return repo if isinstance(repo, str) and re.fullmatch(r"[A-Za-z0-9-]+/[A-Za-z0-9._-]+", repo) else None

    def _raw(self, repo: str, path: str) -> str | None:
        try:
            done = subprocess.run([self.gh_bin, "api", f"repos/{repo}/contents/{path}",
                                   "-H", "Accept: application/vnd.github.raw"],
                                  stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=GH_TIMEOUT)
        except (OSError, subprocess.TimeoutExpired):
            return None
        return done.stdout if done.returncode == 0 else None

    def latest(self, fresh: bool = False) -> str | None:
        """Version on the marketplace's default branch, cached for a minute unless `fresh`."""
        with self.lock:
            at, version = self.remote
        if not fresh and time.time() - at < REMOTE_SECONDS:
            return version
        version = None
        repo = self._repo()
        try:
            market = json.loads(self._raw(repo, ".claude-plugin/marketplace.json") or "{}") if repo else {}
            entry = next((p for p in market.get("plugins") or [] if p.get("name") == PLUGIN), None)
            source = str((entry or {}).get("source") or "").removeprefix("./").strip("/")
            if entry is not None and isinstance(entry.get("source"), str):
                path = f"{source}/.claude-plugin/plugin.json" if source else ".claude-plugin/plugin.json"
                version = json.loads(self._raw(repo, path) or "{}").get("version")
        except (ValueError, AttributeError):
            version = None
        with self.lock:
            self.remote = (time.time(), version)
        return version

    @staticmethod
    def bundled_state() -> dict:
        """Read the active bundle independently of the Claude plugin manager."""
        bundle = Path(__file__).resolve().parents[4]
        manifest = bundle / ".codex-plugin" / "plugin.json"
        if not manifest.is_file():
            manifest = bundle / "plugins" / "dougle" / ".codex-plugin" / "plugin.json"
        try:
            version = json.loads(manifest.read_text(encoding="utf-8")).get("version")
        except (OSError, ValueError, AttributeError):
            version = None
        return {"installed": version or "local", "latest": None, "update_available": False, "restart_needed": False}

    def state(self, fresh: bool = False) -> dict:
        installed = self.installed()
        latest = self.latest(fresh)
        return {"installed": installed, "latest": latest,
                "update_available": bool(installed and latest and _version_key(latest) > _version_key(installed))}

    def update(self) -> str:
        """Refresh the marketplace, then update the plugin; a command needing confirmation is left to the person."""
        output = []
        for args in (["plugin", "marketplace", "update", MARKETPLACE], ["plugin", "update", PLUGIN_KEY]):
            try:
                done = subprocess.run([self.claude_bin, *args], cwd=self.home, stdin=subprocess.DEVNULL,
                                      capture_output=True, text=True, timeout=UPDATE_TIMEOUT)
            except (OSError, subprocess.TimeoutExpired) as exc:
                raise PluginError("plugin_update_failed", 502, str(exc)) from exc
            if done.returncode != 0:
                raise PluginError("plugin_update_failed", 502, (done.stderr or done.stdout).strip()[-800:])
            output.append(done.stdout.strip())
        return "\n".join(output)[-800:]
