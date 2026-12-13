"""A one-line excerpt around a search word, for a list row whose shown text does not hold every word searched: the
row then shows where the rest was found (an issue's text, a run's result or steps)."""

from __future__ import annotations

import re

# Characters kept on each side of the word.
SNIPPET_SIDE = 40


def search_words(q: str, limit: int) -> list[str]:
    """The words of a search in lower case, at most `limit`."""
    return [w for w in q.lower().split() if w][:limit]


def missing(words: list[str], shown: str) -> list[str]:
    """The words that `shown` (a row's visible text) does not hold, any case."""
    low = shown.lower()
    return [w for w in words if w not in low]


def snippet(text: str, words: list[str], side: int = SNIPPET_SIDE) -> str:
    """`text` on one line around the first place one of `words` (any case) appears, `side` characters before and
    after it, with … where it was cut; '' when none of them is there. The words are marked by the screen, not here."""
    flat = " ".join(str(text or "").split())
    first = None
    for word in words:
        found = re.search(re.escape(word), flat, re.IGNORECASE)
        if found and (first is None or found.start() < first.start()):
            first = found
    if first is None:
        return ""
    start, end = max(0, first.start() - side), min(len(flat), first.end() + side)
    return ("…" if start else "") + flat[start:end].strip() + ("…" if end < len(flat) else "")


def best_snippet(fields: list[str], words: list[str], side: int = SNIPPET_SIDE) -> str:
    """The excerpt from the field that holds the most of `words` (the first such field on a tie)."""
    best, most = "", 0
    for field in fields:
        low = str(field or "").lower()
        count = sum(w in low for w in words)
        if count > most:
            best, most = snippet(field, words, side), count
            if count == len(words):
                break
    return best
