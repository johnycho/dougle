"""Slack presentation only: never summarize or rewrite business facts in the renderer."""

import re

from .safety import escape_slack

# A Markdown link [text](url) to a web page. The URL may hold one level of balanced parentheses (wiki-style
# addresses) but never whitespace, <, > or |, which would break Slack's <url|text> form.
_URL_PART = r"[^\s()<>|]"
MARKDOWN_LINK = re.compile(
    r"\[([^\[\]\n]+)\]\((https?://" + _URL_PART + r"+(?:\(" + _URL_PART + r"*\)" + _URL_PART + r"*)*)\)"
)


def slack_link(match):
    # The visible text is escaped like the rest of the message; the URL goes in as written so its query keeps
    # working (& stays &). Bold inside the text uses Slack's single asterisks.
    text = re.sub(r"\*\*([^*\n]+)\*\*", r"*\1*", escape_slack(match[1].strip()))
    return f"<{match[2]}|{text}>" if text else f"<{match[2]}>"


def chat_text(body, source_count):
    # Legacy drafts may contain a footer or citation markers. Do not touch code or quotations.
    body = re.sub(r"\n?\s*\*{0,2}✦ dougle\*{0,2}\s*$", "", body).strip()
    blocks = re.split(
        r"(```[^\n]*\n.*?(?:```|\Z)|`[^`\n]+`|“[^”\n]*”|「[^」\n]*」|(?m:^>[^\n]*))",
        body,
        flags=re.S,
    )
    rendered = []
    for index, block in enumerate(blocks):
        if index % 2:
            rendered.append(escape_slack(block))
            continue

        # Strip only registered citation numbers in narrative position; arr[1] stays intact.
        def citations(match):
            return re.sub(
                r"\[(?:R)?([1-9]\d*)\]",
                lambda m: "" if int(m[1]) <= source_count else m[0],
                match[0],
            )

        block = re.sub(r"(?<![\w\]])(?:\[(?:R)?[1-9]\d*\])+(?=\s|[.,;:!?。]|$)", citations, block)
        # Markdown links become Slack links. They are set aside before escaping so the <url|text> markers and the
        # URL survive, and put back after the other conversions so no rule rewrites them.
        links = []

        def keep_link(match):
            links.append(slack_link(match))
            return f"\x00{len(links) - 1}\x00"

        block = MARKDOWN_LINK.sub(keep_link, block.replace("\x00", ""))
        block = escape_slack(block)
        block = re.sub(r"\*\*([^*\n]+)\*\*", r"*\1*", block)
        # Slack clients can show literal asterisks when a closing marker touches a Korean particle.
        # Drop only that emphasis; preserve the text, numbers and protected code verbatim.
        block = re.sub(r"\*([^*\n]+)\*(?=[가-힣])", r"\1", block)
        block = re.sub(r"(?m)^#{1,6}\s+(.+)$", lambda m: "*" + m[1].strip("*") + "*", block)
        block = re.sub(r"(?m)^([ \t]*)[-*]\s+", r"\1• ", block)
        block = re.sub(r"\n{3,}", "\n\n", block)
        block = re.sub(r"\x00(\d+)\x00", lambda m: links[int(m[1])], block)
        rendered.append(block)
    return "".join(rendered).strip()


REACTION_FALLBACKS = {"loadingg": "hourglass_flowing_sand", "처리완료": "white_check_mark"}


def reaction_names(status, configured):
    if not configured:
        return ()
    identity = "dougle" if configured in ("eyes", "hourglass_flowing_sand") else configured
    state = {
        "queued": "loadingg",
        "drafting": "loadingg",
        "awaiting_approval": "loadingg",
        "needs_lookup": "speech_balloon",
        "posting": "loadingg",
        "posted": "처리완료",
        "failed": "warning",
        "post_unknown": "warning",
        "rejected": "no_entry_sign",
        "cancelled": "no_entry_sign",
    }[status]
    return tuple(dict.fromkeys((identity, state)))
