"""Read-only view of the Dougle magazine published on Confluence.

An outside automation writes each issue and publishes it as a page under one parent page, with the issue's HTML
attached. The GUI lists the parent's child pages and shows an issue's attached HTML under a strict content policy;
it never writes to Confluence. The parent page's own body may announce the next issue ("다음 매거진 예정"); the GUI
reads its title and description as plain text.

Settings live in <GUI home>/magazine.json ({"site": "https://<name>.atlassian.net", "parent": "<page id>",
"email": "<account e-mail>"}); the API token is read from the macOS Keychain (service KEYCHAIN_SERVICE, account the
e-mail), which the user fills in a terminal. The token is never taken through the GUI, printed or logged.
"""

from __future__ import annotations

import base64
import html
import json
import re
import subprocess
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from html.parser import HTMLParser
from pathlib import Path

from .snippet import missing, search_words, snippet

# An issue page is shown in a sandboxed frame at its own address (so its "#s3" links move within it): no script, no
# request anywhere, inline styles and data: images only, framed only by the GUI. It keeps the GUI's origin, as the
# frame's own sandbox does, only so the GUI can size the frame, match its theme and follow its in-page links; with
# no allow-scripts nothing in the page can use that origin. Links may open a new tab.
ISSUE_CSP = ("sandbox allow-same-origin allow-popups allow-popups-to-escape-sandbox; default-src 'none'; "
             "style-src 'unsafe-inline'; img-src data:; frame-ancestors 'self'")
CONFIG_NAME = "magazine.json"
KEYCHAIN_SERVICE = "dougle-gui-confluence"
# An issue carries its screenshots as data: images, so it may be several megabytes.
MAX_ISSUE_BYTES = 64_000_000
MAX_JSON_BYTES = 20_000_000
MAX_CONFIG_BYTES = 20_000
MAX_PAGES = 1000
LIST_SECONDS = 60
TIMEOUT = 30
MAX_SEARCH_WORDS = 8
MAX_QUERY = 200
_TITLE = re.compile(r"^(\d{4}-\d{2}-\d{2})\s+(.*?)(?:\s+\((\d+)호\))?$")
_SIGNATURE = re.compile(r"dougle 매거진\s*(\d+)\s*호")


class MagazineError(Exception):
    def __init__(self, code: str, status: int = 400):
        super().__init__(code)
        self.code = code
        self.status = status


def keychain_token(account: str) -> str | None:
    """The API token saved with `security add-generic-password -s dougle-gui-confluence -a <e-mail> -w`, or None."""
    try:
        done = subprocess.run(["security", "find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", account, "-w"],
                              capture_output=True, text=True, timeout=10)
    except (OSError, subprocess.SubprocessError):
        return None
    token = done.stdout.strip() if done.returncode == 0 else ""
    return token or None


def read_config(home: Path) -> dict | None:
    """The Confluence settings, or None without a file; a file that is not the agreed shape is refused."""
    path = Path(home).expanduser() / CONFIG_NAME
    if not path.is_file():
        return None
    try:
        if path.stat().st_size > MAX_CONFIG_BYTES:
            raise ValueError
        data = json.loads(path.read_text(encoding="utf-8"))
        site = urllib.parse.urlparse(str(data.get("site") or "").strip())
        if not site.scheme and site.path:  # "name.atlassian.net" without https://
            site = urllib.parse.urlparse("https://" + str(data["site"]).strip())
        parent, email = str(data.get("parent") or "").strip(), str(data.get("email") or "").strip()
    except (OSError, UnicodeDecodeError, ValueError, AttributeError, KeyError) as exc:
        raise MagazineError("magazine_config_invalid", 422) from exc
    if site.scheme != "https" or not site.hostname or not re.fullmatch(r"\d{1,20}", parent) \
            or not re.fullmatch(r"[^@\s]+@[^@\s]+", email):
        raise MagazineError("magazine_config_invalid", 422)
    return {"site": f"https://{site.hostname}", "parent": parent, "email": email}


class _SameSiteRedirect(urllib.request.HTTPRedirectHandler):
    """An attachment download is redirected to Atlassian's media store; the account's credentials stay behind."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        new = super().redirect_request(req, fp, code, msg, headers, newurl)
        if new is not None and urllib.parse.urlsplit(newurl)[:2] != urllib.parse.urlsplit(req.full_url)[:2]:
            new.remove_header("Authorization")
        return new


_OPENER = urllib.request.build_opener(_SameSiteRedirect)


def http_get(url: str, headers: dict, limit: int) -> bytes:
    """GET with a size limit; Confluence's answers become MagazineError codes (no response text, no credentials)."""
    try:
        with _OPENER.open(urllib.request.Request(url, headers=headers), timeout=TIMEOUT) as res:
            body = res.read(limit + 1)
    except urllib.error.HTTPError as exc:
        code = {401: "confluence_auth_failed", 403: "confluence_auth_failed", 404: "confluence_not_found"}
        raise MagazineError(code.get(exc.code, "confluence_failed"), 502) from None
    except (urllib.error.URLError, TimeoutError, OSError):
        raise MagazineError("confluence_unreachable", 502) from None
    if len(body) > limit:
        raise MagazineError("magazine_too_large", 413)
    return body


class _Figure(HTMLParser):
    """Finds, in an issue page, the issue's <style> text and the first picture (<img> or <svg>) of its n-th <figure>
    (start tags in document order, from 0, as the browser numbers them): its place in the text and the figure's class."""

    def __init__(self, text: str, number: int):
        super().__init__(convert_charrefs=False)
        self.text, self.number = text, number
        # Where each line starts, so a (line, column) position becomes a place in the text.
        self.lines = [0] + [m.end() for m in re.finditer(r"\n", text)]
        self.figures = 0
        self.inside = 0  # open figures while inside the n-th one (nested ones included)
        self.cls = ""
        self.start = self.end = -1
        self.svg = 0
        self.styles: list[str] = []
        self.style = False

    def _at(self) -> int:
        line, col = self.getpos()
        return self.lines[line - 1] + col

    def handle_starttag(self, tag, attrs):
        if tag == "style" and not self.svg:
            self.style = True
        if tag == "figure":
            if self.inside:
                self.inside += 1
            elif self.figures == self.number:
                self.inside = 1
                self.cls = dict(attrs).get("class") or ""
            self.figures += 1
            return
        if not self.inside or self.start >= 0 and not self.svg:
            return
        if tag == "img" and self.start < 0:
            self.start = self._at()
            self.end = self.start + len(self.get_starttag_text() or "")
        elif tag == "svg":
            if self.start < 0:
                self.start = self._at()
            self.svg += 1

    def handle_startendtag(self, tag, attrs):
        if tag == "svg":
            # A self-closed <svg/> is a whole picture on its own, or nothing to count inside an open one.
            if self.inside and self.start < 0:
                self.start = self._at()
                self.end = self.start + len(self.get_starttag_text() or "")
            return
        self.handle_starttag(tag, attrs)

    def handle_endtag(self, tag):
        if tag == "style":
            self.style = False
        elif tag == "figure" and self.inside:
            self.inside -= 1
        elif tag == "svg" and self.svg:
            self.svg -= 1
            if not self.svg:
                at = self._at()
                self.end = self.text.find(">", at) + 1

    def handle_data(self, data):
        if self.style:
            self.styles.append(data)

    def picture(self) -> str | None:
        return self.text[self.start:self.end] if 0 <= self.start < self.end else None


# The page of one picture: the issue's styles (a diagram's colours and dark theme come from them), the picture at its
# own width or the window's when that is smaller, no other part of the issue. The browser's pinch zoom enlarges it.
FIGURE_CSS = ("html{-webkit-text-size-adjust:100%;text-size-adjust:100%}"
              "body{margin:0;padding:12px;min-height:100vh;box-sizing:border-box}"
              "body>figure{margin:0 auto;max-width:none;width:auto}"
              "body>figure svg,body>figure img{display:block;max-width:100%;height:auto;margin:0 auto}")


class _Words(HTMLParser):
    """The text a reader sees in an issue: no styles, scripts or attribute values (screenshots are data: URLs)."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self.hidden = 0

    def handle_starttag(self, tag, attrs):
        if tag in ("style", "script", "template"):
            self.hidden += 1

    def handle_endtag(self, tag):
        if tag in ("style", "script", "template") and self.hidden:
            self.hidden -= 1

    def handle_data(self, data):
        if not self.hidden:
            self.parts.append(data)


def _words(body: bytes) -> str:
    """An issue's words as written, spaces collapsed, for the search and its excerpts."""
    parser = _Words()
    parser.feed(body.decode("utf-8", errors="replace"))
    parser.close()
    return " ".join(" ".join(parser.parts).split())


# The parent page's section announcing the next issue, as the magazine automation writes it:
#   <h2>다음 매거진 예정</h2><ac:structured-macro ac:name="info"><ac:rich-text-body>
#     <p><strong>제목(질문형 한 줄)</strong></p><p>「앞 매거진」에서 … 부분을 자세히 봅니다.</p></ac:rich-text-body></ac:structured-macro>
# Without a next issue the section is not there. Only the words of its first two paragraphs are kept, as text.
NEXT_HEADING = "다음매거진예정"  # the heading's words without spaces
MAX_NEXT_TITLE = 200
MAX_NEXT_DESCRIPTION = 400
_HEADINGS = {"h1", "h2", "h3", "h4", "h5", "h6"}
# Macro settings and code bodies are not words a reader sees on the page.
_UNSEEN = {"ac:parameter", "ac:plain-text-body", "ac:placeholder", "style", "script"}


class _Next(HTMLParser):
    """The paragraphs of the "다음 매거진 예정" section of a page's storage body: from that heading (any level, spaces
    and marks around the words allowed) to the next heading or the end."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.heading: list[str] | None = None
        self.inside = self.done = False
        self.paragraph: list[str] | None = None
        self.unseen = 0
        self.lines: list[str] = []

    def handle_starttag(self, tag, attrs):
        if self.done:
            return
        if tag in _HEADINGS:
            if self.inside:
                self.done = True
            else:
                self.heading = []
        elif tag in _UNSEEN:
            self.unseen += 1
        elif tag == "p" and self.inside:
            self.paragraph = []
        elif tag == "br" and self.paragraph is not None:
            self.paragraph.append(" ")

    def handle_startendtag(self, tag, attrs):
        if tag not in _UNSEEN:  # <ac:parameter/> opens nothing
            self.handle_starttag(tag, attrs)

    def handle_endtag(self, tag):
        if self.done:
            return
        if tag in _HEADINGS and self.heading is not None:
            words = "".join("".join(self.heading).split())
            self.inside = NEXT_HEADING in words
            self.heading = None
        elif tag in _UNSEEN and self.unseen:
            self.unseen -= 1
        elif tag == "p" and self.paragraph is not None:
            line = " ".join("".join(self.paragraph).split())
            if line:
                self.lines.append(line)
            self.paragraph = None

    def handle_data(self, data):
        if self.done or self.unseen:
            return
        if self.heading is not None:
            self.heading.append(data)
        elif self.paragraph is not None:
            self.paragraph.append(data)


def next_issue(storage: str) -> dict | None:
    """The next issue the parent page announces: {"title": its first paragraph, "description": the second or None},
    plain text cut to a length; None without the section or a paragraph in it."""
    parser = _Next()
    try:
        parser.feed(storage)
        parser.close()
    except (AssertionError, ValueError):  # a malformed body announces nothing
        return None
    if not parser.lines:
        return None
    title, rest = parser.lines[0], parser.lines[1:]
    return {"title": title[:MAX_NEXT_TITLE], "description": rest[0][:MAX_NEXT_DESCRIPTION] if rest else None}


def _issue(page: dict, site: str) -> dict:
    """A child page as an issue: the date and title from its title ("2026-12-11 재고실사: …", a repeated title ending
    in " (3호)"), its version, when it was made and its Confluence address."""
    title = " ".join(str(page.get("title") or "").split())
    match = _TITLE.match(title)
    webui = str((page.get("_links") or {}).get("webui") or "")
    version = (page.get("version") or {}).get("number")
    return {
        "id": str(page.get("id") or ""),
        "title": match.group(2) if match else title,
        "date": match.group(1) if match else None,
        "no": int(match.group(3)) if match and match.group(3) else None,
        "version": version if isinstance(version, int) else 0,
        "created": str(page.get("createdAt") or "")[:40],
        "updated": str((page.get("version") or {}).get("createdAt") or "")[:40],
        "url": f"{site}/wiki{webui}" if webui.startswith("/") else "",
    }


class Magazine:
    """The issues under the configured parent page. The list is kept for a minute and an issue's HTML while its page
    version stays the same; when Confluence fails the last copy is shown with the error."""

    def __init__(self, home: Path | None, get=http_get, token=keychain_token, clock=time.time):
        # Without a GUI home (a test App) there are no settings: never connected.
        self.home = Path(home).expanduser() if home else None
        self._get, self._token, self._clock = get, token, clock
        self._lock = threading.Lock()
        self._list: dict | None = None  # {"key", "at", "issues"}
        self._numbers: dict[tuple[str, int], int | None] = {}
        self._html: dict[str, tuple[int, bytes]] = {}
        # The words of each issue for the search, per page version (a few KB each, not the HTML of megabytes).
        self._text: dict[str, tuple[int, str, str]] = {}

    # ---- Confluence ------------------------------------------------------------------------------------------
    def _connection(self) -> tuple[dict | None, str | None, str | None]:
        """(settings, token, reason it is not connected)."""
        try:
            config = read_config(self.home) if self.home else None
        except MagazineError as exc:
            return None, None, exc.code
        if config is None:
            return None, None, "magazine_not_configured"
        token = self._token(config["email"])
        return (config, token, None) if token else (config, None, "magazine_no_token")

    def _call(self, config: dict, token: str, path: str, limit: int = MAX_JSON_BYTES) -> bytes:
        auth = base64.b64encode(f"{config['email']}:{token}".encode()).decode()
        if not path.startswith("/wiki/"):
            raise MagazineError("confluence_failed", 502)
        url = config["site"] + path
        return self._get(url, {"Authorization": "Basic " + auth, "Accept": "application/json"}, limit)

    def _json(self, config: dict, token: str, path: str) -> dict:
        try:
            data = json.loads(self._call(config, token, path).decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            raise MagazineError("confluence_failed", 502) from None
        if not isinstance(data, dict):
            raise MagazineError("confluence_failed", 502)
        return data

    def _results(self, config: dict, token: str, endpoint: str) -> list[dict]:
        """Keep the opaque cursor query, but only for this site's original collection."""
        path = endpoint + "?limit=100"
        seen = set()
        items = []
        while len(items) < MAX_PAGES:
            if path in seen or len(seen) >= MAX_PAGES:
                raise MagazineError("confluence_failed", 502)
            seen.add(path)
            data = self._json(config, token, path)
            results = data.get("results")
            if not isinstance(results, list):
                raise MagazineError("confluence_failed", 502)
            items.extend(item for item in results if isinstance(item, dict))
            links = data.get("_links") or {}
            link = links.get("next") if isinstance(links, dict) else None
            if not link:
                break
            try:
                target = urllib.parse.urlsplit(link) if isinstance(link, str) else None
            except ValueError:
                raise MagazineError("confluence_failed", 502) from None
            if (not target or not target.query or target.fragment
                    or target.path not in ("", endpoint, endpoint.removeprefix("/wiki"))
                    or (target.scheme or target.netloc) and target[:2] != urllib.parse.urlsplit(config["site"])[:2]):
                raise MagazineError("confluence_failed", 502)
            path = endpoint + "?" + target.query
        return items[:MAX_PAGES]

    def _page(self, config: dict, token: str, page_id: str) -> dict:
        return self._json(config, token, f"/wiki/api/v2/pages/{page_id}?body-format=storage")

    def _fetch_list(self, config: dict, token: str) -> list[dict]:
        issues = []
        for child in self._results(config, token, f"/wiki/api/v2/pages/{config['parent']}/children"):
            page_id = str(child.get("id") or "")
            if not re.fullmatch(r"[0-9]{1,20}", page_id):
                continue
            # v2 children have no version. Read it and the signature together on each list refresh.
            page = self._page(config, token, page_id)
            issue = _issue(child | page, config["site"])
            if issue["id"] != page_id or issue["version"] < 1:
                raise MagazineError("confluence_failed", 502)
            if issue["no"] is None:
                key = (page_id, issue["version"])
                if key not in self._numbers:
                    body = str(((page.get("body") or {}).get("storage") or {}).get("value") or "")
                    match = _SIGNATURE.search(html.unescape(re.sub(r"<[^>]+>", "", body[:20000])))
                    self._numbers[key] = int(match.group(1)) if match else None
                issue["no"] = self._numbers[key]
            issues.append(issue)
        # Newest first: the date in the title, then when the page was made.
        return sorted(issues, key=lambda i: (i["date"] or "", i["created"]), reverse=True)

    def _fetch_next(self, config: dict, token: str) -> dict | None:
        """The parent page's announcement of the next issue; None without one or when it cannot be read (the list
        stays, only the announcement is hidden)."""
        try:
            page = self._page(config, token, config["parent"])
        except MagazineError:
            return None
        storage = ((page.get("body") or {}).get("storage") or {}).get("value")
        return next_issue(storage) if isinstance(storage, str) else None

    # ---- what the GUI asks -----------------------------------------------------------------------------------
    def overview(self, force: bool = False) -> dict:
        config, token, reason = self._connection()
        base = {"service": KEYCHAIN_SERVICE, "config": str(self.home / CONFIG_NAME) if self.home else CONFIG_NAME}
        if reason:
            return base | {"configured": False, "reason": reason, "issues": [], "next": None, "error": None, "stale": False}
        key = (config["site"], config["parent"])
        with self._lock:
            cached = self._list if self._list and self._list["key"] == key else None
            fresh = cached and not force and self._clock() - cached["at"] < LIST_SECONDS
            error = None
            if not fresh:
                # The announcement is read with the list, on the same minute and the same refresh button.
                try:
                    issues = self._fetch_list(config, token)
                    self._list = cached = {"key": key, "at": self._clock(), "issues": issues,
                                           "next": self._fetch_next(config, token)}
                except MagazineError as exc:
                    error = exc.code
            issues = cached["issues"] if cached else []
            upcoming = cached.get("next") if cached else None
        return base | {"configured": True, "reason": None, "issues": issues, "next": upcoming, "error": error,
                       "stale": bool(error and cached), "parent": f"{config['site']}/wiki/pages/viewpage.action?pageId={config['parent']}"}

    def issue(self, page_id: str) -> dict:
        """An issue of the list (a page under the parent; any other page is not served)."""
        if not re.fullmatch(r"\d{1,20}", page_id):
            raise MagazineError("magazine_not_found", 404)
        state = self.overview()
        if not state["configured"]:
            raise MagazineError(state["reason"], 503)
        found = next((i for i in state["issues"] if i["id"] == page_id), None)
        if found is None:
            raise MagazineError(state["error"] or "magazine_not_found", 502 if state["error"] else 404)
        return found

    def search(self, q: str, force: bool = False) -> dict:
        """The list narrowed to the issues whose title or text holds every word of `q` (any case). The text is the
        words of the issue's attached HTML: the issue lives there, not in the page body. An issue whose HTML cannot be
        read is matched by its title only and counted in `unsearched`. An issue found by words its title does not
        hold carries `snippet`: a line of its text around the first of those words, so the list shows where it
        matched."""
        state = self.overview(force)
        words = search_words(q, MAX_SEARCH_WORDS)
        if not state["configured"] or not words:
            return state | {"q": q, "unsearched": 0}
        found, unsearched = [], 0
        for issue in state["issues"]:
            rest = missing(words, issue["title"] or "")
            if not rest:
                found.append(issue)
                continue
            try:
                text, low = self._words(issue)
            except MagazineError:
                unsearched += 1
                continue
            if all(w in low for w in rest):
                found.append(issue | {"snippet": snippet(text, rest)})
        return state | {"issues": found, "q": q, "unsearched": unsearched}

    def _words(self, issue: dict) -> tuple[str, str]:
        """The issue's words as written and in lower case."""
        with self._lock:
            kept = self._text.get(issue["id"])
            shown = self._html.get(issue["id"])
        if kept and kept[0] == issue["version"]:
            return kept[1], kept[2]
        # An issue already opened gives its words from the HTML at hand; another is downloaded for its words only.
        body = shown[1] if shown and shown[0] == issue["version"] else self._download(issue)
        text = _words(body)
        low = text.lower()
        with self._lock:
            self._text[issue["id"]] = (issue["version"], text, low)
        return text, low

    def _download(self, found: dict) -> bytes:
        """The issue's attached HTML: the `.html` attachment, the one named after its date first."""
        config, token, reason = self._connection()
        if reason:
            raise MagazineError(reason, 503)
        attachments = self._results(config, token, f"/wiki/api/v2/pages/{found['id']}/attachments")
        names = [a for a in attachments if str(a.get("title") or "").lower().endswith(".html")]
        if not names:
            raise MagazineError("magazine_html_missing", 404)
        names.sort(key=lambda a: not str(a.get("title")).startswith(found["date"] or "\0"))
        link = str(names[0].get("downloadLink") or "")
        if not link.startswith("/") or link.startswith("//"):
            raise MagazineError("magazine_html_missing", 404)
        path = link if link.startswith("/wiki/") else "/wiki" + link
        return self._call(config, token, path, MAX_ISSUE_BYTES)

    def html(self, page_id: str) -> bytes:
        """The issue's attached HTML, downloaded again only when the page has a new version; the last copy when
        Confluence fails."""
        found = self.issue(page_id)
        with self._lock:
            kept = self._html.get(page_id)
        if kept and kept[0] == found["version"]:
            return kept[1]
        try:
            body = self._download(found)
        except MagazineError:
            if kept:
                return kept[1]
            raise
        with self._lock:
            self._html[page_id] = (found["version"], body)
        return body

    def figure(self, page_id: str, number: int) -> bytes:
        """A page holding only the first picture of the issue's figure `number` (from 0, in document order), for a
        new tab: a screenshot is a data: image, which a browser does not open as an address of its own."""
        text = self.html(page_id).decode("utf-8", errors="replace")
        found = _Figure(text, number)
        found.feed(text)
        found.close()
        picture = found.picture()
        if picture is None:
            raise MagazineError("magazine_figure_not_found", 404)
        title = self.issue(page_id)["title"] or page_id
        styles = "".join(found.styles).replace("</", "<\\/")
        cls = f' class="{html.escape(found.cls)}"' if found.cls else ""
        page = (f'<!doctype html><html lang="ko"><head><meta charset="utf-8">'
                f'<meta name="viewport" content="width=device-width, initial-scale=1">'
                f"<title>{html.escape(title)} · 그림 {number + 1}</title><style>{styles}</style><style>{FIGURE_CSS}</style>"
                f"</head><body><figure{cls}>{picture}</figure></body></html>")
        return page.encode("utf-8")
