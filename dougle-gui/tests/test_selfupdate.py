import json
import subprocess
import threading

import pytest

from dougle_gui import selfupdate
from dougle_gui.selfupdate import GuiUpdateError, GuiUpdates, installed_source

from .helpers import request

SOURCE = {"url": "https://github.com/org/dougle.git", "repo": "org/dougle", "branch": "main", "commit": "a" * 40,
          "subdirectory": "dougle-gui"}


class Gh:
    """Answers `gh api <path>` from a table; a missing path answers None like a failed call."""

    def __init__(self, answers):
        self.answers = answers
        self.calls = []

    def __call__(self, path):
        self.calls.append(path)
        return self.answers.get(path)


def commit(sha, message):
    return {"sha": sha, "commit": {"message": message}}


class Dist:
    def __init__(self, data):
        self.data = data

    def read_text(self, name):
        return json.dumps(self.data) if name == "direct_url.json" else None

    def locate_file(self, path):
        return selfupdate.Path(selfupdate.__file__).parent.parent / path


def test_installed_source_reads_the_git_install_and_its_folder(monkeypatch):
    record = {"url": SOURCE["url"], "subdirectory": "dougle-gui",
              "vcs_info": {"vcs": "git", "commit_id": "a" * 40, "requested_revision": "main"}}
    monkeypatch.setattr(selfupdate.metadata, "distribution", lambda name: Dist(record))
    assert installed_source() == SOURCE
    # pipx install without @branch: the repository's default branch.
    record = {"url": SOURCE["url"], "subdirectory": "dougle-gui", "vcs_info": {"vcs": "git", "commit_id": "a" * 40}}
    monkeypatch.setattr(selfupdate.metadata, "distribution", lambda name: Dist(record))
    assert installed_source() == SOURCE | {"branch": None}


def test_local_installs_have_no_update(monkeypatch):
    for record in ({"url": "file:///src/dougle-gui", "dir_info": {"editable": True}},
                   {"url": "file:///src/dougle-gui", "dir_info": {}},
                   {"url": SOURCE["url"], "subdirectory": "../x", "vcs_info": {"vcs": "git", "commit_id": "a" * 40}}):
        monkeypatch.setattr(selfupdate.metadata, "distribution", lambda name, r=record: Dist(r))
        assert installed_source() is None
    # Source code run next to an install does not take the install's record.
    record = {"url": SOURCE["url"], "vcs_info": {"vcs": "git", "commit_id": "a" * 40}}
    monkeypatch.setattr(Dist, "locate_file", lambda self, path: selfupdate.Path("/elsewhere") / path)
    monkeypatch.setattr(selfupdate.metadata, "distribution", lambda name: Dist(record))
    assert installed_source() is None


def test_state_counts_only_commits_that_touch_the_package_folder():
    compare = {"ahead_by": 3, "commits": [commit("b" * 40, "feat(dougle-gui): 하나\n\n본문"),
                                          commit("c" * 40, "docs: 루트 README"), commit("d" * 40, "fix(dougle-gui): 둘")]}
    gh = Gh({f"repos/org/dougle/compare/{'a' * 40}...main": compare,
             "repos/org/dougle/commits?sha=main&path=dougle-gui&per_page=100": [{"sha": "d" * 40}, {"sha": "b" * 40},
                                                                                 {"sha": "a" * 40}]})
    state = GuiUpdates(SOURCE, gh).state()
    assert state == {"available": True, "repo": "org/dougle", "branch": "main", "subdirectory": "dougle-gui",
                     "installed": "aaaaaaa", "latest": "ddddddd", "ahead": 2,
                     "messages": ["fix(dougle-gui): 둘", "feat(dougle-gui): 하나"], "update_available": True}


def test_commits_outside_the_folder_offer_no_update():
    gh = Gh({f"repos/org/dougle/compare/{'a' * 40}...main": {"ahead_by": 1, "commits": [commit("c" * 40, "docs")]},
             "repos/org/dougle/commits?sha=main&path=dougle-gui&per_page=100": [{"sha": "a" * 40}]})
    state = GuiUpdates(SOURCE, gh).state()
    assert state["ahead"] == 0 and state["update_available"] is False and state["latest"] == "ccccccc"


def test_default_branch_is_read_when_the_install_named_none():
    gh = Gh({"repos/org/dougle": {"default_branch": "main"},
             f"repos/org/dougle/compare/{'a' * 40}...main": {"ahead_by": 0, "commits": []}})
    updates = GuiUpdates(SOURCE | {"branch": None}, gh)
    assert updates.state()["branch"] == "main"
    assert updates.target() == "git+https://github.com/org/dougle.git@main#subdirectory=dougle-gui"


def test_state_without_install_record_or_remote():
    assert GuiUpdates(None, Gh({})).state() == {"available": False}
    state = GuiUpdates(SOURCE, Gh({})).state()
    assert state["update_available"] is False and state["latest"] is None


def test_update_reinstalls_the_package_folder_then_restarts(monkeypatch):
    ran = []
    restarted = threading.Event()
    monkeypatch.setattr(selfupdate.subprocess, "run",
                        lambda argv, **kw: ran.append(argv) or subprocess.CompletedProcess(argv, 0, "ok", ""))
    GuiUpdates(SOURCE, Gh({}), restart=restarted.set).update()
    assert ran[0][1:] == ["-m", "pip", "install", "--force-reinstall", "--no-deps",
                          "git+https://github.com/org/dougle.git@main#subdirectory=dougle-gui"]
    assert restarted.wait(3)


def test_update_uses_uv_where_the_environment_has_no_pip(monkeypatch):
    ran = []
    monkeypatch.setattr(selfupdate.importlib.util, "find_spec", lambda name: None)
    monkeypatch.setattr(selfupdate.shutil, "which", lambda name: "/bin/uv" if name == "uv" else None)
    monkeypatch.setattr(selfupdate.subprocess, "run",
                        lambda argv, **kw: ran.append(argv) or subprocess.CompletedProcess(argv, 0, "ok", ""))
    GuiUpdates(SOURCE, Gh({}), restart=lambda: None).update()
    assert ran[0] == ["/bin/uv", "pip", "install", "--python", selfupdate.sys.executable, "--reinstall", "--no-deps",
                      "git+https://github.com/org/dougle.git@main#subdirectory=dougle-gui"]
    monkeypatch.setattr(selfupdate.shutil, "which", lambda name: None)
    with pytest.raises(GuiUpdateError) as info:
        GuiUpdates(SOURCE, Gh({}), restart=lambda: None).update()
    assert info.value.code == "gui_update_failed" and len(ran) == 1


def test_failed_update_does_not_restart(monkeypatch):
    restarted = threading.Event()
    monkeypatch.setattr(selfupdate.subprocess, "run",
                        lambda argv, **kw: subprocess.CompletedProcess(argv, 1, "", "auth failed"))
    with pytest.raises(GuiUpdateError) as info:
        GuiUpdates(SOURCE, Gh({}), restart=restarted.set).update()
    assert info.value.code == "gui_update_failed" and "auth failed" in info.value.detail
    assert not restarted.wait(1)
    with pytest.raises(GuiUpdateError, match="gui_update_unavailable"):
        GuiUpdates(None, Gh({})).update()


def test_gui_endpoints(server, monkeypatch):
    app, _ = server
    assert request(app, "GET", "/api/gui")[:2] == (200, {"available": False})
    assert request(app, "POST", "/api/gui/update", body={})[:2] == (
        409, {"error": "gui_update_unavailable", "detail": ""})
    app.gui = GuiUpdates(SOURCE, Gh({}), restart=lambda: None)
    assert request(app, "GET", "/api/gui")[1]["available"] is True
    run = app.runner.start("connect", "SLOW")
    try:
        assert request(app, "POST", "/api/gui/update", body={})[:2] == (
            409, {"error": "gui_update_runs_active", "detail": ""})
    finally:
        app.runner.cancel(run.id)
