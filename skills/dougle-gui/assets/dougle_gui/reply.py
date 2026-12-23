"""Shared GUI reply contract. Keep model JSON private until the final result has been validated."""

import json
import re
import shlex
import sys
from collections import Counter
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
{"required_facts":["질문자에게 공개할 핵심 문장입니다."],"conclusion":"결론","sections":[{"title":"대상별 조건","type":"bullets","items":["조건"]},{"title":"처리 순서","type":"numbered","items":["단계"]},{"title":"예외","type":"paragraph","body":"예외 사항"}]}
조사 결과와 문안 대조 지침에 따라 요약 전에 required_facts에 핵심 문장을 먼저 적으세요. 원문, 내부 근거, 이름, 계정, 식별자는 넣지 마세요.
각 항목은 그대로 전송 가능한 독립된 존댓말 문장입니다. 각 문장을 conclusion 또는 섹션 본문에 그대로 한 번씩 포함하세요.
기존 조사 답변을 정리할 때는 주체·동작·조건·상태명·시각·수치·단위는 원문의 표현을 유지하고 내부 조사 설명은 빼세요. 필수 사실이 없는 단순 단답만 required_facts를 생략할 수 있습니다.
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
    if not isinstance(value, str):
        raise ValueError
    if INTERNAL_MATERIAL.search(value) or "✦" in value:
        raise Incomplete("unsafe", _topic(value))
    if not value.isprintable():
        raise ValueError
    value = value.strip()
    if (not value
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


TOPICS = {
    "duration": "유효 기간이나 소요 시간", "quantity": "수량이나 한도", "screen": "화면별 동작",
    "timing": "적용 시점", "permission": "접근 권한", "condition": "적용 조건이나 예외", "general": "답변",
}
ISSUES = {
    "missing": "정보가 답변에서 빠졌습니다.",
    "conflict": "정보가 서로 일치하지 않습니다.",
    "unverified": "정보를 조사 결과에서 확인하지 못했습니다.",
    "unsafe": "정보에 공유할 수 없는 내용이 있습니다.",
    "invalid": "정보의 형식이 올바르지 않습니다.",
}
NOTICES = {
    f"qna_reply_{issue}_{topic}": f"{label} {reason} Slack에 보내지 않았습니다."
    for issue, reason in ISSUES.items() for topic, label in TOPICS.items()
}


class Incomplete(ValueError):
    """Only allow predefined categories across the run, history and HTTP boundaries."""

    def __init__(self, issue: str, topic: str = "general"):
        self.issue = issue if issue in ISSUES else "invalid"
        self.topic = topic if topic in TOPICS else "general"
        self.code = f"qna_reply_{self.issue}_{self.topic}"
        super().__init__(self.code)


def _topic(text: str) -> str:
    # A calendar or clock reading is not elapsed time. Explicit durations take precedence over
    # nearby words describing their starting point, such as "발급 후 12시간".
    if re.search(r"\d+(?:\.\d+)?\s*(?:시간|개월|주간|일간|분간|초간)|(?:유효|소요|지속|유지|경과|대기)\s*(?:기간|시간)", text):
        return "duration"
    if re.search(r"\d{1,2}:\d{2}|\d+\s*시(?!간)|\d+\s*월\s*\d+\s*일|\d{4}년|\d+일(?:부터|까지|에)|\d{4}[-./]\d{1,2}[-./]\d{1,2}|오전|오후", text):
        return "timing"
    if re.search(r"\d+\s*(?:분|초|일|주|년)|기간|동안", text):
        return "duration"
    if MEASURE.search(text) or re.search(r"수량|개수|인원|한도|횟수|금액|재고", text):
        return "quantity"
    if re.search(r"화면|메뉴|버튼|팝업|배너|표시|노출", text):
        return "screen"
    if re.search(r"시점|시각|일시|날짜|기한|마감|부터|까지|이전|이후|직후|직전|시간|일정", text):
        return "timing"
    if re.search(r"권한|계정|접근|인가|관리자", text):
        return "permission"
    if CRITERION.search(text) or re.search(r"대상|제한|불가|기준|필수", text):
        return "condition"
    return "general"


MEASURE = re.compile(r"(?<![\d.])(?:\d{4}[-./]\d{1,2}[-./]\d{1,2}|\d{1,2}:\d{2}(?::\d{2})?|\d+(?:[.,]\d+)*(?:\s*(?:시간|분|초|일|개월|월|주|년|시|건|개|명|회|장|상자|kg|box|plt|%|원)))", re.I)
CRITERION = re.compile(r"화면|예외|제외|단,|경우|적용|변경\s*시|(?:하|되|다|라|으)면|부터|까지|한도|시점|조건")
METADATA = re.compile(r"(?:조사|조회|확인|검증)\s*(?:범위|기준|시각|시점|일시|일자)|기준일|출처|근거|커밋|리비전|소스\s*경로")
PRIVATE = re.compile(
    r"@|<[^>]+>|\b[A-Z]+-\d+\b|\b(?-i:[A-Z][A-Z0-9]{7,})\b|\d{2,3}[- ]?\d{3,4}[- ]?\d{4}|"
    r"\b[A-Za-z][\w-]*[._][A-Za-z][\w.-]*|[가-힣]{2,4}\s*님|(?:계정|담당자|이름|연락처|사번|아이디|비밀번호|토큰값)\s*[:：]|"
    r"내부\s*(?:용|문서|근거|자료)|(?:담당자|이름|성명|사번|연락처|전화번호)(?:는|은|가|이)?\s+[가-힣]{2,4}(?:입니다|씨|님)|비공개|개인정보|기밀|[A-Za-z]+/[\w./-]+|\b(?:SQL|SELECT|FROM|WHERE|secret|password)\b", re.I)
NEGATIVE = re.compile(r"않|없|아닙|아니|불가|금지|제외|미지원|안\s*(?:되|됩|합|보|나타|뜨)|못")
ENDING = re.compile(
    r"(?:에서는|으로는|에서|부터|까지|에는|으로|이라면|하면|되면|되는|됩니다|됩니다만|되지|합니다|하지|하세요|입니다|"
    r"이지만|이라도|에게|은|는|을|를|이|가|에|의|도|만|과|와)$")
FILLER = {"확인", "확인한", "코드", "조사", "시점", "기준", "경우", "동안", "이후", "합니다", "수", "있습니다",
          "없습니다", "않습니다", "아닙니다", "않아요", "됩니다", "해당", "관련", "대한", "대해", "가능", "불가능"}


def _key(text):
    return re.sub(r"[\s*]", "", text).rstrip(".。")


def _statements(text):
    # Compare whole assertions, never a bag of matching words. Ignore list markup and citations.
    for line in text.splitlines():
        if re.fullmatch(r"[#*\s]*(?:출처|참고 자료|Sources?)[*\s:]*", line, re.I):
            break
        line = re.sub(r"^\s*(?:[-•*]|\d+[.)])\s+", "", line)
        line = re.sub(r"\[\d+(?:[,– -]\d+)*\]", "", line).strip()
        for sentence in re.split(r"(?<=[.!?。])\s+", line.replace("**", "")):
            if sentence:
                yield sentence


def _important(text):
    return MEASURE.search(text) or CRITERION.search(text) or UNKNOWN.search(text) or LIMIT.search(text)


def _measures(text):
    return [_key(m.group()).lower().replace(",", "") for m in MEASURE.finditer(text)]


def _terms(text):
    words = re.findall(r"[가-힣]+|[A-Za-z0-9]+", MEASURE.sub(" ", text))
    return [term for word in words if (term := ENDING.sub("", word)) and term not in FILLER
            and (len(term) > 1 or term.isascii())]


def _basis(text):
    # Keep the event that starts a time window, not just the duration.
    match = re.search(r"([가-힣A-Za-z]{2,}?)\s*(?:시점|시간)?\s*(?:부터|이후|후|직후|기준으로)(?=\s|$)", text)
    return match[1] if match else ""


LIMIT = re.compile(r"(\w+?)(?:\s+상태)?(?:에서만|뿐(?:입니다|이에요|이며|이고))\b")
UNKNOWN = re.compile(r"미확인|불명|불확실|확인(?:이|할 수|되지|하지|되지도|할 수가)?\s*(?:않|없|불가|못|안)")
STATUS = re.compile(r"삭제|취소|완료|대기|승인|반려|보류|실패|성공|등록|접수|발급|해제|저장")
STATE_NAMES = {"DELETED": "삭제", "CANCELLED": "취소", "COMPLETED": "완료", "PENDING": "대기"}


def _plain(text):
    return text.replace("`", "").replace("**", "")


def _normalize(text):
    text = re.sub(r"(?<![A-Za-z0-9_])[A-Z]+(?![A-Za-z0-9_])",
                  lambda m: STATE_NAMES.get(m[0], m[0]), _plain(text))
    text = re.sub(r"^(?:운영\s*)?(?:복제본|로그|조회 결과|기록)(?:에서(?:는|도)?|에|상)\s+", "", text)
    text = re.sub(rf"({STATUS.pattern})(?: 상태)?(?:으로|로)", r"\1", text)
    text = re.sub(r"\b(?:누르지|누르면|누를(?:\s+때)?|눌렀을\s+때|눌러)\b", "누르기", text)
    text = re.sub(r"\b(?:바꾸려다|바꾸려|바꿀|바꾼)\b", "변경", text)
    # Only completed state reports are equivalent. Preserve requests and uncertain outcomes.
    text = re.sub(rf"({STATUS.pattern})\s+(?:기록됐습니다|기록되었습니다|처리된 것으로 확인했습니다|처리됐습니다)(?=[.。]?$)",
                  r"\1 처리결과", text)
    return re.sub(r"(저장|삭제|기록|취소|해제|완료|승인|접수)(?:됐습니다|되었습니다|했습니다|하도록|할|해|된|됐)", r"\1", text)


def _anchors(text):
    # Strip reporting language only for the strict, order-independent comparison.
    text = re.sub(r"^[가-힣 ]+ — (?=문의자|사용자|고객)", "", text)
    text = re.sub(r"(?:라고|다고)\s*(?:(?:설명|전달|답변|안내)했습니다|알려\s*주셨습니다)", " ", text)
    text = re.sub(r"\b(?:문의자|사용자|고객)는 |\b(?:코드|로그|기록)에서(?:도|는)? ", " ", text)
    text = re.sub(r"\b(?:일반|기능은|동작하며|했으나|버튼을|서버에|변경값을|되어)\b", " ", text)
    if UNKNOWN.search(text):
        text = re.sub(r"\b아직\b", "현재", text)
    text = re.sub(r"않(?:았|아|았습니다)\b", "부정", text)
    text = re.sub(r"^화면의\s+", "", text)
    text = re.sub(r"(있|없)다면\b", r"\1으면", text)
    text = LIMIT.sub(r"\1 한정", text)
    text = re.sub(r"이나\b", " ", text)
    return set(_terms(text))


def _polarity(text):
    if UNKNOWN.search(text):
        return "unknown"
    return "negative" if NEGATIVE.search(text) else "positive"


CONTROL_ACTION = re.compile(
    r"\b(?:(안|못)\s*)?(?:(누르|누를|누름|눌러|눌렀|누른|누릅)|(클릭|선택)\s*(?:하|해|했|한|할|합))"
    r"(?:지(?:는|도)?\s*(않|못|말|마))?"
)


def _control_polarities(text):
    # A failed save can follow either pressing or skipping a button.
    return [(action or "누르기", bool(prefix or suffix))
            for prefix, _, action, suffix in CONTROL_ACTION.findall(_plain(text))]


def _matches(original, candidate, *, strict=False):
    # Capture roles before normalization strips 로 and the fallback skips unmatched words.
    def directions(text):
        pairs = re.findall(
            r"([\w:.-]+)(?:\s+상태)?에서\s+([\w:.-]+?)(?:\s+상태)?(?:으로|로)\b",
            _plain(text),
        )
        return {(_normalize(start), _normalize(end)) for start, end in pairs if end not in {"자동", "수동"}}

    original = _source_text(original)
    expected = directions(original)
    if expected and not expected <= directions(candidate):
        return False
    if re.search(r"\b(?:문의자|사용자|고객)[는이가]", original) and re.search(
            r"(?:담당자|관리자|작업자|운영자|시스템)[는은이가]", candidate):
        return False
    controls = _control_polarities(original)
    if controls and controls != _control_polarities(candidate):
        return False
    original, candidate = _normalize(original), _normalize(candidate)
    if _key(original) == _key(candidate):
        return True
    # Single-syllable ordering markers are discarded by _terms.
    order = r"\b(?:전|후|이전|이후|직전|직후)(?=에?\b)"
    if re.findall(order, original) != re.findall(order, candidate) and not (
            _basis(original) and _basis(original) == _basis(candidate)):
        return False
    limits = LIMIT.findall(original)
    if limits != LIMIT.findall(candidate):
        return False
    if Counter(re.findall(r"\d+", original)) != Counter(re.findall(r"\d+", candidate)):
        return False
    if _polarity(original) != _polarity(candidate):
        return False
    amounts = _measures(original)
    terms = _terms(original)
    if amounts:
        if Counter(amounts) != Counter(_measures(candidate)) or STATUS.findall(original) != STATUS.findall(candidate):
            return False
        # Repeated units can describe separate events. Never redistribute their readings.
        units = [re.sub(r"[\d.,]+", "", value) for value in amounts]
        if len(set(units)) != len(units):
            return amounts == _measures(candidate) and terms == _terms(candidate)
    if not amounts and not terms:
        return False
    basis = _basis(original)
    if amounts and basis and (basis not in _key(candidate) or re.search(r"이전|직전|전까지", candidate)):
        return False
    target = _key(candidate)
    for index, term in enumerate(terms):
        if term in {"화면", "권한", "계정"} and index and terms[index - 1] not in target:
            return False
    if amounts and not (_topic(original) == "duration" and basis):
        return Counter(terms) <= Counter(_terms(candidate))
    if not amounts:
        anchors = _anchors(original)
        if strict or limits or controls or expected or UNKNOWN.search(original) or "상태라면" in original:
            return bool(anchors and anchors <= _anchors(candidate))
        if anchors and anchors <= _anchors(candidate):
            return True
    matched = []
    position = 0
    for term in terms:
        at = target.find(term, position)
        if at >= 0:
            matched.append(term)
            position = at + len(term)
    return len(matched) >= min(2, len(terms)) and len(matched) * 3 >= len(terms) * 2 and terms[-1] in matched


def _conflict(fact, other):
    # Opposite outcomes on different screens or for different roles can both be correct.
    if _key(fact) == _key(other):
        return False
    anchors = _terms(fact)
    if not anchors or anchors != _terms(other):
        return False
    return (_polarity(fact) != _polarity(other)
            or bool(_measures(fact) and _measures(other) and _measures(fact) != _measures(other)))


def _source_text(sentence):
    # Drop private case references before removing formatting from both sides.
    return re.sub(r"^`[A-Za-z]+\d[\w-]{6,}`[이가] 문의하신 대로 (?=\S+ 상태라면)", "", sentence.replace("**", ""))


def _covered(sentence, present):
    sentence = _plain(_source_text(sentence))
    present = [_plain(other) for other in present]
    if any(_matches(sentence, other) for other in present):
        return True
    clauses = re.split(r"(?<=하며),\s+|(?<=으며),\s+|(?<=됐고),\s+", sentence)
    if len(clauses) > 1:
        clauses = [re.sub(r"됐고$", "됐습니다", clause) for clause in clauses]
        return all(any(_matches(clause, other) for other in present) for clause in clauses)
    # Keep a conditional action next to its consequence, linked by the same control.
    press = re.fullmatch(r"((?:.+?\s+)?)(\w+)([을를]) (?:누르면|누를 때|눌렀을 때),? (.+)", sentence)
    if press:
        actor, button, particle, result = press.groups()
        instruction = f"{actor}{button}{particle} 눌러 주세요."
        after = re.compile(rf"\b{re.escape(button)} (?:후|이후)에?\s+")
        return any(_matches(instruction, first) and after.search(second)
                   and _matches(result, after.sub("", second, count=1), strict=True)
                   for first, second in zip(present, present[1:]))
    if "하고, " in sentence and sentence.endswith("해 주세요."):
        action, result = sentence.split("하고, ", 1)
        return any(_matches(action + "해 주세요.", first, strict=True) and _matches(result, second, strict=True)
                   for first, second in zip(present, present[1:]))
    # A report and its adjacent instructions can share a named control and screen.
    # Only the screen qualifier may move. Never borrow readings or outcomes.
    screen = re.search(r"(\S+ 화면)에서\s+", sentence)
    if screen and not _measures(sentence):
        for control in re.findall(r"([가-힣A-Za-z0-9]+)(?:를|을)\s*(?:누르|클릭|선택)", sentence):
            for first, second in zip(present, present[1:]):
                if (control in first and control in second and "화면" not in first
                        and screen[1] in second and _matches(sentence.replace(screen[0], ""), first)):
                    return True
    return False


def _check_context(sentences, present):
    # A condition in a heading governs the instruction immediately below it.
    for heading, instruction in zip(sentences, sentences[1:]):
        branch = re.fullmatch(r"(.+?[이가]) (있|없)는 경우", heading)
        if not branch or INTERNAL_MATERIAL.search(instruction):
            continue
        prefix = re.compile(rf"^{re.escape(branch[1])} {branch[2]}(?:다면|으면|고|는 경우)[, ]+")
        if not any((match := prefix.match(other)) and _matches(instruction, other[match.end():], strict=True)
                   for other in present):
            raise Incomplete("missing", "condition")

    # A dated record may omit the subject named alongside a private ID in the preceding claim.
    for claim, record in zip(sentences, sentences[1:]):
        subject = re.match(r"^([가-힣]+) `[A-Za-z]+\d[\w-]{6,}`[은는이가] ", claim)
        if not subject or not _measures(record) or INTERNAL_MATERIAL.search(record):
            continue
        state = STATUS.findall(_normalize(claim))
        if not state or state != STATUS.findall(_normalize(record)):
            continue
        noun = subject[1]
        names = {noun, noun + "서"}
        # Allow a shortened document name only with a long shared stem and a
        # corroborating short form in the source.
        if len(noun) >= 6 and any(noun[-2:] + "서" in line for line in sentences):
            names.add(noun[:-1] + "서")
        name = re.compile(rf"\b(?:{'|'.join(names)})(?:은|는|이|가|을|를)?\b")
        if not any(name.search(other) and _matches(record, other) for other in present):
            raise Incomplete("missing", _topic(record))


def _cover(parts, assertions, facts, source):
    if not isinstance(facts, list) or sum(len(f) for f in facts if isinstance(f, str)) > 5000:
        raise Incomplete("invalid")
    present = [s for value in assertions for s in _statements(value)]
    missing = []
    for fact in facts:
        fact = _line(fact)
        if PRIVATE.search(fact):
            raise Incomplete("unsafe", _topic(fact))
        if not re.search(r"(?:니다|세요|요)[.。]?$", fact) or len(list(_statements(fact))) != 1:
            raise Incomplete("invalid", _topic(fact))
        if any(_conflict(fact, other) for other in present):
            raise Incomplete("conflict", _topic(fact))
        if not any(_key(fact) == _key(other) for other in present):
            if source and not any(_matches(sentence, fact) for sentence in _statements(source)):
                issue = "conflict" if any(_conflict(fact, s) for s in _statements(source)) else "unverified"
                raise Incomplete(issue, _topic(fact))
            missing.append(_wrap(fact, "- "))
            present.append(fact)
    # Only the model's explicitly public sentences can be restored, never raw investigation text.
    sentences = list(_statements(source))
    _check_context(sentences, present)
    for index, sentence in enumerate(sentences):
        if (not _important(sentence) or METADATA.search(sentence) or INTERNAL_MATERIAL.search(sentence)
                or not re.search(r"(?:니다|세요|요)[.。]?$", sentence)):
            continue
        choices = present
        # Resolve a demonstrative only when the previous sentence names one button.
        if index and "이 버튼을" in sentence:
            previous = _plain(sentences[index - 1])
            buttons = re.findall(r"\b(\w+)[을를]\s+누르", previous)
            if len(buttons) == 1:
                screen = re.search(r"\b(\w+ 화면)에서", previous)
                button = re.compile(rf"\b{re.escape(buttons[0])}(?: 버튼)?[을를]\s+(?:누|눌)")
                choices = [other for other in present if button.search(_plain(other))
                           and (not screen or screen[1] in _plain(other))]
        if not _covered(sentence, choices):
            issue = "conflict" if any(_conflict(sentence, other) for other in present) else "missing"
            raise Incomplete(issue, _topic(sentence))
    if missing:
        parts.append("**추가 확인 사항**\n" + "\n".join(missing))


def render(raw: str, *, source: str = "", checked: bool = False) -> str:
    """Return a signed Markdown reply or reject the entire draft without echoing its contents."""
    if not isinstance(raw, str):
        raise ValueError
    data = json.loads(raw, object_pairs_hook=_object)
    if not isinstance(data, dict):
        raise ValueError
    if data.keys() == {"unavailable"} and data["unavailable"] is True:
        raise Incomplete("unverified")
    _, greeting = _reply_format()
    facts = data.pop("required_facts", [])
    conclusion = _line(data.get("conclusion"))
    sections = _sections(data)
    assertions = [conclusion]
    parts = [greeting + "\n" + _wrap(conclusion)]
    for section in sections:
        if not isinstance(section, dict) or section.get("type") not in ("bullets", "numbered", "paragraph"):
            raise ValueError
        style = section["type"]
        field = "body" if style == "paragraph" else "items"
        if section.keys() != {"title", "type", field}:
            raise ValueError
        title = _line(section["title"], title=True)
        heading = f"**{title}**\n"
        if style == "paragraph":
            assertions.append(_line(section["body"]))
            parts.append(heading + _wrap(assertions[-1]))
            continue
        items = section["items"]
        if not isinstance(items, list) or not items or ("둘 중 하나" in title and len(items) != 2):
            raise ValueError
        lines = []
        for index, item in enumerate(items, 1):
            marker = "-" if style == "bullets" else f"{index}."
            assertions.append(_line(item))
            lines.append(_wrap(assertions[-1], marker + " "))
        parts.append(heading + "\n".join(lines))
    if sum(map(len, parts)) > 5000:
        raise ValueError
    if checked and facts == [] and (sections or _important(conclusion) or len(list(_statements(conclusion))) > 1):
        raise Incomplete("missing", _topic(" ".join(assertions)))
    _cover(parts, assertions, facts, source)
    text = "\n\n".join([*parts, slack_signature.SIGNATURE])
    if not safe(text):
        raise Incomplete("invalid" if len(text) > 5000 else "unsafe", _topic(" ".join(assertions)))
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
