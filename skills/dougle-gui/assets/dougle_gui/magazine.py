"""Read-only view of the Dougle magazine (<store>/magazine): the issue index, an issue's HTML and its settings.

The dougle-magazine skill writes every file here; the GUI only lists the issues, serves an issue's page under a
strict content policy and reads the settings that decide what a magazine run may fetch.
"""

from __future__ import annotations

import datetime
import html
import json
import re
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlparse

# An issue page is shown in a sandboxed frame at its own address (so its "#s3" links move within it): no script, no
# request anywhere, inline styles and data: images only, framed only by the GUI. It keeps the GUI's origin, as the
# frame's own sandbox does, only so the GUI can size the frame, match its theme and follow its in-page links; with
# no allow-scripts nothing in the page can use that origin. Links may open a new tab.
ISSUE_CSP = ("sandbox allow-same-origin allow-popups allow-popups-to-escape-sandbox; default-src 'none'; "
             "style-src 'unsafe-inline'; img-src data:; frame-ancestors 'self'")
# A walkthrough added later can carry screenshots as data: images, so an issue may be several megabytes.
MAX_ISSUE_BYTES = 64_000_000
MAX_INDEX_BYTES = 4_000_000
MAX_CONFIG_BYTES = 200_000
MAX_STYLE_SOURCES = 20
_DATE = re.compile(r"\d{4}-\d{2}-\d{2}")
# Characters a topic in an issue's file name may not hold: path and shell-special ones, whitespace and controls.
_NOT_IN_TOPIC = re.compile(r'[/\\:*?"<>|\s\x00-\x1f\x7f-\x9f]')
MAX_TOPIC_CHARS = 40


class MagazineError(Exception):
    def __init__(self, code: str, status: int = 400):
        super().__init__(code)
        self.code = code
        self.status = status


def valid_date(value: object) -> bool:
    """A real calendar date written YYYY-MM-DD (nothing else, so it is safe as a file name)."""
    if not isinstance(value, str) or not _DATE.fullmatch(value):
        return False
    try:
        datetime.date.fromisoformat(value)
    except ValueError:
        return False
    return True


def issue_file(date: str, name: object) -> bool:
    """Whether an index entry's file name belongs to its date: `<date>.html` (the first rule) or `<date>_<topic>.html`
    with a topic of at most 40 characters and no separator, special character or whitespace. A name of another date,
    a path or anything else is refused, so the index can only name a file directly in the magazine folder."""
    if not isinstance(name, str) or not valid_date(date):
        return False
    if name == f"{date}.html":
        return True
    prefix, suffix = f"{date}_", ".html"
    if not (name.startswith(prefix) and name.endswith(suffix)):
        return False
    topic = name[len(prefix):-len(suffix)]
    return 0 < len(topic) <= MAX_TOPIC_CHARS and not _NOT_IN_TOPIC.search(topic)


def today() -> str:
    """Today in this PC's local time, the same clock the skill reads."""
    return datetime.date.today().isoformat()


def _verified(value: object) -> dict | None:
    """The verification counts of an issue ({"checked": N, "removed": M}), or None when absent or malformed."""
    if not isinstance(value, dict):
        return None
    counts = {name: value.get(name) for name in ("checked", "removed")}
    if not all(isinstance(n, int) and not isinstance(n, bool) and n >= 0 for n in counts.values()):
        return None
    return counts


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


def _strings(value: object, limit: int = 50) -> list[str]:
    if not isinstance(value, list):
        return []
    return [" ".join(v.split())[:200] for v in value if isinstance(v, str) and v.strip()][:limit]


class Magazine:
    def __init__(self, store_root: Path):
        self.root = Path(store_root).expanduser() / "magazine"

    def _file(self, name: str, limit: int) -> bytes | None:
        """A regular file directly in the magazine folder (no link, nothing outside), or None when absent."""
        path = self.root / name
        if self.root.is_symlink() or path.is_symlink():
            raise MagazineError("magazine_unsafe_path", 403)
        if not path.exists():
            return None
        if not path.is_file() or path.resolve().parent != self.root.resolve():
            raise MagazineError("magazine_unsafe_path", 403)
        if path.stat().st_size > limit:
            raise MagazineError("magazine_too_large", 413)
        return path.read_bytes()

    def raw_index(self) -> dict:
        """The index as written, or an empty one; anything that is not the agreed shape is refused."""
        body = self._file("index.json", MAX_INDEX_BYTES)
        if body is None:
            return {"version": 1, "issues": []}
        try:
            data = json.loads(body.decode("utf-8"))
        except (UnicodeDecodeError, ValueError) as exc:
            raise MagazineError("magazine_index_invalid", 422) from exc
        if not isinstance(data, dict) or data.get("version") != 1 or not isinstance(data.get("issues"), list):
            raise MagazineError("magazine_index_invalid", 422)
        return data

    def issues(self) -> list[dict]:
        """Valid entries, newest first; an entry that does not follow the format is left out, not repaired."""
        result = []
        for item in self.raw_index()["issues"]:
            if not isinstance(item, dict) or not valid_date(item.get("date")):
                continue
            no = item.get("no")
            if not isinstance(no, int) or isinstance(no, bool) or no < 1 or not issue_file(item["date"], item.get("file")):
                continue
            result.append({
                "no": no,
                "date": item["date"],
                "title": " ".join(str(item.get("title") or "").split())[:300],
                "summary": " ".join(str(item.get("summary") or "").split())[:1000],
                "topics": _strings(item.get("topics")),
                "systems": _strings(item.get("systems")),
                "file": item["file"],
                "created_at": str(item.get("created_at") or "")[:40],
                "verified": _verified(item.get("verified")),
                # Published unless marked otherwise: a draft waits for an outside step; an unknown value is not
                # shown as finished either.
                "state": "published" if item.get("state") in (None, "published") else "draft",
            })
        return sorted(result, key=lambda i: (i["date"], i["no"]), reverse=True)

    def has(self, date: str) -> bool:
        """Whether the index already holds an issue of that date (any entry naming it, valid or not)."""
        return any(isinstance(i, dict) and i.get("date") == date for i in self.raw_index()["issues"])

    def overview(self) -> dict:
        day = today()
        try:
            every, error = self.issues(), None
        except MagazineError as exc:
            every, error = [], exc.code
        # The list shows published issues; drafts (finished later by an outside step) only as previews. A draft
        # still takes its date, so today's issue exists once either is there.
        issues = [i for i in every if i["state"] == "published"]
        drafts = [{"date": i["date"], "no": i["no"], "title": i["title"], "file": i["file"]} for i in every
                  if i["state"] == "draft"]
        return {"issues": issues, "drafts": drafts, "today": day, "today_exists": any(i["date"] == day for i in every),
                "index_error": error, "folder": str(self.root)}

    def html(self, date: str) -> bytes:
        """The page of an issue in the index; a file the index does not name is an unfinished run's leftover."""
        if not valid_date(date):
            raise MagazineError("invalid_date")
        found = next((i for i in self.issues() if i["date"] == date), None)
        if found is None:
            raise MagazineError("magazine_not_found", 404)
        body = self._file(found["file"], MAX_ISSUE_BYTES)
        if body is None:
            raise MagazineError("magazine_not_found", 404)
        return body

    def figure(self, date: str, number: int) -> bytes:
        """A page holding only the first picture of the issue's figure `number` (from 0, in document order), for a
        new tab: a screenshot is a data: image, which a browser does not open as an address of its own."""
        text = self.html(date).decode("utf-8", errors="replace")
        found = _Figure(text, number)
        found.feed(text)
        found.close()
        picture = found.picture()
        if picture is None:
            raise MagazineError("magazine_figure_not_found", 404)
        title = next((i["title"] for i in self.issues() if i["date"] == date), "") or date
        styles = "".join(found.styles).replace("</", "<\\/")
        cls = f' class="{html.escape(found.cls)}"' if found.cls else ""
        page = (f'<!doctype html><html lang="ko"><head><meta charset="utf-8">'
                f'<meta name="viewport" content="width=device-width, initial-scale=1">'
                f"<title>{html.escape(title)} · 그림 {number + 1}</title><style>{styles}</style><style>{FIGURE_CSS}</style>"
                f"</head><body><figure{cls}>{picture}</figure></body></html>")
        return page.encode("utf-8")

    def style_sources(self) -> list[str]:
        """The http(s) style source URLs of config.json; a missing or malformed file gives none."""
        try:
            body = self._file("config.json", MAX_CONFIG_BYTES)
            data = json.loads(body.decode("utf-8")) if body else {}
        except (MagazineError, OSError, UnicodeDecodeError, ValueError):
            return []
        urls = data.get("style_sources") if isinstance(data, dict) else None
        if not isinstance(urls, list):
            return []
        return [u.strip() for u in urls if isinstance(u, str) and urlparse(u.strip()).scheme in ("http", "https")
                and urlparse(u.strip()).hostname][:MAX_STYLE_SOURCES]


def fetch_hosts(urls: list[str]) -> list[str]:
    """Host names a magazine run may fetch: each style source's host (a GitHub page also serves its raw file)."""
    hosts: list[str] = []
    for url in urls:
        host = (urlparse(url).hostname or "").lower()
        if not re.fullmatch(r"[a-z0-9.-]{1,253}", host):
            continue
        hosts.append(host)
        if host == "github.com":
            hosts.append("raw.githubusercontent.com")
    return list(dict.fromkeys(hosts))
