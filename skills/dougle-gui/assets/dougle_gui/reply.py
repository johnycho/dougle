"""Shared GUI reply contract. Keep model JSON private until the final result has been validated."""

import json
import re
import shlex
import sys
from pathlib import Path

if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import slack_signature
else:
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


INVALID = "질문자용 답변 형식이나 내용을 확인하지 못했습니다. Slack에 보내지 않았습니다."
FAILED = "질문자용 답변을 작성하지 못했습니다. Slack에 보내지 않았습니다."

INSTRUCTION = """
[DOUGLE_GUI_REPLY_V1]
이번 실행에서 최종 문안만 GUI가 완성합니다. 모델의 최종 출력은 아래 구조의 JSON 객체 하나입니다.
{"conclusion":"결론","sections":[{"title":"대상별 조건","type":"bullets","items":["조건"]},{"title":"처리 순서","type":"numbered","items":["단계"]},{"title":"예외","type":"paragraph","body":"예외 사항"}]}
conclusion은 필수입니다. 짧은 답은 conclusion만 쓰세요. sections는 필요한 섹션을 표시할 순서대로 담는 배열입니다.
예시의 개수·순서·제목에 맞출 필요는 없습니다. 같은 type을 여러 번 사용할 수 있습니다.
각 섹션에 title과 type을 지정하세요. bullets와 numbered에는 비어 있지 않은 문자열 배열 items를, paragraph에는 문자열 body를 쓰세요.
각 문자열은 한 줄로 쓰세요.
예시 문구를 복사하지 마세요. 인사, Markdown 제목 장식, 불릿, 번호, 서명은 GUI가 붙이므로 값에 쓰지 마세요.
발송 안내나 JSON 밖의 설명을 넣지 마세요.
다른 스킬의 완성 문안·서명 출력 지침보다 이 출력 형식을 우선하세요. 직접 전송하지 마세요.
조사 실패 등으로 답변할 수 없으면 {"unavailable":true}만 반환하세요.
"""

# Reject recognizable evidence and links instead of guessing where the private material ends.
INTERNAL_MATERIAL = re.compile(
    r"https?://|www\.|[\w.-]+\.slack\.com/|\[\d+(?:[,– -]\d+)*\]|\bslack://|```|(?:^|\s)(?:~/|/Users/|/home/|/tmp/|src/|file:)|"
    r"\b[\w./-]+\.(?:java|kt|py|sql|md|ya?ml|tsx?|jsx?)\b|"
    r"^\s*[#>*_\s-]*(?:원문|참고\s*자료|출처|조사\s*근거|내부\s*(?:자료|근거)|근거(?:\s|[*:：]|$)|쿼리|sources?|references?)|"
    r"(?:출처|근거|쿼리|파일\s*경로|원문)\s*[:：]|"
    r"\b(?:select\b[\s\S]+?\bfrom|insert\s+into|delete\s+from|update\s+\S+\s+set)\b",
    re.IGNORECASE | re.MULTILINE,
)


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


# Check clear sentence endings only. Do not require labels or identifiers to be sentences.
QUOTED = re.compile(r"""`[^`\n]+`|“[^”\n]+”|‘[^’\n]+’|"[^"\n]+"|'[^'\n]+'""")
INFORMAL = re.compile(
    r"(?:해\s*봐|하면\s*돼|해\s*줘|맞아|이거야|알겠어|했어|없어|있어|아니야|된다|한다|했다|이다|됐다|있다|없다|해라"
    r"|(?:로그인|로그아웃|확인|처리|신청|등록|실행|사용|선택|저장|변경|수정|가능|필요|요청|클릭|접속|입력|재시도|제출|취소|진행)해"
    r"|(?:개|명|건|번|곳|거|것|수|상태|문제|계정|방법|대상|필수|원인|조건|가능|불가|야|[0-9])야|이야|거든|되잖아|거야)"
    r"[*_]*(?=[.!?。…！？]|\s*$)", re.MULTILINE)


def safe(text: str) -> bool:
    return (len(text) <= 5000 and slack_signature.signed(text) and len(re.findall(r"✦\s*dougle", text, re.I)) == 1
            and not INFORMAL.search(QUOTED.sub("", text)) and "\0" not in text and not INTERNAL_MATERIAL.search(text))


def _object(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError
    return obj


def _line(value, *, title=False):
    if not isinstance(value, str) or not value.isprintable():
        raise ValueError
    value = value.strip()
    if (not value or INTERNAL_MATERIAL.search(value) or "✦" in value
            or re.search(r"^(?:안녕하세요|안녕하십니까|[#>•]|[-+*]\s|\d+[.)]\s)|[{}]|\[\d+(?:[,– -]\d+)*\]|\]\(", value)
            or re.match(r"^(?:근거|참고\s*자료|조사\s*결과의?\s*출처|references?)\s*[:：]?$", value, re.I)
            or (title and ("*" in value or value.startswith("[") or value.endswith("]")))):
        raise ValueError
    return value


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


def _sections(data: dict) -> list:
    if "sections" in data:
        if data.keys() != {"conclusion", "sections"} or not isinstance(data["sections"], list):
            raise ValueError
        return data["sections"]

    # Older and resumed turns can still return the original three optional fields.
    legacy = {"findings": "bullets", "steps": "numbered", "note": "paragraph"}
    if data.keys() - {"conclusion", *legacy}:
        raise ValueError
    sections = []
    for key, style in legacy.items():
        section = data.get(key)
        if section is None:
            continue
        if not isinstance(section, dict) or "type" in section:
            raise ValueError
        sections.append({**section, "type": style})
    return sections


def render(raw: str) -> str:
    """Return a signed Markdown reply or reject the entire draft without echoing its contents."""
    if not isinstance(raw, str):
        raise ValueError
    data = json.loads(raw, object_pairs_hook=_object)
    if not isinstance(data, dict):
        raise ValueError
    _, greeting = _reply_format()
    parts = [greeting + "\n" + _wrap(_line(data.get("conclusion")))]
    for section in _sections(data):
        if not isinstance(section, dict) or section.get("type") not in ("bullets", "numbered", "paragraph"):
            raise ValueError
        style = section["type"]
        field = "body" if style == "paragraph" else "items"
        if section.keys() != {"title", "type", field}:
            raise ValueError
        title = _line(section["title"], title=True)
        heading = f"**{title}**\n"
        if style == "paragraph":
            parts.append(heading + _wrap(_line(section["body"])))
            continue
        items = section["items"]
        if not isinstance(items, list) or not items or ("둘 중 하나" in title and len(items) != 2):
            raise ValueError
        lines = []
        for index, item in enumerate(items, 1):
            marker = "-" if style == "bullets" else f"{index}."
            lines.append(_wrap(_line(item), marker + " "))
        parts.append(heading + "\n".join(lines))
    text = "\n\n".join([*parts, slack_signature.SIGNATURE])
    if not safe(text):
        raise ValueError
    return text


def message_hook(tools):
    command = shlex.join([sys.executable, "-I", str(Path(__file__).resolve()), *tools])
    return {"matcher": "^(" + "|".join(tools) + ")$", "hooks": [
        {"type": "command", "command": command, "onFailure": "block"}]}


if __name__ == "__main__":
    event = json.load(sys.stdin)
    args = event.get("tool_input") or {}
    bodies = [args[key] for key in slack_signature.BODY_FIELDS if key in args]
    valid = (event.get("tool_name") in sys.argv[1:] and len(bodies) == 1 and isinstance(bodies[0], str)
             and not args.keys() - (slack_signature.DELIVERY_FIELDS | {"post_at", "send_at"})
             and safe(bodies[0]))
    print(json.dumps({} if valid else {"hookSpecificOutput": {
        "hookEventName": "PreToolUse", "permissionDecision": "deny", "permissionDecisionReason": INVALID}}))
