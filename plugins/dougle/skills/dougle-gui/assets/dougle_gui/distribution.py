"""Verify installed skill trees against the official main history before replacing them."""

from __future__ import annotations

import hashlib
import io
import json
import os
import re
import shutil
import stat
import subprocess
import tarfile
import tempfile
from pathlib import Path

REPO = "thisisnew/dougle"
BUNDLE = "plugins/dougle"
GUI = "dougle-gui"
SKILLS = (
    GUI, "dougle-ask", "dougle-connect", "dougle-fetch", "dougle-publish", "dougle-remove",
    "dougle-review-code", "dougle-review-plan", "dougle-review-ticket", "dougle-schedule",
    "dougle-bot", "dougle-humanize-korean", "i-have-adhd", "plain-language",
)
VERSION = re.compile(r"[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}")


def require(condition):
    if not condition:
        raise ValueError("unverified_distribution")


def version(data):
    require(isinstance(data, dict) and data.get("name") == "dougle")
    value = data.get("version")
    require(isinstance(value, str) and VERSION.fullmatch(value))
    return value


def git_id(kind, contents):
    return hashlib.sha1(f"{kind} {len(contents)}\0".encode() + contents, usedforsecurity=False).digest()


def tree(path: Path, *, allow_cache=True) -> bytes:
    """Git tree id, including executable bits. Reject links, devices and extra files."""
    require(path.is_dir() and not path.is_symlink())
    entries = {}
    for child in path.iterdir():
        mode = child.lstat().st_mode
        name = os.fsencode(child.name)
        if stat.S_ISDIR(mode):
            if allow_cache and child.name == "__pycache__":
                continue
            key, flags, oid = name + b"/", b"40000", tree(child, allow_cache=allow_cache)
        else:
            require(stat.S_ISREG(mode))
            key = name
            flags = b"100755" if mode & stat.S_IXUSR else b"100644"
            oid = git_id("blob", child.read_bytes())
        entries[key] = flags + b" " + name + b"\0" + oid
    return git_id("tree", b"".join(entries[key] for key in sorted(entries)))


def git(cwd, *args, data=b""):
    # Ignore local remotes, url.insteadOf rules, templates and checkout filters.
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    env.update(GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull, GIT_TERMINAL_PROMPT="0", GH_HOST="github.com")
    return subprocess.run(["git", "-c", "credential.helper=!gh auth git-credential", *args],
                          cwd=cwd, env=env, input=data, capture_output=True, check=True, timeout=180).stdout


class Distribution:
    def __init__(self, root: Path, latest: str):
        self.repo = root / "repo"
        git(root, "clone", "--bare", "--single-branch", "--no-tags", "--branch", "main",
            "--template=", f"https://github.com/{REPO}.git", "repo")
        self.bundle = root / "bundle"
        archive = git(self.repo, "archive", f"HEAD:{BUNDLE}")
        with tarfile.open(fileobj=io.BytesIO(archive)) as files:
            require(all(item.isdir() or item.isfile() for item in files))
            files.extractall(self.bundle, filter="data")
        for host in ("codex", "claude"):
            manifest = self.bundle / f".{host}-plugin/plugin.json"
            require(version(json.loads(manifest.read_bytes())) == latest)
        skills = self.bundle / "skills"
        require({p.name for p in skills.iterdir()} == set(SKILLS))
        for name in SKILLS:
            require((skills / name / "SKILL.md").read_text().splitlines()[:2] == ["---", f"name: {name}"])
        for file in ("__init__.py", "main.py", "static/app.js", "static/app.css"):
            require((skills / GUI / "assets/dougle_gui" / file).stat().st_size > 0)
        require(tree(self.bundle).hex() == git(self.repo, "rev-parse", f"HEAD:{BUNDLE}").decode().strip())
        self.commits = git(self.repo, "log", "--full-history", "--format=%H", "--", BUNDLE).decode().splitlines()

    def identify(self, paths: dict[str, Path], expected=None):
        """Require one historic deployment matching all registered folders, including companions."""
        require(paths.keys() <= set(SKILLS))
        ids = [tree(path).hex() for path in paths.values()]
        queries = "".join(f"{rev}:{BUNDLE}/skills/{name}\n" for rev in self.commits for name in paths)
        found = git(self.repo, "cat-file", "--batch-check=%(objectname)", data=queries.encode()).decode().splitlines()
        candidates = [rev for i, rev in enumerate(self.commits) if found[i * len(ids):(i + 1) * len(ids)] == ids]
        for rev in candidates:
            info = git(self.repo, "show", f"{rev}:{BUNDLE}/.claude-plugin/plugin.json")
            found = version(json.loads(info))
            if not expected or found == expected:
                return found
        raise ValueError("unknown_install")


def codex_paths(home: Path):
    base = home / ".agents/skills"
    require(base.resolve() == base)
    paths = {}
    versions = set()
    for name in SKILLS:
        entry = base / name
        if entry.is_symlink():
            dest = entry.resolve(strict=True)
            label = dest.parent.parent.name
            require(VERSION.fullmatch(label) and dest == home / ".local/share/dougle" / label / "skills" / name)
            versions.add(label)
        elif entry.exists():
            dest = entry
        else:
            continue
        require(dest.is_dir() and (dest / "SKILL.md").is_file())
        paths[name] = dest
    require(len(versions) <= 1 and GUI in paths)
    return paths, next(iter(versions), None)


def replace_codex(home, paths, release, latest, backup):
    """Stage outside discovery. Keep originals and roll back a failed multi-folder switch."""
    base = home / ".agents/skills"
    linked = any(path != base / name for name, path in paths.items())
    destination = home / ".local/share/dougle" / latest
    if linked:
        require(destination.resolve() == destination and not destination.is_symlink())
        if destination.exists():
            require(tree(destination, allow_cache=False) == tree(release.bundle))
    if linked and not destination.exists():
        destination.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=destination.parent) as tmp:
            staged = Path(tmp) / "bundle"
            shutil.copytree(release.bundle, staged)
            require(tree(staged) == tree(release.bundle))
            staged.rename(destination)
    stage = backup / "stage"
    stage.mkdir()
    for name in SKILLS:
        if paths.get(name, base / name) == base / name:
            shutil.copytree(release.bundle / "skills" / name, stage / name)
        else:
            (stage / name).symlink_to(destination / "skills" / name)
    current, version_label = codex_paths(home)
    require(current == paths)
    release.identify(paths, version_label)
    moved = []
    try:
        for name in SKILLS:
            if name in paths:
                (base / name).rename(backup / name)
            else:
                require(not (base / name).exists() and not (base / name).is_symlink())
            moved.append(name)
            (stage / name).rename(base / name)
        updated, _ = codex_paths(home)
        require(set(updated) == set(SKILLS))
        for name, path in updated.items():
            require(tree(path) == tree(release.bundle / "skills" / name))
    except Exception:
        for name in reversed(moved):
            entry = base / name
            if entry.exists() or entry.is_symlink():
                entry.rename(stage / name)
            if name in paths:
                (backup / name).rename(entry)
        raise
    return (base / GUI).resolve() / "assets"
