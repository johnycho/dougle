"""Shared GUI reply format. The model's answer is laid out as written; its content is never validated."""

import json
import re
from pathlib import Path

from . import slack_signature

REFERENCES = Path(__file__).resolve().parents[3] / "dougle-ask/references"


def _reply_format() -> tuple[str, str]:
    try:
        shared = (REFERENCES / "questioner-reply.md").read_text(encoding="utf-8").strip()
    except OSError as exc:
        raise ValueError("questioner-reply.md") from exc
    if not shared.startswith("# Questioner reply format\n") or not shared.endswith(slack_signature.SIGNATURE):
        raise ValueError("questioner-reply.md")
    greetings = re.findall(r"^- 첫 줄은 `([^`\n]+)`", shared, re.MULTILINE)
    if len(greetings) != 1 or not greetings[0].strip():
        raise ValueError("questioner-reply.md")
    return shared, greetings[0]


def instructions():
    root = REFERENCES
    protocol = (root / "organization.md").read_text(encoding="utf-8")
    sections = []
    for heading in ("User-facing language and tone", "Slack reply signature"):
        marker = "## " + heading + "\n"
        section = protocol.partition(marker)[2].partition("\n## ")[0].strip()
        if not section:
            raise ValueError(heading)
        sections.append(marker + section)
    shared, _ = _reply_format()
    sections.append(shared)
    return "\n" + "\n\n".join(sections) + "\n"


FAILED = "질문자용 답변을 작성하지 못했습니다."

INSTRUCTION = """
[DOUGLE_GUI_REPLY_V1]
이번 실행의 최종 문안은 GUI가 아래 구조로 배치합니다. 모델의 최종 출력은 아래 구조의 JSON 객체 하나입니다.
{"conclusion":"결론","sections":[{"title":"대상별 조건","type":"bullets","items":["조건"]},{"title":"처리 순서","type":"numbered","items":["단계"]},{"title":"예외","type":"paragraph","body":"예외 사항"}]}
조사한 결과를 빠짐없이 그대로 담으세요. conclusion은 필수입니다. 짧은 답은 conclusion만 쓰세요.
sections는 필요한 섹션을 표시할 순서대로 담는 배열입니다. 예시의 개수·순서·제목에 맞출 필요는 없습니다.
bullets와 numbered에는 문자열 배열 items를, paragraph에는 문자열 body를 쓰세요.
인사, 불릿, 번호, 서명은 GUI가 붙이므로 값에 쓰지 마세요.
확인이 더 필요한 항목은 마지막 ‘확인이 필요한 부분’ 섹션에 모으세요.
"""


def requested(text: str, previous: bool = False) -> bool:
    """Choose draft presentation only. This decision never authorizes a send."""
    value = re.sub(r"\s+", "", text).lower()
    if re.search(r"(?:질문자용|문의자용|문안|초안|답변|답글)(?:으로|은|는|을|를)?(?:필요없|말고|대신|작성하지|만들지|정리하지|바꾸지|하지마)", value):
        return False
    if previous and re.search(r"(?:짧게|간결하게|줄여|다듬|고쳐|수정해|다시써|바꿔|덧붙여)", value):
        return True
    return bool(re.search(
        r"(?:질문자|문의자|작성자)용(?:으로)?(?:정리|바꿔|작성|만들|써|수정|다듬)"
        r"|(?:질문자|문의자|작성자|물어본사람|질문한사람|문의한사람)(?:용|에게|한테|께|님).{0,50}(?:답|회신|안내|전달|보낼|뭐라|어떻게말)"
        r"|(?:어떻게|뭐라(?:고)?|무엇이라(?:고)?)(?:답(?:변|장)?|회신)(?:하|할|해|드리|하면)"
        r"|(?:답변|답장|회신|답글|안내|슬랙|slack)(?:용|할|할내용|으로|에보낼)?(?:문안|초안|문구)"
        r"|(?:슬랙|slack|스레드|문의글).{0,55}(?:답글|답변|회신|답장|문안|메시지).{0,15}(?:작성|정리|만들|써|적어|다듬)"
        r"|(?:답변|회신|답장|답글|문안)(?:을|를)?(?:작성해|써줘|써주|만들어줘|만들어주)"
        r"|(?:draft|write)(?:a|the)?(?:slack)?(?:reply|response)", value))


CONFIRMATION_TITLE = "확인이 필요한 부분"

QUOTED = re.compile(r"""`[^`\n]+`|“[^”\n]+”|‘[^’\n]+’|"[^"\n]+"|'[^'\n]+'""")


# Wrap only at existing spaces. Skip quoted text, markup, addresses and parenthesized labels.
BOUNDARY = re.compile(
    QUOTED.pattern + r"|https?://\S+|\*\*[^*]+\*\*|\([^()]*\)|\[[^\]]*\]"
    r"|(?P<sentence>[가-힣][.!?])(?= )"
    r"|(?P<clause>,|지만|으므로|때문에|경우에는|경우|시면|되면|라면|다면|하면|으면|하고|하며|되고|되며|있으며|없으며)(?= )"
)


def _wrap(value: str, marker: str = "") -> str:
    """Prefer whole sentences. Leave a long phrase intact if no natural break is available."""
    lines = []
    start = 0
    clauses = []

    def finish(end):
        nonlocal start
        while end - start > 48:
            choices = [pos for pos in clauses if start + 12 <= pos <= end - 10]
            if not choices:
                break
            cut = min(choices, key=lambda pos: abs(pos - start - 36))
            lines.append(value[start:cut])
            start = cut + 1
        lines.append(value[start:end])
        start = end + 1
        clauses.clear()

    for match in BOUNDARY.finditer(value):
        if not match.lastgroup or re.match(r"\s*(?:\d+[.)]|[-*+])\s", value[match.end() + 1:]):
            continue
        if match.lastgroup == "sentence":
            finish(match.end())
        else:
            clauses.append(match.end())
    finish(len(value))
    return marker + ("\n" + " " * len(marker)).join(lines)


PROGRESS_LINE = re.compile(r"^\s*(?:\[(?:공개 진행|progress:[a-z]+)\]|진행 상황을 말씀드리면,).*$", re.MULTILINE)
UNSURE = "지금은 처리 가능 여부를 확정하기 어렵습니다."


def loose_packet(raw):
    """The last top-level JSON object in the output, ignoring progress lines, prose and code fences around it."""
    if not isinstance(raw, str):
        return None
    decoder = json.JSONDecoder()
    found, index = None, raw.find("{")
    while index != -1:
        try:
            data, end = decoder.raw_decode(raw, index)
        except (ValueError, RecursionError):
            index = raw.find("{", index + 1)
            continue
        if isinstance(data, dict) and data.keys() & {"conclusion", "sections", "unavailable", "required_facts",
                                                       "findings", "steps", "note"}:
            found = data
        index = raw.find("{", end)
    return found


def _plain(value) -> str:
    if value is None:
        return ""
    if isinstance(value, str):
        return value.replace("\0", "").strip()
    return json.dumps(value, ensure_ascii=False)


def _unsigned(text: str) -> str:
    """Drop signature lines and stray signature marks so the GUI adds exactly one final signature."""
    lines = [line for line in text.split("\n") if line.strip() not in slack_signature.SIGNATURE_LINES]
    return re.sub(r"\*{0,2}✦\s*dougle\*{0,2}", "", "\n".join(lines), flags=re.I).replace("✦", "").strip()


def plain_answer(raw) -> tuple[str, bool]:
    """Render the investigation as written. Nothing is checked, rejected, repaired or replaced.

    A structured packet becomes the shared reply layout; any other output is kept as its own text without progress
    lines. Returns the text with the usual signature line and whether it has open items for the reader to review."""
    data = loose_packet(raw)
    sections = []  # [title, lines]
    if data is None:
        body = PROGRESS_LINE.sub("", raw if isinstance(raw, str) else "")
        body = re.sub(r"^\s*```[\w-]*[ \t]*$", "", body, flags=re.MULTILINE)
        parts = [re.sub(r"\n{3,}", "\n\n", _unsigned(body))] if _unsigned(body) else []
        review = CONFIRMATION_TITLE in body
    else:
        try:
            greeting = _reply_format()[1]
        except ValueError:
            greeting = ""
        conclusion = _plain(data.get("conclusion")) or (UNSURE if data.get("unavailable") is True else "")
        review = data.get("unavailable") is True
        raw_sections = data.get("sections")
        if not isinstance(raw_sections, list):
            raw_sections = [dict(value, type=style) if isinstance(value, dict) else {"type": style, "items": [value]}
                            for key, style in (("findings", "bullets"), ("steps", "numbered"), ("note", "paragraph"))
                            if (value := data.get(key)) is not None]
        for section in raw_sections:
            if not isinstance(section, dict):
                if _plain(section):
                    sections.append(["", [_plain(section)]])
                continue
            title = _plain(section.get("title"))
            style = section.get("type")
            items = section.get("items")
            body = section.get("body")
            if style == "paragraph" or (items is None and body is not None):
                lines = [_wrap(_plain(body))] if _plain(body) else []
            else:
                values = items if isinstance(items, list) else [items]
                values = [_plain(item) for item in values if _plain(item)]
                lines = [_wrap(item, f"{index}. " if style == "numbered" else "- ") for index, item in enumerate(values, 1)]
            if title or lines:
                sections.append([title, lines])
        parts = [_unsigned("\n".join(part for part in (greeting, _wrap(conclusion) if conclusion else "") if part))]
    review = review or any(title == CONFIRMATION_TITLE for title, _ in sections)
    for title, lines in sections:
        block = _unsigned("\n".join([f"**{title}**", *lines] if title else lines))
        if block:
            parts.append(block)
    parts = [part for part in parts if part]
    if not parts:
        parts, review = [UNSURE], True
    return "\n\n".join([*parts, slack_signature.SIGNATURE]), review
