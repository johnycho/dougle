"""Notice a newer dougle-gui on GitHub and reinstall the GUI onto it.

A pipx or pip install from git (`git+https://github.com/<owner>/<repo>.git#subdirectory=dougle-gui`)
keeps the installed commit and the package folder in the package's direct_url.json. Comparing that commit
with the branch on GitHub tells whether an update is out; only commits that touch the package folder count.
Updating reinstalls from the same URL into the running Python environment (with pip, or with uv for a pipx
environment made by its uv backend, which has no pip) and restarts the process in place, so it keeps its
port and options. A GUI installed from a local checkout (`pip install ./dougle-gui`,
editable or not) has no such record and never offers an update.
"""

from __future__ import annotations

import importlib.util
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
from importlib import metadata
from pathlib import Path

DIST = "dougle-gui"
REMOTE_SECONDS = 600
GH_TIMEOUT = 20
UPDATE_TIMEOUT = 300
GITHUB_URL = re.compile(r"https://github\.com/(?P<repo>[\w.-]+/[\w.-]+?)(?:\.git)?/?")
_SUBDIRECTORY = re.compile(r"[\w.-]+(?:/[\w.-]+)*")


class GuiUpdateError(Exception):
    def __init__(self, code: str, status: int = 409, detail: str = ""):
        super().__init__(code)
        self.code = code
        self.status = status
        self.detail = detail


def installed_source() -> dict | None:
    """URL, repo, branch, commit and package folder the GUI was installed from; None for a local install.

    A source checkout run next to an install (PYTHONPATH) sees the install's record too, so the record counts
    only when the running code is that install. `branch` is None when the install named no revision, which
    means the repository's default branch.
    """
    try:
        dist = metadata.distribution(DIST)
        data = json.loads(dist.read_text("direct_url.json") or "null")
        installed = Path(str(dist.locate_file("dougle_gui/__init__.py"))).resolve()
        own = installed == Path(__file__).with_name("__init__.py").resolve()
    except (metadata.PackageNotFoundError, ValueError, OSError):
        return None
    if not own or not isinstance(data, dict):
        return None
    vcs = data.get("vcs_info") or {}
    match = GITHUB_URL.fullmatch(str(data.get("url", "")))
    if match is None or vcs.get("vcs") != "git" or not vcs.get("commit_id"):
        return None
    subdirectory = str(data.get("subdirectory") or "").strip("/")
    if subdirectory and (not _SUBDIRECTORY.fullmatch(subdirectory) or ".." in subdirectory.split("/")):
        return None
    return {"url": data["url"], "repo": match["repo"], "branch": vcs.get("requested_revision") or None,
            "commit": vcs["commit_id"], "subdirectory": subdirectory}


def gh_api(path: str, gh_bin: str = "gh"):
    """JSON from `gh api <path>`, or None when gh is missing or the call fails."""
    binary = shutil.which(gh_bin) if "/" not in gh_bin else gh_bin
    if not binary:
        return None
    try:
        done = subprocess.run([binary, "api", "-H", "Accept: application/vnd.github+json", path],
                              stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=GH_TIMEOUT)
    except (OSError, subprocess.TimeoutExpired):
        return None
    if done.returncode != 0:
        return None
    try:
        return json.loads(done.stdout)
    except json.JSONDecodeError:
        return None


def installer(target: str) -> list[str] | None:
    """Command that reinstalls `target` into this environment, or None when neither pip nor uv is there."""
    if importlib.util.find_spec("pip") is not None:
        return [sys.executable, "-m", "pip", "install", "--force-reinstall", "--no-deps", target]
    uv = shutil.which("uv")
    if uv:
        return [uv, "pip", "install", "--python", sys.executable, "--reinstall", "--no-deps", target]
    return None


def restart_in_place() -> None:
    """Replace this process with a fresh GUI on the same options; the browser tab already open reloads itself."""
    args = sys.argv[1:]
    if "--no-browser" not in args:
        args.append("--no-browser")
    os.execv(sys.executable, [sys.executable, "-m", "dougle_gui.main", *args])


class GuiUpdates:
    def __init__(self, source: dict | None = None, gh=gh_api, restart=restart_in_place):
        self.source = source
        self.gh = gh
        self.restart = restart
        self.remote: tuple[float, dict | None] = (0.0, None)
        self.lock = threading.Lock()

    def _branch(self) -> str | None:
        src = self.source
        if src["branch"]:
            return src["branch"]
        info = self.gh(f"repos/{src['repo']}")
        if not isinstance(info, dict):
            return None
        return str(info.get("default_branch") or "") or None

    def latest(self, fresh: bool = False) -> dict | None:
        """Commits on the branch after the installed one, cached for a few minutes unless `fresh`.

        The branch head is the commit an update installs. A commit outside the package folder changes nothing
        the GUI runs, so `ahead` and `messages` count only commits that touch it.
        """
        with self.lock:
            at, remote = self.remote
        if not fresh and time.time() - at < REMOTE_SECONDS:
            return remote
        src = self.source
        remote = None
        try:
            branch = self._branch()
            data = self.gh(f"repos/{src['repo']}/compare/{src['commit']}...{branch}") if branch else None
            if isinstance(data, dict):
                commits = data.get("commits") or []
                head = commits[-1]["sha"] if commits else src["commit"]
                if src["subdirectory"] and commits:
                    touched = self.gh(f"repos/{src['repo']}/commits?sha={branch}&path={src['subdirectory']}"
                                      "&per_page=100")
                    if isinstance(touched, list):
                        shas = {c.get("sha") for c in touched if isinstance(c, dict)}
                        commits = [c for c in commits if c["sha"] in shas]
                    ahead = len(commits)
                else:
                    ahead = int(data.get("ahead_by") or 0)
                remote = {"branch": branch, "commit": head, "ahead": ahead,
                          "messages": [str(c["commit"]["message"]).splitlines()[0] for c in commits[-10:]][::-1]}
        except (KeyError, TypeError, ValueError, IndexError):
            remote = None
        with self.lock:
            self.remote = (time.time(), remote)
        return remote

    def state(self, fresh: bool = False) -> dict:
        if self.source is None:
            return {"available": False}
        remote = self.latest(fresh) or {}
        return {"available": True, "repo": self.source["repo"],
                "branch": remote.get("branch") or self.source["branch"],
                "subdirectory": self.source["subdirectory"], "installed": self.source["commit"][:7],
                "latest": (remote.get("commit") or "")[:7] or None, "ahead": remote.get("ahead", 0),
                "messages": remote.get("messages", []), "update_available": remote.get("ahead", 0) > 0}

    def target(self) -> str:
        """pip requirement for the branch head: the install's URL and branch, and its package folder."""
        src = self.source
        branch = src["branch"] or (self.remote[1] or {}).get("branch")
        target = f"git+{src['url']}" + (f"@{branch}" if branch else "")
        return target + (f"#subdirectory={src['subdirectory']}" if src["subdirectory"] else "")

    def update(self) -> str:
        """Reinstall from the branch into this environment, then restart once the answer has gone out."""
        if self.source is None:
            raise GuiUpdateError("gui_update_unavailable")
        command = installer(self.target())
        if command is None:
            raise GuiUpdateError("gui_update_failed", 502, "pip 과 uv 를 찾지 못했습니다.")
        try:
            done = subprocess.run(command, capture_output=True, text=True, timeout=UPDATE_TIMEOUT,
                                  stdin=subprocess.DEVNULL)
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise GuiUpdateError("gui_update_failed", 502, str(exc)) from exc
        if done.returncode != 0:
            raise GuiUpdateError("gui_update_failed", 502, (done.stderr or done.stdout).strip()[-800:])
        threading.Timer(0.5, self.restart).start()
        return done.stdout.strip()[-800:]
