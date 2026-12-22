"""The magazine screen reads the issues an outside automation publishes on Confluence; Confluence is faked here."""

import base64
import json
import subprocess
import threading
import urllib.parse
import urllib.request

import pytest

from dougle_gui import magazine as magazine_module
from dougle_gui.magazine import (
    CONFIG_NAME,
    ISSUE_CSP,
    KEYCHAIN_SERVICE,
    LIST_SECONDS,
    MAX_NEXT_DESCRIPTION,
    MAX_NEXT_TITLE,
    Magazine,
    MagazineError,
    _SameSiteRedirect,
    keychain_token,
    next_issue,
    read_config,
)
from dougle_gui.runs import KINDS, Runner
from dougle_gui.server import App, serve
from dougle_gui.store import Store

from .helpers import TOKEN, request

SITE = "https://example.atlassian.net"
PARENT = "6000"
EMAIL = "reader@example.com"
ISSUE = """<!doctype html><html lang="ko"><head><meta charset="utf-8"><style>.diagram text{fill:var(--text)}</style>
<style>:root{--text:#111}</style></head><body><article><h1>재고실사</h1>
<figure class="diagram"><svg viewBox="0 0 200 80" width="200" xmlns="http://www.w3.org/2000/svg"><svg x="1"><rect/></svg>
<text x="10" y="40">RMS → WMS</text></svg><figcaption>관계도</figcaption></figure>
<figure><p>그림 없음</p></figure>
<figure class="screenshot"><img alt="화면" src="data:image/png;base64,AA=="><figcaption>목록</figcaption></figure>
<figure class="x&quot;y"><svg width="10"/></figure>
<figure><figure><img src="data:image/png;base64,BB=="></figure><img src="data:image/png;base64,CC=="></figure>
</article></body></html>
"""


# The parent page's body as the magazine automation writes it (Confluence storage format).
PAGES = f"{SITE}/wiki/api/v2/pages"
PARENT_URL = f"{PAGES}/{PARENT}?body-format=storage"
CHILDREN = f"{PAGES}/{PARENT}/children?limit=100"
ATTACHMENTS = f"{PAGES}/101/attachments?limit=100"
DOWNLOAD = "/rest/api/content/101/child/attachment/att123/download"
HTML_URL = f"{SITE}/wiki{DOWNLOAD}"
PARENT_BODY = (
    "<p>RMS 기능을 실제 화면과 함께 소개하는 매거진입니다.</p>"
    "<h2>발행한 매거진</h2><ac:structured-macro ac:name=\"children\" ac:schema-version=\"2\">"
    "<ac:parameter ac:name=\"sort\">creation</ac:parameter></ac:structured-macro>"
    "<h2>다음 매거진 예정</h2><ac:structured-macro ac:name=\"info\" ac:schema-version=\"1\">"
    "<ac:parameter ac:name=\"title\">예고</ac:parameter><ac:rich-text-body>"
    "<p><strong>입고 예정은 언제 확정되나요?</strong></p>"
    "<p>&laquo;입고 CAPA 예약&raquo;에서 &lsquo;예정 확정&rsquo; 부분을 자세히 봅니다.</p>"
    "</ac:rich-text-body></ac:structured-macro>")
NEXT = {"title": "입고 예정은 언제 확정되나요?", "description": "«입고 CAPA 예약»에서 ‘예정 확정’ 부분을 자세히 봅니다."}


def page(pid, title, version, created, webui=None):
    return {"id": pid, "title": title, "version": {"number": version, "createdAt": created},
            "createdAt": created, "_links": {"webui": webui or f"/spaces/S/pages/{pid}/x"}}


def body(no, date):
    return {"body": {"storage": {"value": f"<ac:structured-macro><p><strong>✦ dougle 매거진 {no}호</strong> · {date}</p>"}}}


class FakeConfluence:
    """Answers by URL; each answer is bytes, a dict (as JSON) or a MagazineError. Every call is recorded."""

    def __init__(self):
        self.calls: list[tuple[str, dict]] = []
        self.answers: dict[str, object] = {}
        self.fail: MagazineError | None = None
        self.versions = {"101": 1, "102": 4}
        self.set_pages()

    def set_pages(self):
        pages = [
            page("101", "2026-12-11 재고실사: 장부 수량과 실제 수량", self.versions["101"], "2026-12-11T09:10:00.000Z")
            | body(1, "2026-12-11"),
            page("102", "2026-12-12 입고 CAPA 예약: 미리 확보 (3호)", self.versions["102"], "2026-12-12T09:10:00.000Z")
            | body(2, "2026-12-12"),
            page("103", "회의록", 1, "2026-12-10T09:10:00.000Z") | {"body": {"storage": {"value": "<p>회의</p>"}}},
        ]
        self.answers[CHILDREN] = {"results": [
            {"id": item["id"], "title": item["title"], "status": "current", "spaceId": "7", "childPosition": n}
            for n, item in enumerate(pages)]}
        for item in pages:
            self.answers[f"{PAGES}/{item['id']}?body-format=storage"] = item

    def __call__(self, url, headers, limit):
        self.calls.append((url, headers))
        if self.fail:
            raise self.fail
        answer = self.answers.get(url)
        if answer is None:
            raise MagazineError("confluence_not_found", 502)
        if isinstance(answer, MagazineError):
            raise answer
        return answer if isinstance(answer, bytes) else json.dumps(answer).encode()

    def urls(self):
        return [url for url, _ in self.calls]


@pytest.fixture
def confluence(tmp_path):
    fake = FakeConfluence()
    fake.answers[ATTACHMENTS] = {"results": [
        {"title": "diagram-1.png", "downloadLink": "/download/attachments/101/diagram-1.png"},
        {"title": "2026-12-10_old.html", "downloadLink": "/download/attachments/101/old.html"},
        {"title": "2026-12-11_재고실사.html", "downloadLink": DOWNLOAD}]}
    fake.answers[HTML_URL] = ISSUE.encode()
    fake.answers[f"{SITE}/wiki/download/attachments/101/old.html"] = b"<p>old</p>"
    fake.answers[PARENT_URL] = {"body": {"storage": {"value": PARENT_BODY}}}
    (tmp_path / CONFIG_NAME).write_text(json.dumps({"site": SITE, "parent": PARENT, "email": EMAIL}), encoding="utf-8")
    return fake


class Clock:
    def __init__(self):
        self.now = 1000.0

    def __call__(self):
        return self.now


def magazine(tmp_path, fake, token="secret-token", clock=None):
    return Magazine(tmp_path, get=fake, token=lambda account: token if account == EMAIL else None, clock=clock or Clock())


@pytest.fixture
def mag_server(store_root, fake_claude, tmp_path, confluence):
    binary, _ = fake_claude
    clock = Clock()
    app = App(Store(store_root), Runner(claude_bin=str(binary), workdir=tmp_path),
              token=TOKEN, magazine=magazine(tmp_path, confluence, clock=clock))
    httpd = serve(app)
    threading.Thread(target=httpd.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True).start()
    yield app, confluence, clock
    app.runner.shutdown()
    httpd.shutdown()
    httpd.server_close()


# ---- settings and the token ------------------------------------------------------------------------------------
def test_without_settings_or_a_token_the_magazine_says_it_is_not_connected(tmp_path, confluence):
    (tmp_path / CONFIG_NAME).unlink()
    state = magazine(tmp_path, confluence).overview()
    assert (state["configured"], state["reason"], state["issues"]) == (False, "magazine_not_configured", [])
    assert (state["service"], state["config"]) == (KEYCHAIN_SERVICE, str(tmp_path / CONFIG_NAME))
    (tmp_path / CONFIG_NAME).write_text('{"site": "ftp://x", "parent": "1", "email": "a@b"}', encoding="utf-8")
    assert magazine(tmp_path, confluence).overview()["reason"] == "magazine_config_invalid"
    (tmp_path / CONFIG_NAME).write_text(json.dumps({"site": SITE, "parent": PARENT, "email": EMAIL}), encoding="utf-8")
    assert magazine(tmp_path, confluence, token=None).overview()["reason"] == "magazine_no_token"
    # A GUI with no home (a test App) is never connected; nothing was asked of Confluence.
    assert Magazine(None, get=confluence).overview()["reason"] == "magazine_not_configured"
    assert confluence.calls == []


@pytest.mark.parametrize("config, expected", [
    ({"site": "example.atlassian.net", "parent": 6000, "email": EMAIL}, {"site": SITE, "parent": "6000", "email": EMAIL}),
    ({"site": f"{SITE}/wiki/home", "parent": "6000", "email": EMAIL}, {"site": SITE, "parent": "6000", "email": EMAIL}),
])
def test_settings_keep_only_the_site_the_parent_page_and_the_e_mail(tmp_path, config, expected):
    (tmp_path / CONFIG_NAME).write_text(json.dumps(config), encoding="utf-8")
    assert read_config(tmp_path) == expected


@pytest.mark.parametrize("text", ["{", "[]", '{"site": "http://x.net", "parent": "1", "email": "a@b"}',
                                  '{"site": "https://x.net", "parent": "../1", "email": "a@b"}',
                                  '{"site": "https://x.net", "parent": "1", "email": "nobody"}'])
def test_malformed_settings_are_refused(tmp_path, text):
    (tmp_path / CONFIG_NAME).write_text(text, encoding="utf-8")
    with pytest.raises(MagazineError) as caught:
        read_config(tmp_path)
    assert caught.value.code == "magazine_config_invalid"


def test_the_token_is_read_from_the_keychain_by_service_and_e_mail(monkeypatch):
    seen = []

    def run(args, **kwargs):
        seen.append(args)
        return subprocess.CompletedProcess(args, 0 if args[-2] == EMAIL else 44, stdout="tok-123\n", stderr="")

    monkeypatch.setattr(magazine_module.subprocess, "run", run)
    assert keychain_token(EMAIL) == "tok-123"
    assert seen[0] == ["security", "find-generic-password", "-s", "dougle-gui-confluence", "-a", EMAIL, "-w"]
    assert keychain_token("other@example.com") is None


# ---- the list ---------------------------------------------------------------------------------------------------
def test_lists_the_child_pages_newest_first_with_number_date_and_address(tmp_path, confluence):
    state = magazine(tmp_path, confluence).overview()
    assert (state["configured"], state["error"], state["stale"]) == (True, None, False)
    assert [(i["id"], i["no"], i["date"], i["title"], i["version"]) for i in state["issues"]] == [
        ("102", 3, "2026-12-12", "입고 CAPA 예약: 미리 확보", 4),
        ("101", 1, "2026-12-11", "재고실사: 장부 수량과 실제 수량", 1),
        ("103", None, None, "회의록", 1)]
    assert state["issues"][0]["url"] == f"{SITE}/wiki/spaces/S/pages/102/x"
    assert state["parent"] == f"{SITE}/wiki/pages/viewpage.action?pageId={PARENT}"
    # Basic authentication with the e-mail and the Keychain token; the token goes nowhere else.
    url, headers = confluence.calls[0]
    assert headers["Authorization"] == "Basic " + base64.b64encode(f"{EMAIL}:secret-token".encode()).decode()
    assert "secret-token" not in json.dumps(state)
    # The number of a page whose title has none comes from its signature; 102's title already says it.
    assert confluence.urls().count(f"{PAGES}/102?body-format=storage") == 1
    assert state["issues"][0]["created"] == state["issues"][0]["updated"] == "2026-12-12T09:10:00.000Z"


@pytest.mark.parametrize("prefix", ["", "/wiki", SITE + "/wiki"])
def test_cursor_pagination_preserves_query_and_prefers_dated_attachment(tmp_path, confluence, prefix):
    for url in (CHILDREN, ATTACHMENTS):
        first = confluence.answers[url]
        path = url.removeprefix(SITE + "/wiki") + "&cursor=a%2Fb%3D"
        first["_links"] = {"next": prefix + path}
        confluence.answers[SITE + "/wiki" + path] = {"results": [first["results"].pop()]}
    mag = magazine(tmp_path, confluence)
    assert len(mag.overview()["issues"]) == 3
    assert mag.html("101") == ISSUE.encode()


@pytest.mark.parametrize("link", ["https://other.invalid/wiki/api/v2/pages/6000/children?cursor=x",
                                  "//other.invalid/?cursor=x", "?limit=100", "/wiki/api/v2/pages/999/children?cursor=x"])
def test_invalid_or_cyclic_cursor_never_leaves_the_collection(tmp_path, confluence, link):
    confluence.answers[CHILDREN]["_links"] = {"next": link}
    assert magazine(tmp_path, confluence).overview()["error"] == "confluence_failed"
    assert confluence.urls() == [CHILDREN]


@pytest.mark.parametrize("link", ["https://other.invalid/file", "//other.invalid/file"])
def test_external_download_never_receives_credentials(tmp_path, confluence, link):
    confluence.answers[ATTACHMENTS]["results"][-1]["downloadLink"] = link
    with pytest.raises(MagazineError, match="magazine_html_missing"):
        magazine(tmp_path, confluence).html("101")
    assert confluence.urls()[-1] == ATTACHMENTS


def test_detail_failure_preserves_previous_list(tmp_path, confluence):
    mag = magazine(tmp_path, confluence)
    previous = mag.overview()["issues"]
    confluence.answers[f"{PAGES}/101?body-format=storage"] = MagazineError("confluence_unreachable", 502)
    state = mag.overview(force=True)
    assert state["stale"] and state["issues"] == previous and state["error"] == "confluence_unreachable"


def test_a_header_without_a_number_lists_the_issue_by_date_and_title(tmp_path, confluence):
    # The magazine header is now "✦ dougle 매거진 · <date>" (no number): the issue is listed as before, "no" is None,
    # and the signature is read from the same response as the version.
    numberless = {"body": {"storage": {"value": "<ac:structured-macro><p><strong>✦ dougle 매거진</strong> · 2026-12-11</p>"}}}
    confluence.answers[f"{PAGES}/101?body-format=storage"].update(numberless)
    mag = magazine(tmp_path, confluence)
    issues = mag.overview()["issues"]
    assert [(i["id"], i["no"], i["date"], i["title"]) for i in issues] == [
        ("102", 3, "2026-12-12", "입고 CAPA 예약: 미리 확보"),
        ("101", None, "2026-12-11", "재고실사: 장부 수량과 실제 수량"),
        ("103", None, None, "회의록")]
    asked = confluence.urls().count(f"{PAGES}/101?body-format=storage")
    mag.overview(force=True)
    assert confluence.urls().count(f"{PAGES}/101?body-format=storage") == asked + 1 == 2
    # The issue still opens and is found by its words.
    assert b"<article>" in mag.html("101")
    assert [i["id"] for i in mag.search("재고실사")["issues"]] == ["101"]


def test_the_list_is_kept_for_a_minute_and_a_number_while_the_version_stays(tmp_path, confluence):
    clock = Clock()
    mag = magazine(tmp_path, confluence, clock=clock)
    mag.overview()
    first = len(confluence.calls)
    clock.now += LIST_SECONDS - 1
    mag.overview()
    assert len(confluence.calls) == first
    clock.now += 2
    mag.overview()
    # Only details expose versions, so refresh them together with the list.
    assert confluence.urls()[first:] == confluence.urls()[:first]
    mag.overview(force=True)
    assert len(confluence.calls) == first * 3


def test_when_confluence_fails_the_last_list_is_shown_with_the_error(tmp_path, confluence):
    clock = Clock()
    mag = magazine(tmp_path, confluence, clock=clock)
    issues = mag.overview()["issues"]
    confluence.fail = MagazineError("confluence_unreachable", 502)
    clock.now += LIST_SECONDS + 1
    state = mag.overview()
    assert (state["issues"], state["error"], state["stale"]) == (issues, "confluence_unreachable", True)
    # With nothing kept yet there is only the error.
    state = magazine(tmp_path, confluence).overview()
    assert (state["issues"], state["error"], state["stale"]) == ([], "confluence_unreachable", False)


# ---- the next issue the parent page announces ----------------------------------------------------------------
def test_the_announcement_is_the_title_and_the_description_of_the_next_issue_section():
    assert next_issue(PARENT_BODY) == NEXT
    # The words only: markup, entities and line breaks become plain text, written markup stays text.
    assert next_issue("<h2>다음 매거진 예정</h2><p><strong>A &amp; B<br/>C</strong></p>"
                      "<p>&lt;img src=x onerror=alert(1)&gt; 를 봅니다.</p>") == {
        "title": "A & B C", "description": "<img src=x onerror=alert(1)> 를 봅니다."}
    # Only the section's own paragraphs: the next heading ends it.
    assert next_issue("<h2>다음 매거진 예정</h2><p>제목</p><h2>지난 소식</h2><p>다른 글</p>") == {
        "title": "제목", "description": None}


@pytest.mark.parametrize("storage", [
    "<p>소개</p><h2>발행한 매거진</h2><ac:structured-macro ac:name=\"children\"/>",  # no next issue: no section
    "<h2>다음 매거진 예정</h2>",  # a section with nothing in it
    "<h2>다음 매거진 예정</h2><ac:structured-macro ac:name=\"info\"><ac:parameter ac:name=\"title\">예고</ac:parameter>"
    "</ac:structured-macro><h2>발행한 매거진</h2><p>목록</p>",  # only a macro setting, the next section's words
    "<h2>다음 호 예고</h2><p>제목</p>",  # another heading
    "<p>다음 매거진 예정</p><p>제목</p>",  # the words, not a heading
    "",
])
def test_without_the_section_or_its_paragraphs_nothing_is_announced(storage):
    assert next_issue(storage) is None


def test_a_changed_format_still_gives_the_first_two_paragraphs_of_the_section():
    # Another heading level, marks around the words, a panel instead of info, no bold, a third paragraph.
    storage = ("<h3>🔜 다음 매거진  예정 :</h3><ac:structured-macro ac:name=\"panel\"><ac:rich-text-body>"
               "<p>  반품 검수는 \n 누가 하나요? </p><p></p><p>「반품」에서 검수 부분을 봅니다.</p><p>셋째 줄</p>"
               "</ac:rich-text-body></ac:structured-macro>")
    assert next_issue(storage) == {"title": "반품 검수는 누가 하나요?", "description": "「반품」에서 검수 부분을 봅니다."}
    # A long line is cut.
    long = next_issue(f"<h2>다음 매거진 예정</h2><p>{'가' * 500}</p><p>{'나' * 900}</p>")
    assert (len(long["title"]), len(long["description"])) == (MAX_NEXT_TITLE, MAX_NEXT_DESCRIPTION)


def test_the_announcement_comes_with_the_list_on_the_same_minute(tmp_path, confluence):
    clock = Clock()
    mag = magazine(tmp_path, confluence, clock=clock)
    assert mag.overview()["next"] == NEXT
    assert confluence.urls().count(PARENT_URL) == 1
    clock.now += LIST_SECONDS - 1
    assert mag.overview()["next"] == NEXT
    assert confluence.urls().count(PARENT_URL) == 1
    # The refresh button reads it again: the next issue changed on Confluence.
    confluence.answers[PARENT_URL] = {"body": {"storage": {"value": "<h2>발행한 매거진</h2>"}}}
    assert mag.overview(force=True)["next"] is None
    assert confluence.urls().count(PARENT_URL) == 2
    # Not connected: no announcement and no call.
    (tmp_path / CONFIG_NAME).unlink()
    assert magazine(tmp_path, confluence).overview()["next"] is None


def test_an_unreadable_announcement_hides_only_the_announcement(tmp_path, confluence):
    clock = Clock()
    for answer in (MagazineError("confluence_auth_failed", 502), b"not json", {"body": {"storage": {"value": 3}}}, {}):
        confluence.answers[PARENT_URL] = answer
        state = magazine(tmp_path, confluence, clock=clock).overview()
        assert (state["next"], state["error"], state["stale"]) == (None, None, False)
        assert [i["id"] for i in state["issues"]] == ["102", "101", "103"]
    # When the list itself fails, the last list is shown with the announcement that came with it.
    confluence.answers[PARENT_URL] = {"body": {"storage": {"value": PARENT_BODY}}}
    mag = magazine(tmp_path, confluence, clock=clock)
    mag.overview()
    confluence.fail = MagazineError("confluence_unreachable", 502)
    clock.now += LIST_SECONDS + 1
    state = mag.overview()
    assert (state["next"], state["error"], state["stale"]) == (NEXT, "confluence_unreachable", True)


def test_the_list_route_gives_the_announcement(mag_server):
    app, confluence, _ = mag_server
    status, data, _ = request(app, "GET", "/api/magazine")
    assert status == 200 and data["next"] == NEXT
    # A search answers it too (the screen shows it only without search words).
    assert request(app, "GET", "/api/magazine?q=" + urllib.parse.quote("관계도"))[1]["next"] == NEXT


# ---- an issue ---------------------------------------------------------------------------------------------------
# ---- search ---------------------------------------------------------------------------------------------------
def test_the_search_matches_every_word_in_the_title_or_the_words_of_the_attached_html(tmp_path, confluence):
    mag = magazine(tmp_path, confluence)
    downloads = lambda: confluence.urls().count(HTML_URL)  # noqa: E731
    # "관계도" and "rms" are in issue 101's attached HTML (a caption, a diagram's text), not in its title.
    found = mag.search("RMS  관계도")
    assert [i["id"] for i in found["issues"]] == ["101"]
    assert (found["q"], found["configured"]) == ("RMS  관계도", True)
    # 102 and 103 have no HTML attachment: matched by their titles only, and counted.
    assert found["unsearched"] == 2
    assert downloads() == 1
    # A title is enough: 102's words are never needed for "capa".
    assert [i["id"] for i in mag.search("capa 예약")["issues"]] == ["102"]
    # Every word must be there; style rules and image addresses are not words of the issue.
    # Found by words its title lacks, an issue says where: a line of its text around the first of them, as
    # written. A title match has no snippet.
    assert found["issues"][0]["snippet"] == "재고실사 RMS → WMS 관계도 그림 없음 목록"
    assert "snippet" not in mag.search("capa 예약")["issues"][0]
    assert mag.search("재고실사 관계도")["issues"][0]["snippet"] == "재고실사 RMS → WMS 관계도 그림 없음 목록"
    assert "snippet" not in mag.overview()["issues"][0]
    assert mag.search("관계도 없는말")["issues"] == []
    assert mag.search("fill:var")["issues"] == []
    assert mag.search("base64")["issues"] == []
    # The words are kept per page version (the HTML is not: only an opened issue keeps it).
    assert downloads() == 1 and mag._html == {}
    confluence.versions["101"] = 2
    confluence.set_pages()
    confluence.answers[HTML_URL] = "<p>새 판: 실사 마감</p>".encode()
    assert [i["id"] for i in mag.search("마감", force=True)["issues"]] == ["101"]
    assert downloads() == 2
    # No words: the whole list.
    assert len(mag.search("   ")["issues"]) == 3


def test_an_opened_issue_gives_its_words_without_a_new_download(tmp_path, confluence):
    mag = magazine(tmp_path, confluence)
    mag.html("101")
    assert [i["id"] for i in mag.search("재고실사 목록")["issues"]] == ["101"]
    assert confluence.urls().count(HTML_URL) == 1


def test_the_list_route_searches_with_q(mag_server):
    app, confluence, _ = mag_server
    status, data, _ = request(app, "GET", "/api/magazine?q=" + urllib.parse.quote("관계도"))
    assert status == 200 and [i["id"] for i in data["issues"]] == ["101"] and data["q"] == "관계도"
    assert "관계도" in data["issues"][0]["snippet"]
    assert [i["id"] for i in request(app, "GET", "/api/magazine")[1]["issues"]] == ["102", "101", "103"]
    # A very long query is cut, never refused.
    assert request(app, "GET", "/api/magazine?q=" + urllib.parse.quote("가" * 5000))[0] == 200


def test_an_issue_shows_its_attached_html_with_the_sandbox_policy(mag_server):
    app, confluence, _ = mag_server
    status, data, response = request(app, "GET", "/api/magazine/101")
    assert status == 200 and data == ISSUE.encode()
    assert response.getheader("Content-Type") == "text/html; charset=utf-8"
    assert response.getheader("Content-Security-Policy") == ISSUE_CSP
    policy = dict((part.strip().split(" ", 1) + [""])[:2] for part in ISSUE_CSP.split(";"))
    assert policy["sandbox"].split() == ["allow-same-origin", "allow-popups", "allow-popups-to-escape-sandbox"]
    assert (policy["default-src"], policy["img-src"], policy["frame-ancestors"]) == ("'none'", "data:", "'self'")
    # The .html attachment named after the issue's date, not an older one or a picture.
    assert HTML_URL in confluence.urls()
    assert f"{SITE}/wiki/download/attachments/101/old.html" not in confluence.urls()
    # The frame sends no header: the token comes in the query.
    assert request(app, "GET", "/api/magazine/101", token=None)[0] == 401
    assert request(app, "GET", f"/api/magazine/101?token={app.token}", token=None)[0] == 200


def test_an_issue_is_downloaded_again_only_for_a_new_version_and_kept_when_confluence_fails(mag_server):
    app, confluence, clock = mag_server
    request(app, "GET", "/api/magazine/101")
    request(app, "GET", "/api/magazine/101")
    downloads = lambda: confluence.urls().count(HTML_URL)  # noqa: E731
    assert downloads() == 1
    confluence.versions["101"] = 2
    confluence.set_pages()
    clock.now += LIST_SECONDS + 1
    assert request(app, "GET", "/api/magazine/101")[0] == 200
    assert downloads() == 2
    confluence.versions["101"] = 3
    confluence.set_pages()
    confluence.answers[HTML_URL] = MagazineError("confluence_unreachable", 502)
    clock.now += LIST_SECONDS + 1
    assert request(app, "GET", "/api/magazine/101")[:2] == (200, ISSUE.encode())


@pytest.mark.parametrize("path, answer", [
    ("/api/magazine/999", (404, {"error": "magazine_not_found"})),        # not a page under the parent
    ("/api/magazine/102", (502, {"error": "confluence_not_found"})),      # no attachment list
    ("/api/magazine/2026-12-11", (404, {"error": "not_found"})),          # pages are named by their id
    ("/api/magazine/..%2F101", (404, {"error": "not_found"})),
])
def test_only_issues_of_the_list_are_served(mag_server, path, answer):
    app, _, _ = mag_server
    assert request(app, "GET", path)[:2] == answer


def test_an_issue_without_an_html_attachment(mag_server):
    app, confluence, _ = mag_server
    confluence.answers[f"{PAGES}/103/attachments?limit=100"] = {"results": [
        {"title": "a.png", "downloadLink": "/download/attachments/103/a.png"}]}
    assert request(app, "GET", "/api/magazine/103")[:2] == (404, {"error": "magazine_html_missing"})


def test_without_settings_the_issue_routes_say_so(open_server):
    app, _ = open_server
    status, data, _ = request(app, "GET", "/api/magazine")
    assert status == 200 and (data["configured"], data["reason"]) == (False, "magazine_not_configured")
    assert request(app, "GET", "/api/magazine/101")[:2] == (503, {"error": "magazine_not_configured"})


def test_each_picture_of_an_issue_has_a_page_of_its_own(mag_server):
    # A tap on a picture opens this page in a new tab: a screenshot is a data: image, which a browser does not open
    # as an address. The figure number counts every <figure> from 0 in document order, as the GUI does.
    app, _, _ = mag_server
    status, data, response = request(app, "GET", "/api/magazine/101/figure/0")
    text = data.decode()
    assert status == 200 and text.startswith("<!doctype html>")
    assert response.getheader("Content-Security-Policy") == ISSUE_CSP
    # The whole diagram (a nested <svg> included), with the issue's styles and the figure's class; nothing else.
    assert '<body><figure class="diagram"><svg viewBox="0 0 200 80"' in text
    assert '<rect/></svg>\n<text x="10" y="40">RMS → WMS</text></svg></figure></body>' in text
    assert ".diagram text{fill:var(--text)}" in text and ":root{--text:#111}" in text
    assert "관계도" not in text and "목록" not in text and "<article" not in text
    assert "<title>재고실사: 장부 수량과 실제 수량 · 그림 1</title>" in text
    assert 'name="viewport" content="width=device-width, initial-scale=1"' in text and "<script" not in text
    assert '<figure class="screenshot"><img alt="화면" src="data:image/png;base64,AA=="></figure>' in \
        request(app, "GET", "/api/magazine/101/figure/2")[1].decode()
    # A self-closed diagram; a class is escaped; the first picture of a figure is the first one inside it in document
    # order (a nested figure's), as the browser's querySelector finds it.
    assert '<figure class="x&quot;y"><svg width="10"/></figure>' in request(app, "GET", "/api/magazine/101/figure/3")[1].decode()
    assert "base64,BB==" in request(app, "GET", "/api/magazine/101/figure/4")[1].decode()
    assert "base64,BB==" in request(app, "GET", "/api/magazine/101/figure/5")[1].decode()
    for path in ("101/figure/1", "101/figure/6"):
        assert request(app, "GET", f"/api/magazine/{path}")[:2] == (404, {"error": "magazine_figure_not_found"})
    assert request(app, "GET", "/api/magazine/999/figure/0")[:2] == (404, {"error": "magazine_not_found"})


def test_a_download_redirected_to_another_host_leaves_the_credentials_behind():
    handler = _SameSiteRedirect()
    req = urllib.request.Request(f"{SITE}/wiki/download/attachments/1/a.html", headers={"Authorization": "Basic x"})
    away = handler.redirect_request(req, None, 302, "Found", {}, "https://media.example.com/file/1?token=signed")
    same = handler.redirect_request(req, None, 302, "Found", {}, f"{SITE}/wiki/download/other")
    assert not away.has_header("Authorization") and same.has_header("Authorization")


# ---- no magazine run any more -----------------------------------------------------------------------------------
def test_the_gui_no_longer_starts_a_magazine_run(server):
    app, calls = server
    assert "magazine" not in KINDS
    status, data, _ = request(app, "POST", "/api/runs", body={"kind": "magazine", "input": "2026-12-13"})
    assert (status, data) == (400, {"error": "invalid_kind"})
    assert calls() == []
