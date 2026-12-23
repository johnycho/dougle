import base64
import json
import stat
import sys
import textwrap

import pytest

from dougle_gui.remote import Remote, RemoteError, parse_repo, summarize_manifest

MANIFEST = """\
# receiving 지식 패키지
Format: dougle-knowledge/v1
Project-ID: receiving
Origin: https://github.com/org/receiving (develop)
Exported: 2026-01-02
Observed: 2026-01-01~02 (원래 관찰 시각)

## 포함 범위
입고 서비스 코드(API, 배치), Confluence 문서(기획, 운영)·Slack 채널 2개
에서 정리한 개념.

## 제외
- 비공개 채널
- 자격증명 값

## Topics
- [a](topics/a.md) — A
- [b](topics/b.md) — B, see also [a](topics/a.md)
"""


def make_gh(tmp_path, responses: dict, *, fail: str | None = None):
    """Fake gh: `gh api ... <path>` prints responses[path] or fails like a 404."""
    data = tmp_path / "gh-responses.json"
    data.write_text(json.dumps(responses), encoding="utf-8")
    log = tmp_path / "gh-calls.log"
    script = tmp_path / "fake-gh"
    script.write_text(textwrap.dedent(f"""\
        #!{sys.executable}
        import json, sys
        path = sys.argv[-1]
        open({str(log)!r}, "a").write(" ".join(sys.argv[1:]) + "\\n")
        if {fail!r}:
            print({fail!r}, file=sys.stderr); sys.exit(1)
        table = json.load(open({str(data)!r}))
        if path not in table:
            print("gh: Not Found (HTTP 404)", file=sys.stderr); sys.exit(1)
        print(json.dumps(table[path]))
    """), encoding="utf-8")
    script.chmod(script.stat().st_mode | stat.S_IXUSR)
    return Remote(gh_bin=str(script)), log


def manifest_entry(text):
    return {"encoding": "base64", "content": base64.b64encode(text.encode()).decode()}


def test_parse_repo_accepts_github_urls_only():
    assert parse_repo("https://github.com/org/knowledge") == ("org", "knowledge")
    assert parse_repo("github.com/org/knowledge.git/") == ("org", "knowledge")
    for bad in ("https://gitlab.com/org/x", "org/knowledge", "https://github.com/org", "https://github.com/a/b/../c",
                "https://github.com/org/x?ref=y", ""):
        with pytest.raises(RemoteError):
            parse_repo(bad)


def test_summarize_manifest():
    summary = summarize_manifest(MANIFEST)
    assert summary == {
        "format": "dougle-knowledge/v1",
        "project": "receiving",
        "exported": "2026-01-02",
        "origin": "https://github.com/org/receiving (develop)",
        "observed": "2026-01-01~02 (원래 관찰 시각)",
        "title": "receiving 지식 패키지",
        "scope": "입고 서비스 코드(API, 배치), Confluence 문서(기획, 운영)·Slack 채널 2개 에서 정리한 개념.",
        "scope_items": ["입고 서비스 코드(API, 배치)", "Confluence 문서(기획, 운영)·Slack 채널 2개 에서 정리한 개념."],
        "excluded": ["비공개 채널", "자격증명 값"],
        "topics": 2,
    }


def test_lists_packages_on_default_and_sharing_branch(tmp_path):
    remote, log = make_gh(tmp_path, {
        "repos/org/kb": {"default_branch": "main", "private": True},
        "repos/org/kb/branches/dougle-knowledge": {"name": "dougle-knowledge"},
        "repos/org/kb/contents/knowledge?ref=main": [
            {"name": "receiving", "type": "dir"},
            {"name": "README.md", "type": "file"},
            {"name": "../evil", "type": "dir"},
        ],
        "repos/org/kb/contents/knowledge/receiving/manifest.md?ref=main": manifest_entry(MANIFEST),
        "repos/org/kb/contents/knowledge?ref=dougle-knowledge": [{"name": "shipping", "type": "dir"}],
        "repos/org/kb/contents/knowledge/shipping/manifest.md?ref=dougle-knowledge":
            manifest_entry("# shipping\nFormat: dougle-knowledge/v1\n"),
    })
    result = remote.packages("https://github.com/org/kb")
    assert result["repository"] == "github.com/org/kb" and result["private"] is True
    assert [(p["project"], p["branch"], p["path"]) for p in result["packages"]] == [
        ("receiving", "main", "knowledge/receiving/"),
        ("shipping", "dougle-knowledge", "knowledge/shipping/"),
    ]
    assert "evil" not in log.read_text()
    assert all(line.startswith("api ") for line in log.read_text().splitlines())


def commit(sha, message="update receiving"):
    return [{"sha": sha, "commit": {"message": message + "\n\nbody", "committer": {"date": "2026-01-03T00:00:00Z"}}}]


@pytest.mark.parametrize("merged, compare, changed", [
    ("a" * 40, None, False),                      # the latest package commit is the one merged
    ("b" * 40, {"status": "ahead"}, True),         # the package changed after the merged head
    ("b" * 40, {"status": "behind"}, False),       # the merged head already contains the latest package commit
    ("b" * 40, None, None),                        # GitHub did not answer the comparison
    (None, None, None),                            # never fetched on this PC
])
def test_fetched_package_tells_whether_it_changed_since(tmp_path, merged, compare, changed):
    responses = {
        "repos/org/kb": {"default_branch": "main"},
        "repos/org/kb/contents/knowledge?ref=main": [{"name": "receiving", "type": "dir"}],
        "repos/org/kb/contents/knowledge/receiving/manifest.md?ref=main": manifest_entry(MANIFEST),
        "repos/org/kb/commits?sha=main&path=knowledge/receiving&per_page=1": commit("a" * 40),
    }
    if compare:
        responses[f"repos/org/kb/compare/{'b' * 40}...{'a' * 40}"] = compare
    remote, _ = make_gh(tmp_path, responses)
    bindings = [{"repository": "github.com/org/kb", "branch": "main", "project": "receiving", "merged": merged},
                {"repository": "github.com/other/kb", "branch": "main", "project": "receiving", "merged": "c" * 40}]
    package = remote.packages("https://github.com/org/kb", bindings)["packages"][0]
    assert package["changed"] is changed
    assert package["latest"] == "a" * 40 and package["latest_message"] == "update receiving"


def test_repository_without_packages(tmp_path):
    remote, _ = make_gh(tmp_path, {"repos/org/empty": {"default_branch": "main"}})
    assert remote.packages("github.com/org/empty")["packages"] == []


def test_inaccessible_repository(tmp_path):
    remote, _ = make_gh(tmp_path, {})
    with pytest.raises(RemoteError) as err:
        remote.packages("https://github.com/org/private")
    assert err.value.code == "repository_not_accessible" and err.value.status == 404


def test_gh_not_logged_in(tmp_path):
    remote, _ = make_gh(tmp_path, {}, fail="HTTP 401: Bad credentials. Try: gh auth login")
    with pytest.raises(RemoteError) as err:
        remote.packages("https://github.com/org/kb")
    assert err.value.code == "gh_not_logged_in"


def test_missing_gh(tmp_path):
    with pytest.raises(RemoteError) as err:
        Remote(gh_bin="definitely-not-installed-gh").packages("https://github.com/org/kb")
    assert err.value.code == "gh_not_found"


def test_private_manifest_never_reaches_preview(tmp_path):
    remote, _ = make_gh(tmp_path, {
        "repos/org/kb": {"default_branch": "main"},
        "repos/org/kb/contents/knowledge?ref=main": [{"type": "dir", "name": "demo"}],
        "repos/org/kb/contents/knowledge/demo/manifest.md?ref=main": manifest_entry(MANIFEST + "\nprivate@example.com"),
    })
    with pytest.raises(RemoteError, match="unsafe_manifest"):
        remote.packages("github.com/org/kb")


def test_team_alerts_use_the_bound_folder_and_only_show_counts_on_request(server, tmp_path, monkeypatch):
    from .helpers import request

    app, runs = server
    repo = "repos/example/knowledge"
    latest, old = "e" * 40, "abc1234def"
    check = f"{repo}/commits?sha=main&path=knowledge/receiving&per_page=1"
    compare = f"{repo}/compare/{old}...{latest}?per_page=1"
    body = f"{repo}/contents/knowledge/receiving/publication.md?ref="

    def publication(claims, removed=()):
        snap = {"format": "dougle-publication/v1", "project": "receiving",
                "claims": [{"id": key, "status": status, "private": "DO NOT SHOW"} for key, status in claims.items()],
                "removed": [{"id": key, "kind": "claim"} for key in removed]}
        return manifest_entry("# Dougle publication\n\n```json\n" + json.dumps(snap) + "\n```\n")

    remote, log = make_gh(tmp_path, {
        check: commit(latest, "DO NOT SHOW"), compare: {"status": "ahead"},
        body + old: publication(dict(A="verified", B="verified", C="verified", omitted="verified")),
        body + latest: publication(dict(A="verified", B="unresolved", D="verified"), ["C", "previous"]),
    })
    (tmp_path / "gh").symlink_to(remote.gh_bin)
    monkeypatch.setenv("PATH", str(tmp_path))
    status, alerts, _ = request(app, "GET", "/api/team-updates")
    assert status == 200 and len(alerts) == 1
    assert "DO NOT SHOW" not in str(alerts)
    assert alerts[0]["project"] == "receiving" and alerts[0]["latest"] == latest
    assert len(log.read_text().splitlines()) == 2 and "contents" not in log.read_text()
    url = "/api/team-updates/" + alerts[0]["ref"] + "/"
    assert request(app, "GET", url + "a" * 40)[0] == 409
    assert request(app, "GET", url + latest)[:2] == (200, dict(added=1, changed=1, removed=1, conflicts=1))
    assert all("api --hostname github.com --method GET " in line for line in log.read_text().splitlines())
    assert not runs()


@pytest.mark.parametrize("status", ["behind", "identical", None, "unknown"])
def test_team_alerts_ignore_no_change_and_unknown_status(tmp_path, monkeypatch, status):
    from dougle_gui.remote import team_updates

    binding = tmp_path / "sharing/team"
    binding.mkdir(parents=True)
    record = ("Repository: github.com/demo/team\nBranch: team/qa\nPackage path: knowledge/shop/\n"
              "Project-ID: shop\nLast fully merged commit: abc1234\n")
    path = binding / "binding.md"
    latest = "d" * 40
    remote, log = make_gh(tmp_path, {
        "repos/demo/team/commits?sha=team%2Fqa&path=knowledge/shop&per_page=1": commit(latest),
        f"repos/demo/team/compare/abc1234...{latest}?per_page=1": {"status": status},
    })
    (tmp_path / "gh").symlink_to(remote.gh_bin)
    monkeypatch.setenv("PATH", str(tmp_path))
    for invalid in (record + "State: removed\n", record.replace("github.com", "other.example"), record.replace("team/qa", "../qa"),
                    record.replace("knowledge/shop", "knowledge/other"), record + "Pending operation: publish\n"):
        path.write_text(invalid)
        assert team_updates(tmp_path) == [] and not log.exists()
    path.write_text(record)
    assert team_updates(tmp_path) == [] and len(log.read_text().splitlines()) == 2
    path.write_text(record.replace("abc1234", latest))
    assert team_updates(tmp_path) == [] and len(log.read_text().splitlines()) == 3
