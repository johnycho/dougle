import base64
import json
import time
from pathlib import Path

import pytest

from dougle_gui.magazine import ISSUE_CSP, MAX_ISSUE_BYTES, Magazine, fetch_hosts, issue_file, today, valid_date
from dougle_gui.runs import (
    DEFAULT_ALLOWED_TOOLS,
    SLACK_WRITE_TOOLS,
    RunError,
    Runner,
    build_prompt,
    magazine_refusal,
)

from .helpers import request

ISSUE = """<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>입하 확정</title><style>body{color:#111}</style>
</head><body><article><h1>입하 확정</h1><p class="lead">입하를 확정하면 재고가 생깁니다.</p>
<figure class="diagram"><svg viewBox="0 0 200 80" width="200" height="80" xmlns="http://www.w3.org/2000/svg">
<rect width="100%" height="100%" fill="#ffffff"/><text x="10" y="40" font-size="14" font-family="sans-serif">RMS → WMS</text>
</svg><figcaption>관계도</figcaption></figure>
{walkthrough}<section class="sources"><h2>출처</h2><ol><li>src/ReceiptService.java</li></ol></section></article></body></html>
"""


def entry(no, date, title="제목", topics=("receiving",), verified=None, file=None, state=None):
    item = {"no": no, "date": date, "title": title, "summary": "요약입니다.", "topics": list(topics),
            "systems": ["WMS"], "file": file or f"{date}.html", "created_at": f"{date}T09:00:00+09:00"}
    if verified is not None:
        item["verified"] = verified
    if state is not None:
        item["state"] = state
    return item


def write_issues(store_root: Path, *entries, html=ISSUE.replace("{walkthrough}", "")):
    folder = store_root / "magazine"
    folder.mkdir(exist_ok=True)
    (folder / "index.json").write_text(json.dumps({"version": 1, "issues": list(entries)}, ensure_ascii=False),
                                       encoding="utf-8")
    for item in entries:
        (folder / item["file"]).write_text(html, encoding="utf-8")
    return folder


def write_config(store_root: Path, **config):
    folder = store_root / "magazine"
    folder.mkdir(exist_ok=True)
    (folder / "config.json").write_text(json.dumps(config, ensure_ascii=False), encoding="utf-8")


def wait_calls(calls, count=1, timeout=10):
    deadline = time.time() + timeout
    while len(calls()) < count and time.time() < deadline:
        time.sleep(0.05)
    return calls()[count - 1]


def wait_done(run, timeout=10):
    deadline = time.time() + timeout
    while (run.status == "running" or not run.closed) and time.time() < deadline:
        time.sleep(0.05)
    return run


# ---- dates and the index -------------------------------------------------------


@pytest.mark.parametrize("value", ["2026-12-11", "2024-02-29"])
def test_valid_dates(value):
    assert valid_date(value)


@pytest.mark.parametrize("value", ["2026-13-01", "2026-02-30", "2026-1-1", "20261211", "../index", "2026-12-11 ",
                                   "２０２６-12-11", None, 20261211])
def test_invalid_dates(value):
    assert not valid_date(value)


def test_index_lists_valid_issues_newest_first_and_skips_malformed_entries(store_root):
    write_issues(store_root, entry(1, "2026-12-09"), entry(2, "2026-12-10"),
                 {"no": "3", "date": "2026-12-11", "file": "2026-12-11.html"},
                 {"no": 4, "date": "2026-12-12", "file": "../x.html"})
    issues = Magazine(store_root).issues()
    assert [(i["no"], i["date"]) for i in issues] == [(2, "2026-12-10"), (1, "2026-12-09")]
    assert issues[0]["topics"] == ["receiving"] and issues[0]["systems"] == ["WMS"]
    assert issues[1]["verified"] is None
    # A date named by any entry counts as taken, so a run never makes a second issue for it.
    assert Magazine(store_root).has("2026-12-11") and not Magazine(store_root).has("2026-12-13")


@pytest.mark.parametrize("name", ["2026-12-11.html", "2026-12-11_재고실사.html", "2026-12-11_장부-수량_v2.html",
                                  "2026-12-11_" + "가" * 40 + ".html"])
def test_issue_file_names_with_a_topic_are_accepted(name):
    assert issue_file("2026-12-11", name)


@pytest.mark.parametrize("name", ["2026-12-10_재고실사.html", "2026-12-10.html", "2026-12-11_.html", "2026-12-11_../x.html",
                                  "2026-12-11_a/b.html", "2026-12-11_a\\b.html", "2026-12-11_a:b.html",
                                  "2026-12-11_a b.html", "2026-12-11_a\nb.html", "2026-12-11_a?.html",
                                  "2026-12-11_" + "가" * 41 + ".html", "2026-12-11_재고실사.htm",
                                  "2026-12-11_재고실사.sources.json", "재고실사.html", "../2026-12-11.html", None, 3])
def test_issue_file_names_of_another_date_or_a_path_are_refused(name):
    assert not issue_file("2026-12-11", name)


def test_an_issue_named_with_its_topic_is_listed_and_served_next_to_an_old_one(server, store_root):
    app, _ = server
    folder = write_issues(store_root, entry(1, "2026-12-11"), entry(2, "2026-12-12", file="2026-12-12_재고실사.html"),
                          entry(3, "2026-12-13", file="2026-12-12_재고실사.html"))
    (folder / "2026-12-12.html").write_text("<!doctype html><p>다른 파일</p>", encoding="utf-8")
    issues = Magazine(store_root).issues()
    assert [(i["date"], i["file"]) for i in issues] == [("2026-12-12", "2026-12-12_재고실사.html"),
                                                        ("2026-12-11", "2026-12-11.html")]
    status, body, _ = request(app, "GET", "/api/magazine/2026-12-12")
    assert status == 200 and "입하 확정".encode() in body and "다른 파일".encode() not in body
    assert request(app, "GET", "/api/magazine/2026-12-11")[0] == 200
    # The entry naming another date's file is left out, so that date has no page.
    assert request(app, "GET", "/api/magazine/2026-12-13")[0] == 404


def test_a_topic_named_issue_that_is_a_link_is_refused(server, store_root, tmp_path):
    app, _ = server
    folder = write_issues(store_root, entry(1, "2026-12-11", file="2026-12-11_재고실사.html"))
    target = tmp_path / "outside.html"
    target.write_text("<!doctype html><p>밖</p>", encoding="utf-8")
    (folder / "2026-12-11_재고실사.html").unlink()
    (folder / "2026-12-11_재고실사.html").symlink_to(target)
    assert request(app, "GET", "/api/magazine/2026-12-11")[:2] == (403, {"error": "magazine_unsafe_path"})


def test_index_passes_the_verification_counts_through(store_root):
    write_issues(store_root, entry(1, "2026-12-09", verified={"checked": 42, "removed": 3}),
                 entry(2, "2026-12-10", verified={"checked": -1, "removed": 0}),
                 entry(3, "2026-12-11", verified={"checked": True, "removed": 0}),
                 entry(4, "2026-12-12", verified="42/3"))
    found = {i["no"]: i["verified"] for i in Magazine(store_root).issues()}
    assert found == {1: {"checked": 42, "removed": 3}, 2: None, 3: None, 4: None}


def test_missing_and_malformed_index(store_root):
    assert Magazine(store_root).overview()["issues"] == []
    folder = store_root / "magazine"
    folder.mkdir()
    (folder / "index.json").write_text("{", encoding="utf-8")
    assert Magazine(store_root).overview()["index_error"] == "magazine_index_invalid"
    (folder / "index.json").write_text('{"version":2,"issues":[]}', encoding="utf-8")
    assert Magazine(store_root).overview()["index_error"] == "magazine_index_invalid"


def test_style_sources_and_fetch_hosts(store_root):
    assert Magazine(store_root).style_sources() == []
    write_config(store_root, scope="입고", systems=["WMS"],
                 style_sources=["https://docs.example.com/style", "ftp://x", "notaurl", 3,
                                "https://github.com/org/repo/blob/main/STYLE.md"])
    urls = Magazine(store_root).style_sources()
    assert urls == ["https://docs.example.com/style", "https://github.com/org/repo/blob/main/STYLE.md"]
    assert fetch_hosts(urls) == ["docs.example.com", "github.com", "raw.githubusercontent.com"]
    (store_root / "magazine" / "config.json").write_text("not json", encoding="utf-8")
    assert Magazine(store_root).style_sources() == []


# ---- the magazine run ------------------------------------------------------------


def test_prompt_invokes_the_magazine_skill():
    assert build_prompt("magazine", "2026-12-11  인바운드 위주로") == "/dougle:dougle-magazine 2026-12-11 인바운드 위주로"


def test_magazine_run_tools_write_only_the_magazine_folder_and_fetch_only_style_sources(fake_claude, tmp_path,
                                                                                         store_root):
    binary, calls = fake_claude
    write_config(store_root, style_sources=["https://docs.example.com/style"])
    runner = Runner(claude_bin=str(binary), workdir=tmp_path, store_root=store_root,
                    allowed_tools=(*DEFAULT_ALLOWED_TOOLS, "mcp__claude_ai_Atlassian"))
    run = wait_done(runner.start("magazine", "2026-12-11"))
    assert run.title == "매거진 2026-12-11" and run.status == "done"
    argv = calls()[0]
    assert argv[argv.index("-p") + 1] == "/dougle:dougle-magazine 2026-12-11"
    allowed = argv[argv.index("--allowedTools") + 1].split(",")
    folder = store_root / "magazine"
    for rule in (f"Write(/{folder}/**)", f"Edit(/{folder}/**)", f"Bash(mv {folder}/index.json.tmp {folder}/index.json)",
                 "WebFetch(domain:docs.example.com)", "Read", "Grep", "Glob", "Skill", "Bash(git:*)", "Bash(cat:*)",
                 "mcp__claude_ai_Atlassian"):
        assert rule in allowed, rule
    for rule in ("WebFetch", "WebSearch", "Write(~/.dougle/**)", "Edit(~/.dougle/**)"):
        assert rule not in allowed, rule
    blocked = argv[argv.index("--disallowedTools") + 1].split(",")
    for rule in ("WebSearch", "Bash(git push:*)", "Bash(gh pr:*)", *SLACK_WRITE_TOOLS):
        assert rule in blocked, rule
    # Without approvals nobody can answer, so the GitHub API is refused as well.
    assert "Bash(gh api:*)" in blocked


def test_magazine_run_without_style_sources_fetches_nothing(fake_claude, tmp_path, store_root):
    binary, calls = fake_claude
    runner = Runner(claude_bin=str(binary), workdir=tmp_path, store_root=store_root)
    runner.approval_url = "http://127.0.0.1:1/api/internal/approvals"
    run = runner.start("magazine", "2026-12-11")
    argv = wait_calls(calls)
    allowed = argv[argv.index("--allowedTools") + 1].split(",")
    assert not any(rule.startswith(("WebFetch", "WebSearch")) for rule in allowed)
    assert json.loads(argv[argv.index("--settings") + 1]) == {"permissions": {"ask": ["Bash(gh api:*)"]}}
    wait_done(run)


def test_magazine_follow_up_keeps_the_same_limits(fake_claude, tmp_path, store_root):
    binary, calls = fake_claude
    runner = Runner(claude_bin=str(binary), workdir=tmp_path, store_root=store_root)
    first = wait_done(runner.start("magazine", "2026-12-11"))
    second = wait_done(runner.start("magazine", "제목을 더 짧게 바꿔 주세요", session=first.session))
    argv = calls()[1]
    assert second.parent == first.id and argv[argv.index("--resume") + 1] == first.session
    allowed = argv[argv.index("--allowedTools") + 1].split(",")
    assert "Write(~/.dougle/**)" not in allowed and f"Write(/{store_root / 'magazine'}/**)" in allowed


@pytest.mark.parametrize("text", ["오늘 호", "2026-13-01", "2026-1-1 지시", "../../etc 2026-12-11"])
def test_magazine_input_starts_with_a_real_date(fake_claude, tmp_path, store_root, text):
    binary, calls = fake_claude
    runner = Runner(claude_bin=str(binary), workdir=tmp_path, store_root=store_root)
    with pytest.raises(RunError) as err:
        runner.start("magazine", text)
    assert err.value.code == "invalid_magazine_date" and calls() == []


def test_an_existing_issue_is_not_made_again(fake_claude, tmp_path, store_root):
    binary, calls = fake_claude
    write_issues(store_root, entry(1, "2026-12-11"))
    runner = Runner(claude_bin=str(binary), workdir=tmp_path, store_root=store_root)
    with pytest.raises(RunError) as err:
        runner.start("magazine", "2026-12-11")
    assert (err.value.code, err.value.status) == ("magazine_exists", 409) and calls() == []
    (store_root / "magazine" / "index.json").write_text("{", encoding="utf-8")
    with pytest.raises(RunError) as err:
        runner.start("magazine", "2026-12-12")
    assert err.value.code == "magazine_index_invalid"


def test_magazine_needs_a_store(fake_claude, tmp_path):
    binary, _ = fake_claude
    with pytest.raises(RunError) as err:
        Runner(claude_bin=str(binary), workdir=tmp_path).start("magazine", "2026-12-11")
    assert (err.value.code, err.value.status) == ("magazine_unavailable", 503)


def test_magazine_refusal_rules(tmp_path):
    folder = tmp_path / "dougle" / "magazine"
    folder.mkdir(parents=True)
    hosts = ["docs.example.com"]
    assert magazine_refusal("Write", {"file_path": str(folder / "2026-12-11.html")}, folder, hosts) is None
    assert magazine_refusal("Write", {"file_path": str(folder / ".." / "knowledge" / "x.md")}, folder, hosts) \
        == "write_outside_magazine"
    assert magazine_refusal("Edit", {"file_path": "/etc/hosts"}, folder, hosts) == "write_outside_magazine"
    assert magazine_refusal("NotebookEdit", {}, folder, hosts) == "write_outside_magazine"
    assert magazine_refusal("WebFetch", {"url": "https://docs.example.com/style"}, folder, hosts) is None
    assert magazine_refusal("WebFetch", {"url": "https://evil.example/x"}, folder, hosts) == "network_outside_style_sources"
    assert magazine_refusal("WebSearch", {"query": "x"}, folder, hosts) == "network_outside_style_sources"
    assert magazine_refusal("Bash", {"command": "gh api repos/o/r/contents/STYLE.md"}, folder, hosts) is None
    for command in ("gh api -X POST repos/o/r/issues", "gh api repos/o/r/issues -f title=x", "curl https://x",
                    "gh api repos/o/r/contents/x; rm -rf /", "rm -rf ~/.dougle"):
        assert magazine_refusal("Bash", {"command": command}, folder, hosts) == "command_not_allowed", command
    assert magazine_refusal("mcp__claude_ai_Atlassian__createConfluencePage", {}, folder, hosts) == "external_write"
    assert magazine_refusal("mcp__claude_ai_Slack__slack_send_message", {}, folder, hosts) == "external_write"
    assert magazine_refusal("mcp__claude_ai_Atlassian__getConfluencePage", {}, folder, hosts) is None
    assert magazine_refusal("mcp__rms-mysql-dev__execute_sql", {}, folder, hosts) is None


def test_magazine_refusal_applies_before_automatic_approval(server, store_root):
    app, _ = server
    app.runner.auto_approve = True
    run = app.runner.start("magazine", "2026-12-11 SLOW")
    outside = {"run": run.id, "secret": run.secret, "tool": "Write",
               "input": {"file_path": str(store_root / "knowledge" / "receiving.md")}}
    status, data, _ = request(app, "POST", "/api/internal/approvals", token=None, body=outside)
    assert status == 200 and data["behavior"] == "deny" and "magazine" in data["message"]
    blocked = [e for e in run.events if e["kind"] == "approval_blocked"]
    assert blocked and blocked[0]["reason"] == "write_outside_magazine"
    inside = dict(outside, input={"file_path": str(store_root / "magazine" / "2026-12-11.html")})
    assert request(app, "POST", "/api/internal/approvals", token=None, body=inside)[1] == {"behavior": "allow"}
    app.runner.cancel(run.id)
    wait_done(run)


# ---- the API ---------------------------------------------------------------------


def test_drafts_are_listed_apart_and_still_take_their_date(server, store_root):
    app, _ = server
    write_issues(store_root, entry(1, "2026-12-01", "첫 호"), entry(2, "2026-12-02", "게시된 호", state="published"),
                 entry(3, today(), "작성 중인 호", file=f"{today()}_작성중.html", state="draft"),
                 entry(4, "2026-12-03", "알 수 없는 상태", state="review"))
    data = request(app, "GET", "/api/magazine")[1]
    # Only published issues (no state, or "published") are in the list; drafts come apart, as previews.
    assert [i["title"] for i in data["issues"]] == ["게시된 호", "첫 호"]
    assert {i["state"] for i in data["issues"]} == {"published"}
    assert data["drafts"] == [
        {"date": today(), "no": 3, "title": "작성 중인 호", "file": f"{today()}_작성중.html"},
        {"date": "2026-12-03", "no": 4, "title": "알 수 없는 상태", "file": "2026-12-03.html"},
    ]
    # A draft takes its date: today's issue exists, and its page still opens.
    assert data["today_exists"] is True
    status, body, _ = request(app, "GET", f"/api/magazine/{today()}")
    assert status == 200 and "입하 확정".encode() in body
    assert Magazine(store_root).has(today())
    status, data, _ = request(app, "POST", "/api/runs", body={"kind": "magazine", "input": today()})
    assert (status, data) == (409, {"error": "magazine_exists"})


def test_magazine_list_shows_issues_and_todays_state(server, store_root):
    app, _ = server
    status, data, _ = request(app, "GET", "/api/magazine")
    assert status == 200 and data["issues"] == [] and data["drafts"] == [] and data["today"] == today()
    assert data["today_exists"] is False
    assert data["active"] is None and data["index_error"] is None
    write_issues(store_root, entry(1, "2026-12-01", "첫 호"), entry(2, today(), "오늘 호", verified={"checked": 7, "removed": 1}))
    data = request(app, "GET", "/api/magazine")[1]
    assert [i["title"] for i in data["issues"]] == ["오늘 호", "첫 호"] and data["today_exists"] is True
    assert [i["verified"] for i in data["issues"]] == [{"checked": 7, "removed": 1}, None]
    assert request(app, "GET", "/api/magazine", token=None)[0] == 401


def test_magazine_list_names_the_running_job(server):
    app, _ = server
    run = app.runner.start("connect", "SLOW")
    assert request(app, "GET", "/api/magazine")[1]["active"] == {"id": run.id, "kind": "connect"}
    app.runner.cancel(run.id)
    wait_done(run)


def test_issue_page_is_served_with_a_sandbox_policy(server, store_root):
    app, _ = server
    write_issues(store_root, entry(1, "2026-12-11"))
    status, body, response = request(app, "GET", "/api/magazine/2026-12-11")
    assert status == 200 and body.startswith(b"<!doctype html>") and "입하 확정".encode() in body
    assert response.getheader("Content-Type") == "text/html; charset=utf-8"
    assert response.getheader("Content-Security-Policy") == ISSUE_CSP
    policy = dict((part.strip().split(" ", 1) + [""])[:2] for part in ISSUE_CSP.split(";"))
    # The GUI frames the page at this address: scripts stay off, nothing is fetched, only the GUI may frame it.
    assert policy["sandbox"].split() == ["allow-same-origin", "allow-popups", "allow-popups-to-escape-sandbox"]
    assert "allow-scripts" not in ISSUE_CSP and "allow-top-navigation" not in ISSUE_CSP
    assert (policy["default-src"], policy["style-src"], policy["img-src"]) == ("'none'", "'unsafe-inline'", "data:")
    assert policy["frame-ancestors"] == "'self'"
    assert response.getheader("X-Content-Type-Options") == "nosniff"
    # The frame cannot send a header, so the token comes in the query like other GET calls.
    assert request(app, "GET", "/api/magazine/2026-12-11", token=None)[0] == 401
    assert request(app, "GET", f"/api/magazine/2026-12-11?token={app.token}", token=None)[0] == 200
    assert request(app, "GET", "/api/magazine/2026-12-11?token=wrong", token=None)[0] == 401


@pytest.mark.parametrize("path", ["2026-13-01", "2026-1-1", "..%2Findex.json", "..%2F..%2Fknowledge%2Freceiving.md",
                                  "2026-12-11.html", "2026-12-11.sources.json", "index.json", "config.json"])
def test_issue_page_needs_a_real_date(server, store_root, path):
    app, _ = server
    write_issues(store_root, entry(1, "2026-12-11"))
    status, data, _ = request(app, "GET", f"/api/magazine/{path}")
    assert (status, data) == (400, {"error": "invalid_date"})


FIGURES = """<!doctype html><html lang="ko"><head><meta charset="utf-8"><style>.diagram text{fill:var(--text)}</style>
<style>:root{--text:#111}</style></head><body><article>
<figure class="diagram"><svg viewBox="0 0 200 80" width="200" xmlns="http://www.w3.org/2000/svg"><svg x="1"><rect/></svg>
<text x="10" y="40">RMS → WMS</text></svg><figcaption>관계도</figcaption></figure>
<figure><p>그림 없음</p></figure>
<figure class="screenshot"><img alt="화면" src="data:image/png;base64,{png}"><figcaption>목록</figcaption></figure>
<figure class="x&quot;y"><svg width="10"/></figure>
<figure><figure><img src="data:image/png;base64,AA=="></figure><img src="data:image/png;base64,BB=="></figure>
</article></body></html>
"""


def test_each_picture_of_an_issue_has_a_page_of_its_own(server, store_root):
    # A tap on a picture opens this page in a new tab: a screenshot is a data: image, which a browser does not open
    # as an address. The figure number counts every <figure> from 0 in document order, as the GUI does.
    app, _ = server
    png = base64.b64encode(b"\x89PNG\r\n\x1a\n" + b"0" * 40).decode()
    write_issues(store_root, entry(1, "2026-12-11", title="입하 확정: 재고"), html=FIGURES.replace("{png}", png))
    status, body, response = request(app, "GET", "/api/magazine/2026-12-11/figure/0")
    page = body.decode()
    assert status == 200 and page.startswith("<!doctype html>")
    assert response.getheader("Content-Type") == "text/html; charset=utf-8"
    assert response.getheader("Content-Security-Policy") == ISSUE_CSP
    # The whole diagram (a nested <svg> included), with the issue's styles and the figure's class; nothing else.
    assert '<body><figure class="diagram"><svg viewBox="0 0 200 80"' in page
    assert '<rect/></svg>\n<text x="10" y="40">RMS → WMS</text></svg></figure></body>' in page
    assert ".diagram text{fill:var(--text)}" in page and ":root{--text:#111}" in page
    assert "관계도" not in page and "목록" not in page and "<article" not in page
    assert "<title>입하 확정: 재고 · 그림 1</title>" in page
    assert 'name="viewport" content="width=device-width, initial-scale=1"' in page
    assert "user-scalable" not in page and "<script" not in page
    status, body, _ = request(app, "GET", "/api/magazine/2026-12-11/figure/2")
    assert status == 200 and f'<figure class="screenshot"><img alt="화면" src="data:image/png;base64,{png}"></figure>' in body.decode()
    # A self-closed diagram; a class is escaped; a nested figure has its own number, and its parent's first picture
    # is the first one inside it in document order (the nested one's), as the browser's querySelector finds it.
    assert '<figure class="x&quot;y"><svg width="10"/></figure>' in request(app, "GET", "/api/magazine/2026-12-11/figure/3")[1].decode()
    assert "base64,AA==" in request(app, "GET", "/api/magazine/2026-12-11/figure/4")[1].decode()
    assert "base64,AA==" in request(app, "GET", "/api/magazine/2026-12-11/figure/5")[1].decode()
    # A figure with no picture, a number past the last, an unknown issue, a bad date.
    for path, answer in [("2026-12-11/figure/1", (404, {"error": "magazine_figure_not_found"})),
                         ("2026-12-11/figure/6", (404, {"error": "magazine_figure_not_found"})),
                         ("2026-12-12/figure/0", (404, {"error": "magazine_not_found"})),
                         ("..%2Findex.json/figure/0", (400, {"error": "invalid_date"}))]:
        assert request(app, "GET", f"/api/magazine/{path}")[:2] == answer
    assert request(app, "GET", "/api/magazine/2026-12-11/figure/x")[0] == 404
    # The new tab sends no header: the token comes in the query.
    assert request(app, "GET", "/api/magazine/2026-12-11/figure/0", token=None)[0] == 401
    assert request(app, "GET", f"/api/magazine/2026-12-11/figure/0?token={app.token}", token=None)[0] == 200


def test_issue_page_only_for_issues_in_the_index(server, store_root):
    app, _ = server
    folder = write_issues(store_root, entry(1, "2026-12-11"))
    (folder / "2026-12-12.html").write_text(ISSUE.replace("{walkthrough}", ""), encoding="utf-8")
    assert request(app, "GET", "/api/magazine/2026-12-12")[:2] == (404, {"error": "magazine_not_found"})
    (folder / "2026-12-11.html").unlink()
    assert request(app, "GET", "/api/magazine/2026-12-11")[0] == 404


def test_issue_page_refuses_a_link(server, store_root, tmp_path):
    app, _ = server
    folder = write_issues(store_root, entry(1, "2026-12-11"))
    secret = tmp_path / "secret.html"
    secret.write_text("secret", encoding="utf-8")
    (folder / "2026-12-11.html").unlink()
    (folder / "2026-12-11.html").symlink_to(secret)
    status, data, _ = request(app, "GET", "/api/magazine/2026-12-11")
    assert status == 403 and data == {"error": "magazine_unsafe_path"}


def test_issue_with_a_large_walkthrough_is_served_whole(server, store_root):
    app, _ = server
    image = base64.b64encode(b"\x89PNG\r\n\x1a\n" + b"\0" * 3_000_000).decode()
    walkthrough = ('<section class="walkthrough"><h2>따라 해 보기</h2><aside class="note">실제 환경</aside><ol><li>'
                   f'<h3>1단계</h3><p>화면을 엽니다.</p><figure class="screenshot"><img src="data:image/png;base64,{image}" '
                   'alt="화면"><figcaption>목록 화면</figcaption></figure></li></ol></section>')
    html = ISSUE.replace("{walkthrough}", walkthrough)
    write_issues(store_root, entry(1, "2026-12-11"), html=html)
    status, body, response = request(app, "GET", "/api/magazine/2026-12-11")
    assert status == 200 and body == html.encode() and len(body) > 4_000_000
    assert "img-src data:" in response.getheader("Content-Security-Policy")
    assert MAX_ISSUE_BYTES >= 50_000_000


def test_issue_with_screen_flows_integration_specs_and_tables_is_served_unchanged(server, store_root):
    app, _ = server
    spec = (
        '<h2>화면과 서버</h2><table><thead><tr><th>화면</th><th>동작</th><th>API</th><th>테이블(읽기/쓰기)</th></tr></thead>'
        '<tbody><tr><td>입하 › 입하 확정</td><td>확정 버튼</td><td><code>POST /receipts/confirm</code></td>'
        '<td>receipt(쓰기)</td></tr></tbody></table>'
        '<h2>시스템 연계 스펙</h2><h3>RMS → WMS: 입하 확정 전달</h3><p>입하를 확정하면 RMS가 WMS를 동기 호출합니다 [1].</p>'
        '<table><thead><tr><th>필드</th><th>타입</th><th>의미</th></tr></thead><tbody><tr><td><code>receiptNo</code></td>'
        '<td>string</td><td>입하 번호</td></tr></tbody></table><aside class="note">아래 예시는 설명을 위해 만든 가상 값입니다.</aside>'
        '<pre><code>POST /receipts/confirm\n{"receiptNo": "R-0001", "items": [{"sku": "SKU-1", "qty": 3}]}</code></pre>'
        '<h2>개발 구현 관점</h2><table><thead><tr><th>receipt_id</th><th>status</th></tr></thead>'
        '<tbody><tr><td>1</td><td>CONFIRMED</td></tr></tbody></table>'
    )
    html = ISSUE.replace("{walkthrough}", spec)
    write_issues(store_root, entry(1, "2026-12-11"), html=html)
    status, body, response = request(app, "GET", "/api/magazine/2026-12-11")
    assert status == 200 and body == html.encode()
    assert response.getheader("Content-Security-Policy") == ISSUE_CSP


def test_post_runs_starts_a_magazine_and_answers_409_while_busy(server, store_root):
    app, calls = server
    status, run, _ = request(app, "POST", "/api/runs",
                             body={"kind": "magazine", "input": "2026-12-11 SLOW", "source": "daily-magazine"})
    assert status == 201 and run["kind"] == "magazine" and run["source"] == "daily-magazine"
    assert run["title"] == "매거진 2026-12-11"
    argv = wait_calls(calls)
    assert argv[argv.index("-p") + 1] == "/dougle:dougle-magazine 2026-12-11 SLOW"
    status, data, _ = request(app, "POST", "/api/runs", body={"kind": "magazine", "input": "2026-12-12"})
    assert (status, data) == (409, {"error": "another_run_active"})
    app.runner.cancel(run["id"])
    wait_done(app.runner.runs[run["id"]])
    assert request(app, "POST", "/api/runs", body={"kind": "magazine", "input": "내일"})[:2] \
        == (400, {"error": "invalid_magazine_date"})
    write_issues(store_root, entry(1, "2026-12-13"))
    assert request(app, "POST", "/api/runs", body={"kind": "magazine", "input": "2026-12-13"})[:2] \
        == (409, {"error": "magazine_exists"})
