"""List the knowledge packages a shared GitHub repository offers (read-only).

Uses the user's existing `gh` login. No knowledge is imported; the result
only helps the user pick what to fetch. The fetch skill still validates the
package itself.
"""

from __future__ import annotations

import base64
import json
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

from .agents.publication import SCRIPTS

PACKAGE_ROOT = "knowledge"
SHARING_BRANCH = "dougle-knowledge"
GH_TIMEOUT = 20
MAX_PACKAGES = 50
_REPO = re.compile(r"^(?:https?://)?github\.com/([A-Za-z0-9-]{1,39})/([A-Za-z0-9._-]{1,100}?)(?:\.git)?/?$")
_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,127}")
_SHA = re.compile(r"[0-9a-f]{7,40}")


class RemoteError(Exception):
    def __init__(self, code: str, status: int = 400, detail: str = ""):
        super().__init__(code)
        self.code = code
        self.status = status
        self.detail = detail


def parse_repo(value: str) -> tuple[str, str]:
    match = _REPO.match((value or "").strip())
    if not match:
        raise RemoteError("unsupported_repository")
    return match.group(1), match.group(2)


def _field(text: str, name: str) -> str:
    match = re.search(rf"^{re.escape(name)}:\s*(.+)$", text, re.MULTILINE)
    return match.group(1).strip() if match else ""


def _section(lines: list[str], names: tuple[str, ...]) -> list[str]:
    """Non-empty lines under the first heading named one of `names`, up to the next heading."""
    for index, line in enumerate(lines):
        if line.strip() in names:
            body = []
            for following in lines[index + 1:]:
                if following.startswith("#"):
                    break
                if following.strip():
                    body.append(following.strip())
            return body
    return []


def split_items(text: str) -> list[str]:
    """Splits a scope sentence at the commas outside parentheses, so each source group reads as one item."""
    items, depth, current = [], 0, ""
    for char in text:
        if char in "(（[":
            depth += 1
        elif char in ")）]":
            depth -= 1
        if char == "," and depth <= 0:
            items.append(current.strip())
            current = ""
        else:
            current += char
    items.append(current.strip())
    return [item for item in items if item]


def check_preview(name: str, data: bytes) -> str:
    """Screen the remote manifest before even its preview reaches the browser."""
    try:
        with tempfile.TemporaryDirectory(prefix="dougle-preview-") as folder:
            path = Path(folder) / name / "manifest.md"
            path.parent.mkdir()
            path.write_bytes(data)
            result = subprocess.run(["/bin/sh", str(SCRIPTS / "check-sensitive.sh"), folder],
                                    capture_output=True, timeout=GH_TIMEOUT, env={"PATH": os.defpath}, check=True)
            receipt = json.loads(result.stdout)
            if receipt["status"] != "PASS" or receipt["filesChecked"] != 1 or not receipt["packageDigest"]:
                raise RemoteError("unsafe_manifest", 422)
            return data.decode("utf-8")
    except (OSError, ValueError, TypeError, KeyError, subprocess.SubprocessError) as exc:
        raise RemoteError("unsafe_manifest", 422) from exc


def summarize_manifest(text: str) -> dict:
    lines = text.splitlines()
    scope = " ".join(_section(lines, ("## 포함 범위", "## Scope", "## Included scope")))
    excluded = [line[2:].strip() for line in _section(lines, ("## 제외", "## Excluded")) if line.startswith("- ")]
    return {
        "format": _field(text, "Format"),
        "project": _field(text, "Project-ID"),
        "exported": _field(text, "Exported"),
        "origin": _field(text, "Origin"),
        "observed": _field(text, "Observed"),
        "title": lines[0].lstrip("#").strip() if lines and lines[0].startswith("#") else "",
        "scope": scope,
        "scope_items": split_items(scope),
        "excluded": excluded,
        "topics": len(set(re.findall(r"\]\(topics/([^)]+\.md)\)", text))),
    }


def team_updates(root: Path, *revision: str):
    """The same bounded, read-only metadata probe as the interactive skills."""
    helper = Path(__file__).resolve().parents[3] / "dougle-ask/assets/team-updates.pl"
    try:
        check = subprocess.run(
            ["/usr/bin/perl", str(helper), *revision], env={**os.environ, "DOUGLE_TEAM_STORE": str(root)},
            capture_output=True, check=True, timeout=16 if revision else 7,
        )
        result = json.loads(check.stdout)
        if isinstance(result, dict if revision else list):
            return result
    except (OSError, subprocess.SubprocessError, ValueError):
        pass
    if revision:
        raise RemoteError("team_counts_unavailable", 409)
    return []


class Remote:
    def __init__(self, gh_bin: str = "gh"):
        self.gh_bin = gh_bin

    def _gh(self, path: str):
        binary = shutil.which(self.gh_bin) if "/" not in self.gh_bin else self.gh_bin
        if not binary:
            raise RemoteError("gh_not_found", 503)
        try:
            done = subprocess.run(
                [binary, "api", "-H", "Accept: application/vnd.github+json", path],
                stdin=subprocess.DEVNULL,
                capture_output=True,
                text=True,
                timeout=GH_TIMEOUT,
            )
        except subprocess.TimeoutExpired as exc:
            raise RemoteError("gh_timeout", 504) from exc
        if done.returncode != 0:
            message = (done.stdout + done.stderr).strip()
            if "404" in message or "Not Found" in message:
                return None
            if "401" in message or "auth login" in message:
                raise RemoteError("gh_not_logged_in", 401)
            raise RemoteError("gh_failed", 502, message[-300:])
        try:
            return json.loads(done.stdout)
        except json.JSONDecodeError as exc:
            raise RemoteError("gh_failed", 502) from exc

    def _changes(self, owner: str, repo: str, branch: str, folder: str, merged: str | None) -> dict:
        """The package folder's latest commit and whether it came after the commit this PC last merged.

        `changed` is None when that cannot be told: the package was never fetched here, or GitHub did not answer.
        The merged commit is the repository head at fetch time, so a latest commit it already contains is no change.
        """
        try:
            commits = self._gh(f"repos/{owner}/{repo}/commits?sha={branch}&path={PACKAGE_ROOT}/{folder}&per_page=1")
            latest = commits[0] if isinstance(commits, list) and commits else None
            if not isinstance(latest, dict) or not _SHA.fullmatch(str(latest.get("sha", ""))):
                return {"latest": None, "changed": None}
            commit = latest.get("commit") or {}
            info = {"latest": latest["sha"], "latest_at": str((commit.get("committer") or {}).get("date") or ""),
                    "latest_message": str(commit.get("message") or "").splitlines()[0][:200] if commit.get("message") else ""}
            if not merged or not _SHA.fullmatch(merged):
                return info | {"changed": None}
            if latest["sha"].startswith(merged) or merged.startswith(latest["sha"]):
                return info | {"changed": False}
            compare = self._gh(f"repos/{owner}/{repo}/compare/{merged}...{latest['sha']}")
            status = compare.get("status") if isinstance(compare, dict) else None
            return info | {"changed": None if status is None else status not in ("identical", "behind")}
        except RemoteError:
            return {"latest": None, "changed": None}

    def packages(self, repository: str, bindings: list[dict] = ()) -> dict:
        """Packages on the default and sharing branches. `bindings` are this PC's fetched packages; a package
        fetched before also tells whether the team repository changed it since."""
        owner, repo = parse_repo(repository)
        identity = f"github.com/{owner}/{repo}".lower()
        merged = {(b.get("branch"), b.get("project")): b.get("merged") for b in bindings
                  if str(b.get("repository", "")).lower().removesuffix(".git") == identity and b.get("merged")}
        info = self._gh(f"repos/{owner}/{repo}")
        if info is None:
            # GitHub answers 404 for both missing and inaccessible private repositories.
            raise RemoteError("repository_not_accessible", 404)
        default = str(info.get("default_branch") or "main")
        branches = [default]
        if default != SHARING_BRANCH and self._gh(f"repos/{owner}/{repo}/branches/{SHARING_BRANCH}") is not None:
            branches.append(SHARING_BRANCH)
        found = []
        for branch in branches:
            if not _NAME.fullmatch(branch):
                continue
            listing = self._gh(f"repos/{owner}/{repo}/contents/{PACKAGE_ROOT}?ref={branch}")
            if not isinstance(listing, list):
                continue
            for entry in listing:
                name = str(entry.get("name", ""))
                if entry.get("type") != "dir" or not _NAME.fullmatch(name):
                    continue
                manifest = self._gh(f"repos/{owner}/{repo}/contents/{PACKAGE_ROOT}/{name}/manifest.md?ref={branch}")
                if not isinstance(manifest, dict) or manifest.get("encoding") != "base64":
                    continue
                try:
                    text = check_preview(name, base64.b64decode(manifest.get("content", "")))
                except ValueError:
                    continue
                summary = summarize_manifest(text)
                summary.update(branch=branch, path=f"{PACKAGE_ROOT}/{name}/", folder=name)
                summary["project"] = summary["project"] or name
                summary.update(self._changes(owner, repo, branch, name, merged.get((branch, summary["project"]))))
                found.append(summary)
                if len(found) >= MAX_PACKAGES:
                    break
        return {
            "repository": f"github.com/{owner}/{repo}",
            "private": bool(info.get("private")),
            "default_branch": default,
            "packages": found,
        }
